// Local speech-to-text for uploaded videos without captions, using Whisper via
// transformers.js (ONNX, CPU). The model downloads once (~150 MB) and is cached.
import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { run, FFMPEG } from './media.mjs';

const MODEL = process.env.WHISPER_MODEL || 'onnx-community/whisper-base.en';
const CHUNK = 30; // seconds of audio per inference window

let asrPromise = null;
async function getAsr(log) {
  if (!asrPromise) {
    asrPromise = (async () => {
      let tf;
      try {
        tf = await import('@huggingface/transformers');
      } catch {
        throw new Error('This video has no captions file. Pass one with --captions <file.srt|vtt>, or turn on local transcription once with: npm install --no-save @huggingface/transformers (in the carousel-studio folder, about 150 MB on first use).');
      }
      log?.(`Loading Whisper model ${MODEL} (first run downloads it)…`);
      return tf.pipeline('automatic-speech-recognition', MODEL, { dtype: 'q8' });
    })();
    asrPromise.catch(() => (asrPromise = null));
  }
  return asrPromise;
}

export async function transcribe(video, dir, onProgress, log) {
  const raw = path.join(dir, 'audio.f32');
  await run(FFMPEG, ['-y', '-loglevel', 'error', '-i', video, '-vn', '-ac', '1', '-ar', '16000', '-f', 'f32le', raw]);
  const buf = await readFile(raw);
  const audio = new Float32Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 4));
  await rm(raw, { force: true });
  const asr = await getAsr(log);
  const sr = 16000;
  const total = Math.ceil(audio.length / (sr * CHUNK));
  const words = [];
  for (let i = 0; i < total; i++) {
    const offset = i * CHUNK;
    const slice = audio.subarray(i * CHUNK * sr, Math.min(audio.length, (i + 1) * CHUNK * sr));
    // Segment-level timestamps work with any Whisper export; spread words evenly
    // across each segment (sentence-level accuracy is all quote matching needs).
    const out = await asr(slice, { return_timestamps: true });
    const chunks = out.chunks?.length ? out.chunks : [{ text: out.text, timestamp: [0, slice.length / sr] }];
    for (const ch of chunks) {
      const toks = ch.text.trim().split(/\s+/).filter(Boolean);
      if (!toks.length) continue;
      const s = ch.timestamp[0] ?? 0;
      const e = Math.min(ch.timestamp[1] ?? s + toks.length * 0.35, slice.length / sr);
      const step = Math.max(0.05, (e - s) / toks.length);
      toks.forEach((w, k) => words.push({ w, s: offset + s + k * step, e: offset + s + (k + 1) * step }));
    }
    onProgress?.(Math.round(((i + 1) / total) * 100));
  }
  log?.(`Transcribed ${words.length} words.`);
  return words;
}
