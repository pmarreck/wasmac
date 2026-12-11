// web/diskbuild.mjs: the name of a disk made of an archive's files. (The
// disk itself is made by the runtime; the page test makes and plays one.)
import test from 'node:test';
import assert from 'node:assert/strict';
import { volumeNameFor } from '../web/diskbuild.mjs';

const file = (path) => ({ path });

test('a disk is named after the files\' one top folder', () => {
  assert.equal(volumeNameFor('pop.sit', [file('Prince of Persia/App'), file('Prince of Persia/Data/Level')]),
               'Prince of Persia');
});

test('otherwise after the archive, without its extensions', () => {
  assert.equal(volumeNameFor('Wasmac Tone.sit', [file('Wasmac Tone')]), 'Wasmac Tone');
  assert.equal(volumeNameFor('games.sit.hqx', [file('A/App'), file('B/App')]), 'games');
  assert.equal(volumeNameFor('mixed.zip', [file('A/App'), file('Read Me')]), 'mixed');
});

test('within an HFS volume name\'s 27 characters, without colons', () => {
  assert.equal(volumeNameFor('x.sit', [file('A very long folder name: part two and more/App')]),
               'A very long folder name- pa');
  assert.equal(volumeNameFor('.sit', [file('App')]), 'Untitled');
});
