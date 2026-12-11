// web/diskbuild.mjs: the names of a disk made of an archive's files. (The
// disk itself is made by the runtime; the page test makes and plays one.)
import test from 'node:test';
import assert from 'node:assert/strict';
import { diskNameFor, VOLUME_NAME } from '../web/diskbuild.mjs';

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
