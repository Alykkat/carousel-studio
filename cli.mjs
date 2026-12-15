#!/usr/bin/env node
// carousel-studio CLI. Driven by a coding agent (Claude Code, Codex, …) through the bundled
// skill: the agent writes the carousels and picks frames with its own model; the CLI does the
// mechanical work (download, transcript, quote checking, frames) and opens the local editor.
//
// Machine-readable results go to stdout as JSON; progress goes to stderr.
import { parseArgs } from 'node:util';
import { readFile, writeFile, mkdir, copyFile, access } from 'node:fs/promises';
import { existsSync, constants, openSync } from 'node:fs';
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const CLI = `node "${path.join(ROOT, 'cli.mjs')}"`;
const out = (obj) => process.stdout.write(JSON.stringify(obj, null, 2) + '\n');
console.log = (...a) => console.error(...a); // keep stdout clean for JSON

const HELP = `carousel-studio: turn a video podcast or YouTube video into Instagram carousels, locally.

Setup:
  doctor                              Check that everything needed works on this machine
  instagram <username>                Add a handle locally without contacting Instagram
  install-skill [--claude] [--codex]  Install the agent skill (default: agents found on this machine)

Making carousels (your agent runs these through the skill):
  ingest <youtube-url|video-file>     Download + transcript. Prints the project id and transcript path.
         [--captions <file.srt|vtt>] [--start mm:ss] [--end mm:ss] [--speakers "<names>"] [--title "<title>"]
  guide [<project>]                   Writing rules + the JSON shape for a draft
  apply <project> <draft.json>        Check quotes against the transcript, grab frames, make contact sheets
  pick <project> <picks.json>         Apply chosen frames and framing

Editing:
  serve [<project>] [--port 4317] [--no-open] [--foreground]
                                      Start the editor in the background (or reuse a running one)
                                      and open it in the browser
  stop                                Stop the background editor
  list                                List projects
  show <project>                      Carousels, slides and contact sheets of a project

Data lives in ${process.env.CAROUSEL_STUDIO_DATA || path.join(os.homedir(), '.carousel-studio')} (set CAROUSEL_STUDIO_DATA to change).`;

const parseTime = (v) => {
  if (v == null || v === '') return undefined;
  const parts = String(v).split(':').map(Number);
  if (parts.some(Number.isNaN)) throw new Error(`Bad time "${v}"`);
  return parts.reduce((a, b) => a * 60 + b, 0);
};

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    port: { type: 'string' },
    'no-open': { type: 'boolean' },
    foreground: { type: 'boolean' },
    captions: { type: 'string' },
    start: { type: 'string' },
    end: { type: 'string' },
    speakers: { type: 'string' },
    title: { type: 'string' },
    claude: { type: 'boolean' },
    codex: { type: 'boolean' },
    help: { type: 'boolean', short: 'h' },
  },
});
const [cmd, ...args] = positionals;
const PORT = Number(values.port || process.env.PORT || 4317);
const editorUrl = (id, port = PORT) => `http://127.0.0.1:${port}/${id ? `#/p/${id}` : ''}`;

async function readJson(file) {
  const text = await readFile(file, 'utf8');
  try {
    return JSON.parse(text);
  } catch (e) {
    throw new Error(`${file} is not valid JSON (${e.message}). Write plain JSON only.`);
  }
}

async function mustLoad(id) {
  if (!id) throw new Error('Pass a project id (see "carousel-studio list").');
  const { load } = await import('./lib/store.mjs');
  const p = await load(id);
  if (!p) throw new Error(`No project "${id}". Run "carousel-studio list".`);
  return p;
}

async function summary(p) {
  const { pdir } = await import('./lib/store.mjs');
  const sheet = (c) => path.join(pdir(p.id), 'sheets', `${c.id}.jpg`);
  return {
    id: p.id,
    title: p.meta.title,
    status: p.status,
    editorUrl: editorUrl(p.id),
    carousels: (p.carousels || []).map((c) => ({
      id: c.id,
      title: c.title,
      contactSheet: existsSync(sheet(c)) ? sheet(c) : null,
      slides: c.slides.map((s, i) => ({ n: i + 1, kind: s.kind, mode: s.mode, text: s.text, text2: s.text2, frame: s.frame, frame2: s.frame2 })),
    })),
  };
}

// What answers on this port: nothing ('free'), our editor for this data folder ('ours', with
// its info), or something else ('other': another program, or an editor for another folder).
async function probe(port) {
  try {
    const r = await fetch(`http://127.0.0.1:${port}/api/info`, { signal: AbortSignal.timeout(1500) });
    const info = await r.json();
    const { DATA } = await import('./lib/store.mjs');
    const same = (x, y) => (process.platform === 'win32' ? x?.toLowerCase() === y.toLowerCase() : x === y);
    return info.app === 'carousel-studio' && same(info.dataDir, DATA) ? { state: 'ours', info } : { state: 'other' };
  } catch (e) {
    return { state: e.cause?.code === 'ECONNREFUSED' ? 'free' : 'other' };
  }
}

function openBrowser(url) {
  if (values['no-open']) return;
  const [bin, argv] = process.platform === 'win32' ? ['explorer.exe', [url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try {
    spawn(bin, argv, { detached: true, stdio: 'ignore', windowsHide: true }).on('error', () => {}).unref();
  } catch {}
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const commands = {
  // Starts the editor as a background process (so it outlives the agent's shell), or reuses one
  // that is already running for this data folder, then opens the browser. --foreground runs the
  // server in this process instead.
  async serve() {
    const id = args[0] ? (await mustLoad(args[0])).id : null;
    const { DATA } = await import('./lib/store.mjs');
    for (let port = PORT; port < PORT + 10; port++) {
      const { state } = await probe(port);
      if (state === 'other') continue;
      const url = editorUrl(id, port);
      if (state === 'ours') {
        openBrowser(url);
        return out({ url, reused: true, note: 'The editor was already running.' });
      }
      if (values.foreground) {
        const { startServer } = await import('./server.mjs');
        try {
          await startServer({ port });
        } catch (e) {
          if (e.code === 'EADDRINUSE') continue;
          throw e;
        }
        out({ url, reused: false, dataDir: DATA, note: 'Running in this process; Ctrl+C stops it.' });
        return openBrowser(url);
      }
      const log = path.join(DATA, 'editor.log');
      const fd = openSync(log, 'a');
      const child = spawn(process.execPath, [path.join(ROOT, 'cli.mjs'), 'serve', '--foreground', '--no-open', '--port', String(port)], { detached: true, stdio: ['ignore', fd, fd], windowsHide: true });
      let exited = false;
      child.on('exit', () => (exited = true));
      child.unref();
      for (let i = 0; i < 80 && !exited; i++) {
        await sleep(250);
        if ((await probe(port)).state === 'ours') {
          openBrowser(url);
          return out({ url, reused: false, pid: child.pid, log, note: 'The editor runs in the background. Stop it with: stop' });
        }
      }
      if (!exited) throw new Error(`The editor did not start in time; see ${log}`);
      // most likely the port was taken in the meantime: try the next one
    }
    throw new Error(`Ports ${PORT}-${PORT + 9} are all in use. Pass --port <n>.`);
  },

  async stop() {
    for (let port = PORT; port < PORT + 10; port++) {
      const { state, info } = await probe(port);
      if (state !== 'ours') continue;
      process.kill(info.pid);
      return out({ stopped: editorUrl(null, port) });
    }
    out({ stopped: null, note: 'No editor is running for this data folder.' });
  },

  async list() {
    const { listProjects } = await import('./lib/store.mjs');
    out((await listProjects()).map((p) => ({ id: p.id, title: p.meta.title, status: p.status, carousels: p.carousels?.length || 0 })));
  },

  async show() {
    out(await summary(await mustLoad(args[0])));
  },

  async ingest() {
    const src = args[0];
    if (!src) throw new Error('Usage: carousel-studio ingest <youtube-url|video-file>');
    const { createProject, pdir, save } = await import('./lib/store.mjs');
    const { prepareSource, reporter } = await import('./lib/pipeline.mjs');
    const { defaultCarouselCount } = await import('./lib/generate.mjs');
    const options = { range: { start: parseTime(values.start) ?? 0, end: parseTime(values.end) }, speakers: values.speakers || '' };
    let p;
    if (/^https?:\/\//.test(src)) {
      const { probeYoutube } = await import('./lib/media.mjs');
      console.error('Looking up video…');
      const meta = await probeYoutube(src);
      if (!options.speakers && meta.channel) options.speakers = meta.channel;
      p = await createProject({ type: 'youtube', url: meta.webpage_url || src }, meta, options);
    } else {
      if (!existsSync(src)) throw new Error(`No such file: ${src}`);
      const meta = { title: values.title || path.basename(src).replace(/\.[^.]+$/, ''), channel: '', chapters: [] };
      p = await createProject({ type: 'upload', filename: path.basename(src) }, meta, options);
      await copyFile(src, path.join(pdir(p.id), 'video.mp4'));
      if (values.captions) {
        p.captionFile = 'captions' + path.extname(values.captions).toLowerCase();
        await copyFile(values.captions, path.join(pdir(p.id), p.captionFile));
      }
      await save(p);
    }
    const r = reporter(p);
    try {
      const { words, range, videoReady } = await prepareSource(p, r);
      await videoReady;
      r.step('drafting', null);
      await save(p);
      out({
        project: p.id,
        title: p.meta.title,
        channel: p.meta.channel,
        speakers: p.options.speakers,
        chapters: p.meta.chapters || [],
        durationSec: Math.round(p.meta.duration),
        range,
        words: words.length,
        suggestedCarousels: defaultCarouselCount(range.end - range.start),
        transcript: path.join(pdir(p.id), 'transcript.txt'),
        next: `Read the transcript, write a draft following "guide", then run: apply ${p.id.slice(0, 8)} <draft.json>`,
      });
    } catch (e) {
      p.status = 'error';
      p.error = e.message;
      await save(p);
      throw e;
    }
  },

  async guide() {
    const { SYSTEM, DRAFT_SHAPE } = await import('./lib/generate.mjs');
    let ctx = '';
    if (args[0]) {
      const p = await mustLoad(args[0]);
      ctx = `\nEpisode: "${p.meta.title}"${p.meta.channel ? ` by ${p.meta.channel}` : ''}\nSpeakers: ${p.options.speakers || 'unknown'}\n`;
    }
    process.stdout.write(`${SYSTEM}
${ctx}
Write the draft as a JSON file in exactly this shape (timestamps are seconds, read from the [mm:ss] markers):
${DRAFT_SHAPE}
Order carousels from strongest to weakest. Aim for 1 carousel per ~8 minutes of video, each with a hook plus 3-5 slides.
Captions with mode "quote" are checked word for word by "apply". A quote that is not verbatim (including one that leaves out words from the middle of a sentence) is rejected and reported back, so you can fix it or switch it to "narration".
`);
  },

  async apply() {
    const [id, file] = args;
    if (!id || !file) throw new Error('Usage: carousel-studio apply <project> <draft.json>');
    const p = await mustLoad(id);
    const { applyDraft } = await import('./lib/pipeline.mjs');
    const { buildSheet, pickMapping, PICK_RULES, PICK_FORMAT } = await import('./lib/frames.mjs');
    const { pdir } = await import('./lib/store.mjs');
    const { carousels, rejected } = await applyDraft(p, await readJson(file));
    const added = [];
    for (const c of carousels) {
      const sheet = await buildSheet(pdir(p.id), path.join(pdir(p.id), 'video.mp4'), c);
      added.push({ carousel: c.id, title: c.title, slides: c.slides.length, contactSheet: sheet, slideMap: pickMapping(c) });
    }
    out({
      project: p.id,
      frameRules: added.length ? PICK_RULES : undefined,
      added,
      rejected,
      next: added.length
        ? `Look at each contactSheet, write picks JSON ${PICK_FORMAT} and run: pick ${p.id.slice(0, 8)} <picks.json>. Then: serve ${p.id.slice(0, 8)}`
        : 'Nothing was added. Fix the rejected quotes (copy the words exactly from the transcript, or use narration) and apply again.',
    });
  },

  async pick() {
    const [id, file] = args;
    if (!id || !file) throw new Error('Usage: carousel-studio pick <project> <picks.json>');
    const p = await mustLoad(id);
    const { applyPicks } = await import('./lib/frames.mjs');
    const { update } = await import('./lib/store.mjs');
    const picks = await readJson(file);
    const done = [];
    await update(p.id, (fresh) => {
      for (const [cid, list] of Object.entries(picks)) {
        const found = fresh.carousels.filter((x) => x.id === cid || x.id.startsWith(cid));
        if (found.length !== 1) throw new Error(found.length ? `"${cid}" matches more than one carousel; use the full id.` : `No carousel "${cid}" in this project.`);
        applyPicks(found[0], Array.isArray(list) ? list : list?.slides);
        done.push(found[0].id);
      }
    });
    // fetch sharp versions of the chosen frames (YouTube's best stream, or the local file)
    const { upgradeFrames } = await import('./lib/hq.mjs');
    const { load } = await import('./lib/store.mjs');
    const sharper = await upgradeFrames(await load(p.id), undefined, { log: (m) => console.error(m) });
    out({ project: p.id, updated: done, sharper, next: `Run: serve ${p.id.slice(0, 8)} (opens the editor in the browser)` });
  },

  async instagram() {
    const { DATA } = await import('./lib/store.mjs');
    const { instagram } = await import('./lib/instagram.mjs');
    out(await instagram(args[0], DATA));
  },

  async 'install-skill'() {
    const home = os.homedir();
    const agents = { claude: path.join(home, '.claude'), codex: path.join(home, '.codex') };
    let chosen = Object.keys(agents).filter((a) => values[a]);
    if (!chosen.length) chosen = Object.keys(agents).filter((a) => existsSync(agents[a]));
    if (!chosen.length) {
      return out({ installed: [], cli: CLI, guide: path.join(ROOT, 'skill', 'SKILL.md'),
        note: 'Read the guide directly and substitute the cli command for {{CLI}}.' });
    }
    const skill = (await readFile(path.join(ROOT, 'skill', 'SKILL.md'), 'utf8')).replaceAll('{{CLI}}', CLI);
    const installed = [];
    for (const a of chosen) {
      const dir = path.join(agents[a], 'skills', 'carousel-studio');
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, 'SKILL.md'), skill);
      installed.push(dir);
    }
    out({ installed, cli: CLI, note: 'Start a new agent session (or restart the agent) so it loads the skill. Then ask: "make carousels from <YouTube link>".' });
  },

  async doctor() {
    const checks = [];
    const check = async (name, fn, required = true) => {
      try {
        checks.push({ name, ok: true, required, detail: (await fn()) || 'ok' });
      } catch (e) {
        checks.push({ name, ok: false, required, detail: e.message });
      }
    };
    await check('node', async () => {
      const major = Number(process.versions.node.split('.')[0]);
      // yt-dlp uses Node as its JavaScript runtime for YouTube, which needs Node 22+
      if (major < 22) throw new Error(`Node ${process.versions.node} is too old; install Node 22 or newer (24 LTS recommended).`);
      return process.versions.node;
    });
    await check('ffmpeg', async () => {
      const { FFMPEG, run } = await import('./lib/media.mjs');
      const filters = await run(FFMPEG, ['-hide_banner', '-filters']);
      for (const f of ['xstack', 'overlay', 'drawgrid', 'scale']) if (!new RegExp(`\\s${f}\\s`).test(filters)) throw new Error(`ffmpeg at ${FFMPEG} lacks the ${f} filter; set FFMPEG_BIN to a full ffmpeg build.`);
      return FFMPEG;
    });
    await check('data folder', async () => {
      const { DATA } = await import('./lib/store.mjs');
      await access(DATA, constants.W_OK);
      return DATA;
    });
    await check('yt-dlp', async () => {
      const { DATA } = await import('./lib/store.mjs');
      const exe = path.join(DATA, 'bin', process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp');
      return process.env.YTDLP_BIN || (existsSync(exe) ? exe : 'not downloaded yet; it downloads automatically (about 20 MB) the first time you use a YouTube link');
    }, false);
    await check('skill', async () => {
      const found = ['.claude', '.codex'].map((d) => path.join(os.homedir(), d, 'skills', 'carousel-studio', 'SKILL.md')).filter(existsSync);
      if (!found.length) throw new Error('Not installed. Run: install-skill');
      const stale = [];
      for (const f of found) if (!(await readFile(f, 'utf8')).includes(CLI)) stale.push(f);
      if (stale.length) throw new Error(`Installed from another folder: ${stale.join(', ')}. Run install-skill again from here.`);
      return found.join(', ');
    }, false);
    await check('editor', async () => {
      const { state } = await probe(PORT);
      return state === 'ours' ? `running at ${editorUrl(null)}` : state === 'free' ? 'not running; start it with: serve' : `port ${PORT} is used by another program (or another data folder's editor); serve picks the next free port`;
    }, false);
    const ok = checks.every((c) => c.ok || !c.required);
    out({ ok, checks });
    if (!ok) process.exitCode = 1;
  },
};

if (!cmd || values.help || !commands[cmd]) {
  process.stderr.write(HELP + '\n');
  process.exit(cmd && !values.help ? 1 : 0);
}
try {
  if (['apply', 'pick'].includes(cmd) && args[0] && args[1]) {
    const { projectJob } = await import('./lib/store.mjs');
    const p = await mustLoad(args[0]);
    await projectJob(p.id, () => commands[cmd]());
  } else {
    await commands[cmd]();
  }
} catch (e) {
  console.error(`Error: ${e.message}`);
  process.exit(1);
}
