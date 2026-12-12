// Turns a touch or mouse pointer into the Mac's mouse, in one of two modes:
//
// - direct: the Mac pointer goes where the finger is, and the button is down
//   while the finger touches, as with a mouse.
// - trackpad: dragging moves the Mac pointer by the finger's motion, scaled
//   by `gain`, from wherever it was, without pressing the button; a tap
//   clicks where it lands. The finger can stay low on the screen while the
//   pointer covers all of it, which games that map the pointer's whole range
//   onto a paddle need on a phone.
//
// A mouse the page has captured (Pointer Lock) uses by(), press() and
// release() instead: it moves the pointer by its own motion, from wherever
// the Mac has it, and follow() reports where that is.
//
// Positions are in Mac screen pixels. The pointer reports what to do through
// `send`: { move: [h, v] }, { button: 'down' | 'up', at: [h, v] }, and for a
// captured mouse { by: [dh, dv], to: [h, v] } and buttons with `here: true`
// (press where the Mac has the pointer; `to` and `at` are where the page
// expects it to be).

export const MODES = Object.freeze(['direct', 'trackpad']);

export function createPointer({ width, height, send, mode = 'direct', gain = 2, tapSlop = 6 }) {
  if (!MODES.includes(mode)) throw new Error(`unknown pointer mode ${mode}`);
  let cursor = [width >> 1, height >> 1];
  // The finger in contact: where it started, where the Mac pointer was then,
  // and whether it has moved far enough to be a drag.
  let touch = null;
  // A captured mouse: motion smaller than a pixel, kept for the next, and
  // the last place the Mac reported the pointer.
  let rest = [0, 0];
  let reported = null;

  const clamp = ([h, v]) => [Math.max(0, Math.min(width - 1, Math.round(h))),
                             Math.max(0, Math.min(height - 1, Math.round(v)))];
  const moveTo = (point) => {
    cursor = clamp(point);
    send({ move: cursor });
  };

  return {
    get mode() { return mode; },
    set mode(next) {
      if (!MODES.includes(next)) throw new Error(`unknown pointer mode ${next}`);
      mode = next;
    },
    get position() { return cursor; },
    resize(w, h) {
      width = w;
      height = h;
      cursor = clamp(cursor);
    },

    // `kind` is the PointerEvent's pointerType; a mouse is always direct.
    down(point, kind = 'touch') {
      if (mode === 'direct' || kind === 'mouse') {
        touch = { direct: true };
        moveTo(point);
        send({ button: 'down', at: cursor });
        return;
      }
      touch = { direct: false, start: point, from: cursor, dragging: false };
    },

    move(point, kind = 'touch') {
      if (!touch) {
        // A mouse hovering moves the pointer; a finger in the air does not
        // exist.
        if (kind === 'mouse') moveTo(point);
        return;
      }
      if (touch.direct) {
        moveTo(point);
        return;
      }
      const dh = point[0] - touch.start[0], dv = point[1] - touch.start[1];
      if (!touch.dragging && Math.hypot(dh, dv) < tapSlop) return;
      touch.dragging = true;
      moveTo([touch.from[0] + dh * gain, touch.from[1] + dv * gain]);
    },

    up(point) {
      const ended = touch;
      touch = null;
      if (!ended) return;
      if (ended.direct) {
        send({ button: 'up', at: clamp(point) });
        return;
      }
      if (ended.dragging) return;
      // A tap: click where it landed.
      moveTo(point);
      send({ button: 'down', at: cursor });
      send({ button: 'up', at: cursor });
    },

    // A captured mouse (Pointer Lock): it moves the pointer by its own
    // motion, in Mac pixels, and its button presses where the pointer is.
    // The Mac applies the motion to wherever it has the pointer, so a
    // program that moves the pointer itself keeps it where it put it.
    by(dh, dv) {
      rest = [rest[0] + dh, rest[1] + dv];
      const step = rest.map(Math.trunc);
      rest = [rest[0] - step[0], rest[1] - step[1]];
      if (!step[0] && !step[1]) return;
      cursor = clamp([cursor[0] + step[0], cursor[1] + step[1]]);
      send({ by: step, to: cursor });
    },
    press() {
      touch = { direct: true };
      send({ button: 'down', at: cursor, here: true });
    },
    release() {
      if (!touch) return;
      touch = null;
      send({ button: 'up', at: cursor, here: true });
    },
    // Where the Mac has the pointer. A change since its last report (the
    // motion sent has arrived, or a program moved the pointer) becomes the
    // pointer's place; an unchanged report leaves motion still on its way.
    follow(point) {
      const at = clamp(point);
      if (reported && reported[0] === at[0] && reported[1] === at[1]) return;
      reported = at;
      cursor = at;
    },

    // The finger left without lifting (a system gesture took over).
    cancel() {
      const ended = touch;
      touch = null;
      if (ended?.direct) send({ button: 'up', at: cursor });
    },
  };
}
