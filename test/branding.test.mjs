import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { instagram, username } from '../lib/instagram.mjs';
import { starterLooks } from '../public/render.js';

test('eleven unique looks and a one-time migration preserving edits and deletions', () => {
  assert.equal(new Set(starterLooks().map(l => l.id)).size, 11);
  const old = { id: 'stacked', name: 'Custom', default: true, handle: '@test', logo: 'local' };
  const looks = starterLooks([old]);
  assert.equal(looks.length, 6);
  assert.equal(looks[0].name, old.name);
  assert.ok(looks.every(l => l.logo === old.logo && l.handle === old.handle));
  looks.pop();
  assert.equal(starterLooks(looks).length, 5);
});

test('Instagram accepts profile links and rejects other hosts and posts', () => {
  assert.equal(username('https://www.instagram.com/Test.1/?igsh=abc'), 'test.1');
  for (const input of ['https://evil.example/test', 'instagram.com/p/id', '@..', 'a'.repeat(31)])
    assert.throws(() => username(input));
});

test('username alone brands all looks and preserves existing handles', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'looks-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  assert.deepEqual(await instagram('@test', dir), { handle: '@test', updated: 11 });
  assert.equal((await instagram('other', dir)).updated, 0);
  const looks = JSON.parse(await readFile(path.join(dir, 'looks.json')));
  assert.ok(looks.every(l => l.handle === '@test' && !l.logo && l.showHandle));
});
