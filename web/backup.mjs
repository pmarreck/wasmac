// Everything Wasmac keeps on a device, in one zip a player can save and
// bring back: the disks (with the games saved on them), Executor's
// Preferences folder (where games keep settings and high scores), and the
// page's settings. Made and read on the device; nothing is uploaded.

import { crc32, listZip } from './archive.mjs';

// The file that marks a zip as a backup, and what it holds.
export const MANIFEST = 'wasmac-backup.json';
const FORMAT = 'wasmac-backup';

// A zip (an ArrayBuffer) of `files`, [{name, bytes}], stored without
// compression: disk images and preferences compress little, and any zip
// reader opens it.
export function zipStored(files) {
  const encoder = new TextEncoder();
  const local = [], central = [];
  let offset = 0;
  for (const file of files) {
    const name = encoder.encode(file.name);
    const data = new Uint8Array(file.bytes);
    const crc = crc32(data);
    const head = new DataView(new ArrayBuffer(30));
    head.setUint32(0, 0x04034b50, true);
    head.setUint16(4, 20, true);
    head.setUint16(6, 0x0800, true);  // names in UTF-8
    head.setUint32(14, crc, true);
    head.setUint32(18, data.length, true);
    head.setUint32(22, data.length, true);
    head.setUint16(26, name.length, true);
    local.push(new Uint8Array(head.buffer), name, data);
    const entry = new DataView(new ArrayBuffer(46));
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    entry.setUint16(6, 20, true);
    entry.setUint16(8, 0x0800, true);
    entry.setUint32(16, crc, true);
    entry.setUint32(20, data.length, true);
    entry.setUint32(24, data.length, true);
    entry.setUint16(28, name.length, true);
    entry.setUint32(42, offset, true);
    central.push(new Uint8Array(entry.buffer), name);
    offset += 30 + name.length + data.length;
  }
  const centralSize = central.reduce((sum, part) => sum + part.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, offset, true);
  return concat([...local, ...central, new Uint8Array(end.buffer)]);
}

function concat(parts) {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out.buffer;
}

// A backup (an ArrayBuffer): `disks` [{name, bytes}], `preferences`
// [{path, bytes}] with paths inside the Preferences folder, and `settings`,
// the page's own {key: value}.
export function makeBackup({ disks, preferences, settings, created = new Date() }) {
  const manifest = { format: FORMAT, version: 1, created: created.toISOString(), settings };
  return zipStored([
    { name: MANIFEST, bytes: new TextEncoder().encode(JSON.stringify(manifest, null, 2)).buffer },
    ...disks.map((disk) => ({ name: `disks/${disk.name}`, bytes: disk.bytes })),
    ...preferences.map((file) => ({ name: `preferences/${file.path}`, bytes: file.bytes })),
  ]);
}

// What a backup holds, {created, disks, preferences, settings}, or null for
// anything that is not one. Entries that would land outside their folder
// (a disk in a subfolder, a path with ..) are left out.
export async function readBackup(bytes) {
  let entries;
  try {
    entries = listZip(bytes);
  } catch {
    return null;
  }
  const manifestEntry = entries.find((entry) => entry.name === MANIFEST);
  if (!manifestEntry) return null;
  let manifest;
  try {
    manifest = JSON.parse(new TextDecoder().decode(await manifestEntry.bytes()));
  } catch {
    return null;
  }
  if (manifest?.format !== FORMAT) return null;
  const safe = (path) => path.length > 0 && !path.split('/').some((part) => part === '' || part === '.' || part === '..');
  const disks = [], preferences = [];
  for (const entry of entries) {
    if (entry.name.startsWith('disks/')) {
      const name = entry.name.slice('disks/'.length);
      if (safe(name) && !name.includes('/')) disks.push({ name, bytes: await entry.bytes() });
    } else if (entry.name.startsWith('preferences/')) {
      const path = entry.name.slice('preferences/'.length);
      if (safe(path)) preferences.push({ path, bytes: await entry.bytes() });
    }
  }
  const settings = manifest.settings && typeof manifest.settings === 'object' ? manifest.settings : {};
  return { created: manifest.created ?? null, disks, preferences, settings };
}
