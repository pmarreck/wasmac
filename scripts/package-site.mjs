// Assembles the static Wasmac site: the page (web/), the browser runtime
// (executor.mjs and executor.wasm from `nix build .#browser-runtime`), the
// files of any further folders (the StuffIt reader, unpack.wasm, and its
// licenses), icons, and the service worker with its list of files.
//
// usage: node scripts/package-site.mjs OUT_DIR RUNTIME_DIR WEB_DIR [EXTRA_DIR...]

import { createHash } from 'node:crypto';
import { chmod, cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SITE_ICONS, icon } from './icons.mjs';

const [out, runtime, web, ...extras] = process.argv.slice(2);
if (!out || !runtime || !web) {
  console.error('usage: package-site.mjs OUT_DIR RUNTIME_DIR WEB_DIR [EXTRA_DIR...]');
  process.exit(2);
}
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');

// Copies out of the Nix store keep its read-only modes; the packager
// rewrites some of these files, so make the copy writable.
async function writable(path) {
  for (const entry of await readdir(path, { withFileTypes: true })) {
    const child = join(path, entry.name);
    if (entry.isDirectory()) await writable(child);
    else await chmod(child, 0o644);
  }
  await chmod(path, 0o755);
}
await cp(web, out, { recursive: true });
await writable(out);
for (const name of ['executor.mjs', 'executor.wasm'])
  await writeFile(join(out, name), await readFile(join(runtime, name)));
for (const extra of extras)
  for (const entry of await readdir(extra, { withFileTypes: true }))
    if (entry.isFile()) await writeFile(join(out, entry.name), await readFile(join(extra, entry.name)));

// Icons: a compact Macintosh in pixel art (scripts/icons.mjs).
await mkdir(join(out, 'icons'), { recursive: true });
for (const { file, art, size, scale, field } of SITE_ICONS)
  await writeFile(join(out, 'icons', file), icon(art, size, { scale, field }));

// Every file of the site except the worker, which the browser keeps itself;
// the page as `./`.
async function files(directory, prefix = '') {
  const found = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = prefix + entry.name;
    if (entry.isDirectory()) found.push(...await files(join(directory, entry.name), path + '/'));
    else found.push(path);
  }
  return found;
}
const assets = ['./', ...(await files(out))
  .filter((f) => f !== 'index.html' && f !== 'service-worker.js').sort()];
const worker = join(out, 'service-worker.js');
const inventory = await Promise.all(assets.map((f) =>
  readFile(join(out, f === './' ? 'index.html' : f)).then(sha)));
const version = sha(JSON.stringify([sha(await readFile(worker)), inventory])).slice(0, 20);
await writeFile(worker,
  `const CACHE = ${JSON.stringify('wasmac-' + version)};\n` +
  `const ASSETS = ${JSON.stringify(assets)};\n` + await readFile(worker, 'utf8'));
console.log(`site: ${assets.length} files, cache wasmac-${version}`);
