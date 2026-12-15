// yt-dlp + ffmpeg helpers.
import { spawn } from 'node:child_process';
import { existsSync, createWriteStream, chmodSync } from 'node:fs';
import { readdir, mkdir, rename, readFile, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { DATA } from './store.mjs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ffmpegStatic from 'ffmpeg-static';
import { labelFile } from './label.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXE = process.platform === 'win32' ? 'yt-dlp.exe' : 'yt-dlp';
const ASSET =
  process.platform === 'win32' ? 'yt-dlp.exe'
  : process.platform === 'darwin' ? 'yt-dlp_macos' // universal (Intel + Apple Silicon)
  : process.arch === 'arm64' ? 'yt-dlp_linux_aarch64'
  : 'yt-dlp_linux';

// Resolve yt-dlp: env override, a copy in the repo or data dir, else download the
// official standalone binary into the data dir on first use (no Python needed).
let ytdlpPromise = null;
export function ytdlp() {
  if (process.env.YTDLP_BIN) return Promise.resolve(process.env.YTDLP_BIN);
  for (const p of [path.join(ROOT, 'bin', EXE), path.join(DATA, 'bin', EXE)]) if (existsSync(p)) return Promise.resolve(p);
  if (!ytdlpPromise) {
    ytdlpPromise = (async () => {
      const dest = path.join(DATA, 'bin', EXE);
      await mkdir(path.dirname(dest), { recursive: true });
      // Resolve the latest release tag once, so the binary and its checksum come from the same release.
      const rel = await fetch('https://github.com/yt-dlp/yt-dlp/releases/latest', { redirect: 'manual' });
      const tag = (rel.headers.get('location') || '').split('/tag/')[1];
      if (!tag) throw new Error('Could not find the latest yt-dlp release. Install yt-dlp yourself and set YTDLP_BIN.');
      const base = `https://github.com/yt-dlp/yt-dlp/releases/download/${tag}/`;
      console.log(`Downloading yt-dlp ${tag} (${ASSET})…`);
      const sums = await fetch(base + 'SHA2-256SUMS').then((r) => (r.ok ? r.text() : ''));
      const want = sums.split('\n').map((l) => l.trim().split(/\s+/)).find((p) => p[1] === ASSET)?.[0];
      const res = await fetch(base + ASSET);
      if (!res.ok) throw new Error(`Could not download yt-dlp (${res.status})`);
      await pipeline(Readable.fromWeb(res.body), createWriteStream(dest + '.part'));
      const got = createHash('sha256').update(await readFile(dest + '.part')).digest('hex');
      if (!want || got !== want) {
        await rm(dest + '.part', { force: true });
        throw new Error('The downloaded yt-dlp failed its checksum check. Try again, or install yt-dlp yourself and set YTDLP_BIN.');
      }
      await rename(dest + '.part', dest);
      if (process.platform !== 'win32') chmodSync(dest, 0o755);
      return dest;
    })();
    ytdlpPromise.catch(() => (ytdlpPromise = null));
  }
  return ytdlpPromise;
}
// Bundled ffmpeg (downloaded by ffmpeg-static at install), else FFMPEG_BIN, else ffmpeg on PATH.
export const FFMPEG = process.env.FFMPEG_BIN || (ffmpegStatic && existsSync(ffmpegStatic) ? ffmpegStatic : 'ffmpeg');

// timeoutMs: kill the process if it takes longer (for steps that talk to the network).
export function run(cmd, args, { onLine, cwd, timeoutMs } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd, windowsHide: true });
    if (timeoutMs) {
      const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs);
      child.on('close', () => clearTimeout(timer));
    }
    let out = '';
    let err = '';
    const feed = (d) => {
      if (!onLine) return;
      for (const line of String(d).split(/[\r\n]+/)) if (line.trim()) onLine(line);
    };
    child.stdout.on('data', (d) => { out += d; feed(d); });
    child.stderr.on('data', (d) => { err += d; feed(d); });
    child.on('error', reject);
    child.on('close', (code) =>
      code === 0 ? resolve(out) : reject(new Error(`${path.basename(cmd)} exited ${code}: ${err.slice(-1500)}`))
    );
  });
}

export const YT_COMMON = ['--js-runtimes', `node:${process.execPath}`, '--no-warnings', '--no-playlist', '--ffmpeg-location', FFMPEG];

export async function probeYoutube(url) {
  const out = await run(await ytdlp(), [...YT_COMMON, '-J', '--skip-download', url]);
  const j = JSON.parse(out);
  const hasEn = (obj) => Object.keys(obj || {}).some((k) => k === 'en' || k.startsWith('en-') || k.startsWith('en'));
  return {
    id: j.id,
    title: j.title,
    channel: j.channel || j.uploader,
    duration: j.duration,
    thumbnail: j.thumbnail,
    webpage_url: j.webpage_url,
    width: j.width,
    height: j.height,
    hasCaptions: hasEn(j.subtitles) || hasEn(j.automatic_captions),
    hasManualCaptions: hasEn(j.subtitles),
    description: (j.description || '').slice(0, 2000),
    chapters: (j.chapters || []).map((c) => ({ title: c.title, start: c.start_time })),
  };
}

export async function downloadCaptions(url, dir) {
  await run(await ytdlp(), [
    ...YT_COMMON,
    '--skip-download',
    '--write-subs',
    '--write-auto-subs',
    '--sub-langs', 'en,en-orig,en-US,en-GB,en.*',
    '--sub-format', 'json3/vtt/best',
    '-o', path.join(dir, 'captions.%(ext)s'),
    url,
  ]);
  const files = (await readdir(dir)).filter((f) => f.startsWith('captions.'));
  // Prefer manually uploaded English, then auto-generated original-language English.
  const rank = (f) => {
    if (/^captions\.en\.(json3|vtt)$/.test(f)) return 0;
    if (/^captions\.en-(US|GB)\./.test(f)) return 1;
    if (/^captions\.en-orig\./.test(f)) return 2;
    return 3 + (f.endsWith('json3') ? 0 : 1);
  };
  files.sort((a, b) => rank(a) - rank(b));
  return files[0] ? path.join(dir, files[0]) : null;
}

export async function downloadVideo(url, dir, { onProgress } = {}) {
  const out = path.join(dir, 'video.mp4');
  await run(
    await ytdlp(),
    [
      ...YT_COMMON,
      // video-only is all we need for frames; keep it <=1080p mp4 so the browser can scrub it
      '-f', 'bv*[height<=1080][ext=mp4][vcodec^=avc1]/bv*[height<=1080][ext=mp4]/b[height<=1080][ext=mp4]/bv*[height<=1080]',
      '--merge-output-format', 'mp4',
      '--newline',
      '-o', out,
      url,
    ],
    {
      onLine: (line) => {
        const m = line.match(/\[download\]\s+([\d.]+)%/);
        if (m && onProgress) onProgress(Number(m[1]));
      },
    }
  );
  return out;
}

export async function grabFrame(video, t, outFile, { width } = {}) {
  const args = ['-y', '-loglevel', 'error', '-ss', String(Math.max(0, t)), '-i', video, '-frames:v', '1'];
  if (width) args.push('-vf', `scale=${width}:-2`);
  args.push('-q:v', '3', outFile);
  await run(FFMPEG, args);
  return outFile;
}

// Contact sheet: already-extracted frame images -> one tiled, numbered image (for AI frame picking).
// Reuses the cached frames, so nothing is decoded twice and parallel sheets can't clash.
export async function contactSheet(tiles, outFile, { cols = 4, tileW = 480 } = {}) {
  // inputs: the frames, then one number label image per frame (see label.mjs)
  const labelDir = path.join(DATA, 'cache', 'labels');
  const labelFiles = [];
  for (let i = 0; i < tiles.length; i++) labelFiles.push(await labelFile(labelDir, i + 1));
  const inputs = [...tiles, ...labelFiles].flatMap((f) => ['-i', f]);
  const n = tiles.length;
  const labels = tiles
    .map((_, i) => `[${i}:v]scale=${tileW}:-2,drawgrid=w=iw/10:h=ih/10:t=1:c=white@0.22[g${i}];[g${i}][${n + i}:v]overlay=0:0[t${i}]`)
    .join(';');
  const layout = tiles.map((_, i) => `${(i % cols) ? Array.from({ length: i % cols }, () => `w0`).join('+') : '0'}_${Math.floor(i / cols) ? Array.from({ length: Math.floor(i / cols) }, () => `h0`).join('+') : '0'}`).join('|');
  const filter = `${labels};${tiles.map((_, i) => `[t${i}]`).join('')}xstack=inputs=${tiles.length}:layout=${layout}:fill=black[out]`;
  await run(FFMPEG, ['-y', '-loglevel', 'error', ...inputs, '-filter_complex', filter, '-map', '[out]', '-frames:v', '1', '-q:v', '4', outFile]);
  return { file: outFile, tiles };
}

export async function videoDuration(video) {
  // ffmpeg -i prints duration on stderr and exits 1 without an output; parse it.
  return new Promise((resolve) => {
    const child = spawn(FFMPEG, ['-i', video], { windowsHide: true });
    let err = '';
    child.on('error', () => resolve(null));
    child.stderr.on('data', (d) => (err += d));
    child.on('close', () => {
      const m = err.match(/Duration:\s*(\d+):(\d+):([\d.]+)/);
      resolve(m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null);
    });
  });
}

