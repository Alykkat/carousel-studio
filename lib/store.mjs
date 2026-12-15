// Project storage: ~/.carousel-studio by default, or CAROUSEL_STUDIO_DATA.
//
// The CLI (run by the agent) and the editor server are separate processes that both change
// projects, so every write takes a per-project lock file, and read-modify-write goes through
// update(), which reads the latest copy inside the lock. Every write bumps `rev`; the editor
// sends the rev it last saw and is refused (409) if the project changed since.
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile, readdir, rename, open, rm, stat } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'node:path';

export const DATA = path.resolve(process.env.CAROUSEL_STUDIO_DATA || path.join(os.homedir(), '.carousel-studio'));
export const PROJECTS = path.join(DATA, 'projects');
await mkdir(PROJECTS, { recursive: true });

export const pdir = (id) => path.join(PROJECTS, id);
const safeId = (id) => (/^[a-z0-9-]+$/i.test(id || '') ? id : null);
export const isFullId = (id) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id || '');
const file = (id) => path.join(pdir(id), 'project.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Windows can briefly refuse a rename or read while another process touches the file.
async function retry(fn) {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (e) {
      if (i >= 20 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e;
      await sleep(20 + i * 10);
    }
  }
}

export class ConflictError extends Error {
  constructor(rev) {
    super('This project was changed elsewhere.');
    this.rev = rev;
  }
}

// Always read from disk. Short id prefixes are accepted unless { exact: true } (the HTTP API
// uses full ids).
export async function load(id, { exact = false } = {}) {
  if (!safeId(id) || (exact && !isFullId(id))) return null;
  if (!existsSync(file(id))) {
    if (!exact && id.length < 36) {
      const matches = (await readdir(PROJECTS)).filter((d) => d.startsWith(id));
      if (matches.length > 1) throw new Error(`"${id}" matches more than one project; use more characters.`);
      if (matches.length) return load(matches[0]);
    }
    return null;
  }
  return JSON.parse(await retry(() => readFile(file(id), 'utf8')));
}

export async function withLock(id, fn, name = '.lock') {
  const lock = path.join(pdir(id), name);
  const t0 = Date.now();
  for (;;) {
    try {
      await (await open(lock, 'wx')).close();
      break;
    } catch (e) {
      if (e.code !== 'EEXIST' && e.code !== 'EPERM') throw e;
      const age = await stat(lock).then((s) => Date.now() - s.mtimeMs, () => 0);
      if (age > 30000) { await rm(lock, { force: true }); continue; } // left by a crashed process
      if (Date.now() - t0 > 20000) throw new Error('The project is busy; try again in a moment.');
      await sleep(15 + Math.random() * 40);
    }
  }
  try {
    return await fn();
  } finally {
    await retry(() => rm(lock, { force: true }));
  }
}

async function write(p) {
  const onDisk = existsSync(file(p.id)) ? JSON.parse(await retry(() => readFile(file(p.id), 'utf8'))).rev || 0 : 0;
  p.rev = Math.max(onDisk, p.rev || 0) + 1;
  p.updatedAt = Date.now();
  const tmp = `${file(p.id)}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  await writeFile(tmp, JSON.stringify(p, null, 2));
  await retry(() => rename(tmp, file(p.id)));
}

// Write this object as the project (used while a project is being created and ingested).
export function save(p) {
  return withLock(p.id, () => write(p));
}

// Read the latest copy, change it with fn(p) (which may throw, e.g. ConflictError), write it.
export function update(id, fn) {
  return withLock(id, async () => {
    const p = await load(id, { exact: true });
    if (!p) throw new Error(`No project "${id}"`);
    await fn(p);
    await write(p);
    return p;
  });
}

export async function createProject(source, meta, options) {
  const p = { id: randomUUID(), createdAt: Date.now(), source, meta, options, status: 'queued', progress: null, log: [], carousels: [], lookId: null };
  await mkdir(pdir(p.id), { recursive: true });
  await save(p);
  return p;
}

export async function listProjects() {
  const out = [];
  for (const id of await readdir(PROJECTS)) {
    const p = await load(id, { exact: true }).catch(() => null);
    if (p) out.push(p);
  }
  return out.sort((a, b) => b.createdAt - a.createdAt);
}

// Small side files next to project.json (e.g. hq.json) that change without touching the
// project's rev. update fn gets the parsed object (or {}), returns nothing; result is written.
export async function readSide(id, name) {
  const f = path.join(pdir(id), name);
  return existsSync(f) ? JSON.parse(await retry(() => readFile(f, 'utf8'))) : {};
}
export function updateSide(id, name, fn) {
  return withLock(id, async () => {
    const data = await readSide(id, name);
    await fn(data);
    const f = path.join(pdir(id), name);
    const tmp = `${f}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
    await writeFile(tmp, JSON.stringify(data));
    await retry(() => rename(tmp, f));
    return data;
  }, `.${name}.lock`);
}

// Long CLI jobs release the save lock between writes. Register them under that lock
// so a second process cannot remove the project while they are working.
export async function projectJob(id, fn) {
  const marker = path.join(pdir(id), `.job-${process.pid}-${randomUUID()}`);
  await withLock(id, () => writeFile(marker, ''));
  try { return await fn(); }
  finally { await rm(marker, { force: true }); }
}

export async function hasProjectJob(id) {
  for (const name of await readdir(pdir(id))) {
    const match = /^\.job-(\d+)-/.exec(name);
    if (!match) continue;
    try { process.kill(Number(match[1]), 0); return true; }
    catch (e) { if (e.code !== 'ESRCH') return true; }
  }
  return false;
}
