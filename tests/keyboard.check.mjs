// web/keyboard.mjs: one press and one release per Mac key, however many
// sources hold it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createKeyboard } from '../web/keyboard.mjs';

function recorder() {
  const sent = [];
  return { sent, keyboard: createKeyboard((code, down) => sent.push(`${code}${down ? '+' : '-'}`)) };
}

test('a key goes down once and up once', () => {
  const { sent, keyboard } = recorder();
  assert.equal(keyboard.press('keyboard', 12), true);
  keyboard.release('keyboard', 12);
  assert.deepEqual(sent, ['12+', '12-']);
});

test('a holder pressing again (a key repeat) sends nothing', () => {
  const { sent, keyboard } = recorder();
  keyboard.press('keyboard', 12);
  assert.equal(keyboard.press('keyboard', 12), false);
  assert.equal(keyboard.press('keyboard', 12), false);
  keyboard.release('keyboard', 12);
  assert.deepEqual(sent, ['12+', '12-']);
});

test('a key two sources hold goes up when the last lets go', () => {
  const { sent, keyboard } = recorder();
  keyboard.press('pad:1', 13);
  keyboard.press('pad:2', 13);
  keyboard.press('keyboard', 13);
  keyboard.release('pad:1', 13);
  keyboard.release('keyboard', 13);
  assert.deepEqual(sent, ['13+']);
  keyboard.release('pad:2', 13);
  assert.deepEqual(sent, ['13+', '13-']);
});

test('releasing what a holder does not hold sends nothing', () => {
  const { sent, keyboard } = recorder();
  keyboard.release('keyboard', 14);
  keyboard.press('pad:1', 14);
  keyboard.release('pad:2', 14);
  assert.deepEqual(sent, ['14+']);
});

test('releaseAll lets go of every held key, once each', () => {
  const { sent, keyboard } = recorder();
  keyboard.press('keyboard', 0x37);
  keyboard.press('pad:1', 12);
  keyboard.press('pad:2', 12);
  assert.deepEqual(keyboard.held().sort(), [12, 0x37]);
  keyboard.releaseAll();
  assert.deepEqual(sent.slice(2).sort(), ['12-', '55-']);
  assert.deepEqual(keyboard.held(), []);
  keyboard.release('pad:1', 12);
  assert.equal(sent.length, 4);
});
