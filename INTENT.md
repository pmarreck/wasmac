# Wasmac

Wasmac makes original classic Macintosh applications playable from local files
in a client-side web app. Its first compatibility target is the Macintosh
release of Shufflepuck Café, for people who remember playing that version.

The application should run in iPhone Safari, install from the browser, and
launch an imported application offline. Preserve the guest's original timing,
controls and media. Players supply their own applications. The published build
contains the compatible Executor runtime, Wasmac's interface, and redistributable
test fixtures.

Start with Executor's 68k core and Toolbox implementation. Establish a pinned
Nix build and verify playback of the exact Macintosh binary, including the
resource fork, mouse input and sound. Measure frame pacing on iPhone Safari.
Multiplayer is a possible later direction. The first milestone is faithful
single-player playback.
