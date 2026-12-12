// web/pointer.mjs: what each mode sends to the Mac.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createPointer } from '../web/pointer.mjs';

function pointer(mode, options = {}) {
  const sent = [];
  const p = createPointer({ width: 512, height: 342, mode, send: (e) => sent.push(e), ...options });
  return { p, sent };
}

test('direct: the pointer follows the finger, button down while touching', () => {
  const { p, sent } = pointer('direct');
  p.down([100, 300]);
  p.move([120, 200]);
  p.up([120, 200]);
  assert.deepEqual(sent, [
    { move: [100, 300] }, { button: 'down', at: [100, 300] },
    { move: [120, 200] },
    { button: 'up', at: [120, 200] },
  ]);
});

test('trackpad: a drag moves the pointer by the finger motion times the gain, button up', () => {
  const { p, sent } = pointer('trackpad', { gain: 2 });
  // The pointer starts centered (256, 171); a finger far from it drags up.
  p.down([400, 330]);
  p.move([400, 300]);
  assert.deepEqual(sent, [{ move: [256, 111] }]);
  p.move([410, 280]);
  p.up([410, 280]);
  assert.deepEqual(sent, [{ move: [256, 111] }, { move: [276, 71] }]);
  assert.ok(!sent.some((e) => e.button), 'a drag never presses the button');
});

test('trackpad: a short drag reaches the whole screen from low on it', () => {
  const { p } = pointer('trackpad', { gain: 2 });
  p.down([256, 330]);
  p.move([256, 230]);
  assert.deepEqual(p.position, [256, 0]);
});

test('trackpad: the next drag continues from where the pointer is', () => {
  const { p } = pointer('trackpad', { gain: 1 });
  p.down([0, 300]); p.move([50, 280]); p.up([50, 280]);
  assert.deepEqual(p.position, [306, 151]);
  p.down([500, 50]); p.move([490, 60]); p.up([490, 60]);
  assert.deepEqual(p.position, [296, 161]);
});

test('trackpad: a tap clicks where it lands', () => {
  const { p, sent } = pointer('trackpad');
  p.down([150, 215]);
  p.move([152, 216]);           // within the slop: still a tap
  p.up([152, 216]);
  assert.deepEqual(sent, [
    { move: [152, 216] }, { button: 'down', at: [152, 216] }, { button: 'up', at: [152, 216] },
  ]);
});

test('trackpad: a mouse is still direct, and hovering moves the pointer', () => {
  const { p, sent } = pointer('trackpad');
  p.move([10, 20], 'mouse');
  p.down([30, 40], 'mouse');
  p.up([30, 40], 'mouse');
  assert.deepEqual(sent, [
    { move: [10, 20] }, { move: [30, 40] }, { button: 'down', at: [30, 40] }, { button: 'up', at: [30, 40] },
  ]);
});

test('the pointer stays on the screen', () => {
  const { p } = pointer('trackpad', { gain: 3 });
  p.down([0, 0]); p.move([1000, 1000]);
  assert.deepEqual(p.position, [511, 341]);
  p.mode = 'direct';
  p.down([-50, 400]);
  assert.deepEqual(p.position, [0, 341]);
});

test('cancel releases a direct press and drops a trackpad touch', () => {
  const direct = pointer('direct');
  direct.p.down([5, 5]); direct.p.cancel();
  assert.deepEqual(direct.sent.at(-1), { button: 'up', at: [5, 5] });
  const pad = pointer('trackpad');
  pad.p.down([5, 5]); pad.p.cancel(); pad.p.up([5, 5]);
  assert.deepEqual(pad.sent, []);
});

test('an unknown mode is an error', () => {
  assert.throws(() => pointer('joystick'));
  const { p } = pointer('direct');
  assert.throws(() => { p.mode = 'joystick'; });
});

test('a captured mouse sends its motion and presses where the Mac has the pointer', () => {
  const sent = [];
  const pointer = createPointer({ width: 512, height: 342, send: (e) => sent.push(e) });
  pointer.by(10, -5);
  assert.deepEqual(pointer.position, [266, 166], 'drawn where the motion will take it');
  pointer.press();
  pointer.by(4, 4);
  pointer.release();
  assert.deepEqual(sent, [{ by: [10, -5], to: [266, 166] }, { button: 'down', at: [266, 166], here: true },
                          { by: [4, 4], to: [270, 170] }, { button: 'up', at: [270, 170], here: true }]);
  pointer.by(-1000, 1000);
  assert.deepEqual(pointer.position, [0, 341], 'kept on the screen');
  pointer.release();
  assert.equal(sent.at(-1).button, undefined, 'no release without a press');
});

test('a captured mouse keeps the fractions of its motion', () => {
  const sent = [];
  const pointer = createPointer({ width: 512, height: 342, send: (e) => sent.push(e) });
  pointer.by(0.4, -0.4);
  assert.deepEqual(sent, [], 'less than a pixel sends nothing yet');
  pointer.by(0.4, -0.4);
  pointer.by(0.4, -0.4);
  assert.deepEqual(sent, [{ by: [1, -1], to: [257, 170] }]);
});

test('the pointer goes where the Mac moved it, and moves on from there', () => {
  const sent = [];
  const pointer = createPointer({ width: 512, height: 342, send: (e) => sent.push(e) });
  pointer.follow([256, 171]);
  pointer.by(10, 0);
  pointer.follow([256, 171]);
  assert.deepEqual(pointer.position, [266, 171], 'an unchanged report leaves motion not yet applied');
  pointer.follow([266, 171]);
  pointer.follow([100, 50]);
  assert.deepEqual(pointer.position, [100, 50], 'a program moved the pointer (as A-10 Attack! does)');
  pointer.by(3, 4);
  assert.deepEqual(sent.at(-1), { by: [3, 4], to: [103, 54] });
});
