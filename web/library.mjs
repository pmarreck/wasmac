// The player's disk images, kept on this device in IndexedDB. Nothing is
// uploaded anywhere.

const DB = 'wasmac';
const STORE = 'disks';

function open() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'name' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function transaction(mode, work) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const result = work(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(result.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

// [{name, size, added}], newest first.
export async function listDisks() {
  const all = await transaction('readonly', (store) => store.getAll());
  return all.map(({ name, bytes, added }) => ({ name, size: bytes.byteLength, added }))
    .sort((a, b) => b.added - a.added);
}

export function loadDisk(name) {
  return transaction('readonly', (store) => store.get(name)).then((d) => d?.bytes ?? null);
}

export function saveDisk(name, bytes, added = Date.now()) {
  return transaction('readwrite', (store) => store.put({ name, bytes, added }));
}

export function deleteDisk(name) {
  return transaction('readwrite', (store) => store.delete(name));
}

// What a file looks like: an HFS or MFS volume, raw or in a DiskCopy 4.2
// wrapper. Returns {kind, volumeName} or null.
export function identifyDisk(bytes) {
  const view = new DataView(bytes);
  const at = (offset) => {
    if (offset + 1024 + 64 > bytes.byteLength) return null;
    const signature = view.getUint16(offset + 1024);
    if (signature === 0x4244) {  // 'BD': HFS
      const length = view.getUint8(offset + 1024 + 0x24);
      return { kind: 'HFS', volumeName: macRoman(bytes, offset + 1024 + 0x25, length) };
    }
    if (signature === 0xd2d7) {  // MFS
      const length = view.getUint8(offset + 1024 + 0x24);
      return { kind: 'MFS', volumeName: macRoman(bytes, offset + 1024 + 0x25, length) };
    }
    return null;
  };
  return at(0) ?? at(84);  // DiskCopy 4.2 puts an 84-byte header first
}

// MacRoman 0x80-0xFF.
const MAC_ROMAN_HIGH = 'ÄÅÇÉÑÖÜáàâäãåçéèêëíìîïñóòôöõúùûü†°¢£§•¶ß®©™´¨≠ÆØ∞±≤≥¥µ∂∑∏π∫ªºΩæø¿¡¬√ƒ≈∆«»…\u00a0ÀÃÕŒœ–—“”‘’÷◊ÿŸ⁄€‹›ﬁﬂ‡·‚„‰ÂÊÁËÈÍÎÏÌÓÔ\uf8ffÒÚÛÙıˆ˜¯˘˙˚¸˝˛ˇ';

function macRoman(bytes, offset, length) {
  const data = new Uint8Array(bytes, offset, Math.min(length, 27));
  let s = '';
  for (const b of data) s += b < 0x80 ? String.fromCharCode(b) : MAC_ROMAN_HIGH[b - 0x80];
  return s;
}
