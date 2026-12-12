// The player's disk images, kept on this device in IndexedDB, and the
// state that outlives a game (Executor's Preferences folder). Nothing is
// uploaded anywhere.

const DB = 'wasmac';
const STORE = 'disks';
const STATE = 'state';  // {key, value}: version 2 added it
// In STATE: [{name, size, added}] for the disks in STORE, so the shelf can
// be drawn without reading every disk image. A page from before it (still
// open in another tab, say) saves disks without it; listDisks notices a disk
// it does not cover and reads that one disk to catch up.
const INDEX = 'disk-index';

function open() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 2);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'name' });
      if (!db.objectStoreNames.contains(STATE)) db.createObjectStore(STATE, { keyPath: 'key' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

// Runs `work(tx)` in one transaction over `stores`. It returns the request
// whose result is the answer, or a function giving the answer once the
// transaction is complete.
async function within(mode, stores, work) {
  const db = await open();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(stores, mode);
      const result = work(tx);
      tx.oncomplete = () => resolve(typeof result === 'function' ? result() : result.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

function transaction(mode, work, store = STORE) {
  return within(mode, store, (tx) => work(tx.objectStore(store)));
}

// In a transaction over STORE and STATE, calls `then(exact, names,
// entries)`: the index's entries if they cover exactly the disks in STORE
// (else null), the names of those disks, and the entries the index holds.
function readIndex(tx, then) {
  const names = tx.objectStore(STORE).getAllKeys();
  const entry = tx.objectStore(STATE).get(INDEX);
  entry.onsuccess = () => {  // after `names`: requests finish in order
    const entries = entry.result?.value ?? [];
    const covered = new Set(entries.map((e) => e.name));
    const exact = entries.length === names.result.length && names.result.every((name) => covered.has(name));
    then(exact ? entries : null, names.result, entries);
  };
}

// Makes the index cover exactly the disks in STORE, reading only the disks
// it lacks, in a readwrite transaction over both; gives the entries.
function catchUp(tx) {
  let index = null;
  readIndex(tx, (exact, names, entries) => {
    if (exact) { index = exact; return; }
    const known = new Map(entries.map((e) => [e.name, e]));
    const fresh = names.filter((name) => known.has(name)).map((name) => known.get(name));
    const missing = names.filter((name) => !known.has(name));
    const finish = () => {
      index = fresh;
      tx.objectStore(STATE).put({ key: INDEX, value: fresh });
    };
    let left = missing.length;
    if (left === 0) return finish();
    for (const name of missing) {
      const read = tx.objectStore(STORE).get(name);
      read.onsuccess = () => {
        fresh.push({ name, size: read.result.bytes.byteLength, added: read.result.added });
        if (--left === 0) finish();
      };
    }
  });
  return () => index;
}

// [{name, size, added}], newest first. Reads no disk image unless one was
// saved without the index.
export async function listDisks() {
  const entries = await within('readonly', [STORE, STATE], (tx) => {
    let found = null;
    readIndex(tx, (exact) => { found = exact; });
    return () => found;
  }) ?? await within('readwrite', [STORE, STATE], catchUp);
  return entries.map(({ name, size, added }) => ({ name, size, added })).sort((a, b) => b.added - a.added);
}

export function loadDisk(name) {
  return transaction('readonly', (store) => store.get(name)).then((d) => d?.bytes ?? null);
}

// `name`, or "name 2", "name 3"... (before any extension), whichever is
// not in `taken`, a Set of the names already on the device.
export function freeName(name, taken) {
  if (!taken.has(name)) return name;
  const dot = name.lastIndexOf('.');
  const [stem, extension] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ''];
  for (let n = 2; ; n++) if (!taken.has(`${stem} ${n}${extension}`)) return `${stem} ${n}${extension}`;
}

// Changes STORE with `change(disks)` and the index to match, in one
// transaction, so the two cannot disagree.
function changeDisks(change, entryFor) {
  return within('readwrite', [STORE, STATE], (tx) => {
    change(tx.objectStore(STORE));
    const entry = tx.objectStore(STATE).get(INDEX);
    entry.onsuccess = () => {
      const entries = entryFor(entry.result?.value ?? []);
      tx.objectStore(STATE).put({ key: INDEX, value: entries });
    };
    return () => undefined;
  });
}

export function saveDisk(name, bytes, added = Date.now()) {
  return changeDisks((disks) => disks.put({ name, bytes, added }),
    (entries) => [...entries.filter((e) => e.name !== name), { name, size: bytes.byteLength, added }]);
}

export function deleteDisk(name) {
  return changeDisks((disks) => disks.delete(name), (entries) => entries.filter((e) => e.name !== name));
}

// State kept under `key` (structured-clonable), or null.
export function loadState(key) {
  return transaction('readonly', (store) => store.get(key), STATE).then((entry) => entry?.value ?? null);
}

export function saveState(key, value) {
  return transaction('readwrite', (store) => store.put({ key, value }), STATE);
}

// What a file looks like: an HFS or MFS volume, raw or in a DiskCopy 4.2
// wrapper. Returns {kind, volumeName, volume} or null, where `volume` is the
// raw volume to store and mount. Executor looks for a volume at the file's
// size modulo 512, which misses the one in a DiskCopy image that carries tag
// data, so the wrapper is removed here.
export function identifyDisk(bytes) {
  const view = new DataView(bytes);
  const at = (offset) => {
    if (offset + 1024 + 64 > bytes.byteLength) return null;
    const signature = view.getUint16(offset + 1024);
    const kind = signature === 0x4244 ? 'HFS' : signature === 0xd2d7 ? 'MFS' : null;
    if (!kind) return null;
    const length = view.getUint8(offset + 1024 + 0x24);
    return { kind, volumeName: macRoman(bytes, offset + 1024 + 0x25, length) };
  };
  const raw = at(0);
  if (raw) return { ...raw, volume: bytes };
  // DiskCopy 4.2: an 84-byte header (data size at 0x40, the constant 0x0100
  // at 0x52), the volume, then any tag data.
  if (bytes.byteLength < 84 || view.getUint16(0x52) !== 0x0100) return null;
  const size = view.getUint32(0x40);
  if (size % 512 !== 0 || 84 + size > bytes.byteLength) return null;
  const wrapped = at(84);
  return wrapped && { ...wrapped, volume: bytes.slice(84, 84 + size) };
}

// MacRoman 0x80-0xFF.
const MAC_ROMAN_HIGH = 'ÄÅÇÉÑÖÜáàâäãåçéèêëíìîïñóòôöõúùûü†°¢£§•¶ß®©™´¨≠ÆØ∞±≤≥¥µ∂∑∏π∫ªºΩæø¿¡¬√ƒ≈∆«»…\u00a0ÀÃÕŒœ–—“”‘’÷◊ÿŸ⁄€‹›ﬁﬂ‡·‚„‰ÂÊÁËÈÍÎÏÌÓÔ\uf8ffÒÚÛÙıˆ˜¯˘˙˚¸˝˛ˇ';

export function macRoman(bytes, offset, length) {
  const data = new Uint8Array(bytes, offset, Math.min(length, 27));
  let s = '';
  for (const b of data) s += b < 0x80 ? String.fromCharCode(b) : MAC_ROMAN_HIGH[b - 0x80];
  return s;
}
