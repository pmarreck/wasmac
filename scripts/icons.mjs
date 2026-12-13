// The site's icons: a compact all-in-one Macintosh of the Plus's shape, in
// original pixel art (no Apple artwork), written as PNG files. A drawing of
// 16 x 16 for browser tabs, and one of 32 x 32 for sharper tabs and, scaled
// up on a dark field, the app icons (SITE_ICONS; scripts/package-site.mjs
// writes them).

import { crc32, deflateSync } from 'node:zlib';

// What each letter of a drawing paints, as [r, g, b, a]. 'c' is the
// desktop's gray pattern, black and white by turns.
export const PALETTE = {
  '.': [0, 0, 0, 0],
  k: [46, 42, 36, 255],     // outline
  b: [221, 214, 194, 255],  // case
  h: [176, 167, 143, 255],  // shade: the screen's recess, the foot
  g: [52, 56, 58, 255],     // the tube's glass around the picture
  w: [244, 244, 236, 255],  // white on the screen
  x: [26, 26, 26, 255],     // black on the screen
  d: [58, 53, 45, 255],     // the floppy slot
};
const DESKTOP = (x, y) => PALETTE[(x + y) % 2 ? 'w' : 'x'];

export const TAB_16 = [
  '...kkkkkkkkkk...',
  '..kbbbbbbbbbbk..',
  '..kbhhhhhhhhbk..',
  '..kbhwwwwwwhbk..',
  '..kbhcccccchbk..',
  '..kbhcccccchbk..',
  '..kbhcccccchbk..',
  '..kbhhhhhhhhbk..',
  '..kbbbbbbbbbbk..',
  '..kbbbbbbbbbbk..',
  '..kbbbbbbdddbk..',
  '..kbbbbbbbbbbk..',
  '..kbbbbbbbbbbk..',
  '..kbbbbbbbbbbk..',
  '..khhhhhhhhhhk..',
  '...kkkkkkkkkk...',
];

export const TAB_32 = [
  '.....kkkkkkkkkkkkkkkkkkkkkk.....',
  '....kbbbbbbbbbbbbbbbbbbbbbbk....',
  '....kbbbbbbbbbbbbbbbbbbbbbbk....',
  '....kbhhhhhhhhhhhhhhhhhhhhbk....',
  '....kbhgggggggggggggggggghbk....',
  '....kbhgwwwwwwwwwwwwwwwwghbk....',
  '....kbhgxxxxxxxxxxxxxxxxghbk....',
  '....kbhgccccccccccccccccghbk....',
  '....kbhgcccxxxxxxxxcccccghbk....',
  '....kbhgcccxwwwwwwxcccccghbk....',
  '....kbhgcccxwwwwwwxcccccghbk....',
  '....kbhgcccxwwwwwwxcccccghbk....',
  '....kbhgcccxxxxxxxxcccccghbk....',
  '....kbhgccccccccccccccccghbk....',
  '....kbhgccccccccccccccccghbk....',
  '....kbhgggggggggggggggggghbk....',
  '....kbhhhhhhhhhhhhhhhhhhhhbk....',
  '....kbbbbbbbbbbbbbbbbbbbbbbk....',
  '....kbbbbbbbbbbbbbbbbbbbbbbk....',
  '....kbbbbbbbbbbbbbbbbbbbbbbk....',
  '....kbbbbbbbbbbbbbbbbbbbbbbk....',
  '....kbbbbbbbbbbbbbbbbbbbbbbk....',
  '....kbbbbbbbbbbddddddddbbbbk....',
  '....kbbbbbbbbbbhhhhhhhhbbbbk....',
  '....kbbbbbbbbbbbbbbbbbbbbbbk....',
  '....kbbbbbbbbbbbbbbbbbbbbbbk....',
  '....kbbbbbbbbbbbbbbbbbbbbbbk....',
  '....kbbbbbbbbbbbbbbbbbbbbbbk....',
  '....kbbbbbbbbbbbbbbbbbbbbbbk....',
  '....khhhhhhhhhhhhhhhhhhhhhhk....',
  '....khhhhhhhhhhhhhhhhhhhhhhk....',
  '.....kkkkkkkkkkkkkkkkkkkkkk.....',
];

// The color of the drawing's cell (x, y).
export function paint(art, x, y) {
  const letter = art[y][x];
  if (letter === 'c') return DESKTOP(x, y);
  const color = PALETTE[letter];
  if (!color) throw new Error(`icon: no color for '${letter}' at ${x}, ${y}`);
  return color;
}

// A PNG of width x height pixels, 8-bit RGBA, `pixel(x, y)` giving each.
export function png(width, height, pixel) {
  const chunk = (kind, bytes) => {
    const length = Buffer.alloc(4), checksum = Buffer.alloc(4), label = Buffer.from(kind);
    length.writeUInt32BE(bytes.length);
    checksum.writeUInt32BE(crc32(Buffer.concat([label, bytes])));
    return Buffer.concat([length, label, bytes, checksum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6;
  const row = width * 4 + 1;
  const raw = Buffer.alloc(height * row);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) raw.set(pixel(x, y), y * row + 1 + x * 4);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

// `art` drawn `scale` pixels to a cell, centered in a square of `size`
// pixels; `field` fills what the drawing leaves clear (transparent when
// null, as browser tabs want; a color for app icons, which are opaque).
export function icon(art, size, { scale = size / art.length, field = null } = {}) {
  if (!Number.isInteger(scale) || scale < 1) throw new Error(`icon: scale ${scale} is not a whole number`);
  const offset = Math.floor((size - art.length * scale) / 2);
  if (offset < 0) throw new Error(`icon: ${art.length} cells at ${scale} do not fit ${size}`);
  return png(size, size, (x, y) => {
    const cx = Math.floor((x - offset) / scale), cy = Math.floor((y - offset) / scale);
    const color = cx >= 0 && cy >= 0 && cx < art.length && cy < art.length ? paint(art, cx, cy) : PALETTE['.'];
    return color[3] === 0 && field ? [...field, 255] : color;
  });
}

// The site's icon files, in icons/: the tab icons on a clear field, the
// app icons on the page's dark one, whole pixels to a cell. The maskable
// one keeps the case inside the middle circle, 80% across, that every
// platform's mask leaves.
const FIELD = [16, 16, 16];
export const SITE_ICONS = [
  { file: '16.png', art: TAB_16, size: 16 },
  { file: '32.png', art: TAB_32, size: 32 },
  { file: 'apple-touch-icon.png', art: TAB_32, size: 180, scale: 5, field: FIELD },
  { file: '192.png', art: TAB_32, size: 192, scale: 5, field: FIELD },
  { file: '512.png', art: TAB_32, size: 512, scale: 14, field: FIELD },
  { file: 'maskable.png', art: TAB_32, size: 512, scale: 10, field: FIELD, maskable: true },
];
