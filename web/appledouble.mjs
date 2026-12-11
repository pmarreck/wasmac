// AppleDouble companion files (RFC 1740): a Mac file's Finder information
// and resource fork, kept beside its data fork on a file system without
// forks. Executor reads them as "._Name" or "%Name"; Mac zips carry them as
// "__MACOSX/.../._Name".

const MAGIC = 0x00051607, VERSION = 0x00020000;
const RESOURCE_FORK = 2, FINDER_INFO = 9;
const HEADER = 26, DESCRIPTOR = 12, FINDER_BYTES = 32;

// The companion for a file of `type` and `creator` (4 bytes each), Finder
// `flags`, and resource fork `resource` (a Uint8Array, maybe empty).
export function appleDouble({ type, creator, flags = 0, resource = new Uint8Array(0) }) {
  const entries = [[FINDER_INFO, FINDER_BYTES], [RESOURCE_FORK, resource.length]];
  const start = HEADER + DESCRIPTOR * entries.length;
  const bytes = new Uint8Array(start + FINDER_BYTES + resource.length);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, MAGIC);
  view.setUint32(4, VERSION);
  view.setUint16(24, entries.length);
  let offset = start;
  entries.forEach(([id, length], i) => {
    view.setUint32(HEADER + DESCRIPTOR * i, id);
    view.setUint32(HEADER + DESCRIPTOR * i + 4, offset);
    view.setUint32(HEADER + DESCRIPTOR * i + 8, length);
    offset += length;
  });
  bytes.set(type, start);
  bytes.set(creator, start + 4);
  view.setUint16(start + 8, flags);
  bytes.set(resource, start + FINDER_BYTES);
  return bytes.buffer;
}

// {type, creator, flags, resource} from a companion file's bytes (an
// ArrayBuffer), or null if it is not one.
export function parseAppleDouble(buffer) {
  if (buffer.byteLength < HEADER) return null;
  const view = new DataView(buffer);
  if (view.getUint32(0) !== MAGIC) return null;
  const count = view.getUint16(24);
  if (HEADER + DESCRIPTOR * count > buffer.byteLength) return null;
  const result = { type: new Uint8Array(4), creator: new Uint8Array(4), flags: 0, resource: new Uint8Array(0) };
  for (let i = 0; i < count; i++) {
    const id = view.getUint32(HEADER + DESCRIPTOR * i);
    const offset = view.getUint32(HEADER + DESCRIPTOR * i + 4);
    const length = view.getUint32(HEADER + DESCRIPTOR * i + 8);
    if (offset + length > buffer.byteLength) return null;
    if (id === RESOURCE_FORK) result.resource = new Uint8Array(buffer.slice(offset, offset + length));
    if (id === FINDER_INFO && length >= 10) {
      result.type = new Uint8Array(buffer.slice(offset, offset + 4));
      result.creator = new Uint8Array(buffer.slice(offset + 4, offset + 8));
      result.flags = view.getUint16(offset + 8);
    }
  }
  return result;
}
