// scripts/icons.mjs: the site's icons, and the page and manifest that name
// them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { inflateSync } from 'node:zlib';
import { PALETTE, SITE_ICONS, TAB_16, TAB_32, icon, paint } from '../scripts/icons.mjs';

const web = new URL('../web/', import.meta.url);

// A PNG as icons.mjs writes it (8-bit RGBA, rows unfiltered): its size and
// a pixel(x, y) giving [r, g, b, a].
function decode(bytes) {
  assert.deepEqual([...bytes.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20);
  assert.deepEqual([bytes[24], bytes[25]], [8, 6], '8-bit RGBA');
  const data = [];
  for (let at = 8; at < bytes.length;) {
    const length = bytes.readUInt32BE(at);
    if (bytes.toString('latin1', at + 4, at + 8) === 'IDAT') data.push(bytes.subarray(at + 8, at + 8 + length));
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(data));
  const row = width * 4 + 1;
  assert.equal(raw.length, height * row);
  return { width, height, pixel: (x, y) => [...raw.subarray(y * row + 1 + x * 4, y * row + 5 + x * 4)] };
}

test('each drawing is square, and every cell has a color', () => {
  for (const art of [TAB_16, TAB_32]) {
    for (const row of art) assert.equal(row.length, art.length, row);
    for (let y = 0; y < art.length; y++)
      for (let x = 0; x < art.length; x++) assert.equal(paint(art, x, y).length, 4);
  }
  assert.throws(() => paint(['.q', '..'], 1, 0), /no color for 'q' at 1, 0/);
});

test('a tab icon is its drawing pixel for pixel, clear around the case', () => {
  for (const art of [TAB_16, TAB_32]) {
    const { width, height, pixel } = decode(icon(art, art.length));
    assert.deepEqual([width, height], [art.length, art.length]);
    for (let y = 0; y < art.length; y++)
      for (let x = 0; x < art.length; x++) assert.deepEqual(pixel(x, y), paint(art, x, y), `${x}, ${y}`);
    assert.deepEqual(pixel(0, 0), PALETTE['.']);
  }
});

test('an app icon is the drawing in whole pixels, centered on an opaque field', () => {
  const field = [16, 16, 16];
  const { width, pixel } = decode(icon(TAB_32, 180, { scale: 5, field }));
  assert.equal(width, 180);
  const offset = (180 - 32 * 5) / 2;
  for (let y = 0; y < 180; y++)
    for (let x = 0; x < 180; x++) {
      const cx = Math.floor((x - offset) / 5), cy = Math.floor((y - offset) / 5);
      const inside = cx >= 0 && cy >= 0 && cx < 32 && cy < 32;
      const drawn = inside ? paint(TAB_32, cx, cy) : PALETTE['.'];
      assert.deepEqual(pixel(x, y), drawn[3] ? drawn : [...field, 255], `${x}, ${y}`);
    }
});

test('a scale of part pixels, or a drawing too big for its icon, is refused', () => {
  assert.throws(() => icon(TAB_32, 180), /scale 5.625 is not a whole number/);
  assert.throws(() => icon(TAB_32, 64, { scale: 3 }), /do not fit/);
});

test('the site\'s icons: their sizes, opaque app icons, the maskable one inside its circle', () => {
  for (const { file, art, size, scale, field, maskable } of SITE_ICONS) {
    const { width, height, pixel } = decode(icon(art, size, { scale, field }));
    assert.deepEqual([width, height], [size, size], file);
    if (field)
      for (let y = 0; y < size; y += 7)
        for (let x = 0; x < size; x += 7) assert.equal(pixel(x, y)[3], 255, `${file} is opaque at ${x}, ${y}`);
    if (maskable) {
      const centered = size / 2, radius = size * 0.4;
      for (let y = 0; y < size; y++)
        for (let x = 0; x < size; x++)
          if (Math.hypot(x + 0.5 - centered, y + 0.5 - centered) > radius)
            assert.deepEqual(pixel(x, y), [...field, 255], `${file}: the case reaches ${x}, ${y}, outside the circle`);
    }
  }
});

test('the page and its manifest name only icons the site writes, at their sizes', async () => {
  const written = new Map(SITE_ICONS.map(({ file, size }) => [`icons/${file}`, `${size}x${size}`]));
  const page = await readFile(new URL('index.html', web), 'utf8');
  const links = [...page.matchAll(/<link rel="(icon|apple-touch-icon)"([^>]*)>/g)].map(([, rel, rest]) => ({
    rel, href: /href="([^"]+)"/.exec(rest)?.[1], sizes: /sizes="([^"]+)"/.exec(rest)?.[1],
  }));
  assert.deepEqual(links.filter((l) => l.rel === 'icon').map((l) => l.sizes), ['16x16', '32x32']);
  for (const { rel, href, sizes } of links) assert.equal(sizes, written.get(href), `${rel} ${href}`);
  const manifest = JSON.parse(await readFile(new URL('app.webmanifest', web), 'utf8'));
  assert.ok(manifest.icons.some((i) => i.purpose === 'maskable'));
  for (const { src, sizes, purpose } of manifest.icons) {
    assert.equal(sizes, written.get(src), src);
    assert.equal(purpose === 'maskable', !!SITE_ICONS.find((i) => `icons/${i.file}` === src).maskable, src);
  }
});
