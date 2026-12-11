// web/volume.mjs: the applications on a disk, in the order Executor looks
// for them (breadth first from the root, each folder in catalog order).
//
// The HFS disks are made by executor-tool mkdisk (Executor's own HFS code)
// in the flake's test-disk derivation; their paths come in the environment.
// The MFS volume is built here, byte by byte, from Inside Macintosh's
// layout.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { applications } from '../web/volume.mjs';

const read = async (variable) => {
  assert.ok(process.env[variable], `${variable} names a test disk`);
  const bytes = await readFile(process.env[variable]);
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
};

test('the one application on a disk', async () => {
  assert.deepEqual(applications(await read('TEST_DISK')), [{ path: 'Browser', name: 'Browser' }]);
});

test('applications in folders, root first, as Executor searches', async () => {
  // Installer (Executor's Browser, renamed) at the root; Wasmac Tone in
  // Game; Game:Data holds a level file and Game:Data:Extra an application.
  assert.deepEqual(applications(await read('APPS_DISK')), [
    { path: 'Installer', name: 'Installer' },
    { path: 'Game:Wasmac Tone', name: 'Wasmac Tone' },
    { path: 'Game:Data:Extra:Editor', name: 'Editor' },
  ]);
});

// An MFS volume: the master directory block at 1024, a file directory of
// two sectors from sector 4, entries that never cross a sector.
function mfs(files) {
  const bytes = new Uint8Array(400 * 1024);
  const view = new DataView(bytes.buffer);
  view.setUint16(1024, 0xd2d7);
  view.setUint16(1024 + 0x0c, files.length);
  view.setUint16(1024 + 0x0e, 4);
  view.setUint16(1024 + 0x10, 2);
  let sector = 4, at = 0;
  for (const { name, type } of files) {
    const length = 51 + name.length + ((51 + name.length) % 2);
    if (at + length > 512) { sector++; at = 0; }
    const entry = sector * 512 + at;
    bytes[entry] = 0x80;
    bytes.set([...type].map((c) => c.charCodeAt(0)), entry + 2);
    bytes[entry + 50] = name.length;
    bytes.set([...name].map((c) => c.charCodeAt(0)), entry + 51);
    at += length;
  }
  return bytes.buffer;
}

test('applications on an MFS disk, in directory order, across sectors', () => {
  const files = [{ name: 'Read Me', type: 'TEXT' }, { name: 'Game', type: 'APPL' }];
  // Enough long names to fill the first directory sector.
  for (let i = 0; i < 6; i++) files.push({ name: `Level ${i} ${'x'.repeat(40)}`, type: 'LEVL' });
  files.push({ name: 'Editor', type: 'APPL' });
  assert.deepEqual(applications(mfs(files)), [{ path: 'Game', name: 'Game' }, { path: 'Editor', name: 'Editor' }]);
});

test('nothing for a volume it cannot read', () => {
  assert.deepEqual(applications(new ArrayBuffer(2048)), []);
  assert.deepEqual(applications(new ArrayBuffer(100)), []);
});
