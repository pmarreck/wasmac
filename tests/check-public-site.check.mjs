// scripts/check-public-site.mjs: a built site holds nothing a player brings.
import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { copyleftIn, findPlayerData, missingNotices } from '../scripts/check-public-site.mjs';

const library = new URL('../web/library.mjs', import.meta.url);

// A raw HFS volume: the signature and a name in the master directory block.
function volume() {
  const bytes = new Uint8Array(8 * 512);
  bytes[1024] = 0x42; bytes[1025] = 0x44;
  bytes[1024 + 0x24] = 4;
  bytes.set([0x47, 0x61, 0x6d, 0x65], 1024 + 0x25);  // "Game"
  return bytes;
}

// The same volume in a DiskCopy 4.2 wrapper.
function diskCopy() {
  const data = volume();
  const out = new Uint8Array(84 + data.length);
  new DataView(out.buffer).setUint32(0x40, data.length);
  new DataView(out.buffer).setUint16(0x52, 0x0100);
  out.set(data, 84);
  return out;
}

// A site like the built one: the page, its disk recognizer and a runtime.
async function site() {
  const root = await mkdtemp(join(tmpdir(), 'public-site-'));
  await writeFile(join(root, 'index.html'), '<!doctype html>');
  await writeFile(join(root, 'executor.wasm'), new Uint8Array(4096).fill(7));
  await copyFile(library, join(root, 'library.mjs'));
  await mkdir(join(root, 'icons'));
  await writeFile(join(root, 'icons', '192.png'), 'png');
  return root;
}

test('a site of the page and runtime alone passes', async () => {
  assert.deepEqual(await findPlayerData(await site()), []);
});

test('finds a disk whatever its name, and files named like player data', async () => {
  const root = await site();
  await writeFile(join(root, 'icons', 'background.png'), volume());
  await writeFile(join(root, 'data.json'), diskCopy());
  await writeFile(join(root, 'Game.DSK'), 'tiny');
  await writeFile(join(root, 'games.sit'), 'archive');
  await writeFile(join(root, 'mac.rom'), 'rom');
  await mkdir(join(root, 'disks'));
  const found = await findPlayerData(root);
  assert.deepEqual(found.map((f) => f.path).sort(),
    ['Game.DSK', 'data.json', 'disks', 'games.sit', 'icons/background.png', 'mac.rom']);
  assert.match(found.find((f) => f.path === 'data.json').reason, /HFS volume “Game”/);
});

test('refuses a folder that is not a built site', async () => {
  const root = await mkdtemp(join(tmpdir(), 'public-site-'));
  await assert.rejects(findPlayerData(root), /library\.mjs/);
});

test('a site must carry the license notices of what it ships', async () => {
  const root = await site();
  await writeFile(join(root, 'unpack.wasm'), new Uint8Array(16));
  const notices = 'licenses.txt (the notices of Executor and what its runtime is built from)';
  assert.deepEqual(await missingNotices(root), [notices, 'unpack-licenses.txt (for unpack.wasm)']);
  await writeFile(join(root, 'licenses.txt'), '==== Boost\nBoost Software License\n');
  await writeFile(join(root, 'unpack-licenses.txt'), 'MIT\n');
  assert.deepEqual(await missingNotices(root), [notices], "a notice without Executor's is not enough");
  await writeFile(join(root, 'licenses.txt'), 'Copyright 1986-2004 Abacus Research & Development, Inc.\n');
  assert.deepEqual(await missingNotices(root), []);
});

test('a runtime with cxmon, the GPL debugger, in it is refused', async () => {
  const root = await site();
  assert.deepEqual(await copyleftIn(root), []);
  const runtime = new Uint8Array(4096).fill(7);
  runtime.set(new TextEncoder().encode('Unterminated character constant'), 1000);
  await writeFile(join(root, 'executor.wasm'), runtime);
  assert.deepEqual(await copyleftIn(root),
                   ['executor.wasm contains cxmon, the GPL debugger (build it with EXECUTOR_DEBUGGER off)']);
});
