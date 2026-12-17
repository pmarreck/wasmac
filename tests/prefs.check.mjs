// web/prefs.mjs: what a player sets, and the screen each disk plays on.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPrefs, screenFor, DEPTHS, SIZES } from '../web/prefs.mjs';

function storage(initial = {}) {
  const items = new Map(Object.entries(initial));
  return { items, getItem: (k) => (items.has(k) ? items.get(k) : null), setItem: (k, v) => items.set(k, String(v)) };
}

test('touch and key pad default to trackpad and off, and keep what is set', () => {
  const s = storage();
  const prefs = createPrefs(s);
  assert.equal(prefs.touch, 'trackpad');
  assert.equal(prefs.keypad, 'off');
  prefs.touch = 'direct';
  prefs.keypad = 'arrows';
  assert.equal(createPrefs(s).touch, 'direct');
  assert.equal(createPrefs(s).keypad, 'arrows');
  prefs.keypad = 'letters';
  assert.equal(createPrefs(s).keypad, 'letters');
  prefs.touch = 'nonsense';
  assert.equal(prefs.touch, 'trackpad');
  assert.throws(() => { prefs.keypad = 'piano'; }, /no key pad piano/);
  assert.equal(prefs.keypad, 'letters');
});

test('the key pad switched on before it had a choice of keys keeps its letters', () => {
  assert.equal(createPrefs(storage({ 'wasmac.keypad': 'on' })).keypad, 'letters');
  assert.equal(createPrefs(storage({ 'wasmac.keypad': 'off' })).keypad, 'off');
  assert.equal(createPrefs(storage({ 'wasmac.keypad': 'toString' })).keypad, 'off');
});

test('each disk keeps its own colors and screen size; others play black and white at 512 x 342', () => {
  const prefs = createPrefs(storage());
  assert.deepEqual(prefs.screen('Game.dsk'), { width: 512, height: 342, depth: 1 });
  prefs.setDepth('Game.dsk', 8);
  prefs.setSize('Game.dsk', '640x480');
  assert.deepEqual(prefs.screen('Game.dsk'), { width: 640, height: 480, depth: 8 });
  prefs.setDepth('Game.dsk', 16);
  assert.equal(prefs.screen('Game.dsk').depth, 16);
  assert.deepEqual(prefs.screen('Other.dsk'), { width: 512, height: 342, depth: 1 });
  assert.throws(() => prefs.setDepth('Game.dsk', 32));
  assert.throws(() => prefs.setSize('Game.dsk', '100x100'));
  prefs.forget('Game.dsk');
  assert.deepEqual(prefs.screen('Game.dsk'), { width: 512, height: 342, depth: 1 });
});

test('a disk installed from another plays on the screen chosen for that one', () => {
  const prefs = createPrefs(storage());
  prefs.setDepth('Hellcats.dsk', 8);
  prefs.setSize('Hellcats.dsk', '640x480');
  prefs.copyScreen('Hellcats.dsk', 'Hellcats (installed).dsk');
  assert.deepEqual(prefs.screen('Hellcats (installed).dsk'), { width: 640, height: 480, depth: 8 });
  prefs.copyScreen('Unset.dsk', 'Unset (installed).dsk');
  assert.deepEqual(prefs.screen('Unset (installed).dsk'), { width: 512, height: 342, depth: 1 });
});

test('the colors and sizes offered are the 68K Mac\'s', () => {
  assert.deepEqual(DEPTHS.map((d) => d.depth), [1, 4, 8, 16]);
  assert.deepEqual(SIZES.map((s) => s.size), ['512x342', '640x480', '800x600', '1024x768']);
});

test('a screen chosen before (classic or color) carries over', () => {
  const prefs = createPrefs(storage({ 'wasmac.screens': '{"Old.dsk":"color","Plain.dsk":"classic"}' }));
  assert.deepEqual(prefs.screen('Old.dsk'), { width: 640, height: 480, depth: 8 });
  assert.deepEqual(prefs.screen('Plain.dsk'), { width: 512, height: 342, depth: 1 });
  prefs.setDepth('Old.dsk', 4);
  assert.deepEqual(prefs.screen('Old.dsk'), { width: 640, height: 480, depth: 4 }, 'and changes from there');
});

test('damaged or missing storage reads as the defaults', () => {
  const prefs = createPrefs(storage({ 'wasmac.screens': '{not json', 'wasmac.touch': '7' }));
  assert.deepEqual(prefs.screen('Game.dsk'), { width: 512, height: 342, depth: 1 });
  assert.equal(prefs.touch, 'trackpad');
  const broken = createPrefs({ getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } });
  assert.equal(broken.screen('x').depth, 1);
  broken.keypad = 'arrows';  // no throw
  assert.equal(broken.keypad, 'off');
  assert.equal(createPrefs(storage({ 'wasmac.screens': '{"x":{"depth":3,"size":"9x9"}}' })).screen('x').depth, 1);
  assert.equal(createPrefs(storage({ 'wasmac.screens': '{"x":"toString"}' })).screen('x').width, 512);
});

test('screenFor: the disk\'s screen, unless the address names a usable one', () => {
  const prefs = createPrefs(storage());
  prefs.setDepth('Color.dsk', 8);
  prefs.setSize('Color.dsk', '640x480');
  assert.deepEqual(screenFor(prefs, 'Plain.dsk'), { screen: { width: 512, height: 342 }, depth: 1 });
  assert.deepEqual(screenFor(prefs, 'Color.dsk'), { screen: { width: 640, height: 480 }, depth: 8 });
  assert.deepEqual(screenFor(prefs, 'Plain.dsk', '?screen=800x600&depth=16'), { screen: { width: 800, height: 600 }, depth: 16 });
  assert.deepEqual(screenFor(prefs, 'Color.dsk', '?screen=100x100&depth=3'), { screen: { width: 640, height: 480 }, depth: 8 });
});

test('each disk remembers the program chosen on it, among those it holds', () => {
  const prefs = createPrefs(storage());
  const apps = [{ path: 'Patcher' }, { path: 'Game:Play' }];
  assert.equal(prefs.program('Game.dsk', apps), null, 'nothing chosen yet');
  prefs.setProgram('Game.dsk', 'Game:Play');
  assert.equal(prefs.program('Game.dsk', apps), 'Game:Play');
  assert.equal(prefs.program('Game.dsk', [{ path: 'Other' }]), null, 'a choice the disk no longer holds');
  assert.equal(prefs.program('Other.dsk', apps), null);
  prefs.setDepth('Game.dsk', 8);
  prefs.forget('Game.dsk');
  assert.equal(prefs.program('Game.dsk', apps), null, 'forgotten with the disk');
  assert.equal(prefs.screen('Game.dsk').depth, 1);
  assert.equal(createPrefs(storage({ 'wasmac.programs': '[1,2]' })).program('0', [{ path: 2 }]), null,
               'a damaged store reads as nothing chosen');
});

test('the Command key starts as the host\'s and keeps what is chosen', () => {
  const s = storage();
  assert.equal(createPrefs(s, { commandKey: 'alt' }).commandKey, 'alt');
  const prefs = createPrefs(s, { commandKey: 'alt' });
  prefs.commandKey = 'control';
  assert.equal(createPrefs(s, { commandKey: 'alt' }).commandKey, 'control');
  assert.throws(() => { prefs.commandKey = 'shift'; });
  assert.equal(createPrefs(storage({ 'wasmac.command': 'nonsense' }), { commandKey: 'meta' }).commandKey, 'meta');
});

test('automatic screens follow the program until the player chooses a screen', () => {
  const s = storage();
  const prefs = createPrefs(s);
  const color = { color: true };
  const classic = { screen: { width: 512, height: 342 }, depth: 1 };
  const macII = { screen: { width: 640, height: 480 }, depth: 8 };
  prefs.suggestScreen('Game', color);
  assert.deepEqual(screenFor(prefs, 'Game'), macII);
  assert.deepEqual(screenFor(prefs, 'Game', '?screen=512x342&depth=1'), classic);
  prefs.suggestScreen('Game', {});
  assert.deepEqual(screenFor(prefs, 'Game'), classic);
  prefs.copyScreen('Game', 'HD');
  prefs.suggestScreen('HD', color);
  assert.deepEqual(screenFor(prefs, 'HD'), macII);
  assert.equal(s.items.has('wasmac.screens'), false);
  prefs.setSize('HD', '800x600');
  assert.deepEqual(createPrefs(s).screen('HD'), { width: 800, height: 600, depth: 8 });
  prefs.setDepth('Game', 1);
  prefs.suggestScreen('Game', color);
  assert.deepEqual(screenFor(prefs, 'Game'), classic);
});
