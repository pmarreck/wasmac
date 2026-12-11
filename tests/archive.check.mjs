// web/archive.mjs: the disks inside a player's download, whatever wraps
// them. Archives here are built by the tests from synthetic volumes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { findDisks } from '../web/archive.mjs';

// A raw HFS volume named `name`, with `fill` making its contents distinct.
function volume(name, fill = 0x11) {
  const bytes = new Uint8Array(16 * 512).fill(fill);
  bytes.fill(0, 1024, 1024 + 64);
  bytes[1024] = 0x42; bytes[1025] = 0x44;
  bytes[1024 + 0x24] = name.length;
  bytes.set([...name].map((c) => c.charCodeAt(0)), 1024 + 0x25);
  return bytes;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(bytes) {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// A zip of `entries` [{name, data, method (0 stored, 8 deflate), crc?, flags?}].
function zip(entries) {
  const parts = [], central = [];
  let offset = 0;
  for (const e of entries) {
    const name = new TextEncoder().encode(e.name);
    const method = e.method ?? 8;
    const body = method === 8 ? new Uint8Array(deflateRawSync(e.data)) : e.data;
    const crc = e.crc ?? crc32(e.data);
    const local = new DataView(new ArrayBuffer(30));
    local.setUint32(0, 0x04034b50, true);
    local.setUint16(4, 20, true);
    local.setUint16(6, e.flags ?? 0, true);
    local.setUint16(8, method, true);
    local.setUint32(14, crc, true);
    local.setUint32(18, body.length, true);
    local.setUint32(22, e.data.length, true);
    local.setUint16(26, name.length, true);
    const header = new DataView(new ArrayBuffer(46));
    header.setUint32(0, 0x02014b50, true);
    header.setUint16(4, 20, true);
    header.setUint16(6, 20, true);
    header.setUint16(8, e.flags ?? 0, true);
    header.setUint16(10, method, true);
    header.setUint32(16, crc, true);
    header.setUint32(20, body.length, true);
    header.setUint32(24, e.data.length, true);
    header.setUint16(28, name.length, true);
    header.setUint32(42, offset, true);
    parts.push(new Uint8Array(local.buffer), name, body);
    central.push(new Uint8Array(header.buffer), name);
    offset += 30 + name.length + body.length;
  }
  const centralSize = central.reduce((n, p) => n + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of all) { out.set(p, at); at += p.length; }
  return out;
}

const names = (found) => found.map((d) => `${d.name}: ${d.volumeName}`);

test('a disk image on its own is the one disk', async () => {
  const found = await findDisks('Game.dsk', volume('Game').buffer);
  assert.deepEqual(names(found), ['Game.dsk: Game']);
  assert.deepEqual(new Uint8Array(found[0].volume), volume('Game'));
});

test('finds the disks in a zip, stored or deflated, and nothing else', async () => {
  const archive = zip([
    { name: 'Games/One.dsk', data: volume('One', 0x22) },
    { name: 'Games/Two.img', data: volume('Two', 0x33), method: 0 },
    { name: 'Games/readme.txt', data: new TextEncoder().encode('hello') },
    { name: '__MACOSX/Games/._One.dsk', data: volume('Fork') },
    { name: 'Games/', data: new Uint8Array(0), method: 0 },
  ]);
  const found = await findDisks('games.zip', archive.buffer);
  assert.deepEqual(names(found), ['One.dsk: One', 'Two.img: Two']);
  assert.deepEqual(new Uint8Array(found[0].volume), volume('One', 0x22));
  assert.deepEqual(new Uint8Array(found[1].volume), volume('Two', 0x33));
});

test('looks inside an archive inside an archive', async () => {
  const inner = zip([{ name: 'Deep.dsk', data: volume('Deep') }]);
  const found = await findDisks('outer.zip', zip([{ name: 'inner.zip', data: inner, method: 0 }]).buffer);
  assert.deepEqual(names(found), ['Deep.dsk: Deep']);
});

test('refuses a damaged or encrypted entry, and says why', async () => {
  await assert.rejects(findDisks('bad.zip', zip([{ name: 'A.dsk', data: volume('A'), crc: 1 }]).buffer), /A\.dsk.*damaged/);
  await assert.rejects(findDisks('locked.zip', zip([{ name: 'B.dsk', data: volume('B'), method: 0, flags: 1 }]).buffer),
                       /B\.dsk.*encrypted/);
});

test('a file that is neither a disk nor an archive holds no disks', async () => {
  assert.deepEqual(await findDisks('notes.txt', new TextEncoder().encode('just text').buffer), []);
});

test('a Mac zip\'s AppleDouble companions give its files their Finder information and resource forks', async () => {
  const { appleDouble } = await import('../web/appledouble.mjs');
  const { findContents } = await import('../web/archive.mjs');
  const fourCC = (s) => Uint8Array.from([...s].map((c) => c.charCodeAt(0)));
  const resource = Uint8Array.from([9, 8, 7, 6]);
  const companion = new Uint8Array(appleDouble({ type: fourCC('APPL'), creator: fourCC('GaMe'), flags: 0x100, resource }));
  const archive = zip([
    { name: 'Game/App', data: new Uint8Array(0), method: 0 },
    { name: '__MACOSX/Game/._App', data: companion },
    { name: 'Game/Data/Level', data: new TextEncoder().encode('level') },
    { name: 'Game/.DS_Store', data: new TextEncoder().encode('junk') },
  ]);
  const { disks, files } = await findContents('game.zip', archive.buffer);
  assert.equal(disks.length, 0);
  assert.deepEqual(files.map((f) => f.path), ['Game/App', 'Game/Data/Level']);
  assert.deepEqual([...files[0].type], [...fourCC('APPL')]);
  assert.deepEqual([...files[0].resource], [9, 8, 7, 6]);
  assert.equal(files[1].resource.length, 0);
});
