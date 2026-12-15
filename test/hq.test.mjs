import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtempSync } from 'node:fs';

process.env.CAROUSEL_STUDIO_DATA = mkdtempSync(path.join(os.tmpdir(), 'cs-hq-'));
const { needsWork } = await import('../lib/hq.mjs');

const yt = { source: { type: 'youtube' } };
const upload = { source: { type: 'upload' } };
const f = 'frames/1000.jpg';
const now = 10e6;

test('a frame without a sharp version needs one', () => {
  assert.equal(needsWork(yt, {}, f, now), true);
});

test('a recent failure waits an hour', () => {
  assert.equal(needsWork(yt, { failed: { [f]: now - 60e3 } }, f, now), false);
  assert.equal(needsWork(yt, { failed: { [f]: now - 2 * 3600e3 } }, f, now), true);
});

test('a YouTube frame taken from the downloaded video is retried from YouTube later', () => {
  const side = { done: { [f]: 'frames/1000-hqlocal.jpg' }, src: { [f]: 'fallback' }, failed: { [f]: now - 60e3 } };
  assert.equal(needsWork(yt, side, f, now), false);
  assert.equal(needsWork(yt, { ...side, failed: { [f]: now - 2 * 3600e3 } }, f, now), true);
});

test('best-quality frames are done', () => {
  assert.equal(needsWork(yt, { done: { [f]: 'frames/1000-hq.jpg' }, src: { [f]: 'best' } }, f, now), false);
  assert.equal(needsWork(upload, { done: { [f]: 'frames/1000-hq.jpg' }, src: { [f]: 'best' } }, f, now), false);
  assert.equal(needsWork(yt, { done: { [f]: 'frames/1000-hq.jpg' } }, f, now), false, 'entries from before provenance count as done');
});
