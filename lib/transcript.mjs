// Transcript parsing into a flat list of timed words: [{ w, s, e }] (seconds).
// Supports YouTube json3 (word-level timing), WebVTT and SRT (cue-level timing,
// words spread evenly across each cue).

const decodeEntities = (s) =>
  s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ');

export function parseJson3(text) {
  const data = JSON.parse(text);
  const words = [];
  for (const ev of data.events || []) {
    if (!ev.segs) continue;
    const base = (ev.tStartMs || 0) / 1000;
    const evEnd = base + (ev.dDurationMs || 0) / 1000;
    const segs = ev.segs.filter((s) => s.utf8 && s.utf8.trim() && s.utf8 !== '\n');
    segs.forEach((seg, i) => {
      const s = base + (seg.tOffsetMs || 0) / 1000;
      const next = segs[i + 1];
      const e = next ? base + (next.tOffsetMs || 0) / 1000 : evEnd;
      for (const piece of decodeEntities(seg.utf8).trim().split(/\s+/)) {
        if (!piece || /^\[.*\]$/.test(piece)) continue; // skip [Music] etc.
        words.push({ w: piece, s, e: Math.max(e, s + 0.05) });
      }
    });
  }
  return fixEnds(dedupe(words));
}

function parseTimestamp(ts) {
  const m = ts.trim().replace(',', '.').match(/(?:(\d+):)?(\d+):(\d+(?:\.\d+)?)/);
  if (!m) return NaN;
  return (Number(m[1] || 0) * 3600) + Number(m[2]) * 60 + Number(m[3]);
}

// WebVTT or SRT
export function parseCues(text) {
  const blocks = text.replace(/\r/g, '').split(/\n\n+/);
  const cues = [];
  for (const block of blocks) {
    const lines = block.split('\n');
    const idx = lines.findIndex((l) => l.includes('-->'));
    if (idx < 0) continue;
    const [a, b] = lines[idx].split('-->');
    const s = parseTimestamp(a);
    const e = parseTimestamp(b.split(/\s+/).filter(Boolean)[0] || '');
    const body = decodeEntities(
      lines
        .slice(idx + 1)
        .join(' ')
        .replace(/<[^>]+>/g, '')
    ).trim();
    if (!body || Number.isNaN(s)) continue;
    cues.push({ s, e: Number.isNaN(e) ? s + 2 : e, text: body });
  }
  // YouTube auto VTT repeats previous line in each cue; drop exact-prefix repeats.
  const words = [];
  let prevText = '';
  for (const cue of cues) {
    let text = cue.text;
    if (prevText && text.startsWith(prevText)) text = text.slice(prevText.length).trim();
    prevText = cue.text;
    const toks = text.split(/\s+/).filter((t) => t && !/^\[.*\]$/.test(t));
    const dur = Math.max(0.1, cue.e - cue.s);
    toks.forEach((w, i) => {
      words.push({ w, s: cue.s + (dur * i) / toks.length, e: cue.s + (dur * (i + 1)) / toks.length });
    });
  }
  return fixEnds(words);
}

export function parseTranscript(text, ext) {
  if (ext === 'json3' || text.trimStart().startsWith('{')) return parseJson3(text);
  return parseCues(text);
}

function dedupe(words) {
  // json3 occasionally repeats a word at an event boundary with the same time.
  const out = [];
  for (const w of words) {
    const p = out[out.length - 1];
    if (p && p.w === w.w && Math.abs(p.s - w.s) < 0.01) continue;
    out.push(w);
  }
  return out;
}

function fixEnds(words) {
  words.sort((a, b) => a.s - b.s);
  for (let i = 0; i < words.length - 1; i++) {
    if (words[i].e > words[i + 1].s) words[i].e = words[i + 1].s;
    if (words[i].e - words[i].s > 3) words[i].e = words[i].s + 1; // pauses
  }
  return words;
}

export const fmtTime = (sec) => {
  sec = Math.max(0, Math.floor(sec));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const mm = String(m).padStart(h ? 2 : 1, '0');
  return (h ? `${h}:` : '') + `${mm}:${String(s).padStart(2, '0')}`;
};

// Group words into readable lines (~ sentence / pause / 22 words) for the LLM prompt.
export function toLines(words) {
  const lines = [];
  let cur = [];
  const flush = () => {
    if (cur.length) lines.push({ s: cur[0].s, e: cur[cur.length - 1].e, text: cur.map((w) => w.w).join(' ') });
    cur = [];
  };
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const prev = words[i - 1];
    if (cur.length && prev && w.s - prev.e > 1.2) flush();
    cur.push(w);
    if ((/[.!?]["')\]]?$/.test(w.w) && cur.length >= 6) || cur.length >= 24) flush();
  }
  flush();
  return lines;
}

// Agent/LLM-facing transcript: paragraphs of ~20 s with one timestamp each. Far fewer timestamp
// tokens than one per caption line; quote verification searches ±150 s, so this is precise enough.
export function toParagraphs(words, secs = 20) {
  const out = [];
  let cur = null;
  for (const l of toLines(words)) {
    if (cur && l.s - cur.s < secs) { cur.text += ' ' + l.text; cur.e = l.e; }
    else { if (cur) out.push(cur); cur = { ...l }; }
  }
  if (cur) out.push(cur);
  return out;
}
