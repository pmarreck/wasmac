# Shufflepuck Café 1.0 in headless Chromium

Date: 2026-12-11. A simulated browser, not an iPhone: these results say
nothing about Safari on a real device.

## Setup

- Runtime: the Emscripten build of the browser front end (dev build of the
  working tree after the Sound Driver, browser sound and disk-image launch
  changes).
- Page: `web/`, packaged with `scripts/package-site.mjs`.
- Disk: the player's v1.0 image, imported through the page's file input from
  the ignored local fixture directory. Nothing of the game is in the
  repository or the site.
- Chromium 149 (nixpkgs), headless, phone-sized landscape viewport
  (844 x 390, touch enabled) or a desktop viewport.

## What works

- Import recognizes the image as HFS volume "Shufflepuck Café v1.0" and
  stores it in IndexedDB.
- Launch runs the application on the disk: the title screen with its rain
  animation, then the bar where the player picks an opponent.
- A touch tap on a character starts a match (Eneg in the run recorded). A
  touch drag moves the player's paddle across the near end of the table.
- Sound: the game's free-form Sound Driver writes play through Web Audio.
  In a 40 s run, 1136 non-silent 23 ms buffers were scheduled and 5 were
  dropped (`audio.mjs` drops buffers more than 250 ms ahead); the audio
  context was running.
- The screen is 1 bit deep, as on a Macintosh Plus; at 844 x 390 the canvas
  is 584 x 390 CSS pixels.

## Load and pacing

The page counted Executor's yields during each phase (a busy yield means the
guest was computing when its 10 ms slice ran out; an idle yield means it
waited, for example in WaitNextEvent):

| Phase | Busy yields/s | Idle yields/s | Frames presented/s |
|---|---|---|---|
| Title | 51 | 0 | 9 |
| Bar | 67 | 0 | 13 |
| Match | 56 | 0 | 59 |

- The game never waits through the event loop; like many games of 1988 it
  probably times itself by polling `TickCount`. Always-busy is therefore not
  by itself evidence of running slow.
- Each 10 ms slice is followed by about 8 ms in the page, so close to half of
  the wall time goes to yielding (ASYNCIFY unwinding and rewinding, painting,
  the message-channel hop). Not yet profiled. Whether the game runs at its
  intended speed still needs a measurement against its own timing.

## Problems found along the way

- `--logtraps` seemed to stop logging after a synchronous Sound Driver
  write. It was not the logger: the program had hung. The native timer wait
  called `sigsuspend` while SIGALRM was unblocked, so a one-shot timer signal
  that arrived just before the wait was lost and the synchronous write never
  completed. Logging slowed the host enough to open the window (two to four
  writes per 8 s run instead of 15). Fixed in commit 67d8530f: block the
  signal, check for a pending interrupt, then `sigsuspend`; six logged runs
  then all completed 15 writes.
- Per-creator configuration files were looked up under the creator's bytes
  swapped on little-endian hosts (`4b435550.ecf` for `PUCK`). Fixed to look
  up `5055434b.ecf` first and still read the old name.

## Where the time goes

A Chromium CPU profile of 6 s of a match (dev build with function names):

| Self time | Function |
|---|---|
| 13.7% | `_emscripten_get_now` |
| 9.2% | `interpret_code1` (the 68k interpreter) |
| 7.9% | wasm-to-js transitions |
| 7.5% | `_clock_time_get` |
| 6.1% | `bigintToI53Checked` |
| 4.1% | `now` |
| 3.8% | `putImageData` |
| 3.0% | `_emscripten_date_now` |
| 1.6% | `C_TickCount` |

The game spins on `TickCount`, and every call reads the host clock
(`msecs_elapsed`, `std::chrono` clocks, WASI `clock_time_get` with a BigInt
conversion, `performance.now`). Clock reading takes roughly 45% of the CPU and
the 68k interpreter about 9%. The game is waiting, not short of speed; but it
keeps a phone's CPU busy for nothing. Yielding to the page until the next tick
when the guest polls an unchanged `TickCount` many times in a row would idle
the CPU, and reading the clock once per poll instead of several times would
cut the rest.

## After sleeping through TickCount spins

With TickCount sleeping until the next tick once a program spins on it
(commit e1ededab), the same measurement:

| Phase | Busy yields/s | Idle yields/s | Idle ms per second | Frames presented/s |
|---|---|---|---|---|
| Title | 1.0 | 60 | 897 | 8.6 |
| Bar | 0.2 | 101 | 818 | 12.7 |
| Match | 0.2 | 145 | 944 | 61.5 |

The page is now idle 82 to 94% of the time instead of never, and the game
presents frames at the same rates as before. A match against Eneg plays as
before: the paddle follows the touch drag, and 550 sound buffers played with
none dropped, the same count as the run before the change. Natively the
emulator uses 0.2 s of CPU in 10 s of play, with one sleep per tick.

## A point played

With the paddle in the near zone, sweeping the pointer from the bottom of
the screen to the top (in about a quarter of a second) strikes the puck: it
crossed the center line toward Eneg, Eneg returned it, and when the paddle
went back down too late, the scoreboard showed Eneg 1. Striking, the
opponent's play and scoring all work in the browser.

A sweep that stopped two thirds of the way up moved the paddle forward only
to just short of the resting puck, with or without the mouse button held,
and a click did not serve. The paddle's forward travel spans the pointer's
whole vertical range: with direct touch, a strike is a swipe from the bottom
of the screen to the top, with the finger across the view. That is what the
touch-controls item has to solve; a trackpad-style mode (drag moves the
pointer relative to where it is, with some gain; a tap clicks where it lands)
lets the finger stay low.
