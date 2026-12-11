// web/archive.mjs on StuffIt archives, through the real unpack.wasm. The
// archives are built here by make-sit (unpack/, the same stuffit crate) from
// synthetic volumes. Run with UNPACK_WASM and MAKE_SIT set; the flake's
// stuffit check does this.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';
import { findDisks, provideUnpacker } from '../web/archive.mjs';

const { UNPACK_WASM, MAKE_SIT } = process.env;
assert.ok(UNPACK_WASM && MAKE_SIT, 'UNPACK_WASM and MAKE_SIT must name unpack.wasm and make-sit');
provideUnpacker(await readFile(UNPACK_WASM));

// A raw HFS volume named `name`, its contents made distinct and compressible.
function volume(name, seed) {
  const bytes = new Uint8Array(64 * 512);
  for (let i = 0; i < bytes.length; i++) bytes[i] = (i * seed) >> 7;
  bytes.fill(0, 1024, 1024 + 64);
  bytes[1024] = 0x42; bytes[1025] = 0x44;
  bytes[1024 + 0x24] = name.length;
  bytes.set([...name].map((c) => c.charCodeAt(0)), 1024 + 0x25);
  return bytes;
}

const one = volume('One', 3), two = volume('Two', 5);
const asBuffer = (bytes) => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);

// A StuffIt archive of `files` {name: bytes}, from make-sit.
async function sit(files, { store = false } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'sit-'));
  const paths = [];
  for (const [name, bytes] of Object.entries(files)) {
    paths.push(join(dir, name));
    await writeFile(paths.at(-1), bytes);
  }
  const out = join(dir, 'archive.sit');
  execFileSync(MAKE_SIT, [...(store ? ['--store'] : []), out, ...paths]);
  return asBuffer(await readFile(out));
}

const summary = (found) => found.map((d) => `${d.name}: ${d.volumeName}`);

test('finds the disks in a method-13 archive, byte for byte', async () => {
  const archive = await sit({ 'One.dsk': one, 'Two.img': two, 'notes.txt': new TextEncoder().encode('hi') });
  const found = await findDisks('games.sit', archive);
  assert.deepEqual(summary(found), ['One.dsk: One', 'Two.img: Two']);
  assert.deepEqual(new Uint8Array(found[0].volume), one);
  assert.deepEqual(new Uint8Array(found[1].volume), two);
});

test('finds the disks in a stored archive', async () => {
  const found = await findDisks('stored.sit', await sit({ 'One.dsk': one }, { store: true }));
  assert.deepEqual(summary(found), ['One.dsk: One']);
  assert.deepEqual(new Uint8Array(found[0].volume), one);
});

test('looks inside a StuffIt archive in a zip', async () => {
  const inner = new Uint8Array(await sit({ 'Two.img': two }));
  const name = Buffer.from('inner.sit');
  const body = deflateRawSync(inner);
  const local = Buffer.alloc(30), central = Buffer.alloc(46), end = Buffer.alloc(22);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(crc32(inner), 14);
  local.writeUInt32LE(body.length, 18); local.writeUInt32LE(inner.length, 22); local.writeUInt16LE(name.length, 26);
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(8, 10); central.writeUInt32LE(crc32(inner), 16);
  central.writeUInt32LE(body.length, 20); central.writeUInt32LE(inner.length, 24); central.writeUInt16LE(name.length, 28);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10);
  end.writeUInt32LE(46 + name.length, 12); end.writeUInt32LE(30 + name.length + body.length, 16);
  const zip = Buffer.concat([local, name, body, central, name, end]);
  assert.deepEqual(summary(await findDisks('outer.zip', asBuffer(zip))), ['Two.img: Two']);
});

test('opens an archive wrapped in MacBinary', async () => {
  const archive = new Uint8Array(await sit({ 'One.dsk': one }));
  const header = Buffer.alloc(128);
  header[1] = 9;
  header.write('games.sit', 2, 'latin1');
  header.write('SIT!SIT!', 65, 'latin1');
  header.writeUInt32BE(archive.length, 83);
  header[122] = 129; header[123] = 129;
  let crc = 0;  // MacBinary II: CRC-16/XMODEM of the first 124 bytes
  for (const byte of header.subarray(0, 124)) {
    crc ^= byte << 8;
    for (let k = 0; k < 8; k++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  header.writeUInt16BE(crc, 124);
  const padded = Buffer.alloc(Math.ceil(archive.length / 128) * 128);
  padded.set(archive);
  const found = await findDisks('games.sit.bin', asBuffer(Buffer.concat([header, padded])));
  assert.deepEqual(summary(found), ['One.dsk: One']);
});

test('refuses a cut-off archive, and still opens the next one', async () => {
  const archive = await sit({ 'One.dsk': one, 'Two.img': two });
  await assert.rejects(findDisks('cut.sit', archive.slice(0, archive.byteLength / 2)), /StuffIt/);
  assert.deepEqual(summary(await findDisks('whole.sit', archive)), ['One.dsk: One', 'Two.img: Two']);
});

test('an archive of an application keeps its type, creator, flags and resource fork', async () => {
  const { appleDouble } = await import('../web/appledouble.mjs');
  const { findContents } = await import('../web/archive.mjs');
  const dir = await mkdtemp(join(tmpdir(), 'sit-app-'));
  const resource = Uint8Array.from({ length: 777 }, (_, i) => (i * 7) & 0xff);
  const fourCC = (s) => Uint8Array.from([...s].map((c) => c.charCodeAt(0)));
  await writeFile(join(dir, 'Game'), new Uint8Array(0));
  await writeFile(join(dir, '._Game'), new Uint8Array(appleDouble({ type: fourCC('APPL'), creator: fourCC('GaMe'),
                                                                    flags: 0x2000, resource })));
  await writeFile(join(dir, 'Read Me'), 'notes');
  const out = join(dir, 'game.sit');
  execFileSync(MAKE_SIT, [out, join(dir, 'Game'), join(dir, 'Read Me')]);
  const { disks, files } = await findContents('game.sit', asBuffer(await readFile(out)));
  assert.equal(disks.length, 0);
  assert.deepEqual(files.map((f) => f.path), ['Game', 'Read Me']);
  const game = files[0];
  assert.deepEqual([...game.type], [...fourCC('APPL')]);
  assert.deepEqual([...game.creator], [...fourCC('GaMe')]);
  assert.equal(game.flags, 0x2000);
  assert.deepEqual([...game.resource], [...resource]);
  assert.equal(game.data.byteLength, 0);
});
