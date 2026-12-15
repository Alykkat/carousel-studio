import { lstat, readdir, unlink } from 'node:fs/promises';
import path from 'node:path';
import { pdir, isFullId } from './store.mjs';
import { framesInUse } from './hq.mjs';
import { frameName } from './frames.mjs';

export function previews(p) {
  const map = new Map();
  for (const c of p.carousels) for (const s of c.slides) for (const x of s.candidates || []) {
    if (Number.isFinite(x.time) && x.time >= 0 && x.frame === frameName(x.time)) map.set(x.frame, x.time);
  }
  return map;
}

// Only discard reproducible files identified by the saved project. Never follow links.
export async function storage(p, clean = false) {
  if (!isFullId(p.id)) throw new Error('Invalid project');
  const root = pdir(p.id);
  if (!(await lstat(root)).isDirectory()) throw new Error('Invalid project directory');
  const discard = new Set(previews(p).keys());
  for (const frame of framesInUse(p)) discard.delete(frame);
  const video = await lstat(path.join(root, 'video.mp4')).catch(() => null);
  if (p.status !== 'ready' || !video?.isFile() || !video.size) discard.clear();
  let bytes = 0, reclaimable = 0, freed = 0;
  async function walk(dir, prefix) {
    const entries = await readdir(dir, { withFileTypes: true });
    for (const entry of entries) {
      const name = prefix + entry.name;
      const file = path.join(dir, entry.name);
      try {
        if (entry.isDirectory()) await walk(file, name + '/');
        if (!entry.isFile()) continue;
        const { size } = await lstat(file);
        if (discard.has(name)) {
          if (clean) {
            try {
              await unlink(file);
              freed += size;
              continue;
            } catch (e) {
              if (!['EBUSY', 'EPERM', 'EACCES'].includes(e.code)) throw e;
            }
          }
          reclaimable += size;
        }
        bytes += size;
      } catch (e) {
        if (e.code !== 'ENOENT') throw e;
      }
    }
  }
  await walk(root, '');
  return { bytes, reclaimable, freed };
}
