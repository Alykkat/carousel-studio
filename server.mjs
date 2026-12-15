// The local editor: static UI + a small JSON API over the projects the CLI creates.
// Started by `carousel-studio serve`. Listens on 127.0.0.1 only.
import express from 'express';
import http from 'node:http';
import multer from 'multer';
import { existsSync } from 'node:fs';
import { readFile, writeFile, rm, rename, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { toLines } from './lib/transcript.mjs';
import { applyCorrections } from './public/lib/corrections.js';
import { ensureFrame } from './lib/frames.mjs';
import { upgradeFrames, framesInUse, needsWork } from './lib/hq.mjs';
import { storage, previews } from './lib/storage.mjs';
import { readSide, withLock, hasProjectJob, projectJob } from './lib/store.mjs';
import { DATA, pdir, load, update, listProjects, ConflictError } from './lib/store.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const { version } = require('./package.json');
export const APP_ID = 'carousel-studio';

export async function startServer({ port = 4317 } = {}) {
  const app = express();
  app.disable('x-powered-by');

  // Local-only app: refuse other Host names (DNS rebinding) and writes from other origins (a web
  // page posting to localhost). Browsers always send Origin on cross-site writes; requests
  // without one come from local programs (the CLI, curl), which are allowed.
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
  app.use((req, res, next) => {
    if (!local.test(req.headers.host || '')) return res.status(403).send('Forbidden host');
    const origin = req.headers.origin;
    if (!['GET', 'HEAD'].includes(req.method) && origin && origin !== `http://${req.headers.host}`) return res.status(403).send('Forbidden origin');
    next();
  });

  app.use(express.json({ limit: '20mb' }));
  // dotfiles: 'allow' because the install folder itself may sit under a dot-folder (~/.something).
  app.use(express.static(path.join(ROOT, 'public'), { dotfiles: 'allow' }));
  app.get('/vendor/jszip.min.js', (req, res) => res.sendFile(require.resolve('jszip/dist/jszip.min.js'), { dotfiles: 'allow' }));
  // Only media is served from the data folder (frames, videos, contact sheets, logos), never
  // project JSON, transcripts or downloaded tools.
  app.use('/data', (req, res, next) => (/^\/(projects\/[0-9a-f-]{36}\/(frames\/[\w-]+\.jpg|video\.mp4|sheets\/[\w.-]+\.jpg)|logos\/[\w.-]+\.(png|jpe?g|webp|gif))$/i.test(req.path) ? next() : res.status(404).end()));
  app.use('/data', express.static(DATA, { maxAge: '1h', dotfiles: 'allow', index: false }));
  await mkdir(path.join(DATA, 'logos'), { recursive: true });

  const wrap = (fn) => (req, res) =>
    fn(req, res).catch((e) => {
      console.error(e);
      res.status(500).json({ error: e.message });
    });
  const get = (id) => load(id, { exact: true });

  // Sharper stills (lib/hq.mjs) for frames in use, fetched in the background: one job per
  // project; a request while it runs makes it go round once more for newly chosen frames.
  const hqJobs = new Map();
  function kickHq(id) {
    const job = hqJobs.get(id);
    if (job) return void (job.again = true);
    const j = { again: false };
    hqJobs.set(id, j);
    (async () => {
      do {
        j.again = false;
        const p = await load(id, { exact: true });
        if (!p || p.status !== 'ready') break;
        await upgradeFrames(p, undefined, { log: (m) => console.log(`[${id.slice(0, 8)}] ${m}`) });
      } while (j.again);
    })()
      .catch((e) => console.error(e))
      .finally(() => hqJobs.delete(id));
  }
  async function hqStatus(p) {
    const side = await readSide(p.id, 'hq.json');
    const pending = framesInUse(p).filter((f) => needsWork(p, side, f)).length;
    if (pending) kickHq(p.id);
    return { done: side.done || {}, pending };
  }

  // Lets `serve` recognise an already-running editor instead of starting a second one.
  app.get('/api/info', (req, res) => res.json({ app: APP_ID, version, dataDir: DATA, pid: process.pid }));

  app.get('/api/projects', wrap(async (req, res) => {
    res.json((await listProjects()).map((p) => ({
      id: p.id,
      title: p.meta.title,
      channel: p.meta.channel,
      sourceType: p.source.type,
      thumbnail: p.carousels?.[0]?.slides?.[0]?.frame ? `/data/projects/${p.id}/${p.carousels[0].slides[0].frame}` : p.meta.thumbnail,
      status: p.status,
      count: p.carousels?.length || 0,
      createdAt: p.createdAt,
    })));
  }));

  app.get('/api/projects/:id/storage', wrap(async (req, res) => {
    const p = await get(req.params.id);
    if (!p || p.id !== req.params.id) return res.sendStatus(404);
    res.json(await storage(p));
  }));

  app.post('/api/projects/:id/cleanup', wrap(async (req, res) => {
    const id = req.params.id;
    if (!(await get(id))) return res.sendStatus(404);
    await withLock(id, async () => {
      const p = await get(id);
      if (!p || p.id !== id) return res.sendStatus(404);
      if (p.status !== 'ready' || await hasProjectJob(id)) return res.status(409).json({ error: 'Project is busy.' });
      res.json(await storage(p, true));
    });
  }));

  // express.static already handled cache hits. Only recreate known candidate frames.
  const rebuilding = new Map();
  app.get('/data/projects/:id/frames/:name', wrap(async (req, res) => {
    const { id, name } = req.params;
    const p = await get(id);
    const time = p && p.id === id ? previews(p).get('frames/' + name) : null;
    if (time == null || !existsSync(path.join(pdir(id), 'video.mp4'))) return res.sendStatus(404);
    const key = id + '/' + name;
    if (!rebuilding.has(key)) {
      rebuilding.set(key, ensureFrame(pdir(id), path.join(pdir(id), 'video.mp4'), time)
        .finally(() => rebuilding.delete(key)));
    }
    const frame = await rebuilding.get(key);
    res.sendFile(path.join(pdir(id), frame), { dotfiles: 'allow' });
  }));

  app.get('/api/projects/:id', wrap(async (req, res) => {
    const p = await get(req.params.id);
    if (!p) return res.status(404).json({ error: 'Not found' });
    res.json({ ...p, hq: (await hqStatus(p)).done });
  }));

  app.get('/api/projects/:id/hq', wrap(async (req, res) => {
    const p = await get(req.params.id);
    if (!p) return res.status(404).json({ error: 'Not found' });
    res.json(await hqStatus(p));
  }));

  // Save from the editor. `rev` must match the saved project; otherwise it changed elsewhere
  // (usually the agent) and the editor reloads instead of overwriting that work.
  app.put('/api/projects/:id', wrap(async (req, res) => {
    const b = req.body;
    const frameOk = (f) => f == null || /^frames\/\d+\.jpg$/.test(f);
    if (b.carousels != null) {
      const ok = Array.isArray(b.carousels) && b.carousels.every((c) => /^[a-z0-9]+$/i.test(c?.id || '') && Array.isArray(c.slides)
        && c.slides.every((s) => frameOk(s?.frame) && frameOk(s?.frame2) && (s.candidates || []).every((x) => frameOk(x?.frame))));
      if (!ok) return res.status(400).json({ error: 'Invalid carousel data' });
    }
    if (!(await get(req.params.id))) return res.status(404).json({ error: 'Not found' });
    try {
      // check and write in one locked step, so two saves can't both pass the same rev
      const p = await update(req.params.id, (p) => {
        if (b.rev !== (p.rev || 0)) throw new ConflictError(p.rev || 0);
        if (b.carousels) p.carousels = b.carousels;
        if ('lookId' in b) p.lookId = b.lookId;
        if (Array.isArray(b.corrections)) p.corrections = b.corrections;
      });
      res.json({ ok: true, rev: p.rev });
      hqStatus(p).catch(() => {}); // newly chosen frames get sharp versions too
    } catch (e) {
      if (e instanceof ConflictError) return res.status(409).json({ error: 'This project was changed outside the editor.', rev: e.rev });
      throw e;
    }
  }));

  app.delete('/api/projects/:id', wrap(async (req, res) => {
    const p = await get(req.params.id);
    if (!p) return res.status(404).json({ error: 'Not found' });
    if (p.id !== req.params.id) return res.sendStatus(404);
    const id = req.params.id;
    await withLock(id, async () => {
      const fresh = await get(id);
      if (!fresh) return res.sendStatus(404);
      if (!['ready', 'error'].includes(fresh.status) || await hasProjectJob(id) ||
          hqJobs.has(id) || [...rebuilding.keys()].some(key => key.startsWith(id + '/'))) {
        return res.status(409).json({ error: 'Project is processing. Try again shortly.' });
      }
      await rm(pdir(id), { recursive: true, force: true, maxRetries: 3 });
      res.json({ ok: true });
    });
  }));

  // Grab a full-resolution frame at any time (frame picker / scrubbing).
  app.post('/api/projects/:id/frame', wrap(async (req, res) => {
    const p = await get(req.params.id);
    if (!p) return res.status(404).json({ error: 'Not found' });
    const t = Number(req.body.time);
    if (!Number.isFinite(t) || t < 0) return res.status(400).json({ error: 'time required' });
    res.json({ frame: await projectJob(p.id, () => ensureFrame(pdir(p.id), path.join(pdir(p.id), 'video.mp4'), t)), time: t });
  }));

  app.get('/api/projects/:id/transcript', wrap(async (req, res) => {
    const p = await get(req.params.id);
    if (!p) return res.status(404).json({ error: 'Not found' });
    const f = path.join(pdir(p.id), 'transcript.json');
    if (!existsSync(f)) return res.json({ words: [], lines: [] });
    const words = JSON.parse(await readFile(f, 'utf8'));
    const lines = toLines(words);
    if (p.corrections?.length) for (const l of lines) l.text = applyCorrections(l.text, p.corrections);
    res.json({ words, lines });
  }));

  // ---------- looks (brand kits) ----------
  const LOOKS = path.join(DATA, 'looks.json');
  app.get('/api/looks', wrap(async (req, res) => res.json(existsSync(LOOKS) ? JSON.parse(await readFile(LOOKS, 'utf8')) : [])));
  app.put('/api/looks', wrap(async (req, res) => {
    if (!Array.isArray(req.body)) return res.status(400).json({ error: 'array expected' });
    await writeFile(LOOKS, JSON.stringify(req.body, null, 2));
    res.json({ ok: true });
  }));
  const IMAGE = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif' };
  const logoUpload = multer({ dest: path.join(DATA, 'logos'), limits: { fileSize: 5e6 } });
  app.post('/api/logo', logoUpload.single('logo'), wrap(async (req, res) => {
    if (!req.file) return res.status(400).json({ error: 'no file' });
    const ext = IMAGE[req.file.mimetype];
    if (!ext) {
      await rm(req.file.path, { force: true });
      return res.status(400).json({ error: 'Use a PNG, JPG, WebP or GIF image.' });
    }
    const name = req.file.filename + ext;
    await rename(req.file.path, path.join(DATA, 'logos', name));
    res.json({ url: `/data/logos/${name}` });
  }));

  const server = http.createServer(app);
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => { server.off('error', reject); resolve(); });
  });
  return { server, url: `http://127.0.0.1:${port}` };
}
