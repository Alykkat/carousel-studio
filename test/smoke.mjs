// End-to-end check of a fresh setup, with no network and no AI: makes a 90-second test video
// with captions, runs ingest → apply → pick like an agent would, then starts the editor and
// checks its API. Run with: npm run smoke
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = mkdtempSync(path.join(os.tmpdir(), 'carousel-smoke-'));
const env = { ...process.env, CAROUSEL_STUDIO_DATA: path.join(tmp, 'data') };
const cli = (...args) => JSON.parse(execFileSync(process.execPath, [path.join(ROOT, 'cli.mjs'), ...args], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
const step = (msg) => console.log(`• ${msg}`);
let server;

try {
  step('doctor');
  const doc = cli('doctor');
  assert.ok(doc.ok, JSON.stringify(doc.checks.filter((c) => !c.ok)));

  step('making a test video and captions');
  const { FFMPEG, run } = await import('../lib/media.mjs');
  const video = path.join(tmp, 'episode.mp4');
  await run(FFMPEG, ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=25', '-f', 'lavfi', '-i', 'sine=frequency=330', '-t', '90', '-pix_fmt', 'yuv420p', '-shortest', video]);
  const lines = [
    'Welcome back to the show, today we are talking about shipping small things.',
    'Most teams wait far too long before they show anyone their work.',
    'We do not recommend waiting for perfect, because perfect never arrives.',
    'The fastest teams we know ship something small every single day.',
    'They treat every release as an experiment, not as a final answer.',
    'When something breaks, they fix it in hours instead of weeks.',
    'That habit compounds, and after a year they are miles ahead.',
    'So here is the challenge for this week: ship one small thing.',
    'Then tell us what you learned, because that is the whole point.',
    'Thanks for listening, and we will see you next time.',
  ];
  const ts = (s) => `00:${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')},000`;
  writeFileSync(path.join(tmp, 'episode.srt'), lines.map((l, i) => `${i + 1}\n${ts(i * 8 + 2)} --> ${ts(i * 8 + 9)}\n${l}\n`).join('\n'));

  step('ingest');
  const ing = cli('ingest', video, '--captions', path.join(tmp, 'episode.srt'), '--title', 'Smoke test episode');
  assert.ok(ing.words > 80, `transcript has ${ing.words} words`);
  const id = ing.project;

  step('apply (one good carousel, one with a quote that leaves out "not")');
  const draft = {
    carousels: [
      {
        title: 'Ship small things', hook: 'The fastest teams ship something small every single day', hook_time: 26,
        slides: [
          { mode: 'narration', text: 'Most teams wait too long before showing their work to anyone', start: 10 },
          { mode: 'quote', text: 'They treat every release as an experiment, not as a final answer.', start: 34 },
          { mode: 'quote', text: 'That habit compounds, and after a year they are miles ahead.', start: 50 },
        ],
        caption: 'Ship one small thing this week.', hashtags: ['shipping', 'startups'], score: 80,
      },
      {
        title: 'Bad quote', hook: 'This carousel should be rejected entirely', hook_time: 18,
        slides: [
          { mode: 'quote', text: 'We do recommend waiting for perfect', start: 18 },
          { mode: 'quote', text: 'Perfect arrives eventually', start: 18 },
        ],
      },
    ],
  };
  writeFileSync(path.join(tmp, 'draft.json'), JSON.stringify(draft));
  const ap = cli('apply', id, path.join(tmp, 'draft.json'));
  assert.equal(ap.added.length, 1);
  assert.ok(ap.rejected.some((r) => /leaves out "not"/.test(r.reason)), JSON.stringify(ap.rejected));
  const c = ap.added[0];

  step('pick');
  const picks = { [c.carousel]: Array.from({ length: c.slides }, (_, i) => ({ frame: i * 8 + 1, frame2: i * 8 + 6 })) };
  writeFileSync(path.join(tmp, 'picks.json'), JSON.stringify(picks));
  const picked = cli('pick', id, path.join(tmp, 'picks.json'));
  assert.equal(picked.sharper.upgraded, c.slides * 2, 'every chosen frame gets a sharp version');
  writeFileSync(path.join(tmp, 'bad-picks.json'), JSON.stringify({ [c.carousel]: [{ frame: 99 }] }));
  assert.throws(() => cli('pick', id, path.join(tmp, 'bad-picks.json')), 'bad frame numbers must fail');

  step('serve + editor API');
  const port = String(4900 + Math.floor(Math.random() * 90));
  server = spawn(process.execPath, [path.join(ROOT, 'cli.mjs'), 'serve', id, '--port', port, '--no-open', '--foreground'], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  const started = await new Promise((resolve, reject) => {
    let buf = '';
    server.stdout.on('data', (d) => { buf += d; try { resolve(JSON.parse(buf)); } catch {} });
    server.on('exit', (code) => reject(new Error(`serve exited ${code}`)));
  });
  const base = new URL(started.url).origin;
  const get = (p, opts) => fetch(base + p, opts);
  assert.equal((await (await get('/api/info')).json()).app, 'carousel-studio');
  const p = await (await get(`/api/projects/${id}`)).json();
  assert.equal(p.carousels.length, 1);
  assert.equal((await get(`/data/projects/${id}/${p.carousels[0].slides[1].frame}`)).status, 200);
  assert.equal((await get(`/data/projects/${id}/project.json`)).status, 404, 'project files must not be served');
  const sharp = p.hq[p.carousels[0].slides[1].frame];
  assert.match(sharp, /-hq\.jpg$/);
  assert.equal((await get(`/data/projects/${id}/${sharp}`)).status, 200);
  assert.equal((await (await get(`/api/projects/${id}/hq`)).json()).pending, 0);
  const put = (rev) => get(`/api/projects/${id}`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ carousels: p.carousels, rev }) });
  const both = await Promise.all([put(p.rev), put(p.rev), put(p.rev)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 409, 409], 'of simultaneous saves with the same rev, exactly one may win');
  assert.equal((await put(p.rev)).status, 409, 'a stale save must be refused');
  // fetch() drops a custom Host header, so use http.request for the DNS-rebinding check
  const { request } = await import('node:http');
  const foreign = await new Promise((resolve, reject) => request({ host: '127.0.0.1', port: Number(new URL(base).port), path: '/api/projects', headers: { host: 'evil.example' } }, (r) => { r.resume(); resolve(r.statusCode); }).on('error', reject).end());
  assert.equal(foreign, 403, 'other host names must be refused');
  assert.equal((await get(`/api/projects/${id}`, { method: 'DELETE', headers: { origin: 'https://evil.example' } })).status, 403, 'cross-site writes must be refused');
  step('storage: clean previews, restore on demand, delete only the project copy');
  const projectUrl = '/api/projects/' + id;
  const folder = path.join(env.CAROUSEL_STUDIO_DATA, 'projects', id);
  const marker = path.join(folder, `.job-${process.pid}-test`);
  writeFileSync(marker, '');
  assert.equal((await get(projectUrl, { method: 'DELETE' })).status, 409);
  assert.equal((await get(projectUrl + '/cleanup', { method: 'POST' })).status, 409);
  rmSync(marker);
  const before = await (await get(projectUrl + '/storage')).json();
  assert.ok(before.bytes > before.reclaimable && before.reclaimable > 0);
  const clean = async () => (await get(projectUrl + '/cleanup', { method: 'POST' })).json();
  const cleaned = await clean();
  assert.equal(cleaned.freed, before.reclaimable);
  assert.equal(cleaned.bytes, before.bytes - cleaned.freed);
  assert.equal((await clean()).freed, 0);
  assert.ok(existsSync(c.contactSheet), 'cleanup must preserve agent contact sheets');
  const selected = new Set(p.carousels[0].slides.flatMap(s => [s.frame, s.frame2]));
  for (const f of [...selected, sharp, 'video.mp4', 'transcript.json']) assert.ok(existsSync(path.join(folder, f)), f);
  const unused = p.carousels[0].slides.flatMap(s => s.candidates).find(x => !selected.has(x.frame)).frame;
  assert.ok(!existsSync(path.join(folder, unused)));
  const restored = await Promise.all(Array.from({ length: 4 }, async () => {
    const r = await get('/data/projects/' + id + '/' + unused);
    assert.equal(r.status, 200);
    return Buffer.from(await r.arrayBuffer());
  }));
  assert.equal(restored[0].subarray(-2).toString('hex'), 'ffd9');
  for (const image of restored) assert.deepEqual(image, restored[0]);
  assert.ok(existsSync(path.join(folder, unused)));
  assert.deepEqual((await (await get(projectUrl)).json()).carousels, p.carousels);
  assert.equal((await get(projectUrl, { method: 'DELETE' })).status, 200);
  assert.ok(!existsSync(folder) && existsSync(video));
  const again = cli('serve', '--port', port, '--no-open');
  assert.equal(again.reused, true);
  server.kill();
  await new Promise((r) => server.once('exit', r));

  step('background editor: busy port skipped, reuse, stop');
  const { createServer } = await import('node:http');
  const squatter = createServer((req, res) => res.end('another program')).listen(Number(port), '127.0.0.1');
  await new Promise((r) => squatter.once('listening', r));
  try {
    const bg = cli('serve', '--port', port, '--no-open');
    assert.equal(bg.reused, false);
    assert.equal(Number(new URL(bg.url).port), Number(port) + 1, 'a port used by another program must be skipped');
    assert.equal(cli('serve', '--port', port, '--no-open').reused, true);
    assert.equal((await (await fetch(new URL('/api/info', bg.url))).json()).pid, bg.pid);
    assert.ok(cli('stop', '--port', port).stopped);
    assert.equal(cli('stop', '--port', port).stopped, null);
  } finally {
    squatter.close();
  }

  console.log('\nSmoke test passed.');
} finally {
  server?.kill();
  rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
}
