// The disks inside a player's download. People find classic Mac games as
// bare disk images, or inside archives (zip, StuffIt), sometimes one inside
// another. findDisks looks through all of that on the device; nothing is
// uploaded.

import { identifyDisk } from './library.mjs';

const MAX_DEPTH = 4;  // archives inside archives, at most this deep

// [{name, kind, volumeName, volume}] for every disk in the file `name` with
// contents `bytes` (an ArrayBuffer), in the order they appear. Empty when
// it holds none. Rejects, naming the entry, when an archive is damaged or
// encrypted.
export async function findDisks(name, bytes, depth = 0) {
  const disk = identifyDisk(bytes);
  if (disk) return [{ name: baseName(name), ...disk }];
  if (depth >= MAX_DEPTH) return [];
  const reader = READERS.find((r) => r.recognizes(bytes));
  if (!reader) return [];
  const found = [];
  for (const entry of await reader.entries(bytes))
    found.push(...await findDisks(entry.name, await entry.bytes(), depth + 1));
  return found;
}

const baseName = (path) => path.split('/').filter(Boolean).pop() ?? path;

// ---- zip ----

const ZIP_END = 0x06054b50, ZIP_CENTRAL = 0x02014b50, ZIP_LOCAL = 0x04034b50;

// The end-of-central-directory record: the last one in the file, within the
// largest comment a zip can have.
function zipEnd(view) {
  for (let at = view.byteLength - 22; at >= Math.max(0, view.byteLength - 22 - 0xffff); at--)
    if (view.getUint32(at, true) === ZIP_END) return at;
  return -1;
}

// Entries worth looking into: files, without the folders and the
// AppleDouble companions (__MACOSX/, ._name) that Mac zips carry.
function zipEntries(bytes) {
  const view = new DataView(bytes);
  const end = zipEnd(view);
  if (end < 0) throw new Error('This zip file is damaged: it has no directory.');
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const entries = [];
  for (let i = 0; i < count; i++) {
    if (at + 46 > bytes.byteLength || view.getUint32(at, true) !== ZIP_CENTRAL)
      throw new Error('This zip file is damaged: its directory is cut short.');
    const flags = view.getUint16(at + 8, true);
    const method = view.getUint16(at + 10, true);
    const crc = view.getUint32(at + 16, true);
    const packed = view.getUint32(at + 20, true);
    const size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const extra = view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    const local = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(bytes, at + 46, nameLength));
    at += 46 + nameLength + extra;
    const base = baseName(name);
    if (name.endsWith('/') || name.startsWith('__MACOSX/') || base.startsWith('._')) continue;
    entries.push({ name, bytes: () => zipEntryBytes(bytes, view, { name, flags, method, crc, packed, size, local }) });
  }
  return entries;
}

async function zipEntryBytes(bytes, view, e) {
  if (e.flags & 1) throw new Error(`${e.name} in this zip is encrypted, and Wasmac cannot open it.`);
  if (e.packed === 0xffffffff || e.size === 0xffffffff)
    throw new Error(`${e.name} in this zip is too large (zip64).`);
  if (e.local + 30 > bytes.byteLength || view.getUint32(e.local, true) !== ZIP_LOCAL)
    throw new Error(`${e.name} in this zip is damaged.`);
  const start = e.local + 30 + view.getUint16(e.local + 26, true) + view.getUint16(e.local + 28, true);
  if (start + e.packed > bytes.byteLength) throw new Error(`${e.name} in this zip is damaged.`);
  const packed = bytes.slice(start, start + e.packed);
  let data;
  if (e.method === 0) data = packed;
  else if (e.method === 8) {
    try {
      data = await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate-raw')))
        .arrayBuffer();
    } catch {
      throw new Error(`${e.name} in this zip is damaged.`);
    }
  } else throw new Error(`${e.name} in this zip uses a compression method (${e.method}) Wasmac cannot open.`);
  if (data.byteLength !== e.size || crc32(new Uint8Array(data)) !== e.crc)
    throw new Error(`${e.name} in this zip is damaged: its contents do not match their checksum.`);
  return data;
}

let crcTable = null;
function crc32(bytes) {
  crcTable ??= Uint32Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c;
  });
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = crcTable[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

// ---- StuffIt ----
// unpack.wasm (unpack/, over the stuffit crate) reads classic and StuffIt 5
// archives, bare or in MacBinary, with their compression methods. It is
// loaded the first time an archive needs it.

const latin1 = (bytes, at, length) =>
  String.fromCharCode(...new Uint8Array(bytes, at, Math.max(0, Math.min(length, bytes.byteLength - at))));

// Classic archives carry "rLau" at offset 10; StuffIt 5 archives open with
// a banner; MacBinary wraps either with a 128-byte header whose file type
// or creator names StuffIt.
function isStuffIt(bytes) {
  if (latin1(bytes, 0, 16) === 'StuffIt (c)1997-') return true;
  if (latin1(bytes, 0, 1) === 'S' && latin1(bytes, 10, 4) === 'rLau') return true;
  if (bytes.byteLength < 128) return false;
  const head = new Uint8Array(bytes, 0, 128);
  const macBinary = head[0] === 0 && head[1] >= 1 && head[1] <= 63 && head[74] === 0 && head[82] === 0;
  return macBinary && /^(SIT|SITD|SIT5)/.test(latin1(bytes, 65, 4)) || macBinary && latin1(bytes, 69, 4) === 'SIT!';
}

let unpacker = null;

// For tests outside a browser: the unpacker's bytes, instead of fetching
// unpack.wasm from beside this module.
export function provideUnpacker(bytes) {
  unpacker = WebAssembly.instantiate(bytes).then((result) => result.instance.exports);
}

function loadUnpacker() {
  unpacker ??= fetch(new URL('unpack.wasm', import.meta.url))
    .then((response) => {
      if (!response.ok) throw new Error(`Wasmac could not load its StuffIt reader (${response.status}).`);
      return response.arrayBuffer();
    })
    .then((bytes) => WebAssembly.instantiate(bytes))
    .then((result) => result.instance.exports);
  return unpacker;
}

async function sitEntries(bytes) {
  const x = await loadUnpacker();
  const input = x.unpack_alloc(bytes.byteLength);
  new Uint8Array(x.memory.buffer, input, bytes.byteLength).set(new Uint8Array(bytes));
  let block;
  try {
    block = x.unpack_sit(input, bytes.byteLength);
    x.unpack_free(input, bytes.byteLength);
  } catch {
    unpacker = null;  // a trap can leave its memory in any state: start over next time
    throw new Error('This StuffIt archive is damaged, or uses a form Wasmac cannot open.');
  }
  const view = new DataView(x.memory.buffer);  // read after the call: memory may have grown
  const total = view.getUint32(block, true);
  const text = (at, length) => new TextDecoder().decode(new Uint8Array(x.memory.buffer, at, length));
  try {
    if (view.getUint32(block + 4, true) !== 0)
      throw new Error(`This StuffIt archive could not be opened: ${text(block + 8, total - 8)}.`);
    const entries = [];
    let at = block + 12;
    for (let i = view.getUint32(block + 8, true); i > 0; i--) {
      const nameLength = view.getUint32(at, true);
      const name = text(at + 4, nameLength);
      at += 4 + nameLength;
      const size = view.getUint32(at, true);
      const data = x.memory.buffer.slice(at + 4, at + 4 + size);
      at += 4 + size;
      entries.push({ name, bytes: async () => data });
    }
    return entries;
  } finally {
    x.unpack_free(block, total);
  }
}

// Each reader: recognizes(bytes) from the first bytes, and entries(bytes),
// a list of {name, bytes: async () => ArrayBuffer}.
const READERS = [
  {
    recognizes: (bytes) => bytes.byteLength >= 22 && new DataView(bytes).getUint32(0, true) === ZIP_LOCAL,
    entries: zipEntries,
  },
  { recognizes: isStuffIt, entries: sitEntries },
];
