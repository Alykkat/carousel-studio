// Editorial rules for the agent, and turning its draft into slides with verified quotes.
import { verifyQuote } from './match.mjs';

export const DRAFT_SHAPE = `{
  "carousels": [
    {
      "title": "short internal name for the idea",
      "hook": "slide 1 caption, 8-12 words",
      "hook_time": 123,
      "speaker": "who is speaking (name if known)",
      "slides": [
        { "mode": "narration", "text": "8-20 words in your words", "start": 125 },
        { "mode": "quote", "text": "exact words from the transcript", "start": 140 },
        { "mode": "narration", "text": "setup, 4-10 words", "start": 150, "text2": "payoff, 4-10 words", "mode2": "narration", "start2": 155 }
      ],
      "caption": "Instagram caption: 2-4 short sentences in a human voice, then a question or CTA. Use line breaks.",
      "hashtags": ["5-8 relevant hashtags without #"],
      "score": 80
    }
  ]
}`;

export const SYSTEM = `You are a senior social media editor who turns long-form video podcasts and YouTube videos into Instagram carousels that people save and share.

Format: every slide shows two video frames stacked, with ONE short subtitle-style caption on the seam (or two short paired captions). It reads like a story told across 4–6 slides, not a wall of quotes.

Story arc for each carousel (one idea per carousel; different carousels cover different ideas):
surprising claim (hook) → concrete contrast or setup → explanation → example or complication → useful takeaway.
Every slide must add new information. No repeated claims, no filler, no pronouns that need context ("he said this", "that thing").

Each slide caption has a mode:
- "narration": your own words, like a sharp documentary subtitle. It may compress or paraphrase what was said, but every fact must be supported by the transcript. Keep names, numbers and qualifications accurate. Never put narration in quotation marks.
- "quote": the speaker's exact words, one continuous passage copied from the transcript. You may fix capitalization and punctuation and leave out sounds like "um" or "uh", nothing else: no cut words, phrases or sentences, no added, swapped or reordered words. For two separate moments, use two slides. Quotes are checked word for word against the transcript and shown in quotation marks.
Use mostly narration (about 60–80%) with 1–2 memorable verbatim quotes per carousel where the exact wording is the point.

Lengths (strict, they must fit 2–3 lines on a phone):
- Hook (slide 1): 8–12 words, fitting on two lines. The strongest, most specific claim. No clickbait the slides can't pay off. No emojis or hashtags.
- Other slides: 8–20 words, never more than 24.
- Paired captions (optional "text2" on a slide, for a comparison, question/answer or setup/payoff, e.g. "Shown 3 pairs of shoes: she bought none." / "Shown 2 pairs: she bought one."): 4–10 words each. Use this on at most one or two slides.

Attribution: transcripts have no speaker labels. Only name who said something when it is certain (they introduce themselves, are addressed by name, or the creator listed speakers and context makes it unambiguous). Otherwise write around it ("One host…", "Their test:") and leave "speaker" empty. A wrong name is worse than no name.

Every caption gets "start": the second (from the [mm:ss] paragraph markers) where the supporting moment happens; frames are taken from there, so point at the moment the person says or reacts to it.
Avoid sponsor reads, intros/outros, "like and subscribe", and moments that only make sense while looking at the screen.

`;


export function defaultCarouselCount(durationSec) {
  // ~1 carousel per 8 minutes, clamped
  return Math.max(3, Math.min(10, Math.round(durationSec / 60 / 8)));
}


// Verify a raw model/agent draft ({carousels:[{hook, quotes:[{text,start}], ...}]})
// against the transcript and turn it into slide objects. Non-verbatim quotes are dropped.
export function buildCarousels(data, { words, range, meta, speakers, log, onReject }) {
  const inRange = words.filter((w) => w.s >= range.start && w.e <= range.end);
  const carousels = [];
  let dropped = 0;
  for (const c of (Array.isArray(data) ? data : data?.carousels) || []) {
    const body = [];
    const items = c.slides || (c.quotes || []).map((q) => ({ mode: 'quote', text: q.text, start: q.start }));
    const reject = (quote, reason) => { dropped++; onReject?.({ carousel: c.title || c.hook, quote, reason }); };
    const clampT = (t) => Math.min(Math.max(Number(t) || range.start, range.start), range.end);
    // returns slide fields for one caption, or null when a quote isn't verbatim
    const caption = (text, mode, start) => {
      text = String(text || '').trim().replace(/^[“"]|[”"]$/g, '');
      if (!text) return null;
      if (mode !== 'quote') return { text, mode: 'narration', time: clampT(start), end: clampT(start) + 4 };
      const v = verifyQuote(text, Number(start), inRange);
      if (!v || !v.verified) {
        const why = !v ? 'not found in the transcript'
          : v.skipped?.length ? `it leaves out "${v.skipped.join(' ')}" from the middle of what was said`
          : v.coverage < 0.9 ? `only ${Math.round(v.coverage * 100)}% of the words are in the transcript`
          : 'its words are spread too far apart in the transcript';
        reject(text, `${why}. Copy the words exactly from transcript.txt, or use mode "narration" to paraphrase.`);
        return null;
      }
      return { text: v.text, original: v.text, mode: 'quote', time: v.start, end: v.end, verified: v.verified, coverage: v.coverage };
    };
    for (const it of items) {
      const one = caption(it.text, it.mode, it.start);
      if (!one) continue;
      const slide = { kind: 'quote', ...one };
      if (it.text2) {
        const two = caption(it.text2, it.mode2, it.start2 ?? it.start);
        if (two) Object.assign(slide, { text2: two.text, mode2: two.mode, time2: two.time, ...(two.mode === 'quote' ? { original2: two.original, verified2: two.verified } : {}) });
      }
      if (body.some((s) => s.text === slide.text)) continue; // duplicate
      body.push(slide);
    }
    const quoteSlides = body;
    if (quoteSlides.length < 2) {
      reject(undefined, 'fewer than 2 usable slides left');
      continue;
    }
    const hookTime = Number.isFinite(Number(c.hook_time)) ? Number(c.hook_time) : quoteSlides[0].time;
    carousels.push({
      title: c.title || c.hook,
      score: Number(c.score) || null,
      speaker: c.speaker || '', // only when the writer is sure; a wrong name tag is worse than none
      caption: c.caption || '',
      hashtags: (c.hashtags || []).map((h) => String(h).replace(/^#/, '').replace(/\s+/g, '')),
      slides: [
        { kind: 'hook', mode: 'narration', text: c.hook, subtitle: c.hook_subtitle || '', time: Math.min(Math.max(hookTime, range.start), range.end) },
        ...quoteSlides,
      ],
    });
  }
  log?.(`Got ${carousels.length} carousels${dropped ? ` (discarded ${dropped} quotes/carousels that weren't verbatim)` : ''}.`);
  carousels.forEach((c) => {
    c.id = Math.random().toString(36).slice(2, 10);
    c.slides.forEach((sl) => (sl.id = Math.random().toString(36).slice(2, 10)));
  });
  return carousels;
}
