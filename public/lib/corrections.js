// Fixing misheard words ("tree code" -> "T3 Code"). Shared by the browser editor and the CLI.
// A correction is a spelling fix of what was said, so quotes stay "verbatim" after it.
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function correctionRegex(from) {
  return new RegExp(`(?<![\\p{L}\\p{N}])${esc(from.trim()).replace(/\s+/g, '\\s+')}(?![\\p{L}\\p{N}])`, 'giu');
}

export function applyCorrections(text, corrections = []) {
  if (!text) return text;
  for (const { from, to } of corrections) if (from?.trim()) text = text.replace(correctionRegex(from), to);
  return text;
}

// Applies one correction to every slide, caption and title in the project. Returns how many places changed.
export function correctProject(project, from, to) {
  const c1 = [{ from, to }];
  let n = 0;
  const fix = (obj, key) => {
    if (typeof obj[key] !== 'string') return;
    const next = applyCorrections(obj[key], c1);
    if (next !== obj[key]) { obj[key] = next; n++; }
  };
  for (const c of project.carousels || []) {
    for (const s of c.slides) {
      fix(s, 'text');
      if (s.original) {
        const next = applyCorrections(s.original, c1);
        if (next !== s.original) {
          s.raw ??= s.original; // what the transcript said, kept for provenance
          s.original = next;
          s.corrected = true;
        }
      }
      fix(s, 'subtitle');
    }
    fix(c, 'caption');
    fix(c, 'title');
  }
  project.corrections = [...(project.corrections || []).filter((x) => x.from.toLowerCase() !== from.toLowerCase()), { from, to }];
  return n;
}
