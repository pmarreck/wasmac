// web/library.mjs: which files are Macintosh disks, and the raw volume the
// emulator mounts from each. Images here are synthetic: a volume header and
// nothing else.
import test from 'node:test';
import assert from 'node:assert/strict';
import { freeName, identifyDisk } from '../web/library.mjs';

const BLOCK = 512;

// A raw volume of `blocks` blocks whose master directory block (at 1024)
// carries `signature` and the volume name `name`.
function volume(signature, name, blocks = 8) {
  const bytes = new Uint8Array(blocks * BLOCK);
  const view = new DataView(bytes.buffer);
  view.setUint16(1024, signature);
  bytes[1024 + 0x24] = name.length;
  bytes.set([...name].map((c) => c.charCodeAt(0)), 1024 + 0x25);
  bytes[bytes.length - 1] = 0x5a;  // the last byte, to see it survive
  return bytes;
}

// `data` in a DiskCopy 4.2 wrapper: an 84-byte header, the data, then
// `tagBytes` of tag data (12 bytes per block on a floppy that has them).
function diskCopy(data, tagBytes) {
  const out = new Uint8Array(84 + data.length + tagBytes);
  const view = new DataView(out.buffer);
  out[0] = 4;
  out.set([0x44, 0x69, 0x73, 0x6b], 1);  // "Disk"
  view.setUint32(0x40, data.length);
  view.setUint32(0x44, tagBytes);
  out[0x50] = 1;      // 800K
  out[0x51] = 0x22;
  view.setUint16(0x52, 0x0100);
  out.set(data, 84);
  out.fill(0xee, 84 + data.length);  // tags: must not reach the volume
  return out;
}

const same = (buffer, bytes) => assert.deepEqual(new Uint8Array(buffer), bytes);

test('a raw HFS or MFS image is its own volume', () => {
  const hfs = volume(0x4244, 'Games');
  const found = identifyDisk(hfs.buffer);
  assert.equal(found.kind, 'HFS');
  assert.equal(found.volumeName, 'Games');
  same(found.volume, hfs);

  const mfs = volume(0xd2d7, 'Old');
  assert.equal(identifyDisk(mfs.buffer).kind, 'MFS');
  same(identifyDisk(mfs.buffer).volume, mfs);
});

test('a DiskCopy 4.2 image yields the volume without its header or tags', () => {
  // Executor finds a volume at the file size modulo 512, so with tags
  // (19200 bytes on an 800K floppy) the wrapped file does not mount.
  const data = volume(0x4244, 'Wrapped');
  for (const tagBytes of [0, 12 * 8]) {
    const found = identifyDisk(diskCopy(data, tagBytes).buffer);
    assert.ok(found, `tags ${tagBytes}`);
    assert.equal(found.kind, 'HFS');
    assert.equal(found.volumeName, 'Wrapped');
    same(found.volume, data);
  }
});

test('refuses what is not a disk', () => {
  assert.equal(identifyDisk(new ArrayBuffer(4096)), null);
  assert.equal(identifyDisk(new ArrayBuffer(100)), null);
  // A volume signature 84 bytes in, without the DiskCopy header, is not one.
  const shifted = new Uint8Array(84 + 8 * BLOCK);
  shifted.set(volume(0x4244, 'Stray'), 84);
  assert.equal(identifyDisk(shifted.buffer), null);
  // A DiskCopy header whose data runs past the end of the file.
  const short = diskCopy(volume(0x4244, 'Cut'), 0);
  new DataView(short.buffer).setUint32(0x40, 16 * BLOCK);
  assert.equal(identifyDisk(short.buffer), null);
});

test('a new disk named like one on the device gets a free name, not its place', () => {
  assert.equal(freeName('Game.dsk', new Set()), 'Game.dsk');
  assert.equal(freeName('Game.dsk', new Set(['Game.dsk'])), 'Game 2.dsk');
  assert.equal(freeName('Game.dsk', new Set(['Game.dsk', 'Game 2.dsk'])), 'Game 3.dsk');
  assert.equal(freeName('Disk', new Set(['Disk'])), 'Disk 2');
  assert.equal(freeName('.hidden', new Set(['.hidden'])), '.hidden 2');
});
