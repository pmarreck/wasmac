// web/backup.mjs: everything Wasmac keeps on a device, in one zip, and back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeBackup, readBackup, zipStored, MANIFEST } from '../web/backup.mjs';
import { listZip } from '../web/archive.mjs';

const bytes = (...values) => Uint8Array.from(values).buffer;
const text = (buffer) => new TextDecoder().decode(buffer);

test('a stored zip that zip readers read back, names in UTF-8', async () => {
  const zip = zipStored([{ name: 'a.txt', bytes: new TextEncoder().encode('hello').buffer },
                         { name: 'Café/Ünïcode', bytes: bytes(1, 2, 3) }]);
  const entries = listZip(zip);
  assert.deepEqual(entries.map((e) => e.name), ['a.txt', 'Café/Ünïcode']);
  assert.equal(text(await entries[0].bytes()), 'hello');
  assert.deepEqual([...new Uint8Array(await entries[1].bytes())], [1, 2, 3]);
});

test('a backup holds the disks, the Preferences folder and the settings', async () => {
  const backup = makeBackup({
    disks: [{ name: 'Game.dsk', bytes: bytes(9, 9) }, { name: 'Other Game.dsk', bytes: bytes(7) }],
    preferences: [{ path: 'Game Prefs', bytes: bytes(1) }, { path: 'Folder/%High Scores', bytes: bytes(2) }],
    settings: { 'wasmac.touch': 'direct' },
    created: new Date('2026-12-11T12:00:00Z'),
  });
  const read = await readBackup(backup);
  assert.equal(read.created, '2026-12-11T12:00:00.000Z');
  assert.deepEqual(read.disks.map((d) => [d.name, [...new Uint8Array(d.bytes)]]),
                   [['Game.dsk', [9, 9]], ['Other Game.dsk', [7]]]);
  assert.deepEqual(read.preferences.map((p) => [p.path, [...new Uint8Array(p.bytes)]]),
                   [['Game Prefs', [1]], ['Folder/%High Scores', [2]]]);
  assert.deepEqual(read.settings, { 'wasmac.touch': 'direct' });
  assert.ok(listZip(backup).some((e) => e.name === MANIFEST));
});

test('a zip without the manifest is not a backup', async () => {
  assert.equal(await readBackup(zipStored([{ name: 'Game.dsk', bytes: bytes(1) }])), null);
  assert.equal(await readBackup(bytes(1, 2, 3)), null, 'nor is what is not a zip');
});

test('a backup will not write outside its own folders', async () => {
  const zip = zipStored([
    { name: MANIFEST, bytes: new TextEncoder().encode('{"format":"wasmac-backup","version":1}').buffer },
    { name: 'preferences/../../escape', bytes: bytes(1) },
    { name: 'disks/sub/dir.dsk', bytes: bytes(1) },
    { name: 'preferences/Good', bytes: bytes(5) },
  ]);
  const read = await readBackup(zip);
  assert.deepEqual(read.disks, []);
  assert.deepEqual(read.preferences.map((p) => p.path), ['Good']);
});
