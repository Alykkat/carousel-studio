// Verifies that a proposed quote is word for word from the transcript.
// Uses local alignment (Smith-Waterman) between quote tokens and transcript words near the
// claimed timestamp. The returned text only contains words that occur in the transcript, in
// order. A quote is verified only if it is one continuous passage: the only words it may
// leave out are vocal fillers ("um", "uh"). Anything else left out is shown as "…" and makes
// the quote unverified, because cutting a single word ("not") can flip the meaning.

export const norm = (w) =>
  w
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/(\d)[.,](?=\d)/g, '$1p') // keep 1.5 apart from 15 and 1,000 apart from 1000
    .replace(/[^a-z0-9']/g, '')
    .replace(/'/g, '');

// Vocal fillers a clean quote may leave out. Only sounds, never words: "you know" or "like"
// can carry meaning ("I said you know the answer").
const FILLERS = new Set(['um', 'uh', 'umm', 'uhm', 'uhh', 'erm', 'er', 'ah', 'hmm', 'mm', 'mhm']);
const onlyFiller = (ws) => ws.map(norm).every((w) => !w || FILLERS.has(w));

// Integer scores (exact tie comparisons). Skipping transcript words is cheap so that a quote
// with a cut still aligns (and the cut can be reported); verification then rejects it.
const MATCH = 15;
const MISMATCH = -10;
const GAP_Q = -10; // quote word not in transcript (inserted by model)
const GAP_T = -2; // transcript word skipped

function align(q, t) {
  const n = q.length;
  const m = t.length;
  const H = new Int32Array((n + 1) * (m + 1));
  const P = new Uint8Array((n + 1) * (m + 1)); // 1 diag, 2 up(skip q), 3 left(skip t)
  let best = 0;
  let bi = 0;
  let bj = 0;
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const k = i * (m + 1) + j;
      const d = H[(i - 1) * (m + 1) + (j - 1)] + (q[i - 1] === t[j - 1] ? MATCH : MISMATCH);
      const u = H[(i - 1) * (m + 1) + j] + GAP_Q;
      const l = H[i * (m + 1) + (j - 1)] + GAP_T;
      let v = 0;
      let p = 0;
      if (d > v) { v = d; p = 1; }
      if (u > v) { v = u; p = 2; }
      if (l > v) { v = l; p = 3; }
      H[k] = v;
      P[k] = p;
      if (v > best) { best = v; bi = i; bj = j; }
    }
  }
  const pairs = []; // [qi, tj] for matches
  let i = bi;
  let j = bj;
  while (i > 0 && j > 0) {
    const k = i * (m + 1) + j;
    const p = P[k];
    if (p === 0) break;
    if (p === 1) {
      if (q[i - 1] === t[j - 1]) pairs.push([i - 1, j - 1]);
      i--; j--;
    } else if (p === 2) i--;
    else j--;
  }
  pairs.reverse();
  // Where a quote word could match either side of a skipped stretch, attach it to the
  // following word, so the "…" lands where words were actually dropped.
  for (let k = pairs.length - 2; k >= 0; k--) {
    const [qi, tj] = pairs[k];
    const [nqi, ntj] = pairs[k + 1];
    if (nqi === qi + 1 && ntj - 1 > tj && t[ntj - 1] === q[qi]) pairs[k] = [qi, ntj - 1];
  }
  return { score: best, pairs };
}

/**
 * @param {string} quote   text proposed by the model
 * @param {number} approx  seconds the model claimed (may be wrong)
 * @param {{w:string,s:number,e:number}[]} words transcript
 */
export function verifyQuote(quote, approx, words, { window = 150 } = {}) {
  const qTokRaw = quote.replace(/[…]|\.\.\./g, ' ').split(/\s+/).filter(Boolean);
  const qRaw = qTokRaw.filter((w) => norm(w));
  const q = qRaw.map(norm);
  if (!q.length) return null;

  const tryRange = (lo, hi) => {
    const sub = words.slice(lo, hi);
    const r = align(q, sub.map((w) => norm(w.w)));
    return { ...r, offset: lo };
  };

  let lo = 0;
  let hi = words.length;
  if (Number.isFinite(approx)) {
    lo = lowerBound(words, approx - window);
    hi = lowerBound(words, approx + window);
  }
  let r = tryRange(lo, hi);
  const goodEnough = (res) => res.pairs.length / q.length >= 0.85;
  if (!goodEnough(r) && (lo > 0 || hi < words.length)) {
    // Timestamp was off; search the whole transcript in overlapping chunks.
    const CH = 1500;
    for (let start = 0; start < words.length; start += CH - 200) {
      const cand = tryRange(start, Math.min(words.length, start + CH));
      if (cand.score > r.score) r = cand;
    }
  }
  if (!r.pairs.length) return null;

  // Rebuild the quote: matched words keep the model's casing/punctuation (it often
  // cleans up auto-captions), but only words that exist in the transcript survive.
  const out = [];
  const skipped = [];
  let prevT = null;
  for (const [qi, tj] of r.pairs) {
    if (prevT !== null && tj - prevT > 1) {
      const gap = words.slice(r.offset + prevT + 1, r.offset + tj).map((w) => w.w);
      if (!onlyFiller(gap)) {
        out.push('…');
        skipped.push(...gap);
      }
    }
    out.push(qRaw[qi]);
    prevT = tj;
  }
  let text = out.join(' ').replace(/\s+…\s+/g, ' … ');
  text = tidy(text);

  const first = words[r.offset + r.pairs[0][1]];
  const last = words[r.offset + r.pairs[r.pairs.length - 1][1]];
  const coverage = r.pairs.length / q.length; // share of model's words found verbatim
  // Guard against stitching a quote together from words scattered across a long stretch.
  const span = r.pairs[r.pairs.length - 1][1] - r.pairs[0][1] + 1;
  const compact = span <= Math.max(q.length * 2.5, q.length + 25);
  return {
    text,
    start: first.s,
    end: last.e,
    coverage: Math.round(coverage * 100) / 100,
    skipped,
    verified: coverage >= 0.9 && compact && !skipped.length,
  };
}

function tidy(text) {
  text = text.trim();
  // strip dangling punctuation at the start, capitalise first letter
  text = text.replace(/^[,;:\-–—\s]+/, '');
  if (text && /[a-z]/.test(text[0])) text = text[0].toUpperCase() + text.slice(1);
  if (text && !/[.!?…"”')]$/.test(text)) text = text.replace(/[,;:\-–—]+$/, '') + '.';
  return text;
}

function lowerBound(words, t) {
  let a = 0;
  let b = words.length;
  while (a < b) {
    const mid = (a + b) >> 1;
    if (words[mid].s < t) a = mid + 1;
    else b = mid;
  }
  return a;
}
