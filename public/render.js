// Slide renderer: draws one 1080x1350 carousel slide onto a canvas.
export const W = 1080;
export const H = 1350;

export const FONTS = [
  'Plus Jakarta Sans', 'Figtree', 'Outfit', 'Inter', 'Archivo Black', 'Space Grotesk', 'Bricolage Grotesque', 'Manrope', 'Montserrat',
  'Poppins', 'Oswald', 'Bebas Neue', 'Playfair Display', 'DM Serif Display', 'Instrument Serif', 'Lora',
  'Anton', 'Caveat', 'Permanent Marker', 'JetBrains Mono',
];

// Text treatment keys (headingFont, bodyFont, bodyWeight, textScale, hlStyle, quoteCase, outline,
// shadow, letterSpacing, …) are optional and can live on a look, on carousel.style (whole carousel)
// or on slide.style (one slide); later ones win. Unset = the layout's own default.

export function applyCase(text, mode) {
  if (mode === 'upper') return text.toUpperCase();
  if (mode === 'lower') return text.toLowerCase();
  if (mode === 'title') return text.replace(/(^|[\s*"“(])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());
  return text;
}
const hookCaseOf = (look) => look.hookCase || (look.uppercaseHook ? 'upper' : 'none');

function hookFont(look, weight) {
  return { family: look.headingFont, weight: look.hookWeight || weight, style: look.hookItalic ? 'italic' : '', ls: look.letterSpacing || 0, lh: look.lineHeight || 1 };
}
function quoteFont(look) {
  return { family: look.bodyFont, weight: look.bodyWeight, style: look.quoteItalic ? 'italic' : '', ls: look.letterSpacing || 0, lh: look.lineHeight || 1 };
}
// drawLines options with the look's treatment layered over the layout's defaults
function deco(look, isHook, base) {
  return {
    ...base,
    color: (isHook ? look.hookColor : look.quoteColor) || base.color,
    hlColor: look.hlColor || base.hlColor,
    hlStyle: look.hlStyle && look.hlStyle !== 'auto' ? look.hlStyle : base.hlStyle || 'color',
    align: look.align || 'left',
    boxW: W - 2 * M,
    shadow: look.shadow ?? (base.shadow ? 0.55 : 0),
    outline: look.outline || 0,
    outlineColor: look.outlineColor || '#000000',
  };
}
const fontStr = (font, size) => `${font.style || ''} ${font.weight} ${size}px "${font.family}"`.trim();
const HAS_LS = typeof CanvasRenderingContext2D !== 'undefined' && 'letterSpacing' in CanvasRenderingContext2D.prototype;
function setFont(ctx, font, size) {
  ctx.font = fontStr(font, size);
  if (HAS_LS) ctx.letterSpacing = `${(font.ls || 0) * size}px`;
}

export const LAYOUTS = {
  stacked: 'Stacked – two video frames, subtitle caption on the seam (native podcast look)',
  overlay: 'Cinematic – full-bleed frame, text over a gradient',
  split: 'Editorial – frame on top, text panel below',
  card: 'Bold – colored page, framed photo, big type',
  post: 'Post – social-post card with avatar',
};

export const DEFAULT_LOOK = {
  id: 'default',
  name: 'Cinematic',
  layout: 'overlay',
  headingFont: 'Archivo Black',
  bodyFont: 'Inter',
  bodyWeight: 700,
  bg: '#0b0b0f',
  text: '#ffffff',
  accent: '#ffd43b',
  handle: '',
  name_label: '',
  logo: '',
  showCounter: true,
  showSpeaker: true,
  showQuoteMark: true,
  uppercaseHook: true,
  textScale: 1,
  imageFilter: 'none', // none | bw | warm | dim
  swipeCta: 'Swipe',
};

export const STACKED_LOOK = {
  ...DEFAULT_LOOK, id: 'stacked', name: 'Stacked', layout: 'stacked',
  headingFont: 'Poppins', bodyFont: 'Poppins', bodyWeight: 700, hookWeight: 700,
  text: '#ffffff', accent: '#ffe41a', bg: '#000000', align: 'center',
  showCounter: false, showQuoteMark: false, uppercaseHook: false, swipeCta: '',
  tagStyle: 'pill', band: 0.8, presetVersion: 2,
};
export const PRESET_LOOKS = [
  { ...STACKED_LOOK },
  { ...STACKED_LOOK, id: 'stacked-yellow', name: 'Stacked · yellow', text: '#ffe41a', accent: '#ffffff', tagStyle: 'bar', bodyFont: 'Inter', headingFont: 'Inter' },
  { ...DEFAULT_LOOK },
  { ...DEFAULT_LOOK, id: 'editorial', name: 'Editorial', layout: 'split', headingFont: 'DM Serif Display', bodyFont: 'Lora', bodyWeight: 500, bg: '#f4efe6', text: '#1d1b18', accent: '#c2410c', uppercaseHook: false },
  { ...DEFAULT_LOOK, id: 'bold', name: 'Bold', layout: 'card', headingFont: 'Anton', bodyFont: 'Space Grotesk', bodyWeight: 700, bg: '#ff5a1f', text: '#111111', accent: '#ffffff', imageFilter: 'none' },
  { ...DEFAULT_LOOK, id: 'post', name: 'Post', layout: 'post', headingFont: 'Inter', bodyFont: 'Inter', bodyWeight: 500, bg: '#000000', text: '#e7e9ea', accent: '#1d9bf0', uppercaseHook: false, showQuoteMark: false },
  { ...STACKED_LOOK, id: 'after-hours', name: 'After Hours', headingFont: 'Oswald', bodyFont: 'Manrope', accent: '#5effcd', imageFilter: 'bw', band: 0.95, uppercaseHook: true },
  { ...DEFAULT_LOOK, id: 'sunset', name: 'Sunset', headingFont: 'Bebas Neue', bodyFont: 'Outfit', imageFilter: 'warm', accent: '#ffb493', shadow: 0.7, align: 'center' },
  { ...DEFAULT_LOOK, id: 'folio', name: 'Folio', layout: 'split', headingFont: 'Playfair Display', bodyFont: 'Lora', bodyWeight: 500, bg: '#142f29', text: '#fff9ea', accent: '#efc675', uppercaseHook: false },
  { ...DEFAULT_LOOK, id: 'electric', name: 'Electric', layout: 'card', headingFont: 'Archivo Black', bodyFont: 'Space Grotesk', bg: '#3024b5', accent: '#e3ff62', hlStyle: 'color', swipeCta: '', imageFilter: 'bw', align: 'center' },
  { ...DEFAULT_LOOK, id: 'dispatch', name: 'Dispatch', layout: 'post', headingFont: 'Space Grotesk', bodyFont: 'JetBrains Mono', bodyWeight: 400, bg: '#f2f5ff', text: '#15203a', accent: '#254dc2', uppercaseHook: false, showQuoteMark: false },
];

// Remember migration on every look so deleted presets stay deleted.
export function starterLooks(saved = []) {
  if (saved.length && saved.every(l => l.libraryVersion >= 2)) return saved;
  const base = saved.find(l => l.default) || saved[0] || {};
  const additions = saved.length ? PRESET_LOOKS.slice(6).filter(l => !saved.some(x => x.id === l.id)) : PRESET_LOOKS;
  return [...saved, ...additions.map((l, i) => ({
    ...l, default: !saved.length && !i, handle: base.handle || '', logo: base.logo || '', showHandle: base.showHandle,
  }))].map(l => ({ ...l, libraryVersion: 2 }));
}


// Bottom panel of the Stacked layout: its own pick, else the candidate furthest in time from the top one.
export function secondFrame(slide) {
  if (slide.frame2) return slide.frame2;
  const c = (slide.candidates || []).filter((x) => x.frame !== slide.frame);
  if (!c.length) return slide.frame;
  const t = slide.frameTime ?? slide.time;
  return c.reduce((best, x) => (Math.abs(x.time - t) > Math.abs(best.time - t) ? x : best)).frame;
}

// ---------- image cache (decoded 4K frames are ~33 MB each: keep the 24 most recently used) ----------
const imgCache = new Map();
const IMG_CACHE_MAX = 24;
export function loadImage(src) {
  if (!src) return Promise.resolve(null);
  let p = imgCache.get(src);
  if (p) imgCache.delete(src); // re-insert below as most recent
  else {
    p = new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    });
    if (imgCache.size >= IMG_CACHE_MAX) imgCache.delete(imgCache.keys().next().value);
  }
  imgCache.set(src, p);
  return p;
}

const fontsReady = new Map();
export function ensureFonts(look) {
  const key = `${look.headingFont}|${look.bodyFont}|${look.bodyWeight}|${look.hookWeight}|${look.quoteItalic}|${look.hookItalic}`;
  if (!fontsReady.has(key)) {
    fontsReady.set(
      key,
      Promise.all([
        document.fonts.load(`400 64px "${look.headingFont}"`),
        document.fonts.load(`700 64px "${look.headingFont}"`),
        document.fonts.load(`${look.bodyWeight} 48px "${look.bodyFont}"`),
        document.fonts.load(`400 48px "${look.bodyFont}"`),
        document.fonts.load(`600 48px "${look.bodyFont}"`),
        document.fonts.load(`italic 400 48px "${look.bodyFont}"`),
        document.fonts.load(`700 35px "${look.tagFont || 'Inter'}"`),
        document.fonts.load(`italic ${look.bodyWeight} 48px "${look.bodyFont}"`),
        document.fonts.load(`${look.hookItalic ? 'italic ' : ''}${look.hookWeight || 700} 64px "${look.headingFont}"`),
      ]).catch(() => {})
    );
  }
  return fontsReady.get(key);
}

// ---------- drawing helpers ----------
function drawCover(ctx, img, x, y, w, h, crop = {}, filter = 'none', anchorY = 0.45) {
  if (!img) {
    ctx.fillStyle = '#222';
    ctx.fillRect(x, y, w, h);
    return;
  }
  const zoom = Math.max(1, crop.zoom || 1);
  const scale = Math.max(w / img.width, h / img.height) * zoom;
  const sw = w / scale;
  const sh = h / scale;
  const fx = (crop.x ?? 0.5) * img.width;
  const fy = (crop.y ?? 0.4) * img.height;
  const sx = Math.min(Math.max(0, fx - sw / 2), img.width - sw);
  const sy = Math.min(Math.max(0, fy - sh * anchorY), img.height - sh);
  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();
  ctx.filter =
    filter === 'bw' ? 'grayscale(1) contrast(1.1)' :
    filter === 'warm' ? 'sepia(0.25) saturate(1.2)' :
    filter === 'dim' ? 'brightness(0.75)' : 'none';
  // 4K frames are shrunk ~3.5x into a slide; the default (low) smoothing loses detail doing that
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h);
  ctx.restore();
}

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

// Text with *highlight* support. Returns tokens [{text, hl}]
function tokenize(text) {
  const toks = [];
  let hl = false;
  for (const part of text.split(/(\*)/)) {
    if (part === '*') { hl = !hl; continue; }
    for (const w of part.split(/(\s+)/)) if (w.trim()) toks.push({ text: w, hl });
  }
  return toks;
}

function layoutText(ctx, text, font, size, maxW) {
  setFont(ctx, font, size);
  const space = ctx.measureText(' ').width;
  const lines = [];
  let line = [];
  let lw = 0;
  for (const t of tokenize(text)) {
    const w = ctx.measureText(t.text).width;
    if (line.length && lw + space + w > maxW) {
      lines.push({ toks: line, width: lw });
      line = [];
      lw = 0;
    }
    line.push({ ...t, w });
    lw += (line.length > 1 ? space : 0) + w;
  }
  if (line.length) lines.push({ toks: line, width: lw });
  if (HAS_LS) ctx.letterSpacing = '0px';
  return { lines, space };
}

// Largest font size (stepping down) whose wrapped text fits the box.
function fitText(ctx, text, font, box, { max = 96, min = 30, lh = 1.22 } = {}) {
  lh *= font.lh || 1;
  for (let size = max; size >= min; size -= 2) {
    const r = layoutText(ctx, text, font, size, box.w);
    const tooWide = r.lines.some((l) => l.width > box.w + 1);
    if (!tooWide && r.lines.length * size * lh <= box.h) return { ...r, size, lh };
  }
  const r = layoutText(ctx, text, font, min, box.w);
  return { ...r, size: min, lh };
}

function drawLines(ctx, fit, font, x, y, { color, hlColor, align = 'left', boxW, hlStyle = 'color', shadow = 0, shadowSoft = false, outline = 0, outlineColor = '#000' }) {
  ctx.save();
  setFont(ctx, font, fit.size);
  ctx.textBaseline = 'top';
  if (shadow === true) shadow = 0.55;
  const lineH = fit.size * fit.lh;
  fit.lines.forEach((line, i) => {
    let cx = align === 'center' ? x + (boxW - line.width) / 2 : x;
    const cy = y + i * lineH;
    for (const t of line.toks) {
      if (t.hl && hlStyle === 'marker') {
        ctx.fillStyle = hlColor;
        ctx.fillRect(cx - 6, cy + fit.size * 0.08, t.w + 12, fit.size * 1.06);
      }
      ctx.save();
      if (shadow) {
        ctx.shadowColor = `rgba(0,0,0,${Math.min(1, shadow)})`;
        ctx.shadowBlur = shadowSoft ? 5 : 8 + 22 * shadow;
        ctx.shadowOffsetY = shadowSoft ? 2 : 2 + 3 * shadow;
      }
      if (outline) {
        ctx.lineJoin = 'round';
        ctx.lineWidth = outline * 2 * (fit.size / 60);
        ctx.strokeStyle = outlineColor;
        ctx.strokeText(t.text, cx, cy);
        ctx.shadowColor = 'transparent';
      }
      ctx.fillStyle = t.hl && hlStyle === 'color' ? hlColor : color;
      ctx.fillText(t.text, cx, cy);
      ctx.restore();
      if (t.hl && hlStyle === 'underline') {
        ctx.fillStyle = hlColor;
        ctx.fillRect(cx, cy + fit.size * 1.04, t.w, Math.max(4, fit.size * 0.09));
      }
      cx += t.w + fit.space;
    }
  });
  ctx.restore();
  return fit.lines.length * lineH;
}

function hexToRgb(hex) {
  const m = hex.replace('#', '').match(/^([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})/i);
  return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : [0, 0, 0];
}
const rgba = (hex, a) => `rgba(${hexToRgb(hex).join(',')},${a})`;

function drawCounter(ctx, look, index, total, x, y, color) {
  if (!look.showCounter || total < 2) return;
  ctx.font = `600 30px "${look.bodyFont}"`;
  ctx.textBaseline = 'top';
  const label = `${index + 1}/${total}`;
  const w = ctx.measureText(label).width + 36;
  ctx.fillStyle = rgba('#000000', 0.45);
  roundRect(ctx, x - w, y, w, 52, 26);
  ctx.fill();
  ctx.fillStyle = color || '#fff';
  ctx.fillText(label, x - w + 18, y + 10);
}

function drawBrand(ctx, look, logo, x, y, color, maxW = 600) {
  let cx = x;
  if (logo) {
    const h = 64;
    const w = (logo.width / logo.height) * h;
    ctx.save();
    if (Math.abs(w - h) < 2) {
      ctx.beginPath();
      ctx.arc(cx + h / 2, y + h / 2, h / 2, 0, Math.PI * 2);
      ctx.clip();
    }
    ctx.drawImage(logo, cx, y, w, h);
    ctx.restore();
    cx += w + 18;
  }
  if (look.handle) {
    ctx.font = `600 32px "${look.bodyFont}"`;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(look.handle, cx, y + 33, maxW);
  }
}

function drawQuoteMark(ctx, look, x, y, size, color) {
  if (!look.showQuoteMark) return 0;
  ctx.font = `700 ${size}px "${look.headingFont}"`;
  ctx.textBaseline = 'top';
  ctx.fillStyle = color;
  if (look.align === 'center') x = W / 2 - size * 0.25;
  ctx.fillText('“', x - size * 0.04, y - size * 0.12);
  return size * 0.62;
}

function speakerLabel(look, carousel) {
  return look.showSpeaker ? (carousel.speaker || '').trim() : '';
}

function drawSwipe(ctx, look, x, y, color, bg) {
  if (!look.swipeCta) return;
  ctx.font = `700 30px "${look.bodyFont}"`;
  ctx.textBaseline = 'middle';
  const label = `${look.swipeCta}  →`;
  const w = ctx.measureText(label).width + 56;
  ctx.fillStyle = bg;
  roundRect(ctx, x - w, y, w, 64, 32);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.fillText(label, x - w + 28, y + 33);
}

// ---------- layouts ----------
const M = 80; // margin

function overlay(ctx, { slide, carousel, look, img, logo, index, total }) {
  const isHook = slide.kind === 'hook';
  drawCover(ctx, img, 0, 0, W, H, slide.crop, look.imageFilter, 0.3);
  const g = ctx.createLinearGradient(0, H * (isHook ? 0.35 : 0.3), 0, H);
  g.addColorStop(0, 'rgba(0,0,0,0)');
  g.addColorStop(0.45, rgba(look.bg, 0.78));
  g.addColorStop(1, rgba(look.bg, 0.96));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  const top = ctx.createLinearGradient(0, 0, 0, 220);
  top.addColorStop(0, 'rgba(0,0,0,0.45)');
  top.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = top;
  ctx.fillRect(0, 0, W, 220);
  drawBrand(ctx, look, logo, M - 20, 56, '#fff');
  drawCounter(ctx, look, index, total, W - M + 20, 62, '#fff');

  const scale = look.textScale || 1;
  const hs = scale * (look.hookScale || 1);
  if (isHook) {
    const text = applyCase(slide.text, hookCaseOf(look));
    const font = hookFont(look, 700);
    const bottom = H - 150;
    const sub = slide.subtitle?.trim();
    const subH = sub ? 70 : 0;
    const fit = fitText(ctx, text, font, { w: W - 2 * M, h: 520 }, { max: 120 * hs, min: 56, lh: 1.05 });
    const th = fit.lines.length * fit.size * fit.lh;
    let y = bottom - th - subH;
    drawLines(ctx, fit, font, M, y, deco(look, isHook, { color: look.text, hlColor: look.accent, shadow: true }));
    if (sub) {
      ctx.font = `600 40px "${look.bodyFont}"`;
      ctx.fillStyle = look.accent;
      ctx.textBaseline = 'top';
      ctx.fillText(sub, M, bottom - 46, W - 2 * M);
    }
    drawSwipe(ctx, look, W - M, H - 110, look.bg, look.accent);
    const sp = speakerLabel(look, carousel);
    if (sp) {
      ctx.font = `600 30px "${look.bodyFont}"`;
      ctx.fillStyle = rgba(look.text, 0.8);
      ctx.textBaseline = 'middle';
      ctx.fillText(sp, M, H - 77);
    }
    return;
  }
  const font = quoteFont(look);
    const qtext = applyCase(slide.text, look.quoteCase);
  const sp = speakerLabel(look, carousel);
  const boxBottom = H - (sp ? 150 : 100);
  const fit = fitText(ctx, qtext, font, { w: W - 2 * M, h: 560 }, { max: 72 * scale, min: 34, lh: 1.25 });
  const th = fit.lines.length * fit.size * fit.lh;
  let y = boxBottom - th;
  const qm = look.showQuoteMark ? 150 : 0;
  if (qm) drawQuoteMark(ctx, look, M, y - qm * 0.75, qm, look.accent);
  drawLines(ctx, fit, font, M, y, deco(look, isHook, { color: look.text, hlColor: look.accent, shadow: true }));
  if (sp) {
    ctx.fillStyle = look.accent;
    ctx.fillRect(M, H - 108, 40, 4);
    ctx.font = `600 32px "${look.bodyFont}"`;
    ctx.fillStyle = rgba(look.text, 0.85);
    ctx.textBaseline = 'middle';
    ctx.fillText(sp, M + 56, H - 106);
  }
}

function split(ctx, { slide, carousel, look, img, logo, index, total }) {
  const isHook = slide.kind === 'hook';
  const imgH = isHook ? 820 : 700;
  ctx.fillStyle = look.bg;
  ctx.fillRect(0, 0, W, H);
  drawCover(ctx, img, 0, 0, W, imgH, slide.crop, look.imageFilter);
  drawCounter(ctx, look, index, total, W - 40, 40, '#fff');
  // accent rule
  ctx.fillStyle = look.accent;
  ctx.fillRect(0, imgH, W, 10);
  const scale = look.textScale || 1;
  const hs = scale * (look.hookScale || 1);
  const panelTop = imgH + 10;
  const footer = 120;
  const sp = speakerLabel(look, carousel);
  if (isHook) {
    const text = applyCase(slide.text, hookCaseOf(look));
    const font = hookFont(look, 400);
    const sub = slide.subtitle?.trim();
    const fit = fitText(ctx, text, font, { w: W - 2 * M, h: H - panelTop - footer - (sub ? 70 : 0) - 70 }, { max: 104 * hs, min: 48, lh: 1.08 });
    let y = panelTop + 56;
    y += drawLines(ctx, fit, font, M, y, deco(look, isHook, { color: look.text, hlColor: look.accent }));
    if (sub) {
      ctx.font = `italic 400 40px "${look.bodyFont}"`;
      ctx.fillStyle = look.accent;
      ctx.textBaseline = 'top';
      ctx.fillText(sub, M, y + 18, W - 2 * M);
    }
  } else {
    const font = quoteFont(look);
    const qtext = applyCase(slide.text, look.quoteCase);
    const qm = look.showQuoteMark ? 120 : 0;
    const area = { w: W - 2 * M, h: H - panelTop - footer - 60 - qm * 0.45 };
    const fit = fitText(ctx, qtext, font, area, { max: 64 * scale, min: 30, lh: 1.32 });
    let y = panelTop + 50;
    if (qm) {
      drawQuoteMark(ctx, look, M, y, qm, look.accent);
      y += qm * 0.45;
    }
    drawLines(ctx, fit, font, M, y, deco(look, isHook, { color: look.text, hlColor: look.accent, hlStyle: 'color' }));
  }
  // footer
  ctx.strokeStyle = rgba(look.text, 0.15);
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(M, H - footer + 10);
  ctx.lineTo(W - M, H - footer + 10);
  ctx.stroke();
  if (sp) {
    ctx.font = `600 30px "${look.bodyFont}"`;
    ctx.fillStyle = rgba(look.text, 0.75);
    ctx.textBaseline = 'middle';
    ctx.fillText(`— ${sp}`, M, H - footer / 2 + 6, 560);
  }
  if (logo || look.handle) {
    ctx.save();
    ctx.font = `600 30px "${look.bodyFont}"`;
    const hw = look.handle ? ctx.measureText(look.handle).width : 0;
    const lw = logo ? (logo.width / logo.height) * 64 + (look.handle ? 18 : 0) : 0;
    drawBrand(ctx, { ...look }, logo, W - M - hw - lw, H - footer / 2 - 26, rgba(look.text, 0.75), 400);
    ctx.restore();
  }
  if (isHook) drawSwipe(ctx, look, W - M, imgH - 100, look.bg, look.accent);
}

function card(ctx, { slide, carousel, look, img, logo, index, total }) {
  const isHook = slide.kind === 'hook';
  ctx.fillStyle = look.bg;
  ctx.fillRect(0, 0, W, H);
  const scale = look.textScale || 1;
  const hs = scale * (look.hookScale || 1);
  drawBrand(ctx, look, logo, M, 56, look.text);
  if (look.showCounter && total > 1) {
    ctx.font = `700 32px "${look.bodyFont}"`;
    ctx.fillStyle = look.text;
    ctx.textBaseline = 'middle';
    const label = `${String(index + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')}`;
    ctx.fillText(label, W - M - ctx.measureText(label).width, 88);
  }
  const photo = { x: M, y: 160, w: W - 2 * M, h: isHook ? 560 : 470 };
  ctx.save();
  roundRect(ctx, photo.x, photo.y, photo.w, photo.h, 36);
  ctx.clip();
  drawCover(ctx, img, photo.x, photo.y, photo.w, photo.h, slide.crop, look.imageFilter);
  ctx.restore();
  ctx.lineWidth = 6;
  ctx.strokeStyle = look.text;
  roundRect(ctx, photo.x, photo.y, photo.w, photo.h, 36);
  ctx.stroke();
  const textTop = photo.y + photo.h + 60;
  const sp = speakerLabel(look, carousel);
  const bottom = H - (sp ? 130 : 80);
  if (isHook) {
    const text = applyCase(slide.text, hookCaseOf(look));
    const font = hookFont(look, 400);
    const sub = slide.subtitle?.trim();
    const fit = fitText(ctx, text, font, { w: W - 2 * M, h: bottom - textTop - (sub ? 70 : 0) }, { max: 130 * hs, min: 56, lh: 1.0 });
    const y = textTop;
    const h = drawLines(ctx, fit, font, M, y, deco(look, isHook, { color: look.text, hlColor: look.accent, hlStyle: 'marker' }));
    if (sub) {
      ctx.font = `700 40px "${look.bodyFont}"`;
      ctx.fillStyle = look.text;
      ctx.textBaseline = 'top';
      ctx.fillText(sub, M, y + h + 16, W - 2 * M);
    }
    drawSwipe(ctx, look, W - M, H - 120, look.bg, look.text);
  } else {
    const font = quoteFont(look);
    const qtext = applyCase(slide.text, look.quoteCase);
    const fit = fitText(ctx, qtext, font, { w: W - 2 * M, h: bottom - textTop }, { max: 70 * scale, min: 32, lh: 1.22 });
    drawLines(ctx, fit, font, M, textTop, deco(look, isHook, { color: look.text, hlColor: look.accent, hlStyle: 'marker' }));
  }
  if (sp) {
    ctx.font = `700 32px "${look.bodyFont}"`;
    ctx.fillStyle = look.text;
    ctx.textBaseline = 'middle';
    ctx.fillText(`— ${sp}`, M, H - 82, 700);
  }
}

function post(ctx, { slide, carousel, look, img, logo, index, total }) {
  const isHook = slide.kind === 'hook';
  ctx.fillStyle = look.bg;
  ctx.fillRect(0, 0, W, H);
  const scale = look.textScale || 1;
  const hs = scale * (look.hookScale || 1);
  const x = M;
  let y = 110;
  // avatar: logo, else face crop of frame
  const av = 110;
  ctx.save();
  ctx.beginPath();
  ctx.arc(x + av / 2, y + av / 2, av / 2, 0, Math.PI * 2);
  ctx.clip();
  if (logo) ctx.drawImage(logo, x, y, av, av);
  else drawCover(ctx, img, x, y, av, av, { ...(slide.crop || {}), zoom: Math.max(2, (slide.crop?.zoom || 1) * 1.6) });
  ctx.restore();
  const name = (look.name_label || carousel.speaker || 'Speaker').trim();
  ctx.textBaseline = 'top';
  ctx.font = `700 40px "${look.bodyFont}"`;
  ctx.fillStyle = look.text;
  ctx.fillText(name, x + av + 28, y + 14, 600);
  ctx.font = `400 34px "${look.bodyFont}"`;
  ctx.fillStyle = rgba(look.text, 0.55);
  ctx.fillText(look.handle || '', x + av + 28, y + 64, 600);
  if (look.showCounter && total > 1) {
    const label = `${index + 1}/${total}`;
    ctx.fillText(label, W - M - ctx.measureText(label).width, y + 36);
  }
  y += av + 50;
  const imgH = isHook ? 560 : 470;
  const textArea = { w: W - 2 * M, h: H - y - imgH - 120 };
  if (isHook) {
    const font = hookFont(look, 800);
    const text = applyCase(slide.text, hookCaseOf(look));
    const fit = fitText(ctx, text, font, textArea, { max: 90 * hs, min: 44, lh: 1.15 });
    y += drawLines(ctx, fit, font, x, y, deco(look, isHook, { color: look.text, hlColor: look.accent }));
    if (slide.subtitle?.trim()) {
      ctx.font = `400 38px "${look.bodyFont}"`;
      ctx.fillStyle = rgba(look.text, 0.65);
      ctx.fillText(slide.subtitle, x, y + 10, W - 2 * M);
      y += 56;
    }
  } else {
    const font = quoteFont(look);
    const qtext = applyCase(slide.text, look.quoteCase);
    const fit = fitText(ctx, qtext, font, textArea, { max: 62 * scale, min: 30, lh: 1.3 });
    y += drawLines(ctx, fit, font, x, y, deco(look, isHook, { color: look.text, hlColor: look.accent }));
  }
  y += 44;
  const ph = Math.min(imgH, H - y - 70);
  ctx.save();
  roundRect(ctx, x, y, W - 2 * M, ph, 32);
  ctx.clip();
  drawCover(ctx, img, x, y, W - 2 * M, ph, slide.crop, look.imageFilter);
  ctx.restore();
  ctx.strokeStyle = rgba(look.text, 0.18);
  ctx.lineWidth = 2;
  roundRect(ctx, x, y, W - 2 * M, ph, 32);
  ctx.stroke();
}

// Two stacked panels (1080x675 each, ~90% of a 16:9 frame) with a subtitle-style caption.
// Spec agreed with a second reviewer from measuring the reference carousels.
const PANEL_H = H / 2;
const CAP_W = 984;
// Wrap at the narrowest width that keeps the same line count, so lines are balanced (no orphans).
function balancedFit(ctx, text, font, size, maxW) {
  const first = layoutText(ctx, text, font, size, maxW);
  if (first.lines.length < 2) return first;
  let lo = maxW * 0.45, hi = maxW, best = first;
  for (let i = 0; i < 12; i++) {
    const mid = (lo + hi) / 2;
    const r = layoutText(ctx, text, font, size, mid);
    if (r.lines.length <= first.lines.length && !r.lines.some((l) => l.width > mid + 1)) { best = r; hi = mid; } else lo = mid;
  }
  return best;
}
function fitCaption(ctx, look, text, { isHook, maxLines }) {
  const font = isHook ? hookFont(look, look.hookWeight || 700) : quoteFont(look);
  const scale = (look.textScale || 1) * (isHook ? look.hookScale || 1 : 1);
  const body = applyCase(text, isHook ? hookCaseOf(look) : look.quoteCase);
  // 45px normally; three-line captions step down to 42 so they don't crowd; 40 is the floor
  // (past that the text is too long and should be rewritten, so we keep 40 and allow the extra line).
  const lh = (48 / 45) * (font.lh || 1);
  let fit;
  for (const size of [45, 42, 40].map((x) => x * scale)) {
    fit = { ...balancedFit(ctx, body, font, size, CAP_W), size, lh };
    const n = fit.lines.length;
    if (n <= Math.min(2, maxLines) || (n <= maxLines && size <= 42 * scale)) break;
  }
  return { fit, font };
}
function drawCaption(ctx, look, cf, isHook, top) {
  const opts = deco(look, isHook, { color: look.text, hlColor: look.accent });
  opts.align = look.align || 'center';
  opts.boxW = CAP_W;
  // subtle drop shadow (35%, y 2, blur 5) unless the user set their own
  const sh = look.shadow;
  return drawLines(ctx, cf.fit, cf.font, (W - CAP_W) / 2, top, { ...opts, shadow: sh ?? 0.35, shadowSoft: sh == null });
}
function vband(ctx, y0, y1, stops) {
  const g = ctx.createLinearGradient(0, y0, 0, y1);
  for (const [p, a] of stops) g.addColorStop(p, `rgba(0,0,0,${a})`);
  ctx.fillStyle = g;
  ctx.fillRect(0, y0, W, y1 - y0);
}
function nameTag(ctx, look, text, panel, side, yFrac = 0.6) {
  if (!text?.trim() || look.tagStyle === 'none') return;
  ctx.save();
  ctx.textBaseline = 'middle';
  const cy = panel * PANEL_H + PANEL_H * yFrac;
  if (look.tagStyle === 'bar') {
    ctx.font = `700 42px "${look.tagFont || 'Inter'}"`;
    const w = 8 + 20 + ctx.measureText(text).width;
    const x = side === 'right' ? W - 96 - w : 96;
    ctx.fillStyle = look.accent;
    ctx.fillRect(x, cy - 25, 8, 50);
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 8;
    ctx.fillStyle = '#fff';
    ctx.fillText(text, x + 28, cy + 2);
  } else {
    ctx.font = `700 35px "${look.tagFont || 'Inter'}"`;
    const w = ctx.measureText(text).width + 52;
    const x = side === 'right' ? W - 96 - w : 96;
    ctx.fillStyle = 'rgba(16,16,22,0.92)';
    roundRect(ctx, x, cy - 40, w, 80, 14);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.fillText(text, x + 26, cy + 2);
  }
  ctx.restore();
}
function stacked(ctx, { slide, carousel, look, img, img2, logo, index }) {
  const isHook = slide.kind === 'hook';
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  drawCover(ctx, img, 0, 0, W, PANEL_H, slide.crop, look.imageFilter, 0.42);
  drawCover(ctx, img2 || img, 0, PANEL_H, W, PANEL_H, slide.crop2 || slide.crop, look.imageFilter, 0.42);
  const k = look.band ?? 0.8; // band darkness
  const quoteMarks = (t, mode) => (mode === 'quote' && look.quoteMarks !== false && t.trim() && !/^[“"]/.test(t.trim()) ? `“${t.trim()}”` : t);
  const modeOf = (m, orig) => m ?? (orig ? 'quote' : 'narration');
  const t1 = quoteMarks(slide.text || '', isHook ? slide.mode : modeOf(slide.mode, slide.original));
  const t2 = slide.text2?.trim() ? quoteMarks(slide.text2, modeOf(slide.mode2, slide.original2)) : '';
  if (t2) {
    // paired captions: each bottom-aligned 30px above its panel's lower edge
    for (const [txt, bottom, hook] of [[t1, PANEL_H - 30, isHook], [t2, H - 30, false]]) {
      if (!txt.trim()) continue;
      const cf = fitCaption(ctx, look, txt, { isHook: hook, maxLines: 2 });
      const th = cf.fit.lines.length * cf.fit.size * cf.fit.lh;
      vband(ctx, bottom + 30 - Math.max(155, th + 100), bottom + 30, [[0, 0], [1, k]]);
      drawCaption(ctx, look, cf, hook, bottom - th);
    }
  } else if (t1.trim()) {
    const cf = fitCaption(ctx, look, t1, { isHook, maxLines: 3 });
    const th = cf.fit.lines.length * cf.fit.size * cf.fit.lh;
    const ext = cf.fit.lines.length >= 3 ? 20 : 0;
    vband(ctx, 540 - ext, 810 + ext, [[0, 0], [0.33, k], [0.67, k], [1, 0]]);
    drawCaption(ctx, look, cf, isHook, PANEL_H - th / 2);
  }
  // name tag: once per deck by default (first slide after the hook), beside the speaker
  const anyExplicit = (carousel?.slides || []).some((x) => x.tag != null);
  const auto = index === 1 && !anyExplicit ? speakerLabel(look, carousel) : '';
  const tag = slide.tag ?? auto;
  if (tag?.trim()) nameTag(ctx, look, tag, slide.tagPanel ?? (t2 ? 1 : 0), slide.tagSide || 'right', slide.tagY ?? 0.6);
  if (logo || (look.handle && look.showHandle)) drawBrand(ctx, { ...look, handle: look.showHandle ? look.handle : '' }, logo, 28, 24, '#fff', 500);
}

const RENDERERS = { stacked, overlay, split, card, post };

export async function renderSlide(canvas, { slide, carousel, look, frameUrl, frameUrl2, index, total }) {
  look = { ...DEFAULT_LOOK, ...look, ...(carousel?.style || {}), ...(slide.style || {}) };
  const [img, logo, img2] = await Promise.all([loadImage(frameUrl), loadImage(look.logo), look.layout === 'stacked' ? loadImage(frameUrl2) : null, ensureFonts(look)]);
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, W, H);
  (RENDERERS[look.layout] || overlay)(ctx, { slide, carousel, look, img, img2, logo, index, total });
  return canvas;
}

// Returns the rectangle (in slide px) where the frame image is drawn, for drag-to-pan.
export function imageBox(look, slide, yPx = 0) {
  const isHook = slide.kind === 'hook';
  switch (look.layout) {
    case 'stacked': return yPx >= PANEL_H ? { x: 0, y: PANEL_H, w: W, h: PANEL_H, panel: 1 } : { x: 0, y: 0, w: W, h: PANEL_H, panel: 0 };
    case 'split': return { x: 0, y: 0, w: W, h: isHook ? 820 : 700 };
    case 'card': return { x: M, y: 160, w: W - 2 * M, h: isHook ? 560 : 470 };
    case 'post': return { x: M, y: 700, w: W - 2 * M, h: isHook ? 560 : 470 };
    default: return { x: 0, y: 0, w: W, h: H };
  }
}
