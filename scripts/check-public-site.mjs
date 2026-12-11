// Refuses a built site that holds anything a player brings: a file the page
// itself would accept as a Macintosh disk (identifyDisk, from the site's own
// library.mjs), a file named like a disk image, archive or ROM, or a disks
// folder. The site is published on the web; players' disks stay on their
// devices. It also refuses a site without the license notices of the
// software it ships, or whose runtime contains cxmon, Executor's GPL
// debugger. The Nix site build runs this, so such a site is never built.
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

// The license notices the site lacks, each named with why it is needed;
// empty when it has them all.
export async function missingNotices(site) {
  const read = (name) => readFile(join(site, name), 'utf8').catch(() => null);
  const missing = [];
  if (!(await read('licenses.txt'))?.includes('Abacus Research & Development'))
    missing.push('licenses.txt (the notices of Executor and what its runtime is built from)');
  if (await stat(join(site, 'unpack.wasm')).catch(() => null) && (await read('unpack-licenses.txt')) === null)
    missing.push('unpack-licenses.txt (for unpack.wasm)');
  return missing;
}

// cxmon, Executor's debugger, is GPL 2 or later: a runtime that links it is
// GPL. The browser build leaves it out (EXECUTOR_DEBUGGER), so the runtime
// keeps Executor's MIT license. This message of cxmon's command parser is in
// no other part of the runtime.
const CXMON = 'Unterminated character constant';

// Why the site's runtime may not be published under the licenses its notice
// names, one reason each; empty when it may.
export async function copyleftIn(site) {
  const runtime = await readFile(join(site, 'executor.wasm')).catch(() => null);
  return runtime?.includes(CXMON)
    ? ['executor.wasm contains cxmon, the GPL debugger (build it with EXECUTOR_DEBUGGER off)']
    : [];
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
  const missing = await missingNotices(site);
  for (const notice of missing) console.error(`missing ${notice}`);
  if (missing.length) {
    console.error('A public site must carry the license notices of the software it ships.');
    process.exit(1);
  }
  const copyleft = await copyleftIn(site);
  for (const reason of copyleft) console.error(reason);
  if (copyleft.length) process.exit(1);
}
