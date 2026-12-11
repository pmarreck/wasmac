// Runs Executor in this page. Executor shares the page's only thread: it
// gives control back (Module.wasmacYield) whenever the guest waits, and every
// ~10 ms while it computes. In those gaps the page paints what changed and
// delivers input. See docs/subsystems/browser-host.md.

import { MAC_KEYS } from './keys.mjs';
import { createPointer } from './pointer.mjs';
import { createKeyboard } from './keyboard.mjs';

// The Mac's screen in points; a Macintosh Plus showed 512 x 342.
export const SCREEN = { width: 512, height: 342 };

// A press must reach the emulator, and last, before its release does:
// a quick tap otherwise ends before a program polling the button sees it.
const MIN_PRESS_MS = 60;

// `pointerMode` is 'direct' or 'trackpad' (web/pointer.mjs).
export async function startMac({ canvas, audio, disk, app = null, screen = SCREEN, depth = 1, pointerMode = 'direct',
                                 onLog = () => {}, onExit = () => {} }) {
  const { default: createExecutor } = await import('./executor.mjs');

  const context = canvas.getContext('2d', { alpha: false });
  let image = null;      // ImageData over the frame in Wasm memory
  let imageKey = '';     // what `image` was made for
  let wake = null;       // resolves the current wait early
  let held = null;       // while paused: {promise, release}
  let yields = 0;
  let exited = false;
  // Button changes waiting to reach the emulator, in order; yields since the
  // last one went in, and when the current press began.
  const buttons = [];
  let changeYields = Infinity, pressAt = 0, buttonTimer = null;
  let pointer = null;  // web/pointer.mjs, made once the runtime is up

  const Module = await createExecutor({
    print: (s) => onLog(s),
    printErr: (s) => onLog(s),
    wasmacSetMode(width, height) {
      canvas.width = width;
      canvas.height = height;
      canvas.style.setProperty('--aspect', String(width / height));  // the page keeps its shape
      image = null;
      pointer?.resize(width, height);
    },
    wasmacYield(ms) {
      yields++;
      changeYields++;
      const waited = new Promise((resolve) => {
        const done = () => { wake = null; resolve(); };
        if (ms <= 0) {
          // Resume as soon as the browser has had its turn.
          const channel = new MessageChannel();
          channel.port1.onmessage = done;
          channel.port2.postMessage(0);
        } else {
          const timer = setTimeout(done, ms);
          wake = () => { clearTimeout(timer); done(); };
        }
      });
      // While paused, the emulator stays at this yield until it resumes.
      return waited.then(() => held?.promise);
    },
    wasmacAudio: (samples, rate) => audio?.play(samples, rate),
    wasmacExited() { exited = true; onExit(); },
  });

  // Paint the damage the emulator left, once per display frame.
  function paint() {
    if (exited) return;
    const p = Module._wasmac_frame() >>> 2;
    const u32 = Module.HEAPU32;
    const [pixels, width, height, top, left, bottom, right] =
      [u32[p], u32[p + 1] | 0, u32[p + 2] | 0, u32[p + 3] | 0, u32[p + 4] | 0, u32[p + 5] | 0, u32[p + 6] | 0];
    if (width > 0 && bottom > top && right > left) {
      const key = `${pixels}:${width}x${height}:${Module.HEAPU8.buffer.byteLength}`;
      if (key !== imageKey) {
        image = new ImageData(new Uint8ClampedArray(Module.HEAPU8.buffer, pixels, width * height * 4), width, height);
        imageKey = key;
      }
      context.putImageData(image, 0, 0, left, top, right - left, bottom - top);
      Module._wasmac_frame_acknowledge();
    }
    requestAnimationFrame(paint);
  }
  requestAnimationFrame(paint);

  // --- Input -----------------------------------------------------------

  function macPoint(event) {
    const box = canvas.getBoundingClientRect();
    const h = Math.floor((event.clientX - box.left) / box.width * canvas.width);
    const v = Math.floor((event.clientY - box.top) / box.height * canvas.height);
    return [Math.max(0, Math.min(canvas.width - 1, h)), Math.max(0, Math.min(canvas.height - 1, v))];
  }
  function nudge() { wake?.(); }

  // Each button change waits until the emulator has run since the previous
  // one, so a program polling the button sees every change; a release also
  // waits until its press has lasted MIN_PRESS_MS.
  function pumpButtons() {
    clearTimeout(buttonTimer);
    while (buttons.length) {
      const { down, at: [h, v] } = buttons[0];
      const wait = down ? 0 : MIN_PRESS_MS - (performance.now() - pressAt);
      if (changeYields < 1 || wait > 0) {
        buttonTimer = setTimeout(pumpButtons, Math.max(wait, 8));
        return;
      }
      buttons.shift();
      Module._wasmac_mouse_button(down ? 1 : 0, h, v);
      changeYields = 0;
      if (down) pressAt = performance.now();
      nudge();
    }
  }

  pointer = createPointer({
    width: canvas.width, height: canvas.height, mode: pointerMode,
    send(event) {
      if (event.move) {
        Module._wasmac_mouse_move(...event.move);
        nudge();
      } else {
        buttons.push({ down: event.button === 'down', at: event.at });
        pumpButtons();
      }
    },
  });

  canvas.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    canvas.setPointerCapture(event.pointerId);
    audio?.unlock();
    pointer.down(macPoint(event), event.pointerType);
  });
  canvas.addEventListener('pointermove', (event) => pointer.move(macPoint(event), event.pointerType));
  canvas.addEventListener('pointerup', (event) => pointer.up(macPoint(event)));
  canvas.addEventListener('pointercancel', () => pointer.cancel());

  // Keys from every source go through one keyboard (web/keyboard.mjs); the
  // last few are kept, for tests and debugging.
  const keys = [];
  const keyboard = createKeyboard((code, down) => {
    Module._wasmac_key(down ? 1 : 0, code);
    keys.push({ code, down });
    if (keys.length > 50) keys.shift();
    nudge();
  });
  // A hardware keyboard, Bluetooth or built in.
  const key = (down) => (event) => {
    const code = MAC_KEYS[event.code];
    if (code === undefined) return;
    event.preventDefault();
    if (down) {
      audio?.unlock();
      keyboard.press('keyboard', code);
    } else keyboard.release('keyboard', code);
  };
  window.addEventListener('keydown', key(true));
  window.addEventListener('keyup', key(false));
  // A page that loses the keyboard never hears those keys come up.
  window.addEventListener('blur', () => keyboard.releaseAll());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') keyboard.releaseAll();
  });

  // --- Launch ----------------------------------------------------------
  const FS = Module.FS;
  // Executor's preferences: no warning about programs that predate 32-bit
  // addressing, which is every program this is for.
  FS.mkdirTree('/home/web_user/.executor/Configuration');
  FS.writeFile('/home/web_user/.executor/Configuration/ExecutorDefault.ecf',
               'Options = {NoWarn32};\n');
  const args = ['--size', `${screen.width}x${screen.height}`, '--bpp', String(depth)];
  // The program to run from the disk ("Folder:Application"); without it,
  // Executor runs the first one it finds.
  if (app) args.push('--app', app);
  if (disk) {
    FS.mkdirTree('/disks');
    FS.writeFile(`/disks/${disk.name}`, new Uint8Array(disk.bytes));
    args.push(`/disks/${disk.name}`);
  }
  Module.callMain(args);

  return {
    Module,
    get yields() { return yields; },
    pointer,
    keyboard,
    keys,
    // The disk as the emulator has it now, with whatever the game saved.
    readDisk: () => (disk ? FS.readFile(`/disks/${disk.name}`) : null),
    suspend: () => Module._wasmac_suspend(),
    resume: () => Module._wasmac_resume(),
    // Stops the Mac where it is (at its next yield) and silences it, until
    // play() lets it go on. suspend() only tells the program it is in the
    // background, and the program keeps running.
    pause() {
      if (held) return;
      let release;
      held = { promise: new Promise((resolve) => { release = resolve; }), release: () => release() };
      audio?.pause();
    },
    play() {
      const was = held;
      held = null;
      was?.release();
      audio?.resume();
    },
    get paused() { return held !== null; },
  };
}
