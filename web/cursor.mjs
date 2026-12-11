// The Mac's cursor, which the page draws over the screen: the runtime keeps
// the 16 x 16 image Executor last set (wasmac_cursor, browser.h's Cursor)
// and whether it is shown. Each pixel takes a data bit and a mask bit, rows
// of two bytes, most significant bit leftmost: data 1 + mask 1 is black,
// data 0 + mask 1 white, data 0 + mask 0 transparent, and data 1 + mask 0
// inverts what is under it.

export const CURSOR_SIZE = 16;

// {serial, visible, hotspot: [x, y], data, mask} from the runtime's Cursor
// at byte `address` of its memory (`heap`, a Uint8Array).
export function readCursor(heap, address) {
  const view = new DataView(heap.buffer, heap.byteOffset + address, 80);
  return {
    serial: view.getUint32(0, true),
    visible: view.getInt32(4, true) !== 0,
    hotspot: [view.getInt32(8, true), view.getInt32(12, true)],
    data: heap.slice(address + 16, address + 48),
    mask: heap.slice(address + 48, address + 80),
  };
}

// Two 16 x 16 RGBA images (Uint8ClampedArray): `paint`, the black, white
// and transparent pixels, and `invert`, white where the cursor inverts.
export function cursorPixels(data, mask) {
  const paint = new Uint8ClampedArray(CURSOR_SIZE * CURSOR_SIZE * 4);
  const invert = new Uint8ClampedArray(CURSOR_SIZE * CURSOR_SIZE * 4);
  for (let y = 0; y < CURSOR_SIZE; y++) {
    for (let x = 0; x < CURSOR_SIZE; x++) {
      const byte = y * 2 + (x >> 3), bit = 0x80 >> (x & 7);
      const d = (data[byte] & bit) !== 0, m = (mask[byte] & bit) !== 0;
      const at = (y * CURSOR_SIZE + x) * 4;
      if (m) {
        const shade = d ? 0 : 255;
        paint.set([shade, shade, shade, 255], at);
      } else if (d) {
        invert.set([255, 255, 255, 255], at);
      }
    }
  }
  return { paint, invert };
}

// Where the cursor's image goes for the Mac pointer at `point`: its top
// left corner, the hotspot over the point.
export function cursorOrigin([h, v], [hotX, hotY]) {
  return [h - hotX, v - hotY];
}
