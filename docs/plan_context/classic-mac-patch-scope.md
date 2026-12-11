# statico/classic-mac: patch scope study

statico/classic-mac runs Executor in the browser and hosts the Shufflepuck Café
prerelease "14C". The repository has no license (GitHub reports none and no
LICENSE file exists), so Wasmac copies none of its code, text or assets. This
note records only *what kinds of changes* a browser port needed, so Wasmac's
independent implementation can cover the same ground. Studied at classic-mac
commit bd620fd against its Executor pin 3e8e02a5 (271 commits behind our
baseline 9b40476b).

## Build

- Emscripten via emsdk "latest" (their note: emcc 6.0.12), Boost 1.86 built
  from the CMake tarball (filesystem, program_options), C/C++ `-fexceptions`.
- Executor's build-time generator programs (syngen, map_to_c, the QuickDraw
  table generators, PowerCore's generator) are cross-compiled too and run
  under Node with raw host filesystem access.
- `tests/` is skipped for the browser target.
- Link: ASYNCIFY, a large asyncify stack, memory growth, filesystem support,
  `callMain` invoked by the page, web environment only.

Our baseline additionally depends on Boost.JSON and Boost.Asio (the agent
control socket, `src/control/`), which a browser build must leave out or stub.

## Portability fixes (generic, not browser-specific in nature)

- CPU endianness detection lists in syn68k, PowerCore and `src/base/byteswap.h`
  do not know `__wasm__`.
- Two blitter call sites cast generated function pointers to a signature that
  differs from the callee's return type. Native ABIs tolerate this; Wasm's
  typed indirect calls trap.
- libc++ 19+ removed the generic `std::char_traits` template, which
  `basic_string_view<unsigned char>` relies on.
- SANE extended-precision conversion assumes `long double` is x87 80-bit;
  on Wasm it is IEEE binary128.
- Serial-port and `SetDateTime` host code guarded by platform lists.
- The video driver's worker thread pool must have zero threads without
  pthreads.

## Single-threaded host model

- `main()` runs the emulator body directly instead of on a `std::thread`
  plus a front-end event loop.
- The synchronous-interrupt timer has neither signals nor a timer thread:
  a deadline is polled from the CPU interpreter loop (a countdown hook added
  to syn68k's interrupt check) and from idle waits, which also yield to the
  browser (`emscripten_sleep`) so it can paint and deliver input.

## Front end

- A video driver that converts dirty rectangles to RGBA and hands them to the
  page, plus exported entry points for mouse motion, buttons and keys.
- A short browser click can finish before the guest fetches mouseDown; they
  hold mouseUp until the guest has seen the down event, with a timeout for
  programs that only poll `Button()`.

## Sound

- A Web Audio sink for the Sound Manager mix; the old Sound Driver (refNum -4)
  free-form writes; programs that write directly to the buffer at `SoundBase`
  sampled once per VBL; 16-bit/stereo double buffers mixed down to 8-bit mono.

## Application-specific behavior

- Skip the "not 32-bit clean" warning dialog.
- Direct-to-screen auto-refresh every tick instead of every 10 ticks.
- Optional pause in `StillDown` to slow tracking loops (SimCity 2000).
- Pointer high-byte stripping for addresses past the end of Wasm memory
  (24-bit-dirty programs such as Dark Castle).
- Several Toolbox fixes for other games (Display Manager, QuickTime
  animation pictures, picture parsing limits, `OpenResFile` refnum reuse,
  range locks on local volumes).

## Shufflepuck facts recorded there

- Their hosted application matches the "(cheats)" disk of the Macintosh
  Garden SPuck set byte for byte; the Garden page calls it version 14C, a
  near-final prerelease with a cheat menu and no copy protection. It does
  not match the 1.0 disk.
- They run it at 1 bit per pixel.
- Application: type APPL, creator PUCK, 5 CODE segments, 68k only.
