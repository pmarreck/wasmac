# Choosing the first screen

With a fresh Chromium profile and no URL options, the installed Hellcats
disk started at 512 × 342, 1 bit. With `?screen=640x480&depth=8` the same
disk showed a color roster. The original floppy stops at a request to copy
the game to a hard disk in either mode. Use Install on a hard disk for play.

Wasmac now assumes that a color table, palette, color icon, color cursor,
pixel pattern or version 2 picture in the selected application's resources
warrants 640 × 480 with 256 colors. A version 2 picture can be monochrome,
and some games keep their artwork outside the application. This is a guess.
A player's screen setting takes precedence for the whole disk, and a URL
can override it for one run. Installing a disk copies only explicit choices.
Changing programs can therefore change the suggested screen.

The shelf still lists disks without reading their images. At launch or when
opening disk options, the existing catalog walk locates each application's
resource fork. The reader follows MFS allocation links or HFS extents to
reach the type list and picture signatures. Crystal Quest 2.2c needs the
overflow tree. Its first three extents cover 198 blocks of 512 bytes and
its resource map starts at byte 130088. An unreadable map leaves the
application available with the classic default.

On local disks the game programs in Armor Alley, Crystal Quest, EV Override,
Hellcats, Maelstrom, Prince of Persia 1 and 2, A-10 Attack! and Out of This
World all triggered color. Shufflepuck Café v1.0 launched at 512 × 342,
1 bit in Chromium. Hellcats launched at 640 × 480, 8 bits and showed the
Flight School cockpit in color without a screen setting.

For a short comparison, select the pilot, Flight School and OK, then send
six plus keys. With scripts/chromium-play.mjs, install latency-install.js
at 9 seconds and sample rates.js at 11 seconds. Both the previous default
and automatic color painted 6 frames per second in that two-second sample.
Both played 385 audio buffers with no drops in 15 seconds. This measures a
short runway sequence only. It establishes neither the original Mac's pace
nor sustained performance in flight.
