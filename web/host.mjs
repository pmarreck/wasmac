// Runs Executor in this page. Executor shares the page's only thread: it
// gives control back (Module.wasmacYield) whenever the guest waits, and every
// ~10 ms while it computes. In those gaps the page paints what changed and
// delivers input. See docs/subsystems/browser-host.md.

import { MAC_KEYS } from './keys.mjs';

// The Mac's screen in points; a Macintosh Plus showed 512 x 342.
export const SCREEN = { width: 512, height: 342 };

// A press must reach the emulator, and last, before its release does:
// a quick tap otherwise ends before a program polling the button sees it.
const MIN_PRESS_MS = 60;

export async function startMac({ canvas, audio, disk, depth = 1, onLog = () => {}, onExit = () => {} }) {
  const { default: createExecutor } = await import('./executor.mjs');

  const context = canvas.getContext('2d', { alpha: false });
  let image = null;      // ImageData over the frame in Wasm memory
  let imageKey = '';     // what `image` was made for
  let wake = null;       // resolves the current wait early
  let yields = 0;
  let exited = false;
  // The press being delivered: yields since it went in, when, and the
  // release waiting for it.
  let pressYields = 0, pressAt = 0, releaseTimer = null, pendingRelease = null;

  const Module = await createExecutor({
    print: (s) => onLog(s),
    printErr: (s) => onLog(s),
    wasmacSetMode(width, height) {
      canvas.width = width;
      canvas.height = height;
      image = null;
    },
    wasmacYield(ms) {
      yields++;
      pressYields++;
      return new Promise((resolve) => {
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

  function release() {
    if (!pendingRelease) return;
    const wait = MIN_PRESS_MS - (performance.now() - pressAt);
    if (pressYields < 1 || wait > 0) {
      clearTimeout(releaseTimer);
      releaseTimer = setTimeout(release, Math.max(wait, 8));
      return;
    }
    const [h, v] = pendingRelease;
    pendingRelease = null;
    Module._wasmac_mouse_button(0, h, v);
    nudge();
  }

  canvas.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    canvas.setPointerCapture(event.pointerId);
    audio?.unlock();
    release();  // a pending release goes first
    const [h, v] = macPoint(event);
    Module._wasmac_mouse_button(1, h, v);
    pressAt = performance.now();
    pressYields = 0;
    nudge();
  });
  canvas.addEventListener('pointermove', (event) => {
    const [h, v] = macPoint(event);
    Module._wasmac_mouse_move(h, v);
    nudge();
  });
  const up = (event) => {
    pendingRelease = macPoint(event);
    release();
  };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);

  const key = (down) => (event) => {
    const code = MAC_KEYS[event.code];
    if (code === undefined) return;
    event.preventDefault();
    if (down) audio?.unlock();
    Module._wasmac_key(down ? 1 : 0, code);
    nudge();
  };
  window.addEventListener('keydown', key(true));
  window.addEventListener('keyup', key(false));

  // --- Launch ----------------------------------------------------------
  const FS = Module.FS;
  // Executor's preferences: no warning about programs that predate 32-bit
  // addressing, which is every program this is for.
  FS.mkdirTree('/home/web_user/.executor/Configuration');
  FS.writeFile('/home/web_user/.executor/Configuration/ExecutorDefault.ecf',
               'Options = {NoWarn32};\n');
  const args = ['--size', `${SCREEN.width}x${SCREEN.height}`, '--bpp', String(depth)];
  if (disk) {
    FS.mkdirTree('/disks');
    FS.writeFile(`/disks/${disk.name}`, new Uint8Array(disk.bytes));
    args.push(`/disks/${disk.name}`);
  }
  Module.callMain(args);

  return {
    Module,
    get yields() { return yields; },
    // The disk as the emulator has it now, with whatever the game saved.
    readDisk: () => (disk ? FS.readFile(`/disks/${disk.name}`) : null),
    suspend: () => Module._wasmac_suspend(),
    resume: () => Module._wasmac_resume(),
  };
}
