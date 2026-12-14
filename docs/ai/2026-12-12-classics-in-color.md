# Early classics: Armor Alley's colors, Crystal Quest's start, EV Override's sound

Two QuickDraw faults kept early color games from playing at 256 colors.
Both were found by running the games natively with `--logtraps` and a
control socket, then reproduced in `tests/quickdraw_copybits.cpp` and
`tests/quickdraw.cpp`.

## Armor Alley: CopyBits colorized deep copies from a plain port

Armor Alley 1.1s1 draws its color sprite sheet (a PICT stored as a 4-bit
pixmap with its own 16-color table) into an 8-bit offscreen pixmap with
DrawPicture. That part was right: drawn on its own, the sheet matches the
game's art. It then cuts each sprite and builds its mask with CopyBits
between 8-bit pixmaps (srcCopy, then srcOr at nine offsets), while the
current port is a plain black-and-white GrafPort. Its own blitter then
draws sprites into an offscreen buffer without further traps.

`ROMlib_fg_bk` (quickdraw/qPixMapConv.cpp) gives CopyBits the port's
foreground and background as pixels to colorize with. For a plain
GrafPort it used 1 for black and 0 for white unless the destination was
the screen: right for a 1-bit bitmap, wrong for an 8-bit pixmap, where
black is 255. With foreground 1 and background 0, every copied pixel
became `src & 1`, so sprites showed as blocks of white and pixel 1 (pale
yellow, `FFFFCC`) where the sprite's own colors should be.

A plain port's black and white are now mapped through their RGB colors
whenever the destination is deeper than 1 bit, as they already were for
the screen. Test: `QuickDraw.CopyBit8FromPlainPort` (srcCopy keeps pixel
values; srcOr ORs them).

## Crystal Quest: a nil pixel pattern crashed Executor

Crystal Quest 2.2c looks for the video card through the Slot Manager
(`SNextTypeSRsrc`). Executor's Slot Manager answers `smEmptySlot`, so the
game alerts that it could not set the color mode and offers Continue.
After Continue it fills the screen with `FillCRect(rect, nil)`: its pixel
pattern was never made. A real Mac would read a pattern from low memory
and carry on; Executor read through the nil handle and the host process
died. FillC* now draws nothing for a nil handle, with a warning. Tests:
`QuickDraw.FillCRectNilPattern1` (plain port) and `...8` (color port).

After Continue the game runs in color: title, instructions and its demo
(waves 1 and 2) look right natively at 640 x 480, 256 colors.

The alert came from the routine at CODE 1 0x712e. It reads the main
device's slot (gdRefNum's DCE, dCtlSlot), asks `SNextTypeSRsrc` for a
display sResource (catDisplay, typeVideo, drSwApple), then for modes
0x80 to 0x97 `SFindStruct` and `SGetBlock` the VPBlock and records each
indexed mode's depth (vpCmpCount 1, vpPixelSize = vpCmpSize). The
routine at 0x7200 compares the wanted mode with the device's gdMode and
switches only when they differ. Executor now describes the screen's card
and opens its driver as the main device's gdRefNum
(docs/subsystems/video-driver.md), and gdMode follows the depth, so at
256 colors the game finds its mode already set and starts at its title
without the alert.

### Its sound: the Macintosh Plus sound buffer

Crystal Quest makes no Sound Manager or Sound Driver write calls. Its
VBL task (at 0x8b6fa in the run traced) writes 8-bit samples with
`movep.w` into the even bytes at `SoundBase`: 172 words from offset 0x34
(samples 26 to 369), then 13 words from the start (samples 0 to 25), so
the frame starts where the machine's read pointer is when VBL tasks
run. Executor allocated the buffer but never played it.
`src/sound/hardwarebuffer.cpp` now takes the 370 samples after each
tick's VBL tasks, from sample 26 around, skips silent frames, and plays
them through the mixer at 22254.54 Hz. In Chromium the demo (D at the
instructions) played 175 non-silent buffers with none dropped; before,
nothing could reach the mixer.

## EV Override and Maelstrom: double-buffered sound

Both stream their sound with SndPlayDoubleBuffer, which the mixer plays
(`do_current_db` in sound/sound.cpp) and pretend mode times with a Time
Manager task (sound/soundIMVI.cpp). Maelstrom 1.4.3 asks for 22 kHz and
plays with sound in the browser. EV Override 1.0.1 asks for a rate of 0: it
fills in the output's rate (from SndGetInfo 'srat') only when
SndSoundManagerVersion reports 3.1 or later, and Executor reports 3.0.3.
With a rate of 0 the resampler never advanced through the buffer, so the
program's doubleBack routine never ran and the output stayed silent; in
pretend mode the buffer's duration divided by zero and Executor died. A
rate of 0 now plays at 22254.54 Hz, the usual output rate. Tests:
`DoubleBuffer.rateZeroPlaysAtTheOutputRate` (the mixer plays both buffers
and calls doubleBack for each) and `DoubleBuffer.rateZeroInPretendMode`.

## A-10 Attack!: the cursor task

Starting a Quick Start flight, A-10 Attack! 1.5 hung with the dialog on
screen. Stepping the CPU after its last trap (`HideCursor`) showed a loop
on a flag (`tst.w; bne`): it had set the flag, stored a target position,
saved the JCrsrTask vector ($8EE) and installed its own cursor task, which
writes the target into MTemp and RawMouse, sets CrsrNew, clears the flag and
chains to the old task. A Mac's vertical retrace interrupt calls JCrsrTask
each tick; Executor tracks the cursor itself and never called it, so the
flag never cleared. The tick interrupt (`ROMlib_vcatch`, time/vbl.cpp) now
runs the cursor task before the VBL queue, skipping Executor's own bare
RTS. A-10 then reaches its cockpit on the runway, with the pointer moved to
the screen's center. Test: `CursorTask.runsTheInstalledTaskEachTick`.

In the browser a captured mouse sent absolute positions that the page
tracked itself, so its next motion undid such a move. Now the page sends
the motion and the runtime applies it to wherever the Mac has the pointer
(`wasmac_mouse_by`), at the same safe point as the program's own moves;
presses land there (`wasmac_mouse_press`), and the page draws the cursor
where the runtime reports it (`wasmac_mouse_location`). The desktop page
test moves the pointer through the runtime, as a program would, and checks
that the drawn pointer follows and that motion goes on from there.

### Its engines: a sampled sound as an instrument

The manual (the "Online Manual" DOCMaker application) gives the keys: +
starts the engines and raises thrust, 0 sets the HUD to NAV, the mouse is
the stick, comma and period the rudders, A the autopilot, Space the speed
brakes. With the engines started A-10 was silent. Its sound calls were
`SndNewChannel`, then `SndDoImmediate` with `soundCmd` ('snd ' 10000, "Jet,
A-10", recorded at 22254.54 Hz), `freqCmd` 60 and a `rateCmd` for each
change of thrust (0.064 to 1.125 as the engines spool up), and
`SndChannelStatus` polled every frame. Executor ignored all three
commands. `src/sound/voice.cpp` now plays a channel's sampled sound as an
instrument: `soundCmd` installs it, `freqCmd` plays it at a MIDI note
(its `baseFrequency` at its own rate) looping between `loopStart` and
`loopEnd`, `rateCmd` sets the rate as a multiple of 22254.54 Hz and keeps
its place, and `quietCmd` stops it. In Chromium, starting the engines
with + played 1222 non-silent buffers with none dropped; the same steps
played none before. Tests: `tests/sound_voice.cpp`.

## Hellcats: pretend sound's channels

Native front ends without an audio driver run the Sound Manager in pretend
mode, where nothing plays. There SndNewChannel left a program's nil channel
pointer nil, so SndDisposeChannel(nil) answered badChannel and cleaned up
nothing, while pretend mode's Time Manager task kept timing the double
buffer. Hellcats starts a mission by playing on a channel, disposing of it
and freeing the buffers, so the next tick read a freed buffer pointer and
Executor crashed (found under gdb: `start_playing`, chanp 0). Pretend mode
now makes a channel record when asked for one, and disposing of a channel
stops the timing of its double buffer. Tests:
`DoubleBuffer.pretendModeMakesAChannel` and
`DoubleBuffer.pretendModeStopsWhenItsChannelIsDisposed`.

## Prince of Persia 2: `_MemoryDispatch`

Prince of Persia 2 stopped at its first `_MemoryDispatch` (0xA05C) call,
which Executor did not implement: `LockMemory` (selector 2) on a 78-byte
pointer it had just allocated, right after `GetPtrSize`. multiversal had
no declaration for the trap, so the fork of multiversal declares it as a
raw Executor trap (one handler, because GetPhysical returns a second
value in A0), and `src/mman/memorydispatch.cpp` answers as a Mac without
virtual memory: holding and locking succeed and do nothing, GetPhysical
maps a range to itself. Natively, at 640 x 480 in 256 colors, the game
then makes 66 such calls in its first 40 seconds and reaches its first
scene, the prince on the palace roof, in full color.

## Out of This World: the intro's lines, and how play starts

The thin lines noted in the intro are the game's own animations. The red
line through Lester is the ID scanner's beam: captured once a second, it
moves (diagonal across his chest, then vertical at another place) and the
monitor then shows his body and head scans. The yellow line outside the
building is the door opening, a dark slit that widens into a bar of
light. The dotted lines on the lab's displays are part of their art.

The intro loops as an attract mode, ignoring keys and clicks. Play
starts from File > New Game (Command-N); the menu also has Continue old
game, Restart and Quit, and Options has Pause, Sound, Use Gravis Mouse
Stick, Demo Only and Hide Background. New Game plays the accident and
then shows "PRESS SHIFT TO CONTINUE" with the level's access code. The
game polls the keyboard (`GetKeys`), so a native control-socket key needs
to be held (keydown, then keyup some hundreds of milliseconds later).
Keys, from the walkthrough on the disk: arrows or keypad 8, 5, 4, 6 move,
up jumps, Shift, Control or Option is the action button. Launch the game
as `out_of_this_world:Out of this World-1.03:Out of this World™ 1.0.3`
(the update folder holds patchers) and answer its window size dialog.

After Shift, level 1 opens with Lester sinking in a pool: the dark blue
scene with the bright line at the top is underwater, the line the
surface. Up must be held within a few seconds to swim out; otherwise
the tentacles take him and the access code screen comes back, which
looks like the game repeating a scene. Held Up lands him on the alien
landscape, where the beast appears and the arrows walk him both ways.
That works natively and in Chromium (1371 sound buffers, none dropped).
On Linux the page's Command key is Alt, so New Game is Alt-N there, with
Alt held as a keyboard does around the N.

The time from New Game to the code screen, about 10 s, is the same in
the browser as natively, with real-time sound or pretend sound. The
accident sequence also ends with Lester materializing underwater, so
it and the start of level 1 look alike: an earlier reading of a scene
frozen for 30 s in Chromium was two shots of different moments, the
code screen between them. In the browser the time between frames goes
almost all to TickCount's spin sleep (recorded per caller with a local
copy of the page that logs each yield), the game pacing itself at a
frame every 4 ticks.
