// The processing steps the CLI runs for the agent: source + transcript (ingest), then
// verifying the agent's draft and grabbing frames (apply).
import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { downloadCaptions, downloadVideo, videoDuration } from './media.mjs';
import { parseTranscript, toParagraphs, fmtTime } from './transcript.mjs';
import { buildCarousels } from './generate.mjs';
import { extractAllFrames } from './frames.mjs';
import { pdir, save, update } from './store.mjs';

export function reporter(p, { quiet = false } = {}) {
  return {
    log: (msg) => {
      p.log.push({ t: Date.now(), msg });
      if (!quiet) console.log(`[${p.id.slice(0, 8)}] ${msg}`);
      save(p);
    },
    step: (status, pct = null) => {
      p.status = status;
      p.progress = pct;
      save(p);
    },
  };
}

/**
 * Captions/transcript + video. Returns { words, range, videoReady } as soon as the
 * transcript is ready; the video may still be downloading (await videoReady).
 */
export async function prepareSource(p, { log, step }) {
  const dir = pdir(p.id);
  let captionFile = p.captionFile ? path.join(dir, p.captionFile) : null;
  const video = path.join(dir, 'video.mp4');
  let videoReady = Promise.resolve();

  if (p.source.type === 'youtube') {
    step('downloading', null);
    log('Fetching captions…');
    const capP = downloadCaptions(p.source.url, dir);
    if (!existsSync(video)) {
      log('Downloading video (for frames)…');
      p.download = 0;
      videoReady = downloadVideo(p.source.url, dir, {
        onProgress: (pct) => {
          if (Math.abs((p.download || 0) - pct) > 2) {
            p.download = pct;
            save(p);
          }
        },
      }).then(() => {
        p.download = 100;
        log('Video downloaded.');
      });
      videoReady.catch(() => {});
    }
    captionFile = await capP;
    if (!captionFile) throw new Error('This video has no English captions, so there is no transcript to quote from. Use a local video file with --captions <file.srt|vtt> instead.');
    log(`Captions: ${path.basename(captionFile)}`);
  } else if (!captionFile && !existsSync(path.join(dir, 'transcript.json'))) {
    step('transcribing', null);
    log('No captions file supplied – transcribing locally with Whisper (this can take a while)…');
    const { transcribe } = await import('./whisper.mjs');
    const words = await transcribe(video, dir, (pct) => step('transcribing', pct), log);
    await writeFile(path.join(dir, 'transcript.json'), JSON.stringify(words));
  }

  let words;
  if (captionFile) {
    words = parseTranscript(await readFile(captionFile, 'utf8'), path.extname(captionFile).slice(1));
    await writeFile(path.join(dir, 'transcript.json'), JSON.stringify(words));
  } else {
    words = JSON.parse(await readFile(path.join(dir, 'transcript.json'), 'utf8'));
  }
  if (words.length < 50) throw new Error('Transcript is too short to work with.');
  if (!p.meta.duration) {
    await videoReady;
    p.meta.duration = (await videoDuration(video)) || words[words.length - 1].e;
  }
  const range = {
    start: p.options.range?.start ?? 0,
    end: Math.min(p.options.range?.end ?? Infinity, p.meta.duration),
  };
  p.range = range;
  // Human/agent-readable transcript with [mm:ss] markers.
  const lines = toParagraphs(words.filter((w) => w.s >= range.start && w.e <= range.end));
  await writeFile(path.join(dir, 'transcript.txt'), lines.map((l) => `[${fmtTime(l.s)}] ${l.text}`).join('\n\n'));
  log(`Transcript: ${words.length} words. Using ${Math.round((range.end - range.start) / 60)} min of video.`);
  return { words, range, videoReady, video };
}

export async function loadWords(p) {
  return JSON.parse(await readFile(path.join(pdir(p.id), 'transcript.json'), 'utf8'));
}



// Agent-driven: verify a draft written by the agent and grab frames, then merge the result
// into the latest copy of the project (the editor may have saved meanwhile). A carousel with
// the same title as an existing one replaces it and keeps its id, so open editor links still work.
export async function applyDraft(p, draft) {
  const words = await loadWords(p);
  const rejected = [];
  const carousels = buildCarousels(draft, {
    words,
    range: p.range || { start: 0, end: Infinity },
    meta: p.meta,
    speakers: p.options.speakers,
    log: (m) => console.error(m),
    onReject: (r) => rejected.push(r),
  });
  if (!carousels.length) return { carousels, rejected };
  console.error('Extracting frames…');
  await extractAllFrames(pdir(p.id), path.join(pdir(p.id), 'video.mp4'), carousels, p.meta.duration);
  await update(p.id, (fresh) => {
    const list = [...(fresh.carousels || [])];
    for (const c of carousels) {
      const i = list.findIndex((x) => x.title.trim().toLowerCase() === c.title.trim().toLowerCase());
      if (i >= 0) { c.id = list[i].id; list[i] = c; }
      else list.push(c);
    }
    fresh.carousels = list;
    fresh.status = 'ready';
    fresh.progress = 100;
  });
  return { carousels, rejected };
}
