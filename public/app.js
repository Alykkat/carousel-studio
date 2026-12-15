import { renderSlide, loadImage, secondFrame, starterLooks, DEFAULT_LOOK, FONTS, LAYOUTS, imageBox, W, H } from './render.js';
import { correctProject } from './lib/corrections.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const app = $('#app');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const fmt = (sec) => {
  sec = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return (h ? `${h}:${String(m).padStart(2, '0')}` : `${m}`) + `:${String(s).padStart(2, '0')}`;
};
const uid = () => Math.random().toString(36).slice(2, 10);

async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: opts.body && !(opts.body instanceof FormData) ? { 'content-type': 'application/json' } : undefined,
    body: opts.body && !(opts.body instanceof FormData) ? JSON.stringify(opts.body) : opts.body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw Object.assign(new Error(data.error || res.statusText), { status: res.status });
  return data;
}

function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toast._t);
  toast._t = setTimeout(() => (t.hidden = true), ms);
}

// ---------------- looks ----------------
let looksCache = null;
async function getLooks() {
  if (!looksCache) {
    const saved = await api('/api/looks');
    const looks = starterLooks(saved);
    if (looks !== saved) await saveLooks(looks);
    else looksCache = saved;
  }
  return looksCache;
}
async function saveLooks(looks) {
  looksCache = looks;
  await api('/api/looks', { method: 'PUT', body: looks });
}
function lookFor(looks, project, carousel) {
  const id = carousel?.lookId || project?.lookId;
  return { ...DEFAULT_LOOK, ...(looks.find((l) => l.id === id) || looks.find((l) => l.default) || looks[0]) };
}

// project.hq maps a frame to its sharp version (fetched in the background, see lib/hq.mjs).
const mediaUrl = (project, f) => (f ? `/data/projects/${project.id}/${project.hq?.[f] || f}` : null);
const frameUrl = (project, slide) => mediaUrl(project, slide.frame);
const frameUrl2 = (project, slide) => mediaUrl(project, secondFrame(slide));

// While sharp frames are still being fetched, check every few seconds and redraw when new ones
// land. A save can choose new frames, so it wakes the watcher up again (hqKick).
let hqKick = null;
function watchHq(project, redraw) {
  let stopped = false, timer = null;
  const later = (ms) => { if (!stopped && !timer) timer = setTimeout(tick, ms); };
  async function tick() {
    timer = null;
    const r = await api(`/api/projects/${project.id}/hq`).catch(() => null);
    if (stopped) return;
    if (r && Object.keys(r.done).some((k) => project.hq?.[k] !== r.done[k])) {
      project.hq = r.done;
      redraw();
    }
    if (!r || r.pending) later(4000);
  }
  later(2000);
  hqKick = (id) => id === project.id && later(1500);
  onLeave(() => { stopped = true; clearTimeout(timer); hqKick = null; });
}

// ---------------- router ----------------
let cleanup = [];
function onLeave(fn) { cleanup.push(fn); }
async function route() {
  await flushSave();
  cleanup.forEach((fn) => fn());
  cleanup = [];
  const hash = location.hash.replace(/^#/, '') || '/';
  const parts = hash.split('/').filter(Boolean);
  window.scrollTo(0, 0);
  try {
    if (!parts.length) return await viewHome();
    if (parts[0] === 'looks') return await viewLooks();
    if (parts[0] === 'p' && parts[2] === 'c') return await viewEditor(parts[1], parts[3], Number(parts[4] || 0));
    if (parts[0] === 'p') return await viewProject(parts[1]);
    app.innerHTML = '<p class="empty">Not found.</p>';
  } catch (e) {
    console.error(e);
    app.innerHTML = `<div class="panel error-panel"><h2>Something went wrong</h2><p>${esc(e.message)}</p><a href="#/" class="btn">Back</a></div>`;
  }
}
window.addEventListener('hashchange', route);

// ---------------- home ----------------

async function viewHome() {
  const projects = await api('/api/projects');
  app.innerHTML = `
    <section>
      <h2 class="section-title">Your projects</h2>
      <div class="project-grid" id="projects">${projectGrid(projects)}</div>
    </section>
    <footer class="foot">Runs on this machine. Your agent's own model reads the transcript and frames to write the carousels.</footer>`;
  const grid = $('#projects');
  const refreshSizes = async () => {
    for (const card of $$('.project-card', grid)) {
      if (!card.isConnected) return;
      try {
        showSize(card, await api('/api/projects/' + card.dataset.id + '/storage'));
      } catch { $('.usage', card).textContent = 'Size unavailable'; }
    }
  };
  refreshSizes();
  grid.onclick = async (event) => {
    const btn = event.target.closest('button');
    if (!btn) return;
    const card = btn.closest('.project-card');
    const id = card.dataset.id;
    const title = $('strong', card).textContent;
    try {
      if (btn.matches('.remove')) {
        if (await deleteProject({ id, meta: { title }, source: { type: card.dataset.source } })) {
          card.remove();
          if (!grid.children.length) grid.innerHTML = projectGrid([]);
        }
        return;
      }
      if (!confirm(`Free up ${btn.dataset.size} in "${title}"? This removes unused frame previews. Your video, selected frames and edits stay saved.`)) return;
      btn.disabled = true;
      const result = await api('/api/projects/' + id + '/cleanup', { method: 'POST' });
      showSize(card, result);
      toast('Freed ' + formatBytes(result.freed));
    } catch (e) { toast(e.message); }
    finally { btn.disabled = false; }
  };
  // new projects show up while the agent works
  let last = JSON.stringify(projects);
  const timer = setInterval(async () => {
    const fresh = await api('/api/projects').catch(() => null);
    if (fresh && JSON.stringify(fresh) !== last) {
      last = JSON.stringify(fresh);
      grid.innerHTML = projectGrid(fresh);
      refreshSizes();
    }
  }, 4000);
  onLeave(() => clearInterval(timer));
}

function projectGrid(projects) {
  return projects.length ? projects.map(projectCard).join('') : '<p class="empty">No projects yet. Projects appear here when your agent processes a video.</p>';
}

function formatBytes(n) {
  const unit = Math.min(4, Math.floor(Math.log(Math.max(1, n)) / Math.log(1024)));
  return Number((n / 1024 ** unit).toFixed(1)) + ' ' + ['B', 'KB', 'MB', 'GB', 'TB'][unit];
}

function showSize(card, result) {
  $('.usage', card).textContent = formatBytes(result.bytes) + ' on disk';
  const btn = $('.clean', card);
  btn.hidden = !result.reclaimable;
  btn.dataset.size = formatBytes(result.reclaimable);
  btn.textContent = 'Free up ' + btn.dataset.size;
}

function projectCard(p) {
  const status = p.status === 'ready' ? `${p.count} carousels` : p.status === 'error' ? 'Failed' : p.status === 'drafting' ? 'Agent is writing…' : 'Preparing…';
  return `<article class="project-card" data-source="${esc(p.sourceType)}" data-id="${p.id}"><a href="#/p/${p.id}">
    <div class="thumb" style="background-image:url('${esc(p.thumbnail || '')}')"></div>
    <div class="meta"><strong>${esc(p.title)}</strong><span class="${p.status}">${status}</span></div>
  </a>
  <div class="storage-row"><span class="usage muted small">Checking size...</span>
    <button class="clean" hidden>Free up space</button>
    ${['ready', 'error'].includes(p.status) ? `<button class="remove" aria-label="Delete project ${esc(p.title)}">Delete project</button>` : ''}
  </div></article>`;
}

// ---------------- project ----------------
const STEPS = [
  ['downloading', 'Fetching captions and video'],
  ['transcribing', 'Transcribing'],
  ['drafting', 'Your agent is writing the carousels'],
  ['frames', 'Grabbing frames'],
  ['ready', 'Done'],
];

// Saving: edits are written to this browser's storage at once, sent to the server after a short
// pause, and removed from storage once the server has them. So closing the tab, a crash or a
// failed save never loses edits: they're restored the next time the project opens (if nothing
// else changed it meanwhile). `rev` stops an out-of-date page overwriting the agent's changes.
let pendingSave = null; // { project, timer }
let saving = Promise.resolve();
let inFlight = 0;
const editGen = {}; // project id -> number of edits made; a draft is dropped only once the newest one is saved
const DRAFT = (id) => `carousel-studio:unsaved:${id}`;
const saveBody = (p) => ({ carousels: p.carousels, lookId: p.lookId, corrections: p.corrections, rev: p.rev || 0 });
function scheduleSave(project) {
  $('#save-state') && ($('#save-state').textContent = 'Saving…');
  editGen[project.id] = (editGen[project.id] || 0) + 1;
  try { localStorage.setItem(DRAFT(project.id), JSON.stringify(saveBody(project))); } catch {}
  clearTimeout(pendingSave?.timer);
  pendingSave = { project, timer: setTimeout(flushSave, 500) };
}
function flushSave() {
  const job = pendingSave;
  if (!job) return saving;
  clearTimeout(job.timer);
  pendingSave = null;
  inFlight++;
  saving = saving.then(async () => {
    const id = job.project.id;
    try {
      const gen = editGen[id];
      const r = await api(`/api/projects/${id}`, { method: 'PUT', body: saveBody(job.project) });
      job.project.rev = r.rev;
      if (editGen[id] === gen) localStorage.removeItem(DRAFT(id));
      else try { localStorage.setItem(DRAFT(id), JSON.stringify(saveBody(job.project))); } catch {} // newer edits, new base rev
      $('#save-state') && ($('#save-state').textContent = editGen[id] === gen ? 'Saved' : 'Saving…');
      hqKick?.(id);
    } catch (e) {
      if (e.status === 409) {
        localStorage.removeItem(DRAFT(id));
        toast('This project was changed outside the editor (probably by your agent), so the latest version was loaded. Your last edit was not saved.', 8000);
        route();
      } else {
        $('#save-state') && ($('#save-state').textContent = 'Not saved');
        toast(`Couldn't save (${e.message}). Your edits are kept in this browser and will be saved when you open the project again.`, 8000);
      }
    } finally {
      inFlight--;
    }
  });
  return saving;
}
window.addEventListener('beforeunload', (e) => {
  if (!pendingSave && !inFlight) return;
  flushSave();
  e.preventDefault();
  e.returnValue = '';
});
// Put back edits that never reached the server, if the project hasn't changed since.
function restoreUnsaved(project) {
  let d;
  try { d = JSON.parse(localStorage.getItem(DRAFT(project.id)) || 'null'); } catch {}
  if (!d) return;
  const same = JSON.stringify([d.carousels, d.lookId, d.corrections]) === JSON.stringify([project.carousels, project.lookId, project.corrections]);
  if (!same && d.rev === (project.rev || 0)) {
    Object.assign(project, { carousels: d.carousels, lookId: d.lookId, corrections: d.corrections });
    scheduleSave(project);
    toast('Restored edits that had not been saved yet.');
    return;
  }
  localStorage.removeItem(DRAFT(project.id));
  if (!same) toast('Edits from your last visit could not be restored, because the project was changed since.', 7000);
}

async function viewProject(id) {
  let project = await api(`/api/projects/${id}`);
  const looks = await getLooks();
  if (!['ready', 'error'].includes(project.status)) {
    renderProcessing(project);
    const timer = setInterval(async () => {
      project = await api(`/api/projects/${id}`);
      if (['ready', 'error'].includes(project.status)) {
        clearInterval(timer);
        route();
      } else renderProcessing(project);
    }, 1500);
    onLeave(() => clearInterval(timer));
    return;
  }
  restoreUnsaved(project);
  renderReady(project, looks);
  watchHq(project, () => renderReady(project, looks));
}

function renderProcessing(p) {
  const idx = Math.max(0, STEPS.findIndex(([k]) => k === p.status));
  const visible = STEPS.filter(([k]) => k !== 'transcribing' || p.source.type === 'upload');
  app.innerHTML = `
    <div class="panel processing">
      <h2>${esc(p.meta.title)}</h2>
      <p class="muted">${esc(p.meta.channel || '')}</p>
      <ol class="steps">
        ${visible.map(([k, label]) => {
          const i = STEPS.findIndex(([x]) => x === k);
          const state = i < idx ? 'done' : i === idx ? 'active' : '';
          const pct = i === idx && p.progress != null ? ` <span class="pct">${Math.round(p.progress)}%</span>` : '';
          return `<li class="${state}"><span class="dot"></span>${label}${pct}</li>`;
        }).join('')}
      </ol>
      ${p.download != null && p.download < 100 ? `<div class="dl-bar"><span>Video download (for frames)</span><div class="bar"><i style="width:${p.download}%"></i></div><b>${Math.round(p.download)}%</b></div>` : ''}
      <div class="log">${p.log.slice(-8).map((l) => `<div>${esc(l.msg)}</div>`).join('')}</div>
      ${p.carousels?.length ? `<p class="muted">Drafts are ready; polishing frames… <a href="#" id="peek">peek now</a></p>` : ''}
    </div>`;
  $('#peek')?.addEventListener('click', async (e) => {
    e.preventDefault();
    cleanup.forEach((fn) => fn());
    cleanup = [];
    renderReady(p, await getLooks());
  });
}

const slidePos = new Map(); // carousel id -> slide shown on the project page
function renderReady(project, looks) {
  if (project.status === 'error') {
    app.innerHTML = `<div class="panel error-panel">
      <h2>${esc(project.meta.title)}</h2>
      <p class="bad">${esc(project.error)}</p>
      <div class="log">${project.log.slice(-10).map((l) => `<div>${esc(l.msg)}</div>`).join('')}</div>
      <p class="muted">Ask your agent to try again, or to use a local video file with a captions file.</p>
      <div class="row"><button class="btn danger" id="del">Delete project</button></div>
    </div>`;
    $('#del').onclick = () => deleteProject(project).catch(e => toast(e.message));
    return;
  }
  const src = project.source.type === 'youtube' ? `<a href="${esc(project.source.url)}" target="_blank" rel="noopener">Watch source ↗</a>` : esc(project.source.filename || '');
  app.innerHTML = `
    <div class="project-head">
      <div>
        <h1>${esc(project.meta.title)}</h1>
        <p class="muted">${esc(project.meta.channel || '')} · ${project.carousels.length} carousels · ${src}</p>
      </div>
      <div class="row">
        <label class="inline">Look
          <select id="proj-look">${looks.map((l) => `<option value="${l.id}" ${lookFor(looks, project).id === l.id ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select>
        </label>
        <button class="btn" id="dl-all">Download all</button>
        <button class="btn ghost danger" id="del" title="Delete project">Delete</button>
      </div>
    </div>
    <div class="carousel-grid">
      ${project.carousels.map((c, ci) => `
        <article class="ig" data-ci="${ci}">
          <header><span class="avatar" ${lookFor(looks, project, c).logo ? `style="background-image:url('${esc(lookFor(looks, project, c).logo)}')"` : ''}></span>
            <div><strong>${esc(lookFor(looks, project, c).handle || 'Preview')}</strong><small>${esc(c.title)}</small></div>
            ${c.score ? `<span class="score" title="AI's guess at how well it will do">${c.score}</span>` : ''}
          </header>
          <div class="ig-media">
            <canvas width="${W}" height="${H}"></canvas>
            <button class="nav prev" aria-label="Previous">‹</button>
            <button class="nav next" aria-label="Next">›</button>
          </div>
          <div class="dots">${c.slides.map((_, i) => `<span class="${i === 0 ? 'on' : ''}"></span>`).join('')}</div>
          <p class="caption">${esc(c.caption).replace(/\n/g, '<br>')}<br><span class="tags">${c.hashtags.map((h) => '#' + esc(h)).join(' ')}</span></p>
          <footer class="row">
            <a class="btn primary" href="#/p/${project.id}/c/${c.id}">Edit</a>
            <button class="btn dl">Download</button>
            <button class="btn ghost copy">Copy caption</button>
            ${c.slides.some((s) => s.kind === 'quote' && s.verified === false) ? '<span class="badge warn" title="Some quotes could not be fully matched to the transcript">check quotes</span>' : ''}
          </footer>
        </article>`).join('')}
    </div>`;

  $$('.ig').forEach((el) => {
    const c = project.carousels[Number(el.dataset.ci)];
    let i = Math.min(slidePos.get(c.id) || 0, c.slides.length - 1);
    const canvas = $('canvas', el);
    const draw = () => {
      slidePos.set(c.id, i);
      renderSlide(canvas, { slide: c.slides[i], carousel: c, look: lookFor(looks, project, c), frameUrl: frameUrl(project, c.slides[i]), frameUrl2: frameUrl2(project, c.slides[i]), index: i, total: c.slides.length });
      $$('.dots span', el).forEach((d, j) => d.classList.toggle('on', j === i));
      $('.prev', el).hidden = i === 0;
      $('.next', el).hidden = i === c.slides.length - 1;
    };
    $('.prev', el).onclick = () => { i = Math.max(0, i - 1); draw(); };
    $('.next', el).onclick = () => { i = Math.min(c.slides.length - 1, i + 1); draw(); };
    canvas.onclick = () => (location.hash = `#/p/${project.id}/c/${c.id}`);
    $('.dl', el).onclick = (e) => downloadCarousels(project, [c], looks, e.target);
    $('.copy', el).onclick = () => copyCaption(c);
    draw();
  });
  $('#proj-look').onchange = (e) => {
    project.lookId = e.target.value;
    project.carousels.forEach((c) => delete c.lookId);
    scheduleSave(project);
    renderReady(project, looks);
  };
  $('#dl-all').onclick = (e) => downloadCarousels(project, project.carousels, looks, e.target);
  $('#del').onclick = () => deleteProject(project).catch(e => toast(e.message));
}

async function deleteProject(project) {
  if (!confirm(`Permanently delete "${project.meta.title}"? This removes all edits, frames and the project video copy. ${project.source.type === 'youtube' ? 'The downloaded video will be removed.' : 'Your original video stays untouched.'} Exported files stay untouched.`)) return false;
  await api(`/api/projects/${project.id}`, { method: 'DELETE' });
  try { localStorage.removeItem(DRAFT(project.id)); } catch {}
  if (location.hash.startsWith('#/p/')) location.hash = '#/';
  return true;
}

function captionText(c) {
  return `${c.caption.trim()}\n\n${c.hashtags.map((h) => '#' + h).join(' ')}`;
}
async function copyCaption(c) {
  await navigator.clipboard.writeText(captionText(c));
  toast('Caption copied');
}

const slug = (s) => String(s || 'carousel').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'carousel';

async function downloadCarousels(project, carousels, looks, btn) {
  const label = btn?.textContent;
  if (btn) { btn.disabled = true; btn.textContent = 'Rendering…'; }
  try {
    const zip = new JSZip();
    const canvas = document.createElement('canvas');
    for (const [ci, c] of carousels.entries()) {
      const folder = carousels.length > 1 ? zip.folder(`${String(ci + 1).padStart(2, '0')}-${slug(c.title)}`) : zip;
      for (const [i, s] of c.slides.entries()) {
        await renderSlide(canvas, { slide: s, carousel: c, look: lookFor(looks, project, c), frameUrl: frameUrl(project, s), frameUrl2: frameUrl2(project, s), index: i, total: c.slides.length });
        const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
        folder.file(`slide-${String(i + 1).padStart(2, '0')}.png`, blob);
      }
      folder.file('caption.txt', captionText(c));
    }
    const blob = await zip.generateAsync({ type: 'blob' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${slug(carousels.length > 1 ? project.meta.title : carousels[0].title)}.zip`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = label; }
  }
}

// ---------------- editor ----------------
async function viewEditor(pid, cid, startIndex = 0) {
  const [project, looks] = await Promise.all([api(`/api/projects/${pid}`), getLooks()]);
  restoreUnsaved(project);
  const carousel = project.carousels.find((c) => c.id === cid);
  if (!carousel) {
    toast('That carousel is no longer in this project.');
    location.hash = `#/p/${pid}`;
    return;
  }
  let cur = Math.min(startIndex, carousel.slides.length - 1);
  let transcript = null;
  const look = () => lookFor(looks, project, carousel);
  const ci = project.carousels.indexOf(carousel);

  app.innerHTML = `
    <div class="editor-head">
      <a href="#/p/${pid}" class="back">← ${esc(project.meta.title)}</a>
      <div class="row">
        ${ci > 0 ? `<a class="btn ghost" href="#/p/${pid}/c/${project.carousels[ci - 1].id}">‹ Prev carousel</a>` : ''}
        ${ci < project.carousels.length - 1 ? `<a class="btn ghost" href="#/p/${pid}/c/${project.carousels[ci + 1].id}">Next carousel ›</a>` : ''}
        <span id="save-state" class="muted small">Saved</span>
        <button class="btn" id="dl-png">Slide PNG</button>
        <button class="btn primary" id="dl-zip">Download carousel</button>
      </div>
    </div>
    <div class="editor">
      <aside class="strip" id="strip"></aside>
      <section class="stage">
        <div class="stage-canvas" id="stage-wrap">
          <canvas id="stage" width="${W}" height="${H}"></canvas>
          <div class="drag-hint">Drag to reposition · scroll to zoom</div>
        </div>
        <div class="stage-nav row">
          <button class="btn ghost" id="prev">‹</button><span id="pos"></span><button class="btn ghost" id="next">›</button>
        </div>
      </section>
      <aside class="side">
        <div class="tabs small">
          <button class="tab active" data-pane="slide">Slide</button>
          <button class="tab" data-pane="style">Text style</button>
          <button class="tab" data-pane="post">Post caption</button>
          <button class="tab" data-pane="transcript">Transcript</button>
        </div>
        <div class="pane" id="pane-slide"></div>
        <div class="pane" id="pane-style" hidden></div>
        <div class="pane" id="pane-post" hidden></div>
        <div class="pane" id="pane-transcript" hidden></div>
      </aside>
    </div>`;

  const stage = $('#stage');
  const draw = () => {
    updateZoomWarn();
    return renderSlide(stage, { slide: carousel.slides[cur], carousel, look: look(), frameUrl: frameUrl(project, carousel.slides[cur]), frameUrl2: frameUrl2(project, carousel.slides[cur]), index: cur, total: carousel.slides.length });
  };

  const changed = ({ strip = false, pane = false } = {}) => {
    draw();
    if (strip) renderStrip();
    else drawThumb(cur);
    if (pane) renderSlidePane();
    scheduleSave(project);
  };

  function drawThumb(i) {
    const cv = $(`#strip canvas[data-i="${i}"]`);
    if (cv) renderSlide(cv, { slide: carousel.slides[i], carousel, look: look(), frameUrl: frameUrl(project, carousel.slides[i]), frameUrl2: frameUrl2(project, carousel.slides[i]), index: i, total: carousel.slides.length });
  }

  function renderStrip() {
    $('#strip').innerHTML = carousel.slides
      .map((s, i) => `<div class="thumb-item ${i === cur ? 'active' : ''}" data-i="${i}" draggable="true">
          <canvas data-i="${i}" width="${W}" height="${H}"></canvas>
          <span class="n">${i + 1}</span>
          ${s.kind === 'quote' && s.verified === false ? '<span class="flag" title="Not fully verbatim">!</span>' : ''}
        </div>`)
      .join('') + `<button class="btn ghost add-slide" id="add-slide">+ Add slide</button>`;
    carousel.slides.forEach((_, i) => drawThumb(i));
    $$('#strip .thumb-item').forEach((el) => {
      el.onclick = () => select(Number(el.dataset.i));
      el.ondragstart = (e) => e.dataTransfer.setData('text/plain', el.dataset.i);
      el.ondragover = (e) => { e.preventDefault(); el.classList.add('over'); };
      el.ondragleave = () => el.classList.remove('over');
      el.ondrop = (e) => {
        e.preventDefault();
        const from = Number(e.dataTransfer.getData('text/plain'));
        const to = Number(el.dataset.i);
        if (from === to) return;
        const [s] = carousel.slides.splice(from, 1);
        carousel.slides.splice(to, 0, s);
        cur = to;
        changed({ strip: true, pane: true });
        updatePos();
      };
    });
    $('#add-slide').onclick = () => {
      switchPane('transcript');
      toast('Find a moment in the transcript and click + to add it as a slide');
    };
  }

  function updatePos() {
    $('#pos').textContent = `${cur + 1} / ${carousel.slides.length}`;
    $('#prev').disabled = cur === 0;
    $('#next').disabled = cur === carousel.slides.length - 1;
  }

  function select(i) {
    cur = Math.max(0, Math.min(carousel.slides.length - 1, i));
    $$('#strip .thumb-item').forEach((el) => el.classList.toggle('active', Number(el.dataset.i) === cur));
    draw();
    renderSlidePane();
    updatePos();
    history.replaceState(null, '', `#/p/${pid}/c/${cid}/${cur}`);
  }

  let panel = 0; // Stacked layout: 0 = top frame, 1 = bottom frame
  const stackedNow = () => look().layout === 'stacked';
  const pk = () => (panel && stackedNow() ? { f: 'frame2', t: 'frameTime2', c: 'crop2' } : { f: 'frame', t: 'frameTime', c: 'crop' });
  const panelFrame = (s) => (panel && stackedNow() ? secondFrame(s) : s.frame);
  const panelCrop = (s) => {
    const { c } = pk();
    if (!s[c]) s[c] = { ...(s.crop || { x: 0.5, y: 0.4, zoom: 1 }) };
    return s[c];
  };

  function renderSlidePane() {
    const s = carousel.slides[cur];
    const st = stackedNow();
    const pf = panelFrame(s);
    const pc = panelCrop(s);
    const isHook = s.kind === 'hook';
    const narr = !isHook && s.mode === 'narration';
    const edited = !isHook && !narr && s.original && s.text.replace(/\*/g, '') !== s.original;
    const status = isHook
      ? '<span class="badge">Hook: your words</span>'
      : narr
        ? '<span class="badge">Narration: your words</span>'
      : !s.original
        ? '<span class="badge warn">Quote: not checked</span>'
      : edited
        ? '<span class="badge warn">Edited: no longer verbatim</span>'
        : s.corrected && s.verified !== false
          ? `<span class="badge ok" title="Transcript said: ${esc(s.raw || '')}">Verbatim ✓ (spelling fixed)</span>`
          : s.verified === false
          ? `<span class="badge warn">Partly matched (${Math.round((s.coverage || 0) * 100)}%)</span>`
          : '<span class="badge ok">Verbatim ✓</span>';
    $('#pane-slide').innerHTML = `
      <div class="field">
        <label>${isHook ? 'Headline' : 'Caption'} ${status} ${!isHook ? `<a href="#" class="ts" data-t="${s.time}">${fmt(s.time)}</a>` : ''}</label>
        <textarea id="s-text" rows="${isHook ? 3 : 6}">${esc(s.text)}</textarea>
        ${!isHook ? `<div class="seg mode-seg" id="s-mode"><button type="button" data-v="narration" class="${narr ? 'on' : ''}">Narration</button><button type="button" data-v="quote" class="${narr ? '' : 'on'}">“Quote”</button></div>` : ''}
        <p class="muted small">Wrap words in *stars* to highlight them. Quotes get quotation marks; narration doesn't.${edited ? ' <a href="#" id="restore">Restore original</a> · <a href="#" id="mark-fix" title="Use this when the transcript misheard a word: the quote stays marked verbatim">It was a transcription error</a>' : ''}</p>
      </div>
      <details class="field fixer" ${project.corrections?.length ? '' : ''}>
        <summary>Fix a misheard word everywhere</summary>
        <div class="fix-row"><input id="fx-from" placeholder="tree code" /><span>→</span><input id="fx-to" placeholder="T3 Code" /><button class="btn small-btn" id="fx-go">Fix</button></div>
        <p class="muted small">Fixes every slide, caption and the transcript. Quotes stay verbatim.${(project.corrections || []).length ? '<br>Fixed so far: ' + project.corrections.map((c) => `<span class="chip">${esc(c.from)} → ${esc(c.to)}</span>`).join(' ') : ''}</p>
      </details>
      ${isHook && !st ? `<div class="field"><label>Kicker (small line under the headline)</label><input id="s-sub" value="${esc(s.subtitle || '')}" /></div>` : ''}
      ${st ? `<div class="field"><label>Second caption <span class="muted small">(optional, bottom of the slide)</span></label><textarea id="s-text2" rows="2">${esc(s.text2 || '')}</textarea></div>
      <div class="field"><label>Name tag</label>
        <div class="fix-row tag-row"><input id="s-tag" value="${esc(s.tag ?? '')}" placeholder="${esc(isHook ? 'none on the first slide' : carousel.speaker || 'Speaker name')}" />
        <select id="s-tag-panel"><option value="0" ${(s.tagPanel ?? 0) == 0 ? 'selected' : ''}>on top frame</option><option value="1" ${s.tagPanel == 1 ? 'selected' : ''}>on bottom frame</option></select></div>
        <p class="muted small">Leave empty to use the speaker label. Type a space to hide it on this slide.</p></div>` : ''}
      <div class="field">
        ${st ? `<div class="seg scope" id="s-panel"><button type="button" data-v="0" class="${panel ? '' : 'on'}">Top frame</button><button type="button" data-v="1" class="${panel ? 'on' : ''}">Bottom frame</button></div>` : ''}
        <label>Frame <span class="muted small">${fmt(s[pk().t] ?? s.frameTime ?? s.time)}</span></label>
        <div class="cands">
          ${(s.candidates || []).map((c) => `<img src="/data/projects/${pid}/${c.frame}" data-frame="${c.frame}" data-time="${c.time}" class="${c.frame === pf ? 'on' : ''}" loading="lazy" />`).join('')}
        </div>
        <button class="btn ghost small-btn" id="pick-frame">Pick any frame from the video…</button>
      </div>
      <div class="field">
        <label>Framing</label>
        <div class="slider-row"><span>Zoom</span><input type="range" id="c-zoom" min="1" max="4" step="0.05" value="${pc.zoom ?? 1}" /></div>
        <p id="zoom-warn" class="warn small" hidden></p>
        <div class="slider-row"><span>Left/right</span><input type="range" id="c-x" min="0" max="1" step="0.005" value="${pc.x ?? 0.5}" /></div>
        <div class="slider-row"><span>Up/down</span><input type="range" id="c-y" min="0" max="1" step="0.005" value="${pc.y ?? 0.4}" /></div>
        <div class="row">
          <button class="btn ghost small-btn" id="c-reset">Reset framing</button>
          <button class="btn ghost small-btn" id="c-all">Use this framing on all slides</button>
        </div>
      </div>
      <div class="row slide-actions">
        <button class="btn ghost small-btn" id="s-up" ${cur === 0 ? 'disabled' : ''}>↑ Move</button>
        <button class="btn ghost small-btn" id="s-down" ${cur === carousel.slides.length - 1 ? 'disabled' : ''}>↓ Move</button>
        <button class="btn ghost small-btn" id="s-dup">Duplicate</button>
        <button class="btn ghost small-btn danger" id="s-del" ${carousel.slides.length < 2 ? 'disabled' : ''}>Delete</button>
      </div>`;
    $('#s-text').oninput = (e) => { s.text = e.target.value; changed(); refreshBadge(); };
    $('#s-sub') && ($('#s-sub').oninput = (e) => { s.subtitle = e.target.value; changed(); });
    $$('#s-mode button').forEach((b) => (b.onclick = () => { s.mode = b.dataset.v; changed({ pane: true }); }));
    $('#s-text2') && ($('#s-text2').oninput = (e) => { s.text2 = e.target.value; changed(); });
    $('#s-tag') && ($('#s-tag').oninput = (e) => { if (e.target.value === '') delete s.tag; else s.tag = e.target.value; changed(); });
    $('#s-tag-panel') && ($('#s-tag-panel').onchange = (e) => { s.tagPanel = Number(e.target.value); changed(); });
    $$('#s-panel button').forEach((b) => (b.onclick = () => { panel = Number(b.dataset.v); renderSlidePane(); }));
    $('#restore') && ($('#restore').onclick = (e) => { e.preventDefault(); s.text = s.original; changed({ pane: true }); });
    $('#mark-fix') && ($('#mark-fix').onclick = (e) => { e.preventDefault(); s.raw ??= s.original; s.original = s.text.replace(/\*/g, ''); s.corrected = true; changed({ pane: true }); });
    $('#fx-go').onclick = () => {
      const from = $('#fx-from').value.trim(), to = $('#fx-to').value.trim();
      if (!from || !to) return toast('Type the wrong word and the right one');
      const n = correctProject(project, from, to);
      transcript = null;
      changed({ strip: true, pane: true });
      toast(n ? `Fixed in ${n} place${n === 1 ? '' : 's'}` : `"${from}" isn't on any slide, but the transcript view is fixed`);
    };
    $('#s-text').addEventListener('select', (e) => {
      const t = e.target, sel = t.value.slice(t.selectionStart, t.selectionEnd).replace(/\*/g, '').trim();
      if (sel && sel.length < 60) { $('#fx-from').value = sel; $('.fixer').open = true; }
    });
    $$('.ts', $('#pane-slide')).forEach((a) => (a.onclick = (e) => { e.preventDefault(); openFramePicker(Number(a.dataset.t)); }));
    $$('.cands img').forEach((img) => (img.onclick = () => { s[pk().f] = img.dataset.frame; s[pk().t] = Number(img.dataset.time); changed({ pane: true }); }));
    $('#pick-frame').onclick = () => openFramePicker(s[pk().t] ?? s.frameTime ?? s.time);
    const crop = () => panelCrop(s);
    $('#c-zoom').oninput = (e) => { crop().zoom = Number(e.target.value); changed(); };
    $('#c-x').oninput = (e) => { crop().x = Number(e.target.value); changed(); };
    $('#c-y').oninput = (e) => { crop().y = Number(e.target.value); changed(); };
    $('#c-reset').onclick = () => { s[pk().c] = { x: 0.5, y: 0.4, zoom: 1 }; changed({ pane: true }); };
    $('#c-all').onclick = () => { const k = pk().c; carousel.slides.forEach((o) => (o[k] = { ...crop() })); changed({ strip: true }); toast('Framing applied to all slides'); };
    $('#s-up').onclick = () => move(-1);
    $('#s-down').onclick = () => move(1);
    $('#s-dup').onclick = () => {
      carousel.slides.splice(cur + 1, 0, { ...structuredClone(s), id: uid() });
      cur++;
      changed({ strip: true, pane: true });
      updatePos();
    };
    $('#s-del').onclick = () => {
      carousel.slides.splice(cur, 1);
      cur = Math.min(cur, carousel.slides.length - 1);
      changed({ strip: true, pane: true });
      updatePos();
    };
    updateZoomWarn();
    function refreshBadge() {
      if (isHook || narr || !s.original) return;
      const lbl = $('#pane-slide label');
      const b = $('.badge', lbl);
      const nowEdited = s.original && s.text.replace(/\*/g, '') !== s.original;
      b.className = `badge ${nowEdited ? 'warn' : 'ok'}`;
      b.textContent = nowEdited ? 'Edited: no longer verbatim' : 'Verbatim ✓';
    }
  }

  function move(d) {
    const to = cur + d;
    if (to < 0 || to >= carousel.slides.length) return;
    const [s] = carousel.slides.splice(cur, 1);
    carousel.slides.splice(to, 0, s);
    cur = to;
    changed({ strip: true, pane: true });
    updatePos();
  }

  let styleScope = 'carousel';
  const TREATMENTS = {
    Clean: { hlStyle: 'color', quoteCase: 'none', hookCase: 'none', quoteItalic: false, outline: 0, shadow: 0.3, align: 'left', letterSpacing: 0, lineHeight: 1 },
    'Bold caps': { hlStyle: 'color', quoteCase: 'upper', hookCase: 'upper', bodyWeight: 800, hookWeight: 900, letterSpacing: 0.01, lineHeight: 0.95, quoteItalic: false, outline: 0 },
    Subtitle: { quoteColor: '#ffffff', hlStyle: 'color', hlColor: '#ffe600', bodyFont: 'Montserrat', bodyWeight: 800, quoteCase: 'upper', align: 'center', outline: 4, outlineColor: '#000000', shadow: 0.6, letterSpacing: 0 },
    Marker: { hlStyle: 'marker', quoteCase: 'none', outline: 0, shadow: 0, quoteItalic: false },
    Underline: { hlStyle: 'underline', outline: 0 },
    'Serif italic': { bodyFont: 'Playfair Display', bodyWeight: 400, quoteItalic: true, headingFont: 'DM Serif Display', hookItalic: false, quoteCase: 'none', hookCase: 'none', outline: 0, letterSpacing: 0 },
    Handwritten: { bodyFont: 'Caveat', bodyWeight: 700, textScale: 1.25, quoteCase: 'none', quoteItalic: false, outline: 0 },
    Poster: { headingFont: 'Bebas Neue', hookWeight: 400, hookScale: 1.2, hookCase: 'upper', bodyFont: 'Oswald', bodyWeight: 500, quoteCase: 'upper', letterSpacing: 0.02 },
  };
  function renderStylePane() {
    const s = carousel.slides[cur];
    const target = () => (styleScope === 'slide' ? (s.style = s.style || {}) : (carousel.style = carousel.style || {}));
    const eff = { ...look(), ...(carousel.style || {}), ...(s.style || {}) };
    eff.hookCase = eff.hookCase || (eff.uppercaseHook ? 'upper' : 'none');
    const own = (styleScope === 'slide' ? s.style : carousel.style) || {};
    const fontSel = (k) => `<select data-st="${k}">${FONTS.map((f) => `<option ${eff[k] === f ? 'selected' : ''} style="font-family:'${f}'">${f}</option>`).join('')}</select>`;
    const weightSel = (k, d) => `<select data-st="${k}" data-num="1">${[400, 500, 600, 700, 800, 900].map((w) => `<option ${Number(eff[k] || d) === w ? 'selected' : ''}>${w}</option>`).join('')}</select>`;
    const seg = (k, opts) => `<div class="seg" data-seg="${k}">${opts.map(([v, l]) => `<button type="button" data-v="${v}" class="${String(eff[k] ?? 'auto') === v ? 'on' : ''}">${l}</button>`).join('')}</div>`;
    const color = (k, label, d) => `<span><input type="color" data-st="${k}" value="${eff[k] || d}" /> ${label}</span>`;
    const range = (k, label, min, max, step, d) => `<div class="slider-row"><span>${label}</span><input type="range" data-st="${k}" data-num="1" min="${min}" max="${max}" step="${step}" value="${eff[k] ?? d}" /></div>`;
    $('#pane-style').innerHTML = `
      <div class="seg scope" id="st-scope">
        <button type="button" data-v="carousel" class="${styleScope === 'carousel' ? 'on' : ''}">Whole carousel</button>
        <button type="button" data-v="slide" class="${styleScope === 'slide' ? 'on' : ''}">This slide only</button>
      </div>
      <div class="field"><label>Quick treatments</label>
        <div class="chips">${Object.keys(TREATMENTS).map((t) => `<button type="button" class="chip-btn" data-tr="${t}">${t}</button>`).join('')}</div></div>
      <div class="field"><label>Quote text</label>
        <div class="grid2">${fontSel('bodyFont')}${weightSel('bodyWeight', 700)}</div>
        ${range('textScale', 'Size', 0.6, 1.5, 0.05, 1)}
        <div class="row gap">${seg('quoteCase', [['none', 'Aa'], ['upper', 'AA'], ['lower', 'aa'], ['title', 'Title']])}
          <label class="check"><input type="checkbox" data-st="quoteItalic" ${eff.quoteItalic ? 'checked' : ''} /> <i>Italic</i></label></div>
      </div>
      <div class="field"><label>Headline (first slide)</label>
        <div class="grid2">${fontSel('headingFont')}${weightSel('hookWeight', 700)}</div>
        ${range('hookScale', 'Size', 0.6, 1.5, 0.05, 1)}
        <div class="row gap">${seg('hookCase', [['none', 'Aa'], ['upper', 'AA'], ['lower', 'aa'], ['title', 'Title']])}
          <label class="check"><input type="checkbox" data-st="hookItalic" ${eff.hookItalic ? 'checked' : ''} /> <i>Italic</i></label></div>
      </div>
      <div class="field colors"><label>Colors</label>
        ${color('quoteColor', 'Quote', eff.text)}${color('hookColor', 'Headline', eff.text)}${color('hlColor', 'Highlight', eff.accent)}${color('bg', 'Background', eff.bg)}
      </div>
      <div class="field"><label>Highlighted *words*</label>${seg('hlStyle', [['auto', 'Auto'], ['color', 'Color'], ['marker', 'Marker'], ['underline', 'Underline'], ['none', 'Off']])}</div>
      <div class="field"><label>Treatment</label>
        ${seg('align', [['left', 'Left'], ['center', 'Center']])}
        ${range('outline', 'Outline', 0, 10, 0.5, 0)}
        <div class="colors"><span><input type="color" data-st="outlineColor" value="${eff.outlineColor || '#000000'}" /> Outline color</span></div>
        ${range('shadow', 'Shadow', 0, 1, 0.05, eff.layout === 'overlay' ? 0.55 : 0)}
        ${range('letterSpacing', 'Spacing', -0.05, 0.3, 0.005, 0)}
        ${range('lineHeight', 'Line height', 0.8, 1.5, 0.02, 1)}
      </div>
      <div class="row">
        <button class="btn ghost small-btn" id="st-reset" ${Object.keys(own).length ? '' : 'disabled'}>Reset ${styleScope === 'slide' ? 'slide' : 'carousel'} style</button>
        ${styleScope === 'carousel' ? '<button class="btn ghost small-btn" id="st-all">Use on all carousels</button>' : ''}
        <button class="btn ghost small-btn" id="st-save">Save as a Look</button>
      </div>
      <p class="muted small">Tip: you can also ask your agent, e.g. “make the quotes yellow subtitle-style”.</p>`;
    const set = (k, v) => { target()[k] = v; changed({ strip: styleScope === 'carousel' }); };
    $$('#pane-style [data-st]').forEach((el) => {
      const ev = el.type === 'checkbox' || el.tagName === 'SELECT' ? 'change' : 'input';
      el.addEventListener(ev, () => set(el.dataset.st, el.type === 'checkbox' ? el.checked : el.dataset.num ? Number(el.value) : el.value));
    });
    $$('#pane-style .seg[data-seg]').forEach((g) => $$('button', g).forEach((b) => (b.onclick = () => {
      $$('button', g).forEach((x) => x.classList.toggle('on', x === b));
      set(g.dataset.seg, b.dataset.v);
    })));
    $$('#st-scope button').forEach((b) => (b.onclick = () => { styleScope = b.dataset.v; renderStylePane(); }));
    $$('[data-tr]').forEach((b) => (b.onclick = () => { Object.assign(target(), TREATMENTS[b.dataset.tr]); changed({ strip: true }); renderStylePane(); }));
    $('#st-reset').onclick = () => { if (styleScope === 'slide') delete s.style; else delete carousel.style; changed({ strip: true }); renderStylePane(); };
    $('#st-all') && ($('#st-all').onclick = () => {
      project.carousels.forEach((c) => (c.style = { ...(carousel.style || {}) }));
      scheduleSave(project);
      toast('Style applied to every carousel in this project');
    });
    $('#st-save').onclick = async () => {
      const name = prompt('Name for this look', `${look().name} (custom)`);
      if (!name) return;
      const merged = { ...look(), ...(carousel.style || {}) };
      const nl = { ...Object.fromEntries(Object.entries(merged).filter(([k]) => k !== 'default')), id: uid(), name, default: false };
      looks.push(nl);
      await saveLooks(looks);
      carousel.lookId = nl.id;
      delete carousel.style;
      changed({ strip: true });
      renderStylePane();
      toast(`Saved look "${name}"`);
    };
  }

  function renderPostPane() {
    $('#pane-post').innerHTML = `
      <div class="field"><label>Carousel name</label><input id="p-title" value="${esc(carousel.title)}" /></div>
      <div class="field"><label>Speaker label</label><input id="p-speaker" value="${esc(carousel.speaker || '')}" /></div>
      <div class="field"><label>Caption</label><textarea id="p-caption" rows="8">${esc(carousel.caption)}</textarea></div>
      <div class="field"><label>Hashtags</label><input id="p-tags" value="${esc(carousel.hashtags.map((h) => '#' + h).join(' '))}" /></div>
      <button class="btn ghost small-btn" id="p-copy">Copy caption + hashtags</button>
      <div class="field"><label>Look for this carousel</label>
        <select id="p-look"><option value="">Project default</option>${looks.map((l) => `<option value="${l.id}" ${carousel.lookId === l.id ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select>
        <p class="muted small"><a href="#/looks">Edit looks (logo, colors, fonts)…</a></p>
      </div>`;
    $('#p-title').oninput = (e) => { carousel.title = e.target.value; scheduleSave(project); };
    $('#p-speaker').oninput = (e) => { carousel.speaker = e.target.value; changed({ strip: true }); };
    $('#p-caption').oninput = (e) => { carousel.caption = e.target.value; scheduleSave(project); };
    $('#p-tags').oninput = (e) => {
      carousel.hashtags = e.target.value.split(/[\s,]+/).map((h) => h.replace(/^#/, '')).filter(Boolean);
      scheduleSave(project);
    };
    $('#p-copy').onclick = () => copyCaption(carousel);
    $('#p-look').onchange = (e) => {
      if (e.target.value) carousel.lookId = e.target.value;
      else delete carousel.lookId;
      changed({ strip: true });
    };
  }

  async function renderTranscriptPane() {
    const pane = $('#pane-transcript');
    if (!transcript) {
      pane.innerHTML = '<p class="muted">Loading transcript…</p>';
      transcript = await api(`/api/projects/${pid}/transcript`);
    }
    pane.innerHTML = `
      <input id="t-search" placeholder="Search the transcript…" />
      <p class="muted small">Click + to add a line as a new quote slide after the current one. Click a time to choose a frame there. Tip: select part of a line first to add only that part.</p>
      <div class="t-lines" id="t-lines"></div>`;
    const list = $('#t-lines');
    const near = carousel.slides[cur]?.time ?? 0;
    const draw = (q) => {
      const ql = q.trim().toLowerCase();
      const lines = transcript.lines.filter((l) => !ql || l.text.toLowerCase().includes(ql)).slice(0, 400);
      list.innerHTML = lines
        .map((l) => `<div class="t-line ${Math.abs(l.s - near) < 30 ? 'near' : ''}" data-s="${l.s}" data-e="${l.e}"><a href="#" class="ts">${fmt(l.s)}</a><span class="t-text">${esc(l.text)}</span><button class="add" title="Add as slide">+</button></div>`)
        .join('');
      $$('.t-line', list).forEach((row) => {
        $('.ts', row).onclick = (e) => { e.preventDefault(); openFramePicker(Number(row.dataset.s)); };
        $('.add', row).onclick = async () => {
          const sel = window.getSelection().toString().trim();
          const text = sel && row.contains(window.getSelection().anchorNode) ? sel : $('.t-text', row).textContent;
          await addQuote(text, Number(row.dataset.s), Number(row.dataset.e));
        };
      });
      if (!ql) $('.t-line.near', list)?.scrollIntoView({ block: 'center' });
    };
    $('#t-search').oninput = (e) => draw(e.target.value);
    draw('');
  }

  async function addQuote(text, s, e) {
    const clean = text.charAt(0).toUpperCase() + text.slice(1);
    const t = s + Math.min(1, (e - s) / 3);
    const { frame } = await api(`/api/projects/${pid}/frame`, { method: 'POST', body: { time: t } });
    const prevCrop = carousel.slides[cur]?.crop;
    carousel.slides.splice(cur + 1, 0, {
      id: uid(), kind: 'quote', text: clean, original: clean, time: s, end: e, verified: true,
      frame, frameTime: t, candidates: [{ time: t, frame }], crop: prevCrop ? { ...prevCrop } : { x: 0.5, y: 0.4, zoom: 1 },
    });
    cur++;
    changed({ strip: true, pane: true });
    updatePos();
    switchPane('slide');
    toast('Slide added');
  }

  function switchPane(name) {
    $$('.side .tab').forEach((t) => t.classList.toggle('active', t.dataset.pane === name));
    $$('.side .pane').forEach((p) => (p.hidden = p.id !== `pane-${name}`));
    if (name === 'post') renderPostPane();
    if (name === 'style') renderStylePane();
    if (name === 'transcript') renderTranscriptPane();
    if (name === 'slide') renderSlidePane();
  }
  $$('.side .tab').forEach((t) => (t.onclick = () => switchPane(t.dataset.pane)));

  // frame picker modal (scrub the downloaded video, grab a full-res frame server-side)
  function openFramePicker(t) {
    const s = carousel.slides[cur];
    const modal = document.createElement('div');
    modal.className = 'modal';
    modal.innerHTML = `<div class="modal-box">
      <h3>Pick a frame</h3>
      <video id="fp-video" src="/data/projects/${pid}/video.mp4" preload="auto" muted playsinline></video>
      <input type="range" id="fp-range" min="${Math.max(0, t - 60)}" max="${t + 60}" step="0.04" value="${t}" />
      <div class="row center">
        <button class="btn ghost" data-d="-5">-5s</button><button class="btn ghost" data-d="-1">-1s</button><button class="btn ghost" data-d="-0.2">-⅕s</button>
        <span id="fp-time" class="mono"></span>
        <button class="btn ghost" data-d="0.2">+⅕s</button><button class="btn ghost" data-d="1">+1s</button><button class="btn ghost" data-d="5">+5s</button>
      </div>
      <div class="row right"><button class="btn ghost" id="fp-cancel">Cancel</button><button class="btn primary" id="fp-use">Use this frame</button></div>
    </div>`;
    document.body.appendChild(modal);
    const v = $('#fp-video', modal);
    const range = $('#fp-range', modal);
    const seek = (to) => {
      to = Math.max(0, to);
      if (to < Number(range.min) || to > Number(range.max)) { range.min = Math.max(0, to - 60); range.max = to + 60; }
      range.value = to;
      v.currentTime = to;
      $('#fp-time', modal).textContent = fmt(to) + '.' + String(Math.floor((to % 1) * 10));
    };
    v.addEventListener('loadedmetadata', () => seek(t), { once: true });
    range.oninput = () => seek(Number(range.value));
    $$('[data-d]', modal).forEach((b) => (b.onclick = () => seek(Number(range.value) + Number(b.dataset.d))));
    const close = () => modal.remove();
    $('#fp-cancel', modal).onclick = close;
    modal.onclick = (e) => e.target === modal && close();
    $('#fp-use', modal).onclick = async () => {
      $('#fp-use', modal).disabled = true;
      const time = Number(range.value);
      const { frame } = await api(`/api/projects/${pid}/frame`, { method: 'POST', body: { time } });
      s[pk().f] = frame;
      s[pk().t] = time;
      s.candidates = [{ time, frame }, ...(s.candidates || []).filter((c) => c.frame !== frame)].slice(0, 6);
      close();
      changed({ pane: true });
    };
  }

  // drag to pan / wheel to zoom on the stage
  const wrap = $('#stage-wrap');
  let drag = null;
  wrap.addEventListener('pointerdown', (e) => {
    const s = carousel.slides[cur];
    if (stackedNow()) {
      const r = stage.getBoundingClientRect();
      const p = imageBox(look(), s, ((e.clientY - r.top) * H) / r.height).panel;
      if (p !== panel) { panel = p; renderSlidePane(); }
    }
    drag = { x: e.clientX, y: e.clientY, crop: { ...panelCrop(s) } };
    wrap.setPointerCapture(e.pointerId);
  });
  wrap.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const s = carousel.slides[cur];
    const rect = stage.getBoundingClientRect();
    const k = W / rect.width; // css px -> slide px
    const box = imageBox(look(), s, panel ? H : 0);
    const cr = panelCrop(s);
    // approximate: moving by the box width pans by 1/zoom of the visible image fraction
    const img = $$('.cands img').find((i) => i.dataset.frame === panelFrame(s)) || { naturalWidth: 1920, naturalHeight: 1080 };
    const iw = img.naturalWidth || 1920, ih = img.naturalHeight || 1080;
    const scale = Math.max(box.w / iw, box.h / ih) * (drag.crop.zoom || 1);
    cr.x = Math.min(1, Math.max(0, drag.crop.x - ((e.clientX - drag.x) * k) / scale / iw));
    cr.y = Math.min(1, Math.max(0, drag.crop.y - ((e.clientY - drag.y) * k) / scale / ih));
    draw();
  });
  const endDrag = () => {
    if (!drag) return;
    drag = null;
    changed({ pane: true });
  };
  wrap.addEventListener('pointerup', endDrag);
  wrap.addEventListener('pointercancel', endDrag);
  wrap.addEventListener('wheel', (e) => {
    e.preventDefault();
    const cr = panelCrop(carousel.slides[cur]);
    cr.zoom = Math.min(4, Math.max(1, (cr.zoom || 1) * (e.deltaY < 0 ? 1.06 : 1 / 1.06)));
    draw();
    clearTimeout(wrap._t);
    wrap._t = setTimeout(() => changed({ pane: true }), 300);
  }, { passive: false });

  wrap.addEventListener('dblclick', () => { switchPane('slide'); $('#s-text')?.focus(); });

  const onKey = (e) => {
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
    if (e.key === 'ArrowLeft') select(cur - 1);
    if (e.key === 'ArrowRight') select(cur + 1);
  };
  document.addEventListener('keydown', onKey);
  onLeave(() => document.removeEventListener('keydown', onKey));

  $('#prev').onclick = () => select(cur - 1);
  $('#next').onclick = () => select(cur + 1);
  $('#dl-zip').onclick = (e) => downloadCarousels(project, [carousel], looks, e.target);
  $('#dl-png').onclick = async () => {
    await draw();
    const a = document.createElement('a');
    a.href = stage.toDataURL('image/png');
    a.download = `${slug(carousel.title)}-slide-${cur + 1}.png`;
    a.click();
  };

  // Warn when the visible part of the frame is enlarged past the video's real resolution.
  async function updateZoomWarn() {
    const s = carousel.slides[cur];
    const bottom = panel && stackedNow();
    const img = await loadImage(bottom ? frameUrl2(project, s) : frameUrl(project, s));
    const el = $('#zoom-warn');
    if (!el || !img) return;
    const box = imageBox(look(), s, bottom ? H : 0);
    const enlarged = Math.max(box.w / img.naturalWidth, box.h / img.naturalHeight) * (panelCrop(s).zoom || 1);
    el.hidden = enlarged <= 1.25;
    el.textContent = project.hq?.[panelFrame(s)]
      ? `Enlarged ${enlarged.toFixed(1)}× past the video's resolution, so it will look soft. Zoom out a little for a crisper result.`
      : `Enlarged ${enlarged.toFixed(1)}× past this frame's resolution. A sharper version is being fetched; if it stays soft, zoom out a little.`;
  }

  watchHq(project, () => { draw(); renderStrip(); });
  renderStrip();
  select(cur);
}

// ---------------- looks ----------------
async function viewLooks() {
  const looks = structuredClone(await getLooks());
  let sel = looks.findIndex((l) => l.default);
  if (sel < 0) sel = 0;
  // sample slides from the most recent ready project, if any
  const projects = await api('/api/projects');
  const ready = projects.find((p) => p.status === 'ready');
  let sample = null;
  if (ready) {
    const p = await api(`/api/projects/${ready.id}`);
    const c = p.carousels[0];
    sample = { project: p, carousel: c, slides: [c.slides[0], c.slides[1] || c.slides[0]] };
  }
  const demo = {
    project: { id: 'demo' },
    carousel: { speaker: '', slides: [] },
    slides: [
      { kind: 'hook', text: 'Your *headline* goes here', subtitle: '', crop: { x: 0.5, y: 0.4, zoom: 1 } },
      { kind: 'quote', text: 'Preview the font, spacing and *highlight color* for a caption.', crop: { x: 0.5, y: 0.4, zoom: 1 } },
    ],
  };
  const smp = sample || demo;

  const render = () => {
    const l = looks[sel];
    app.innerHTML = `
      <div class="looks">
        <aside class="look-list">
          <h2>Looks</h2>
          ${looks.map((x, i) => `<button class="look-item ${i === sel ? 'active' : ''}" data-i="${i}">${esc(x.name)}${x.default ? ' <span class="badge">default</span>' : ''}</button>`).join('')}
          <button class="btn ghost" id="new-look">+ New look</button>
        </aside>
        <section class="look-edit panel">
          <div class="grid2">
            <div class="field"><label>Name</label><input data-k="name" value="${esc(l.name)}" /></div>
            <div class="field"><label>Layout</label><select data-k="layout">${Object.entries(LAYOUTS).map(([k, v]) => `<option value="${k}" ${l.layout === k ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></div>
            <div class="field"><label>Headline font</label><select data-k="headingFont">${FONTS.map((f) => `<option ${l.headingFont === f ? 'selected' : ''}>${f}</option>`).join('')}</select></div>
            <div class="field"><label>Quote font</label><select data-k="bodyFont">${FONTS.map((f) => `<option ${l.bodyFont === f ? 'selected' : ''}>${f}</option>`).join('')}</select></div>
            <div class="field"><label>Quote weight</label><select data-k="bodyWeight" data-num="1">${[400, 500, 600, 700, 800].map((w) => `<option ${Number(l.bodyWeight) === w ? 'selected' : ''}>${w}</option>`).join('')}</select></div>
            <div class="field"><label>Text size</label><input type="range" data-k="textScale" data-num="1" min="0.7" max="1.3" step="0.05" value="${l.textScale ?? 1}" /></div>
            <div class="field colors"><label>Colors</label>
              <span><input type="color" data-k="bg" value="${l.bg}" /> Background</span>
              <span><input type="color" data-k="text" value="${l.text}" /> Text</span>
              <span><input type="color" data-k="accent" value="${l.accent}" /> Accent</span>
            </div>
            <div class="field"><label>Image filter</label><select data-k="imageFilter">${['none', 'bw', 'warm', 'dim'].map((f) => `<option ${l.imageFilter === f ? 'selected' : ''}>${f}</option>`).join('')}</select></div>
            <div class="field"><label>Handle</label><input data-k="handle" value="${esc(l.handle || '')}" placeholder="Instagram handle" /></div>
            <div class="field"><label>Display name <span class="muted">(Post layout)</span></label><input data-k="name_label" value="${esc(l.name_label || '')}" placeholder="Uses the speaker if empty" /></div>
            <div class="field"><label>Logo</label>
              <div class="row">${l.logo ? `<img src="${esc(l.logo)}" class="logo-prev" />` : ''}<input type="file" id="logo-file" accept="image/*" />${l.logo ? '<button class="btn ghost small-btn" id="logo-rm">Remove</button>' : ''}</div></div>
            <div class="field"><label>Swipe prompt on first slide</label><input data-k="swipeCta" value="${esc(l.swipeCta || '')}" placeholder="Leave empty to hide" /></div>
          </div>
          <div class="checks">
            <label class="check"><input type="checkbox" data-k="showCounter" ${l.showCounter ? 'checked' : ''} /> Slide numbers</label>
            ${l.layout === 'stacked' ? `<label class="check"><input type="checkbox" data-k="showHandle" ${l.showHandle ? 'checked' : ''} /> Show handle</label>` : ''}
            <label class="check"><input type="checkbox" data-k="showSpeaker" ${l.showSpeaker ? 'checked' : ''} /> Speaker name</label>
            <label class="check"><input type="checkbox" data-k="showQuoteMark" ${l.showQuoteMark ? 'checked' : ''} /> Quote mark</label>
            <label class="check"><input type="checkbox" data-k="uppercaseHook" ${l.uppercaseHook ? 'checked' : ''} /> UPPERCASE headline</label>
          </div>
          <div class="row">
            <button class="btn primary" id="save-look">Save looks</button>
            <button class="btn ghost" id="default-look" ${l.default ? 'disabled' : ''}>Make default</button>
            <button class="btn ghost" id="dup-look">Duplicate</button>
            <button class="btn ghost danger" id="del-look" ${looks.length < 2 ? 'disabled' : ''}>Delete</button>
          </div>
        </section>
        <section class="look-preview">
          <canvas id="lp1" width="${W}" height="${H}"></canvas>
          <canvas id="lp2" width="${W}" height="${H}"></canvas>
          <p class="muted small">${sample ? `Preview uses “${esc(sample.carousel.title)}”` : 'Generate a project to preview with your own frames.'}</p>
        </section>
      </div>`;
    const preview = () => {
      smp.slides.forEach((s, i) =>
        renderSlide($(`#lp${i + 1}`), { slide: s, carousel: smp.carousel, look: looks[sel], frameUrl: sample ? frameUrl(smp.project, s) : null, frameUrl2: sample ? frameUrl2(smp.project, s) : null, index: i, total: 6 })
      );
    };
    preview();
    $$('.look-item').forEach((b) => (b.onclick = () => { sel = Number(b.dataset.i); render(); }));
    $$('[data-k]').forEach((input) => {
      const ev = input.type === 'checkbox' || input.tagName === 'SELECT' ? 'change' : 'input';
      input.addEventListener(ev, () => {
        const k = input.dataset.k;
        looks[sel][k] = input.type === 'checkbox' ? input.checked : input.dataset.num ? Number(input.value) : input.value;
        if (k === 'layout') return render();
        preview();
        if (k === 'name') $(`.look-item[data-i="${sel}"]`).firstChild.textContent = input.value;
      });
    });
    $('#logo-file').onchange = async (e) => {
      const fd = new FormData();
      fd.append('logo', e.target.files[0]);
      const { url } = await api('/api/logo', { method: 'POST', body: fd });
      looks[sel].logo = url;
      render();
    };
    $('#logo-rm') && ($('#logo-rm').onclick = () => { looks[sel].logo = ''; render(); });
    $('#save-look').onclick = async () => { await saveLooks(structuredClone(looks)); toast('Looks saved'); };
    $('#default-look').onclick = () => { looks.forEach((x, i) => (x.default = i === sel)); render(); };
    $('#dup-look').onclick = () => { looks.push({ ...structuredClone(looks[sel]), id: uid(), name: looks[sel].name + ' copy', default: false }); sel = looks.length - 1; render(); };
    $('#del-look').onclick = () => {
      const wasDefault = looks[sel].default;
      looks.splice(sel, 1);
      sel = 0;
      if (wasDefault) looks[0].default = true;
      render();
    };
    $('#new-look').onclick = () => {
      looks.push({ ...structuredClone(DEFAULT_LOOK), libraryVersion: 2, id: uid(), name: 'New look', default: false });
      sel = looks.length - 1;
      render();
    };
  };
  render();
}

route();
