# Early classics: Armor Alley's colors, Crystal Quest's start, EV Override's sound

Two QuickDraw faults kept early color games from playing at 256 colors.
Both were found by running the games natively with `--logtraps` and a
control socket, then reproduced in `tests/quickdraw.cpp`.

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

Still open: the alert itself (the Slot Manager has no video card to
describe) and Crystal Quest's sound, which makes no Sound Manager or
Sound Driver write calls in the demo (it sets a level on the Sound Driver
and installs a vertical-blank task, likely writing to the hardware sound
buffer).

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
