// web/diskbuild.mjs: the names of a disk made of an archive's files, and
// which disks the page offers to install on a hard disk. (The disks
// themselves are made by the runtime; tests/install_disk.cpp checks the
// installing, and the page test makes, installs and plays them.)
import test from 'node:test';
import assert from 'node:assert/strict';
import { diskNameFor, FLOPPY_BYTES, installable, installedName, VOLUME_NAME } from '../web/diskbuild.mjs';

const file = (path) => ({ path });

test('a disk is named after the files\' one top folder', () => {
  assert.equal(diskNameFor('pop.sit', [file('Prince of Persia/App'), file('Prince of Persia/Data/Level')]),
               'Prince of Persia');
});

test('otherwise after the archive, without its extensions', () => {
  assert.equal(diskNameFor('Wasmac Tone.sit', [file('Wasmac Tone')]), 'Wasmac Tone');
  assert.equal(diskNameFor('games.sit.hqx', [file('A/App'), file('B/App')]), 'games');
  assert.equal(diskNameFor('mixed.zip', [file('A/App'), file('Read Me')]), 'mixed');
});

test('within an HFS file name\'s 31 characters, without colons', () => {
  assert.equal(diskNameFor('x.sit', [file('A very long folder name: part two and more/App')]),
               'A very long folder name- part t');
  assert.equal(diskNameFor('.sit', [file('App')]), 'Untitled');
});

test('the volume is a hard disk, never the game\'s own name', () => {
  // Hellcats Over the Pacific refuses to run from a volume named like its
  // original floppy, which is also its folder's name.
  assert.equal(VOLUME_NAME, 'Macintosh HD');
  assert.notEqual(diskNameFor('hellcats.sit', [file('Hellcats/Hellcats')]), VOLUME_NAME);
});

test('a disk no larger than a floppy, not made by the page, may be installed', () => {
  const volume = (bytes) => new ArrayBuffer(bytes);
  assert.equal(installable(volume(819200), 'Hellcats'), true);          // 800K
  assert.equal(installable(volume(409600), 'Dark Castle'), true);       // 400K
  assert.equal(installable(volume(FLOPPY_BYTES), 'Big Floppy'), true);  // 1440K
  assert.equal(installable(volume(FLOPPY_BYTES + 512), 'A Hard Disk'), false);
  assert.equal(installable(volume(819200), VOLUME_NAME), false);        // the page's own
});

test('the installed copy is named after the floppy', () => {
  assert.equal(installedName('Hellcats'), 'Hellcats (installed).dsk');
});
