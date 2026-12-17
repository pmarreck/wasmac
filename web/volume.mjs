// The applications on a raw HFS or MFS volume (as library.mjs stores them),
// read from its catalog without starting Executor: the page offers them
// when a disk holds more than one. The order is Executor's own
// (src/file/diskimageapp.cpp): breadth first from the root folder, each
// folder in catalog order, so the first one listed is the one Executor
// launches when told nothing else.

import { macRoman } from './library.mjs';

const MDB = 1024, SECTOR = 512, ROOT = 2;
const fourCC = (view, at) => String.fromCharCode(view.getUint8(at), view.getUint8(at + 1),
                                                 view.getUint8(at + 2), view.getUint8(at + 3));

// Read only the resource map and picture signatures. A fragment can end
// anywhere, even in a field. Never allocate a buffer sized by a disk header.
function hasColor(view, length, locate) {
  const byte = (offset) => {
    if (offset >= length) throw new RangeError();
    const address = locate(offset);
    if (address === null) throw new RangeError();
    return view.getUint8(address);
  };
  const word = (at) => byte(at) * 256 + byte(at + 1);
  const long = (at) => word(at) * 65536 + word(at + 2);
  try {
    const data = long(0), map = long(4), dataEnd = data + long(8), end = map + long(12);
    if (end > length || dataEnd > length || map < 16 || map + 28 > end) return false;
    const types = map + word(map + 24);
    if (types < map + 28 || types + 2 > end) return false;
    const count = word(types) + 1;
    const names = map + word(map + 26);
    if (names > end || types + 2 + count * 8 > names) return false;
    let checkedPictures = false;
    for (let i = 0; i < count; i++) {
      const at = types + 2 + i * 8;
      const type = String.fromCharCode(byte(at), byte(at + 1), byte(at + 2), byte(at + 3));
      const refs = types + word(at + 6), entries = word(at + 4) + 1;
      if (refs < types + 2 + count * 8 || refs + entries * 12 > names) continue;
      if (['clut', 'pltt', 'cicn', 'ictb', 'dctb', 'wctb', 'ppat', 'crsr'].includes(type)) return true;
      if (type !== 'PICT' || checkedPictures) continue;
      checkedPictures = true;
      for (let j = 0; j < entries; j++) {
        const picture = data + (long(refs + j * 12 + 4) & 0xffffff);
        // Length prefix, picSize and picFrame, then the version 2 opcode.
        if (picture + 18 > dataEnd) continue;
        const size = long(picture);
        if (size >= 14 && picture + 4 + size <= dataEnd && long(picture + 14) === 0x001102ff)
          return true;
      }
    }
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
  }
  return false;
}

// MFS numbers allocation blocks from 2. The packed 12-bit links start
// directly after the fixed part of the master directory block.
function mfsColor(view, entry) {
  const size = view.getUint32(MDB + 20), base = SECTOR * view.getUint16(MDB + 28);
  const blocks = [view.getUint16(entry + 32)];
  if (!size || blocks[0] < 2) return false;
  return hasColor(view, view.getUint32(entry + 34), (offset) => {
    const index = Math.floor(offset / size);
    if (index >= 4094) throw new RangeError();
    while (blocks.length <= index) {
      const block = blocks.at(-1);
      const pair = view.getUint16(MDB + 64 + Math.floor((block - 2) * 3 / 2));
      const next = block % 2 ? pair & 0xfff : pair >>> 4;
      if (next < 2) throw new RangeError();
      blocks.push(next);
    }
    return base + (blocks[index] - 2) * size + offset % size;
  });
}

// [{path, name, color?}] for each application (file type APPL), its path the Mac
// one from the root ("Folder:Application"). Empty for a volume it cannot
// read.
export function applications(volume) {
  if (volume.byteLength < MDB + SECTOR) return [];
  const view = new DataView(volume);
  try {
    const signature = view.getUint16(MDB);
    if (signature === 0x4244) return hfsApplications(volume, view);
    if (signature === 0xd2d7) return mfsApplications(volume, view);
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;  // a damaged volume reads past its end
  }
  return [];
}

// MFS: one flat file directory, entries packed into sectors.
function mfsApplications(volume, view) {
  const count = view.getUint16(MDB + 0x0c);
  const first = view.getUint16(MDB + 0x0e), sectors = view.getUint16(MDB + 0x10);
  const found = [];
  let seen = 0;
  for (let sector = first; sector < first + sectors && seen < count; sector++) {
    for (let at = sector * SECTOR; at + 51 <= (sector + 1) * SECTOR && seen < count;) {
      if (!(view.getUint8(at) & 0x80)) break;  // the rest of this sector is empty
      const length = view.getUint8(at + 50);
      seen++;
      if (fourCC(view, at + 2) === 'APPL') {
        const name = macRoman(volume, at + 51, length);
        const app = { path: name, name };
        if (mfsColor(view, at)) app.color = true;
        found.push(app);
      }
      at += 51 + length + ((51 + length) % 2);
    }
  }
  return found;
}

// HFS: the catalog B-tree's leaf records, in key order (parent ID, then
// name), are each folder's contents in catalog order.
function hfsApplications(volume, view) {
  const blockSize = view.getUint32(MDB + 0x14);
  const firstBlock = view.getUint16(MDB + 0x1c);
  const locate = (extents, offset) => {
    for (let i = 0; i < 3; i++) {
      const start = view.getUint16(extents + i * 4);
      const bytes = view.getUint16(extents + i * 4 + 2) * blockSize;
      if (offset < bytes) return SECTOR * firstBlock + start * blockSize + offset;
      offset -= bytes;
    }
    return null;
  };
  // Both trees store leaf records in key order. Stop at a missing extent
  // or malformed link, keeping the records we could read.
  function* leaves(extents) {
    const header = locate(extents, 0);
    if (header === null) return;
    const size = view.getUint16(header + 14 + 18);
    const seen = new Set();
    let node = view.getUint32(header + 14 + 10);
    while (node && !seen.has(node) && seen.size < 65536) {
      seen.add(node);
      const at = locate(extents, node * size);
      if (at === null || view.getInt8(at + 8) !== -1) return;
      const records = view.getUint16(at + 10);
      if (14 + (records + 1) * 2 > size) return;
      for (let i = 0; i < records; i++)
        yield at + view.getUint16(at + size - 2 * (i + 1));
      node = view.getUint32(at);
    }
  }

  // Only consult the extents overflow tree if a resource fork outgrows
  // its three inline extents. Each key gives the starting logical block.
  let overflow;
  function resourceByte(file, offset) {
    const inline = locate(file + 86, offset);
    if (inline !== null) return inline;
    if (!overflow) {
      overflow = new Map();
      for (const key of leaves(MDB + 0x86)) {
        if (view.getUint8(key) !== 7 || view.getUint8(key + 1) !== 0xff) continue;
        const id = view.getUint32(key + 2);
        if (!overflow.has(id)) overflow.set(id, []);
        overflow.get(id).push({ start: view.getUint16(key + 6) * blockSize, extents: key + 8 });
      }
    }
    const runs = overflow.get(view.getUint32(file + 20));
    const run = runs?.findLast((r) => r.start <= offset);
    return run ? locate(run.extents, offset - run.start) : null;
  }

  const contents = new Map();
  for (const record of leaves(MDB + 0x96)) {
    const keyLength = view.getUint8(record);
    const parent = view.getUint32(record + 2);
    const name = macRoman(volume, record + 7, view.getUint8(record + 6));
    const data = record + 1 + keyLength + ((1 + keyLength) % 2);
    const type = view.getInt8(data);
    if (!contents.has(parent)) contents.set(parent, []);
    if (type === 1) contents.get(parent).push({ folder: view.getUint32(data + 6), name });
    else if (type === 2) contents.get(parent).push({ type: fourCC(view, data + 4), name, data });
  }
  const found = [];
  const queue = [{ id: ROOT, path: '' }];
  while (queue.length) {
    const { id, path } = queue.shift();
    for (const entry of contents.get(id) ?? []) {
      const entryPath = path ? `${path}:${entry.name}` : entry.name;
      if (entry.folder !== undefined) queue.push({ id: entry.folder, path: entryPath });
      else if (entry.type === 'APPL') {
        const app = { path: entryPath, name: entry.name };
        if (entry.data + 98 <= view.byteLength &&
            hasColor(view, view.getUint32(entry.data + 36), (offset) => resourceByte(entry.data, offset)))
          app.color = true;
        found.push(app);
      }
    }
  }
  return found;
}
