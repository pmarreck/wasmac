// web/appledouble.mjs: a Mac file's Finder information and resource fork as
// an AppleDouble companion file, and back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { appleDouble, parseAppleDouble } from '../web/appledouble.mjs';

const fourCC = (s) => [...s].map((c) => c.charCodeAt(0));

test('writes the AppleDouble header, Finder information and resource fork', () => {
  const resource = Uint8Array.from([1, 2, 3, 4, 5]);
  const bytes = new Uint8Array(appleDouble({ type: fourCC('APPL'), creator: fourCC('WTon'), flags: 0x2100, resource }));
  const view = new DataView(bytes.buffer);
  assert.equal(view.getUint32(0), 0x00051607, 'magic');
  assert.equal(view.getUint32(4), 0x00020000, 'version');
  assert.equal(view.getUint16(24), 2, 'two entries');
  const entries = [0, 1].map((i) => ({ id: view.getUint32(26 + 12 * i), offset: view.getUint32(30 + 12 * i),
                                        length: view.getUint32(34 + 12 * i) }));
  assert.deepEqual(entries.map((e) => [e.id, e.length]), [[9, 32], [2, 5]]);
  const finder = bytes.subarray(entries[0].offset, entries[0].offset + 32);
  assert.deepEqual([...finder.subarray(0, 8)], [...fourCC('APPL'), ...fourCC('WTon')]);
  assert.equal(new DataView(finder.buffer, finder.byteOffset).getUint16(8), 0x2100);
  assert.deepEqual([...bytes.subarray(entries[1].offset, entries[1].offset + 5)], [1, 2, 3, 4, 5]);
});

test('reads back what it writes, with or without a resource fork', () => {
  for (const resource of [new Uint8Array(0), Uint8Array.from({ length: 300 }, (_, i) => i & 0xff)]) {
    const parsed = parseAppleDouble(appleDouble({ type: fourCC('TEXT'), creator: fourCC('ttxt'), flags: 0x100, resource }));
    assert.deepEqual([...parsed.type], fourCC('TEXT'));
    assert.deepEqual([...parsed.creator], fourCC('ttxt'));
    assert.equal(parsed.flags, 0x100);
    assert.deepEqual([...parsed.resource], [...resource]);
  }
});

test('reads AppleSingle-style entries in any order, and refuses what is not AppleDouble', () => {
  // Resource fork first, then Finder information, as some writers put them.
  const bytes = new Uint8Array(26 + 24 + 3 + 32);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, 0x00051607);
  view.setUint32(4, 0x00020000);
  view.setUint16(24, 2);
  view.setUint32(26, 2); view.setUint32(30, 50); view.setUint32(34, 3);
  view.setUint32(38, 9); view.setUint32(42, 53); view.setUint32(46, 32);
  bytes.set([7, 8, 9], 50);
  bytes.set(fourCC('dImgddsk'), 53);
  const parsed = parseAppleDouble(bytes.buffer);
  assert.deepEqual([...parsed.resource], [7, 8, 9]);
  assert.deepEqual([...parsed.type, ...parsed.creator], fourCC('dImgddsk'));
  assert.equal(parseAppleDouble(new ArrayBuffer(40)), null);
  assert.equal(parseAppleDouble(new ArrayBuffer(4)), null);
});
