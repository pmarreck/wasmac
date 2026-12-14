# Browser host (Emscripten)

> Written for Wasmac, Executor's browser port. Native front ends are in
> `video-driver.md`.

## Purpose

The browser build runs Executor in a web page, on the page's only thread,
compiled to WebAssembly with Emscripten. It is a host like the Qt or SDL
front ends: guest code, traps and the Toolbox are unchanged. What differs is
how the emulator shares a thread with the page.

## Build

- `nix build .#browser-runtime` produces `executor.mjs` (an ES module
  factory, `createExecutor`) and `executor.wasm`. Everything comes from the
  pinned nixpkgs, and nothing is fetched while building.
- `nix build .#boost-wasm` builds Boost.Filesystem and Boost.ProgramOptions
  with Boost's own b2 Emscripten toolset (JavaScript exception handling,
  32-bit).
- The syn68k submodule is Wasmac's fork (github.com/pmarreck/syn68k), whose
  one commit over upstream adds the wasm target and the host poll hook (see
  below), offered upstream as a pull request.
- `scripts/browser-dev-build` is an incremental local build for iteration.
- CMake: `-DFRONT_ENDS=browser` under `emcmake`. The top-level
  `CMakeLists.txt` defines `EXECUTOR_SINGLE_THREADED`, `LITTLEENDIAN` and
  `SYN68K_HOST_POLL` for Emscripten, builds everything with `-fexceptions`
  (Executor's `ExitToShell` throws), runs the generator programs under Node
  with the host file system, and leaves out `tools/` and `tests/`.
- The agent control socket (`src/control`) needs sockets and Boost.JSON; the
  `EXECUTOR_CONTROL_SOCKET` option is forced off, and
  `control/controlserver_none.cpp` stands in.

## One thread

Native hosts run the emulator on its own thread and deliver the 60 Hz timer
interrupt from SIGALRM or a timer thread. A page has neither. With
`EXECUTOR_SINGLE_THREADED`:

- `main()` runs the emulator body directly.
- The timer is polled (`USE_POLLED_TIMER` in `src/time/syncint.cpp`). The
  pending deadline is checked from three places:
  1. syn68k's interrupt checks: with `SYN68K_HOST_POLL`, every interrupt check
     counts down, and every `syn68k_host_poll_interval` checks (1000) it calls
     `syn68k_host_poll`, so guest code in a tight loop still sees `Ticks`
     advance;
  2. `syncint_check_interrupt()` at Executor's safe points;
  3. `syncint_wait_interrupt()`, which hands control to the host until the
     deadline (at most 16 ms at a time).
- The host is given control through the front end's `HostYield`
  (`syncint_set_host_yield`): at least every 10 ms of continuous guest
  execution, and whenever the guest waits. ASYNCIFY lets the C++ stack
  unwind into the page and resume later.
- `runOnEmulatorThread` always queues. Input arrives while the page has
  control, possibly in the middle of a trap; it runs at the next interrupt
  safe point, as work from another thread does on native hosts.
- The video driver's blit pool has no threads; blits run inline.

## The page interface

`src/config/front-ends/browser/` (`BrowserVideoDriver`):

- `Module.wasmacYield(ms)` (supplied by the page; optional) returns a
  promise. The emulator resumes when it resolves. Without it a timer resumes
  after `ms`.
- Before every yield the driver converts the dirty rectangles to an RGBA
  frame. `_wasmac_frame()` returns a pointer to a struct of 32-bit fields:
  pixels address, width, height, damage top/left/bottom/right, serial. The
  page paints the damage and calls `_wasmac_frame_acknowledge()`.
- Input: `_wasmac_mouse_move(h, v)`, `_wasmac_mouse_button(down, h, v)`,
  `_wasmac_key(down, mkvkey)`, `_wasmac_suspend()`, `_wasmac_resume()`,
  `_wasmac_quit()`. They only queue work.
- Notifications the page may supply: `Module.wasmacSetMode(w, h, bpp)`,
  `Module.wasmacSetTitle(name)`, `Module.wasmacBeep()`,
  `Module.wasmacExited()`.

## Sound

`BrowserSound` (`browser_sound.cpp`) replaces the fake sound driver. The
Sound Manager's mixer fills 512-sample (23 ms) 8-bit buffers at 22255 Hz,
paced by the Time Manager, and each finished buffer goes to
`Module.wasmacAudio(samples, rate)`. The Time Manager works in whole
milliseconds, so the driver keeps a fractional running deadline and primes
each period for the time left, which does not drift. The front end sets the
Sound Manager to play (`soundon`) instead of Executor's default of only
pretending.

The page (`web/audio.mjs`) converts each buffer to floating point and
schedules it on an `AudioContext` 40 ms ahead, dropping buffers that would
start more than 250 ms ahead; silent buffers are not scheduled. The context
is created and resumed inside the first tap or click, as iPhone Safari
requires.

## Disk images

An application argument that names a disk image runs the application on it
(`src/file/diskimageapp.cpp`): the image is mounted and its first `APPL`,
searched breadth first from the root, is launched. The page writes the
player's image to `/disks/<name>` and passes that path.

## The page

`web/` is the page, as plain ES modules with no build step:

- `app.mjs`: the shelf of the player's disks and the launch.
- `library.mjs`: disks in IndexedDB, on the device only; recognizes HFS and
  MFS volumes, raw or in a DiskCopy 4.2 wrapper.
- `host.mjs`: loads the runtime, paints the damaged rectangle once per
  animation frame, and turns pointer and key events into the exports above.
  Button changes reach the emulator in order, each after the emulator has
  run since the previous one, and a press lasts at least 60 ms, so a program
  polling the button sees a quick tap.
- `pointer.mjs`: touches as the Mac's mouse, in two modes. Direct puts the
  pointer under the finger with the button down while touching. Trackpad
  moves the pointer by the finger's motion times a gain of 2 without
  pressing, and a tap clicks where it lands; Shufflepuck maps the pointer's
  whole vertical range onto the paddle's travel, so on a phone a strike is a
  short swipe low on the screen instead of one across it. A mouse is always
  direct. The player picks the mode on the shelf; touch defaults to
  trackpad.
- `audio.mjs`: Web Audio, unlocked in the first tap.
- `keys.mjs`: browser key codes to Macintosh virtual key codes.
- `service-worker.js`: the offline copy.

`scripts/package-site.mjs` assembles the site (`nix build .#site`): the page,
the runtime, generated icons, and the service worker's cache name and file
list. The game writes its saves to its own disk; the page copies the disk
back to IndexedDB when it is hidden or closed.

### Tests

- `checks.browser-smoke`: the runtime alone under Node draws a screen.
- `checks.page-units`: `pointer.mjs` and the static server under Node.
- `checks.browser-page`: the site in headless Chromium (`tests/browser/`):
  import, launch, a menu opened by a press, offline relaunch, and sound,
  with two redistributable disks from `nix build .#test-disk`: Executor's own
  Browser application, and Wasmac Tone, a 68k application written by
  `scripts/make-tone-app.mjs` that plays a tone through the old Sound Driver.
  A silent application schedules no audio buffers, so the sound step
  distinguishes sound from silence.
- `scripts/chromium-play.mjs` plays a local disk in Chromium and saves frames,
  for checking a game by eye; it is not a committed test.
- `scripts/measure/` holds page scripts that `chromium-play.mjs` evaluates
  during a run: `rates.js` (animation frames, rectangles, presents and
  paints per second) and `latency-install.js` with `latency-report.js` (a
  pointer move to the present and the paint that show it).
  `shufflepuck-latency.mjs` runs them against Shufflepuck Café 1.0; the
  results are in `docs/ai/2026-12-11-shufflepuck-in-chromium.md`.

`executor-tool mkdisk IMAGE NAME FILE...` makes an HFS image from host files,
resource forks and Finder information included. `executor-tool install IMAGE
NAME FLOPPY` makes one with a floppy's image installed on it, as the page's
"Install on a hard disk" does (`wasmac_install_disk`): everything on the
floppy, but its Finder desktop files, in a folder named like the floppy.

## Platform differences

- Files live in Emscripten's in-memory file system. `LocalVolume` uses the
  in-memory CNID mapper: LMDB needs shared mappings that stay coherent with
  file writes, which Emscripten's `mmap` does not provide.
- `SetDateTime` returns `clkWrErr`, as on Windows.
- Serial ports compile against Emscripten's POSIX interfaces; opening one
  fails.
- LMDB is built without robust mutexes.

## Tests

`checks.<system>.browser-smoke` runs `tests/browser/smoke.mjs` under Node
against the Nix-built runtime: Executor boots its own 68k Browser
application (no Apple ROM or System file) and must draw a screen. The check's
output keeps a screenshot.
