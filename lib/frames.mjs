// Frame extraction for slides, plus optional AI pick of the best frame & framing.
import { randomUUID } from 'node:crypto';
import { mkdir, rename, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { grabFrame, contactSheet } from './media.mjs';

export const frameName = (t) => `frames/${Math.round(t * 1000)}.jpg`;

export async function ensureFrame(projectDir, video, t) {
  const rel = frameName(t);
  const abs = path.join(projectDir, rel);
  if (!existsSync(abs)) {
    await mkdir(path.dirname(abs), { recursive: true });
    // Static serving must never see an incomplete JPEG.
    const tmp = path.join(path.dirname(abs), `.${randomUUID()}.jpg`);
    try {
      await grabFrame(video, t, tmp);
      await rename(tmp, abs);
    } finally {
      await rm(tmp, { force: true });
    }
  }
  return rel;
}

// Candidate times for a slide: spread across the quote (the speaker is talking then).
// Candidates per slide: 4 while the words are said (top panel) + 4 from around it (other camera
// angle, the other person reacting, or the second caption's moment) for the bottom panel.
export const CANDS = 8;
export function candidateTimes(slide, duration) {
  const s = slide.time;
  const e = slide.end && slide.end > s ? slide.end : s + 4;
  const span = e - s;
  const ts = slide.kind === 'hook'
    ? [s + 0.5, s + 2, s + 4, s + 7, Math.max(0, s - 20), Math.max(0, s - 8), e + 8, e + 20]
    : [s + Math.min(0.6, span * 0.1), s + span * 0.35, s + span * 0.65, Math.max(s, e - 0.4),
       ...(slide.time2 != null ? [slide.time2 + 0.4, slide.time2 + 2] : [Math.max(0, s - 20), Math.max(0, s - 7)]), e + 6, e + 18];
  return ts.map((t) => Math.min(Math.max(0, t), (duration || Infinity) - 0.5));
}

async function pool(items, n, fn) {
  let i = 0;
  const workers = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) {
      const idx = i++;
      await fn(items[idx], idx);
    }
  });
  await Promise.all(workers);
}

export async function extractAllFrames(projectDir, video, carousels, duration, onProgress) {
  const jobs = [];
  for (const c of carousels) {
    for (const s of c.slides) {
      s.candidates = candidateTimes(s, duration).map((t) => ({ time: t, frame: frameName(t) }));
      s.frame = s.candidates[0].frame;
      s.frameTime = s.candidates[0].time;
      s.crop = s.crop || { x: 0.5, y: 0.4, zoom: 1 };
      for (const cand of s.candidates) jobs.push(cand.time);
    }
  }
  const unique = [...new Set(jobs)];
  let done = 0;
  await pool(unique, 4, async (t) => {
    await ensureFrame(projectDir, video, t);
    onProgress?.(++done / unique.length);
  });
}

// Contact sheet for a carousel: one row of CANDS numbered candidate frames per slide.
export async function buildSheet(projectDir, video, carousel) {
  const sheetDir = path.join(projectDir, 'sheets');
  await mkdir(sheetDir, { recursive: true });
  const times = carousel.slides.flatMap((s) => {
    const c = (s.candidates || []).map((x) => x.time);
    while (c.length < CANDS) c.push(c[c.length - 1] ?? s.time);
    return c.slice(0, CANDS);
  });
  const files = [];
  for (const t of times) files.push(path.join(projectDir, await ensureFrame(projectDir, video, t)));
  const sheet = path.join(sheetDir, `${carousel.id}.jpg`);
  await contactSheet(files, sheet, { cols: CANDS, tileW: 270 });
  return sheet;
}

// Picking rules, printed once per batch for the agent.
export const PICK_RULES = `Each contact sheet has ${CANDS} numbered candidate frames per row. Row r (1-based) holds slide r's candidates, numbered ${CANDS}r-${CANDS - 1} … ${CANDS}r. The first 4 in a row were taken while the slide's words were said; the last 4 from around that moment (often another camera angle or the other person reacting).

Each slide shows TWO frames stacked: a top panel and a bottom panel, each a wide 16:10 crop (almost the whole 16:9 frame).
- frame (top): the person saying the words, face clearly visible, eyes open, engaged or gesturing, not mid-blink or with an awkward mouth shape.
- frame2 (bottom): a DIFFERENT shot that adds life: the other person listening or reacting, another camera angle, or the same speaker at a clearly different moment. Never a near-duplicate of the top frame. If the video only has one camera and one person, pick the most different expression or gesture.
- Prefer people over screens and slides. For screen recordings with a small webcam, use zoom 2–3 centred on the webcam for one panel, and the most readable screen moment for the other.
- Across the carousel, vary the shots: never use the same camera pairing (same angle top and bottom) on two consecutive slides when the sheet offers alternatives. Slide 1 (the hook) should show two different people or angles if at all possible.
- Reject mid-blinks, half-closed eyes, motion blur and mouths caught mid-word in an awkward shape, in both panels.
- Single-camera footage: alternate zoom 1 and 1.25 between panels and slides so it doesn't feel static.

Each frame has a faint grid every 10%: use it to measure x and y (0–1) of the face to keep in view. y slightly above the face centre. zoom: 1 normally (the panel already shows almost the whole frame); 1.3–1.8 for a wide shot; 2–3 for a small webcam.`;

// Per-carousel part: which words each row was taken during.
export function pickMapping(carousel) {
  return `Speaker(s): ${carousel.speaker || 'unknown'}
${carousel.slides.map((s, i) => `Slide ${i + 1} (${s.kind === "hook" ? "hook" : s.mode || "quote"}) frames ${i * CANDS + 1}-${i * CANDS + CANDS}: "${s.text.slice(0, 160)}"`).join('\n')}`;
}

export const PICK_FORMAT = '{"<carousel id>": [{"frame": 2, "x": 0.5, "y": 0.35, "zoom": 1, "frame2": 6, "x2": 0.4, "y2": 0.35, "zoom2": 1}, ...]}';

// picks: [{frame, x, y, zoom, frame2?, x2?, y2?, zoom2?}], one per slide in order. Frame numbers are
// the ones printed on the contact sheet (slide r uses ${CANDS}r-${CANDS - 1} … ${CANDS}r). Bad picks throw,
// listing every problem, rather than silently falling back to another frame.
export function applyPicks(carousel, picks) {
  if (!Array.isArray(picks)) throw new Error(`Picks for carousel ${carousel.id} must be a list with one entry per slide.`);
  const errors = [];
  if (picks.length !== carousel.slides.length) errors.push(`carousel ${carousel.id} has ${carousel.slides.length} slides but ${picks.length} picks were given`);
  const clamp = (v, lo, hi, d) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : d);
  const plan = picks.slice(0, carousel.slides.length).map((pick, i) => {
    const slide = carousel.slides[i];
    const lo = i * CANDS + 1, hi = i * CANDS + (slide.candidates?.length || 0);
    const cand = (n, key) => {
      const k = Number(n) - lo;
      if (!Number.isInteger(Number(n)) || k < 0 || !slide.candidates?.[k]) { errors.push(`slide ${i + 1}: ${key} ${n} is not one of its frames (${lo}-${hi})`); return null; }
      return slide.candidates[k];
    };
    return { slide, pick, c1: cand(pick?.frame, 'frame'), c2: pick?.frame2 != null ? cand(pick.frame2, 'frame2') : null };
  });
  if (errors.length) throw new Error(`Picks not applied: ${errors.join('; ')}.`);
  for (const { slide, pick, c1, c2 } of plan) {
    Object.assign(slide, { frame: c1.frame, frameTime: c1.time, crop: { x: clamp(pick.x, 0, 1, 0.5), y: clamp(pick.y, 0, 1, 0.4), zoom: clamp(pick.zoom, 1, 4, 1) } });
    if (c2) Object.assign(slide, { frame2: c2.frame, frameTime2: c2.time, crop2: { x: clamp(pick.x2, 0, 1, 0.5), y: clamp(pick.y2, 0, 1, 0.4), zoom: clamp(pick.zoom2, 1, 4, 1) } });
  }
}
