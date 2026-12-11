// web/prefs.mjs: what a player sets, and the screen each disk plays on.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPrefs, screenFor, SCREENS } from '../web/prefs.mjs';

function storage(initial = {}) {
  const items = new Map(Object.entries(initial));
  return { items, getItem: (k) => (items.has(k) ? items.get(k) : null), setItem: (k, v) => items.set(k, String(v)) };
}

test('touch and key pad default to trackpad and off, and keep what is set', () => {
  const s = storage();
  const prefs = createPrefs(s);
  assert.equal(prefs.touch, 'trackpad');
  assert.equal(prefs.keypad, false);
  prefs.touch = 'direct';
  prefs.keypad = true;
  assert.equal(createPrefs(s).touch, 'direct');
  assert.equal(createPrefs(s).keypad, true);
  prefs.touch = 'nonsense';
  assert.equal(prefs.touch, 'trackpad');
});

test('each disk keeps its own screen; others stay classic', () => {
  const prefs = createPrefs(storage());
  assert.equal(prefs.screenName('Game.dsk'), 'classic');
  prefs.setScreen('Game.dsk', 'color');
  assert.equal(prefs.screenName('Game.dsk'), 'color');
  assert.equal(prefs.screenName('Other.dsk'), 'classic');
  assert.throws(() => prefs.setScreen('Game.dsk', 'huge'));
  prefs.forget('Game.dsk');
  assert.equal(prefs.screenName('Game.dsk'), 'classic');
});

test('damaged or missing storage reads as the defaults', () => {
  const prefs = createPrefs(storage({ 'wasmac.screens': '{not json', 'wasmac.touch': '7' }));
  assert.equal(prefs.screenName('Game.dsk'), 'classic');
  assert.equal(prefs.touch, 'trackpad');
  const broken = createPrefs({ getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } });
  assert.equal(broken.screenName('x'), 'classic');
  broken.keypad = true;  // no throw
  assert.equal(createPrefs(storage({ 'wasmac.screens': '{"x":"toString"}' })).screenName('x'), 'classic');
});

test('screenFor: the disk\'s screen, unless the address names a usable one', () => {
  const prefs = createPrefs(storage());
  prefs.setScreen('Color.dsk', 'color');
  assert.deepEqual(screenFor(prefs, 'Plain.dsk'), { screen: { width: 512, height: 342 }, depth: 1 });
  assert.deepEqual(screenFor(prefs, 'Color.dsk'), { screen: { width: 640, height: 480 }, depth: 8 });
  assert.deepEqual(screenFor(prefs, 'Plain.dsk', '?screen=800x600&depth=4'), { screen: { width: 800, height: 600 }, depth: 4 });
  assert.deepEqual(screenFor(prefs, 'Color.dsk', '?screen=100x100&depth=3'), { screen: { width: 640, height: 480 }, depth: 8 });
  assert.equal(SCREENS.classic.depth, 1);
});

test('each disk remembers the program chosen on it, among those it holds', () => {
  const prefs = createPrefs(storage());
  const apps = [{ path: 'Patcher' }, { path: 'Game:Play' }];
  assert.equal(prefs.program('Game.dsk', apps), null, 'nothing chosen yet');
  prefs.setProgram('Game.dsk', 'Game:Play');
  assert.equal(prefs.program('Game.dsk', apps), 'Game:Play');
  assert.equal(prefs.program('Game.dsk', [{ path: 'Other' }]), null, 'a choice the disk no longer holds');
  assert.equal(prefs.program('Other.dsk', apps), null);
  prefs.setScreen('Game.dsk', 'color');
  prefs.forget('Game.dsk');
  assert.equal(prefs.program('Game.dsk', apps), null, 'forgotten with the disk');
  assert.equal(prefs.screenName('Game.dsk'), 'classic');
  assert.equal(createPrefs(storage({ 'wasmac.programs': '[1,2]' })).program('0', [{ path: 2 }]), null,
               'a damaged store reads as nothing chosen');
});
