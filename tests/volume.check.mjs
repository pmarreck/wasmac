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
  assert.deepEqual(applications(await read('TEST_DISK')), [{ path: 'Browser', name: 'Browser', color: true }]);
});

test('applications in folders, root first, as Executor searches', async () => {
  // Installer (Executor's Browser, renamed) at the root; Wasmac Tone in
  // Game; Game:Data holds a level file and Game:Data:Extra an application.
  assert.deepEqual(applications(await read('APPS_DISK')), [
    { path: 'Installer', name: 'Installer', color: true },
    { path: 'Game:Wasmac Tone', name: 'Wasmac Tone' },
    { path: 'Game:Data:Extra:Editor', name: 'Editor', color: true },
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

// A fork with its map in the next allocation block. One resource, ID 128.
function resource(view, header, map, type, version = 1) {
  view.setUint32(header, 256);
  view.setUint32(header + 4, 512);
  view.setUint32(header + 8, 32);
  view.setUint32(header + 12, 50);
  view.setUint16(map + 24, 28);
  view.setUint16(map + 26, 50);
  for (let i = 0; i < 4; i++) view.setUint8(map + 30 + i, type.charCodeAt(i));
  view.setUint16(map + 36, 10);
  view.setUint16(map + 38, 128);
  view.setUint16(map + 40, 0xffff);
  view.setUint32(header + 256, 28);
  view.setUint32(header + 270, version === 2 ? 0x001102ff : 0x11010000);
}

test('MFS follows the packed allocation chain and distinguishes color from classic pictures', () => {
  const disk = mfs([{ name: 'Game', type: 'APPL' }]);
  const view = new DataView(disk);
  view.setUint32(1024 + 20, 512);
  view.setUint16(1024 + 28, 6);
  view.setUint16(1024 + 64, 4 << 4); // block 2 continues in block 4
  view.setUint16(2048 + 32, 2);
  view.setUint32(2048 + 34, 562);
  for (const type of ['clut', 'pltt', 'cicn', 'PICT', 'ICON']) {
    resource(view, 6 * 512, 8 * 512, type);
    assert.equal(!!applications(disk)[0].color, !['PICT', 'ICON'].includes(type), type);
  }
  resource(view, 6 * 512, 8 * 512, 'PICT', 2);
  assert.equal(applications(disk)[0].color, true);
  view.setUint32(2048 + 34, 530); // truncated map still lists the application
  assert.deepEqual(applications(disk), [{ name: 'Game', path: 'Game' }]);
});

test('HFS finds a fragmented application map only in its own resource fork overflow record', () => {
  const disk = new ArrayBuffer(16 * 512);
  const view = new DataView(disk);
  view.setUint16(1024, 0x4244);
  view.setUint32(1024 + 20, 512);
  view.setUint16(1024 + 28, 4);
  // One header and one leaf with a single record in each B-tree.
  function tree(offset, block) {
    view.setUint16(1024 + offset, block);
    view.setUint16(1024 + offset + 2, 2);
    const header = (4 + block) * 512;
    view.setUint32(header + 24, 1);
    view.setUint16(header + 32, 512);
    const leaf = header + 512;
    view.setInt8(leaf + 8, -1);
    view.setUint16(leaf + 10, 1);
    view.setUint16(leaf + 510, 14);
    return leaf + 14;
  }
  const record = tree(0x96, 0);
  view.setUint8(record, 7);
  view.setUint32(record + 2, 2);
  view.setUint8(record + 6, 1);
  view.setUint8(record + 7, 65);
  const file = record + 8;
  view.setUint8(file, 2);
  view.setUint32(file + 4, 0x4150504c); // APPL
  view.setUint32(file + 20, 42);
  view.setUint32(file + 36, 562);
  view.setUint16(file + 86, 4);
  view.setUint16(file + 88, 1);
  resource(view, 8 * 512, 11 * 512, 'clut');
  const key = tree(0x86, 2);
  view.setUint8(key, 7);
  view.setUint32(key + 2, 42);
  view.setUint16(key + 6, 1);
  view.setUint16(key + 8, 7);
  view.setUint16(key + 10, 1);
  assert.deepEqual(applications(disk), [{ path: 'A', name: 'A' }], 'ignore data fork');
  view.setUint8(key + 1, 0xff);
  assert.equal(applications(disk)[0].color, true);
  view.setUint32(key + 2, 43);
  assert.deepEqual(applications(disk), [{ path: 'A', name: 'A' }], 'ignore another file');
});
