# The screen's memory across a change of depth (browser build)

Out of This World, started on the default 1-bit screen, offers to switch
the monitor to 256 colors. In the browser, pressing Change blanked the
screen, and the runtime soon died with `RuntimeError: memory access out of
bounds` inside `malloc`, called from syn68k's `generate_block`: heap
corruption. Natively the same game switched depths and went on.

## Why only the browser

`SetDepth` (quickdraw/qGDevice.cpp) asks the front end for the new mode, and
every front end's `setMode` builds a new `Framebuffer`, with new host
memory. The screen's GDevice gets the new address in `gd_setup_main_device`,
and `gd_update_all_ports` fixes the pixel size and row bytes of the ports
already on the screen, but not their base address: its comment assumes the
base cannot change.

On a 64-bit build that holds. `SetupVideoMemoryMapping` maps the screen at
one fixed guest address (mapping 1, mman/mman.cpp) whatever its host
memory, so a port's base address keeps meaning "the screen". On a 32-bit
build, the browser's wasm32, there is no such mapping: guest addresses are
host addresses less `ROMlib_offset`, so the screen's guest address moved
with its memory, and every port opened before the change (the Window
Manager's ports, windows, the menu bar) kept drawing into the freed 1-bit
buffer at 8 bits per pixel, far past its end.

A real Mac's video memory stays where it is when the depth changes, and
programs keep its address too (`ScrnBase`, a PixMap's `baseAddr`). So the
browser's front end now keeps its memory: `Framebuffer::reshaped` reuses
the memory when the new mode fits, and allocates new memory with room for
32 bits per pixel at the size otherwise. Every `SetDepth` keeps the size,
so the screen's address no longer changes after startup.

A test of the ports' addresses in the native suite cannot tell the bug from
the fix, because the 64-bit mapping hides it; `tests/framebuffer.cpp` tests
`reshaped`, and the page test (step 4f) switches the running Browser to 256
colors from Executor's Emulation Settings (Command-Shift-5) and checks that
the screen redraws and no error reaches the page. Without the fix it fails
with the same `memory access out of bounds`.

## The page stopped painting too

`web/host.mjs` keeps an `ImageData` over the frame in Wasm memory, keyed by
the frame's address, size and the memory's length. A mode change set the
image to null but kept the key; at the same size the frame's address did not
change, so the key matched, the image stayed null, `putImageData` threw, and
the paint loop ended. The mode change now forgets the key as well.

## Still open

"Play slow" (staying at 1 bit) shows only black, natively too. The game
draws into 8-bit GWorlds and copies them to its color window with CopyBits
(srcCopy), about 700 times in 45 seconds, and nothing reaches the screen.
