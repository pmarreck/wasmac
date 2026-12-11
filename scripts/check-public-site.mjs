// Refuses a built site that holds anything a player brings: a file the page
// itself would accept as a Macintosh disk (identifyDisk, from the site's own
// library.mjs), a file named like a disk image, archive or ROM, or a disks
// folder. The site is published on the web; players' disks stay on their
// devices. The Nix site build runs this, so such a site is never built.
//
// usage: node scripts/check-public-site.mjs SITE_DIR

import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';

// Disk images, Mac archives and ROM dumps, by extension.
const NAMED = /\.(dsk|img|image|ima|hfv|dc42|diskcopy|toast|iso|sit|sea|hqx|cpt|bin|rom)$/i;

// [{path, reason}] for every file or folder under `site` that is player
// data, with paths relative to `site`; empty when there is none.
export async function findPlayerData(site) {
  const libraryPath = join(site, 'library.mjs');
  if (!(await stat(libraryPath).catch(() => null))?.isFile())
    throw new Error(`${site} is not a built Wasmac site: it has no library.mjs`);
  const { identifyDisk } = await import(pathToFileURL(libraryPath).href);
  const found = [];
  const walk = async (dir) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      const name = relative(site, path);
      if (entry.isDirectory()) {
        if (entry.name === 'disks') found.push({ path: name, reason: 'a folder of disks' });
        await walk(path);
        continue;
      }
      if (NAMED.test(entry.name)) {
        found.push({ path: name, reason: 'named like a disk image, archive or ROM' });
        continue;
      }
      const bytes = await readFile(path);
      const disk = identifyDisk(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
      if (disk) found.push({ path: name, reason: `a Macintosh disk: ${disk.kind} volume “${disk.volumeName}”` });
    }
  };
  await walk(site);
  return found;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const site = process.argv[2];
  if (!site || process.argv.length > 3) {
    console.error('usage: check-public-site.mjs SITE_DIR');
    process.exit(2);
  }
  const found = await findPlayerData(site);
  for (const { path, reason } of found) console.error(`${path}: ${reason}`);
  if (found.length) {
    console.error('A public site must not hold player data (disks, archives, ROMs).');
    process.exit(1);
  }
}
