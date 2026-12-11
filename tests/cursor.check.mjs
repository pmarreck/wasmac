// web/cursor.mjs: the Mac cursor's image, read from the runtime's memory.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readCursor, cursorPixels, cursorOrigin, CURSOR_SIZE } from '../web/cursor.mjs';

const pixel = (image, x, y) => [...image.subarray((y * CURSOR_SIZE + x) * 4, (y * CURSOR_SIZE + x) * 4 + 4)];

test('reads the runtime\'s cursor record', () => {
  const heap = new Uint8Array(200);
  const view = new DataView(heap.buffer);
  view.setUint32(100, 7, true);
  view.setInt32(104, 1, true);
  view.setInt32(108, 3, true);
  view.setInt32(112, 4, true);
  heap[116] = 0x80;           // data, row 0
  heap[148] = 0xc0;           // mask, row 0
  const cursor = readCursor(heap, 100);
  assert.equal(cursor.serial, 7);
  assert.equal(cursor.visible, true);
  assert.deepEqual(cursor.hotspot, [3, 4]);
  assert.equal(cursor.data[0], 0x80);
  assert.equal(cursor.mask[0], 0xc0);
  assert.equal(cursor.data.length, 32);
});

test('black, white, transparent and inverting pixels', () => {
  const data = new Uint8Array(32), mask = new Uint8Array(32);
  data[0] = 0b1000_0000; mask[0] = 0b1100_0000;   // row 0: black, white, then clear
  data[3] = 0b0000_0001;                          // row 1, x 15: inverts
  const { paint, invert } = cursorPixels(data, mask);
  assert.deepEqual(pixel(paint, 0, 0), [0, 0, 0, 255]);
  assert.deepEqual(pixel(paint, 1, 0), [255, 255, 255, 255]);
  assert.deepEqual(pixel(paint, 2, 0), [0, 0, 0, 0]);
  assert.deepEqual(pixel(paint, 15, 1), [0, 0, 0, 0]);
  assert.deepEqual(pixel(invert, 15, 1), [255, 255, 255, 255]);
  assert.deepEqual(pixel(invert, 0, 0), [0, 0, 0, 0]);
});

test('the hotspot sits over the pointer', () => {
  assert.deepEqual(cursorOrigin([100, 50], [1, 1]), [99, 49]);
});
