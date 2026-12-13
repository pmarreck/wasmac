// Runs Executor in this page. Executor shares the page's only thread: it
// gives control back (Module.wasmacYield) whenever the guest waits, and every
// ~10 ms while it computes. In those gaps the page paints what changed and
// delivers input. See docs/subsystems/browser-host.md.

import { macKeyFor } from './keys.mjs';
import { CURSOR_SIZE, cursorOrigin, cursorPixels, readCursor } from './cursor.mjs';
import { createPointer } from './pointer.mjs';
import { createKeyboard } from './keyboard.mjs';

// The Mac's screen in points; a Macintosh Plus showed 512 x 342.
export const SCREEN = { width: 512, height: 342 };

// Executor's Preferences folder, where games keep their settings and high
// scores. The runtime's file system lives in memory, so the page saves it
// (readPreferences) and puts it back before the next start (`preferences`).
const PREFERENCES = '/home/web_user/.executor/System Folder/Preferences';

// A press must reach the emulator, and last, before its release does:
// a quick tap otherwise ends before a program polling the button sees it.
const MIN_PRESS_MS = 60;

// `pointerMode` is 'direct' or 'trackpad' (web/pointer.mjs).
// `captureMouse`: a click into the screen captures a mouse (Pointer Lock),
// as desktop browsers want; the browser's Esc lets it go. `keyOptions()`
// says which hardware key is the Mac's Command key ({host, command}, see
// web/keys.mjs), asked at each key so a new choice applies at once.
export async function startMac({ canvas, audio, disk, app = null, screen = SCREEN, depth = 1, pointerMode = 'direct',
                                 captureMouse = false, preferences = [], keyOptions = () => ({}),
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
      image = null;  // made again for the new mode, even at the same address
      imageKey = '';
      cursor.drawnAt = null;  // the canvas starts over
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
      cursor.damaged = true;
    }
    paintCursor();
    requestAnimationFrame(paint);
  }

  // The Mac's cursor, drawn over the frame where the pointer is (the guest
  // cursor is never in the framebuffer): the frame's pixels under it are put
  // back before it moves. Runtimes without wasmac_cursor draw none.
  const cursor = { serial: -1, image: null, invert: null, hotspot: [0, 0], visible: false, at: null,
                   drawnAt: null, damaged: false };
  function cursorImage(pixels) {
    const surface = document.createElement('canvas');
    surface.width = surface.height = CURSOR_SIZE;
    surface.getContext('2d').putImageData(new ImageData(pixels, CURSOR_SIZE, CURSOR_SIZE), 0, 0);
    return surface;
  }
  // The page draws the Mac's cursor, so the browser's stays off the screen.
  canvas.classList.toggle('mac-cursor', Boolean(Module._wasmac_cursor));
  function paintCursor() {
    if (!Module._wasmac_cursor || !pointer) return;
    const now = readCursor(Module.HEAPU8, Module._wasmac_cursor());
    if (now.serial !== cursor.serial) {
      const { paint, invert } = cursorPixels(now.data, now.mask);
      Object.assign(cursor, { serial: now.serial, image: cursorImage(paint), invert: cursorImage(invert),
                              hotspot: now.hotspot, visible: now.visible, damaged: true });
    }
    // A captured mouse's motion is applied by the Mac, which may also move
    // the pointer itself: draw it where the Mac has it.
    if (captured() && Module._wasmac_mouse_location) {
      const where = Module._wasmac_mouse_location();
      pointer.follow([where >>> 16, where & 0xffff]);
    }
    const at = cursorOrigin(pointer.position, cursor.hotspot);
    if (!cursor.damaged && cursor.drawnAt?.[0] === at[0] && cursor.drawnAt?.[1] === at[1]) return;
    if (cursor.drawnAt && image)
      context.putImageData(image, 0, 0, cursor.drawnAt[0], cursor.drawnAt[1], CURSOR_SIZE, CURSOR_SIZE);
    cursor.drawnAt = null;
    cursor.damaged = false;
    if (!cursor.visible) return;
    context.drawImage(cursor.image, at[0], at[1]);
    context.globalCompositeOperation = 'difference';
    context.drawImage(cursor.invert, at[0], at[1]);
    context.globalCompositeOperation = 'source-over';
    cursor.drawnAt = at;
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
      const { down, here, at: [h, v] } = buttons[0];
      const wait = down ? 0 : MIN_PRESS_MS - (performance.now() - pressAt);
      if (changeYields < 1 || wait > 0) {
        buttonTimer = setTimeout(pumpButtons, Math.max(wait, 8));
        return;
      }
      buttons.shift();
      if (here && Module._wasmac_mouse_press) Module._wasmac_mouse_press(down ? 1 : 0);
      else Module._wasmac_mouse_button(down ? 1 : 0, h, v);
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
      } else if (event.by) {
        if (Module._wasmac_mouse_by) Module._wasmac_mouse_by(...event.by);
        else Module._wasmac_mouse_move(...event.to);
        nudge();
      } else {
        buttons.push({ down: event.button === 'down', here: event.here, at: event.at });
        pumpButtons();
      }
    },
  });

  // A captured mouse moves the Mac's pointer by its motion, scaled from the
  // page's pixels to the Mac's as the screen is shown.
  const captured = () => document.pointerLockElement === canvas;
  const scale = () => canvas.width / canvas.getBoundingClientRect().width;
  canvas.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    audio?.unlock();
    if (event.pointerType === 'mouse' && captureMouse && canvas.requestPointerLock) {
      if (captured()) pointer.press();
      else {
        // The first click captures the mouse and clicks nothing.
        pointer.move(macPoint(event), 'mouse');
        Promise.resolve(canvas.requestPointerLock()).catch(() => {});
      }
      return;
    }
    canvas.setPointerCapture(event.pointerId);
    pointer.down(macPoint(event), event.pointerType);
  });
  canvas.addEventListener('pointermove', (event) => {
    if (captured()) pointer.by(event.movementX * scale(), event.movementY * scale());
    else pointer.move(macPoint(event), event.pointerType);
  });
  canvas.addEventListener('pointerup', (event) => {
    if (captured()) pointer.release();
    else pointer.up(macPoint(event));
  });
  canvas.addEventListener('pointercancel', () => pointer.cancel());
  // Letting go of the mouse lets go of its button too.
  document.addEventListener('pointerlockchange', () => { if (!captured()) pointer.release(); });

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
  // The Esc that lets go of a captured mouse is the browser's, not the
  // Mac's: the next one reaches the game.
  let letGoAt = -Infinity;
  document.addEventListener('pointerlockchange', () => { if (!captured()) letGoAt = performance.now(); });
  const key = (down) => (event) => {
    if (event.code === 'Escape' && (captured() || performance.now() - letGoAt < 250)) return;
    const code = macKeyFor(event, keyOptions());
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
  for (const { path, bytes } of preferences) {
    const full = `${PREFERENCES}/${path}`;
    FS.mkdirTree(full.slice(0, full.lastIndexOf('/')));
    FS.writeFile(full, new Uint8Array(bytes));
  }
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
    // Lets go of a captured mouse, as when the screen is turned over.
    releaseMouse() { if (captured()) document.exitPointerLock(); },
    keyboard,
    keys,
    // The disk as the emulator has it now, with whatever the game saved.
    readDisk: () => (disk ? FS.readFile(`/disks/${disk.name}`) : null),
    // The Preferences folder's files, [{path, bytes}], paths inside it.
    readPreferences() {
      const found = [];
      const walk = (dir, prefix) => {
        let names;
        try { names = FS.readdir(dir); } catch { return; }
        for (const name of names) {
          if (name === '.' || name === '..') continue;
          const full = `${dir}/${name}`;
          if (FS.isDir(FS.stat(full).mode)) walk(full, `${prefix}${name}/`);
          else {
            const data = FS.readFile(full);
            found.push({ path: `${prefix}${name}`, bytes: data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) });
          }
        }
      };
      walk(PREFERENCES, '');
      return found;
    },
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
