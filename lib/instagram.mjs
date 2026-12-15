import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { starterLooks } from '../public/render.js';

export function username(input) {
  const name = input?.trim().match(/^(?:(?:https?:\/\/)?(?:www\.|m\.)?instagram\.com\/|@)?([a-z0-9_](?:[a-z0-9_.]{0,28}[a-z0-9_])?)\/?(?:[?#].*)?$/i)?.[1];
  if (!name || name.includes('..') || /^(accounts|explore|stories|reels?|direct|p)$/i.test(name))
    throw new Error('Enter a username with 1-30 letters, numbers, dots or underscores. Avoid consecutive dots or dots at either end.');
  return name.toLowerCase();
}

export async function instagram(input, dir) {
  const name = username(input);
  const handle = '@' + name;
  const file = path.join(dir, 'looks.json');
  const saved = await readFile(file, 'utf8').catch(e => {
    if (e.code === 'ENOENT') return '[]';
    throw e;
  });
  const looks = starterLooks(JSON.parse(saved));
  const targets = looks.filter(l => !l.handle);
  if (!targets.length) return { handle, updated: 0, note: 'Existing branding preserved. Edit it in Looks.' };
  await mkdir(dir, { recursive: true });
  for (const look of targets) Object.assign(look, { handle, showHandle: look.showHandle ?? true });
  const tmp = file + '.' + randomUUID();
  await writeFile(tmp, JSON.stringify(looks, null, 2));
  await rename(tmp, file);
  return { handle, updated: targets.length };
}
