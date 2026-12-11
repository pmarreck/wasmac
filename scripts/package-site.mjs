// Assembles the static Wasmac site: the page (web/), the browser runtime
// (executor.mjs and executor.wasm from `nix build .#browser-runtime`), the
// files of any further folders (the StuffIt reader, unpack.wasm, and its
// licenses), icons, and the service worker with its list of files.
//
// usage: node scripts/package-site.mjs OUT_DIR RUNTIME_DIR WEB_DIR [EXTRA_DIR...]

import { createHash } from 'node:crypto';
import { chmod, cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';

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

// Icons: a compact all-in-one computer in pixel art, scaled up.
function png(size, rgb) {
  const chunk = (kind, bytes) => {
    const length = Buffer.alloc(4), checksum = Buffer.alloc(4), label = Buffer.from(kind);
    length.writeUInt32BE(bytes.length);
    checksum.writeUInt32BE(crc32(Buffer.concat([label, bytes])));
    return Buffer.concat([length, label, bytes, checksum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size); header.writeUInt32BE(size, 4); header[8] = 8; header[9] = 2;
  const raw = Buffer.alloc(size * (size * 3 + 1));
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) raw.set(rgb(x, y), y * (size * 3 + 1) + 1 + x * 3);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
// 16 x 16 cells: . background, b body, s screen, w screen glow, d slot.
const ART = [
  '................', '...bbbbbbbbbb...', '...bssssssssb...', '...bswwwwwwsb...',
  '...bswssssssb...', '...bswsswwssb...', '...bswssssssb...', '...bssssssssb...',
  '...bbbbbbbbbb...', '...bbbbbbbbbb...', '...bbbbbdddbb...', '...bbbbbbbbbb...',
  '...bbbbbbbbbb...', '....bbbbbbbb....', '................', '................',
];
const COLORS = { '.': [16, 16, 16], b: [214, 207, 184], s: [24, 30, 24], w: [210, 230, 210], d: [60, 56, 48] };
const icon = (size, inset = 0) => png(size, (x, y) => {
  const cell = (size - 2 * inset) / 16;
  const cx = Math.floor((x - inset) / cell), cy = Math.floor((y - inset) / cell);
  if (cx < 0 || cy < 0 || cx > 15 || cy > 15) return COLORS['.'];
  return COLORS[ART[cy][cx]];
});
await mkdir(join(out, 'icons'), { recursive: true });
await writeFile(join(out, 'icons', 'apple-touch-icon.png'), icon(180));
await writeFile(join(out, 'icons', '192.png'), icon(192));
await writeFile(join(out, 'icons', '512.png'), icon(512));
await writeFile(join(out, 'icons', 'maskable.png'), icon(512, 64));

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
