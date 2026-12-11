# Animated palette entries lost their screen entry on SetEntryColor

## Symptom

Out of This World (1.0.3, 640 x 480, 256 colors) showed its title in color,
then a black window for the rest of the intro while its music played, both
in the browser and in the native headless build. Forcing refresh mode
(`--refresh 2`) changed nothing, so the game was not writing past
QuickDraw into screen memory unnoticed.

## What the game does

A trap log (`--logtraps`, native, with the window-size dialog answered
through the control socket) showed its setup:

- `NewPalette(256)`, then `SetEntryUsage` on entries 16 to 31 with usage 12
  (`pmAnimated | pmExplicit`): those entries animate the screen's entries 16
  to 31.
- `NSetPalette` and `ActivatePalette` on its window, once.
- `Palette2CTab`, then `UpdateGWorld` on four offscreen GWorlds with that
  color table.

and then, every frame: `SetEntryColor` on palette entries, `Palette2CTab`,
`UpdateGWorld`, `AnimatePalette`, and `CopyBits` from a GWorld to the
window. `ActivatePalette` is never called again.

## Cause

`C_SetEntryColor` (`src/quickdraw/qPaletteMgr.cpp`) called
`pm_deallocate_entry` on every entry it changed, releasing the screen entry
an animated entry had reserved, so that the next `ActivatePalette` would
match it again. `C_AnimateEntry`, which `AnimatePalette` calls per entry,
changes the screen's color table only for an entry that still holds a
screen entry. After the first `SetEntryColor`, the game's animation updated
only the palette, and the screen's entries 16 to 31 stayed at the black
the title had faded them to.

On a real Macintosh the game plays, so an animated entry's reservation
survives `SetEntryColor`. The fix keeps it for animated entries; other
entries are still released and matched again by the next
`ActivatePalette`.

## Tests

`tests/palettemgr.cpp` switches the native test screen to 8 bits
(`SetDepth`; the mock video driver now honors the depth it is asked for)
and checks that animating an entry changes the screen, and that it still
does after `SetEntryColor`, through `AnimateEntry` and `AnimatePalette`.
The second test failed on every entry before the fix. A visible front
window is needed (`ActivatePalette` acts on `FrontWindow()`), and drawing
one needs the window frame images, so the test environment now calls
`image_inits()` as `main()` does.

## Still to look at

The intro shows thin vertical lines (red through Lester in the lab, yellow
outside the building) that may be artifacts; compare with the original.
