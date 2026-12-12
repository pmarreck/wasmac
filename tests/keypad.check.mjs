// web/keypad.mjs: the keys each layout of the on-screen key pad offers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { PAD_LAYOUTS, padLabel } from '../web/keypad.mjs';
import { MAC_KEYS } from '../web/keys.mjs';
import { KEYPADS } from '../web/prefs.mjs';

const groupsOf = (layout) => [PAD_LAYOUTS[layout].left, PAD_LAYOUTS[layout].right].filter(Boolean);
const keysOf = (layout) => groupsOf(layout).flat(2).filter(Boolean);

test('every key pad a player can choose has a layout', () => {
  assert.deepEqual(Object.keys(PAD_LAYOUTS).sort(), KEYPADS.filter((pad) => pad !== 'off').sort());
});

test('letters are Q W E, A S D and Z X C at the left, as Dark Castle plays', () => {
  assert.deepEqual(PAD_LAYOUTS.letters,
                   { left: [['KeyQ', 'KeyW', 'KeyE'], ['KeyA', 'KeyS', 'KeyD'], ['KeyZ', 'KeyX', 'KeyC']] });
});

test('arrows are at the left and Shift at the right, for the other thumb, as Out of This World plays', () => {
  assert.deepEqual(PAD_LAYOUTS.arrows.left.flat().filter(Boolean).sort(),
                   ['ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp']);
  assert.deepEqual(PAD_LAYOUTS.arrows.right, [['ShiftLeft']]);
});

test('every key of every layout is a Mac key with a label', () => {
  for (const layout of Object.keys(PAD_LAYOUTS))
    for (const name of keysOf(layout)) {
      assert.equal(typeof MAC_KEYS[name], 'number', `${layout}: ${name}`);
      assert.ok(padLabel(name).length > 0 && !padLabel(name).startsWith('Key'), `${layout}: ${name}`);
    }
  assert.equal(padLabel('KeyQ'), 'Q');
  assert.equal(padLabel('ArrowUp'), '↑');
  assert.equal(padLabel('ShiftLeft'), 'Shift');
});

test('the rows of each group are as wide as each other', () => {
  for (const layout of Object.keys(PAD_LAYOUTS))
    for (const group of groupsOf(layout))
      assert.equal(new Set(group.map((row) => row.length)).size, 1, layout);
});
