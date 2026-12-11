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

// [{path, name}] for each application (file type APPL), its path the Mac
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
        found.push({ path: name, name });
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
  // The catalog file's first three extents, which hold all of it on any
  // disk of floppy size; a catalog that overflows them is read as far as
  // they go.
  const extents = [0, 1, 2].map((i) => ({ start: view.getUint16(MDB + 0x96 + 4 * i),
                                          count: view.getUint16(MDB + 0x98 + 4 * i) }));
  const catalogNode = (node, nodeSize) => {
    let offset = node * nodeSize;
    for (const { start, count } of extents) {
      if (offset < count * blockSize) return SECTOR * firstBlock + start * blockSize + offset;
      offset -= count * blockSize;
    }
    return null;
  };
  const header = catalogNode(0, SECTOR);
  const nodeSize = view.getUint16(header + 14 + 18);
  const contents = new Map();  // folder ID -> [{kind, name, id or type}], in catalog order
  for (let node = view.getUint32(header + 14 + 10), visited = 0; node !== 0 && visited < 65536; visited++) {
    const at = catalogNode(node, nodeSize);
    if (at === null || view.getInt8(at + 8) !== -1) break;  // not a leaf
    const records = view.getUint16(at + 10);
    for (let i = 0; i < records; i++) {
      const record = at + view.getUint16(at + nodeSize - 2 * (i + 1));
      const keyLength = view.getUint8(record);
      const parent = view.getUint32(record + 2);
      const name = macRoman(volume, record + 7, view.getUint8(record + 6));
      const data = record + 1 + keyLength + ((1 + keyLength) % 2);
      const type = view.getInt8(data);
      if (!contents.has(parent)) contents.set(parent, []);
      if (type === 1) contents.get(parent).push({ folder: view.getUint32(data + 6), name });
      else if (type === 2) contents.get(parent).push({ type: fourCC(view, data + 4), name });
    }
    node = view.getUint32(at);
  }
  const found = [];
  const queue = [{ id: ROOT, path: '' }];
  while (queue.length) {
    const { id, path } = queue.shift();
    for (const entry of contents.get(id) ?? []) {
      const entryPath = path ? `${path}:${entry.name}` : entry.name;
      if (entry.folder !== undefined) queue.push({ id: entry.folder, path: entryPath });
      else if (entry.type === 'APPL') found.push({ path: entryPath, name: entry.name });
    }
  }
  return found;
}
