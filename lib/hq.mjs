// Sharper stills for the frames a carousel actually shows.
//
// Candidate frames come from the downloaded video, which is small on purpose: an H.264 stream
// every browser can scrub, and YouTube's softest encoding. Once frames are chosen, each one is
// fetched again: from YouTube's best stream (up to 4K, only the needed moment is read), or from
// the local file for uploads. The frames within ±0.15 s of the moment are decoded and the
// sharpest kept (avoids motion blur), skipping any across a cut. Results are recorded in hq.json
// next to project.json, so this never changes the project's rev (and never collides with editor
// saves):
//   done:   frame -> sharp file (what the editor shows)
//   src:    frame -> 'best' (YouTube's best stream, or the file itself for uploads) or
//           'fallback' (a YouTube frame taken from the downloaded video)
//   failed: frame -> time of the last failed attempt; retried after an hour. A YouTube frame
//           that had to fall back to the downloaded video is retried from YouTube too.
import { spawn } from 'node:child_process';
import { mkdtemp, readdir, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { FFMPEG, YT_COMMON, ytdlp, run } from './media.mjs';
import { pdir, readSide, updateSide } from './store.mjs';
import { secondFrame } from '../public/render.js';

const HALF = 0.15; // seconds either side of the moment
const MAX_FRAMES = 40; // enough for 120 fps
const GW = 320, GH = 180; // grayscale size used to measure sharpness and spot cuts
const CUT = 18; // mean brightness change (0-255) that means a different shot
const RETRY_AFTER = 3600e3;
const MAX_JOBS = 3; // ffmpeg fetches at once, across all projects in this process

const timeOf = (rel) => Number(/^frames\/(\d+)\.jpg$/.exec(rel)?.[1]) / 1000;
const youtube = (p) => p.source?.type === 'youtube';
// Separate names, so the browser never shows a cached fallback after the better copy arrives.
const outName = (rel, src) => rel.replace(/\.jpg$/, src === 'fallback' ? '-hqlocal.jpg' : '-hq.jpg');

// Every frame shown on a slide (top and bottom panels).
export function framesInUse(p) {
  const set = new Set();
  for (const c of p.carousels || []) for (const s of c.slides) for (const f of [s.frame, secondFrame(s)]) if (f) set.add(f);
  return [...set].filter((f) => Number.isFinite(timeOf(f)));
}

// Does this frame still need a (better) sharp version, given hq.json?
export function needsWork(p, side, f, now = Date.now()) {
  if (side.failed?.[f] > now - RETRY_AFTER) return false;
  return !side.done?.[f] || side.src?.[f] === 'fallback';
}

// Direct URL of the best video-only stream up to 4K (VP9 preferred: every ffmpeg decodes it).
// It is valid for a few hours; reuse it for an hour.
//
// First without a JavaScript runtime: yt-dlp then asks YouTube as an app that needs no JS
// challenge, and the URL works as printed. With a runtime, some printed URLs only work after
// yt-dlp's own downloader has finished the challenge, so ffmpeg gets 403. Each URL is checked
// before it is used.
const streams = new Map();
async function bestStream(src) {
  const hit = streams.get(src);
  if (hit && Date.now() - hit.at < 3600e3) return hit.url;
  const bin = await ytdlp();
  let why = 'no stream URL';
  for (const extra of [['--no-js-runtimes'], []]) {
    try {
      const out = await run(bin, [...YT_COMMON, ...extra, '-g', '-f', 'bv*[height<=2160][protocol^=http]/bv*[protocol^=http]', '-S', 'res:2160,vcodec:vp9', src], { timeoutMs: 90e3 });
      const url = out.trim().split(/\r?\n/)[0];
      if (!/^https?:\/\//.test(url)) continue;
      const res = await fetch(url, { headers: { range: 'bytes=0-0' }, signal: AbortSignal.timeout(15e3) });
      await res.body?.cancel();
      if (!res.ok) { why = `YouTube answered ${res.status}`; continue; }
      streams.set(src, { url, at: Date.now() });
      return url;
    } catch (e) {
      why = e.message;
    }
  }
  throw new Error(why);
}

// Runs ffmpeg, returns { out, err }. Killed after limitMs, so a stalled download can't hang forever.
function runBuffer(args, limitMs = 120e3) {
  return new Promise((resolve, reject) => {
    const child = spawn(FFMPEG, args, { windowsHide: true });
    const timer = setTimeout(() => child.kill('SIGKILL'), limitMs);
    const out = [];
    let err = '';
    child.stdout.on('data', (d) => out.push(d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', reject);
    child.on('close', (code) => {
      clearTimeout(timer);
      code === 0 ? resolve({ out: Buffer.concat(out), err }) : reject(new Error(`ffmpeg exited ${code}: ${err.slice(-500)}`));
    });
  });
}

// Variance of the Laplacian: higher = sharper.
function sharpness(px) {
  let sum = 0, sq = 0, n = 0;
  for (let y = 1; y < GH - 1; y++) for (let x = 1; x < GW - 1; x++) {
    const i = y * GW + x;
    const v = 4 * px[i] - px[i - 1] - px[i + 1] - px[i - GW] - px[i + GW];
    sum += v; sq += v * v; n++;
  }
  return sq / n - (sum / n) ** 2;
}

function meanDiff(a, b) {
  let d = 0;
  for (let i = 0; i < a.length; i += 4) d += Math.abs(a[i] - b[i]);
  return d / (a.length / 4);
}

// Decode every frame within ±HALF s of t from input (file or URL) into dir and return the path
// of the sharpest one that is still the same shot as the frame at t.
export async function sharpestStill(input, t, dir) {
  const start = Math.max(0, t - HALF);
  const dur = t - start + HALF;
  const { out: gray, err: info } = await runBuffer([
    '-y', '-hide_banner', '-nostats', '-loglevel', 'info',
    ...(/^https?:/.test(input) ? ['-rw_timeout', '30000000'] : []), // give up on a stalled stream after 30 s
    '-ss', start.toFixed(3), '-i', input,
    // a time window, not a frame count, so 24, 30 and 60 fps all centre on t
    // (showinfo reports each frame's time, counted from the seek point)
    '-filter_complex', `[0:v]trim=end=${dur.toFixed(3)},showinfo,split=2[a][b];[b]scale=${GW}:${GH},format=gray[g]`,
    '-map', '[a]', '-fps_mode', 'passthrough', '-frames:v', String(MAX_FRAMES), '-q:v', '2', path.join(dir, '%02d.jpg'),
    '-map', '[g]', '-fps_mode', 'passthrough', '-frames:v', String(MAX_FRAMES), '-f', 'rawvideo', 'pipe:1',
  ]);
  const files = (await readdir(dir)).filter((f) => f.endsWith('.jpg')).sort();
  const n = Math.min(files.length, Math.floor(gray.length / (GW * GH)));
  if (!n) throw new Error('no frames decoded');
  const px = (k) => gray.subarray(k * GW * GH, (k + 1) * GW * GH);
  // the frame at t is the first one at or after it (as when the original frame was grabbed)
  const times = [...info.matchAll(/pts_time:\s*([\d.]+)/g)].map((m) => Number(m[1]));
  let center = times.slice(0, n).findIndex((x) => x >= t - start - 1e-3);
  if (center < 0) center = times.length >= n ? n - 1 : Math.min(n - 1, Math.round(((t - start) / dur) * n));
  let best = center, top = sharpness(px(center));
  for (let k = 0; k < n; k++) {
    if (k === center || meanDiff(px(k), px(center)) > CUT) continue;
    const s = sharpness(px(k));
    if (s > top) { top = s; best = k; }
  }
  return path.join(dir, files[best]);
}

// At most MAX_JOBS fetches at a time in this process.
let active = 0;
const waiting = [];
async function slot(fn) {
  if (active >= MAX_JOBS) await new Promise((r) => waiting.push(r));
  active++;
  try {
    return await fn();
  } finally {
    active--;
    waiting.shift()?.();
  }
}

const running = new Map(); // one fetch per frame at a time, within this process

// Upgrade the given frames (default: all in use) that don't have a sharp version yet.
export async function upgradeFrames(p, frames = framesInUse(p), { concurrency = MAX_JOBS, log } = {}) {
  const dir = pdir(p.id);
  const state = await readSide(p.id, 'hq.json');
  const todo = frames.filter((f) => needsWork(p, state, f));
  if (!todo.length) return { upgraded: 0, failed: 0, fromYoutube: 0 };
  const local = path.join(dir, 'video.mp4');
  let remote = null;
  if (youtube(p)) {
    try {
      remote = await bestStream(p.source.url);
    } catch (e) {
      log?.(`Couldn't reach YouTube's high-quality stream (${e.message.split('\n')[0].slice(0, 120)}); using the downloaded video for now.`);
    }
  }
  let upgraded = 0, failed = 0, fromYoutube = 0, next = 0;
  const one = (f) => slot(async () => {
    const inputs = remote ? [['best', remote], ['fallback', local]] : [[youtube(p) ? 'fallback' : 'best', local]];
    for (const [src, input] of inputs) {
      const tmp = await mkdtemp(path.join(dir, 'frames', '.hq-'));
      try {
        const still = await sharpestStill(input, timeOf(f), tmp);
        // Publish inside the hq.json lock, so a worker in another process (CLI or editor)
        // can't replace a YouTube-quality frame with a fallback.
        await updateSide(p.id, 'hq.json', async (s) => {
          if (src === 'fallback' && s.done?.[f] && s.src?.[f] !== 'fallback') return;
          const out = outName(f, src);
          await rename(still, path.join(dir, out));
          if (s.done?.[f] && s.done[f] !== out) await rm(path.join(dir, s.done[f]), { force: true }); // the fallback it replaces
          (s.done ||= {})[f] = out;
          (s.src ||= {})[f] = src;
          s.failed ||= {};
          if (src === 'fallback') s.failed[f] = Date.now(); // try YouTube again later
          else delete s.failed[f];
        });
        upgraded++;
        if (input === remote) fromYoutube++;
        return;
      } catch {
      } finally {
        await rm(tmp, { recursive: true, force: true });
      }
    }
    await updateSide(p.id, 'hq.json', (s) => { (s.failed ||= {})[f] = Date.now(); });
    failed++;
  });
  const worker = async () => {
    while (next < todo.length) {
      const f = todo[next++];
      const key = `${p.id}:${f}`;
      if (!running.has(key)) running.set(key, one(f).finally(() => running.delete(key)));
      await running.get(key);
    }
  };
  log?.(`Fetching sharper versions of ${todo.length} frames${remote ? ' from YouTube (up to 4K)' : ''}…`);
  await Promise.all(Array.from({ length: Math.min(concurrency, todo.length) }, worker));
  log?.(`Sharper frames: ${upgraded} done${fromYoutube ? ` (${fromYoutube} from YouTube's best stream)` : ''}${failed ? `, ${failed} failed (kept as they were)` : ''}.`);
  return { upgraded, failed, fromYoutube };
}
