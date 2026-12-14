# A virtual video card for the main screen

Crystal Quest 2.2c alerts that it cannot set its color mode, then runs in
color after Continue. It looks for the screen's video card the way a program
for a Macintosh II does, and Executor has no card to find.

## What Crystal Quest does (CODE 1)

The routine at 0x712e takes the main GDevice and fills a table of depths:

1. It takes `gdRefNum` from the GDevice, finds that driver's DCE in the unit
   table (`UTableBase[~gdRefNum]`) and reads its slot, `dCtlSlot` (DCE
   offset 0x28).
2. It calls `_SlotManager` with D0 = 0x15 (SNextTypeSRsrc) and an SpBlock
   with that slot, spID 0, spCategory 3 (catDisplay), spCType 1
   (typeVideo), spDrvrSW 1 (drSwApple) and spTBMask 1 (ignore spDrvrHW).
   Any error leaves the table empty, and the game alerts.
3. From the sResource it found (spsPointer), for each mode ID from 0x80
   upward: SFindStruct (D0 = 6) with spID = the mode, then SGetBlock
   (D0 = 5) with spID 1 (mVidParams). SGetBlock's block comes back without
   its length field: the game reads vpPixelSize at 0x20, vpCmpCount at 0x22
   and vpCmpSize at 0x24 of the VPBlock, and keeps a mode's depth when
   vpCmpCount is 1 and vpPixelSize equals vpCmpSize. It disposes of the
   block. The first SFindStruct that fails ends the table; an SGetBlock
   that fails empties it.

The routine at 0x7200 then compares the mode it wants with the low word of
`gdMode` (GDevice offset 0x2a) and switches only when they differ: it sets
the device's gdDevType attribute, then calls the driver's Control with
csCode 6 (cscSetGray) and 3 (cscSetEntries), and further codes after that.

## What Executor has

- `_SlotManager` (src/base/emustubs.cpp) answers smEmptySlot (-300) to
  every selector.
- The main GDevice is made with `gdRefNum` 0 ("no driver",
  src/quickdraw/qGDevice.cpp), so `~gdRefNum` indexes the unit table at -1:
  the long before `UTableBase`, a heap block's header. A program that uses
  the main screen's driver reads garbage today.
- `gdMode` is `0x80 | log2(bpp)`: 0x80 for 1 bit, 0x81 for 2, 0x82 for 4,
  0x83 for 8, 0x84 for 16 and 0x85 for 32.
- There is no video driver. Built-in drivers register a name
  (`RegisterDriver`, src/device.cpp) and open when a program opens them.

## Design, in stages

1. **A declaration ROM and the Slot Manager over it.** Build, in guest
   memory, one slot's sResource directory with a display sResource
   (catDisplay, typeVideo, drSwApple, a DrvrHW of our own), a driver name,
   and one mode list per depth Executor offers, numbered as `gdMode` is,
   each with a VPBlock. All four byte lanes, so offsets are plain bytes.
   Implement the selectors programs use on it: SReadByte, SReadWord,
   SReadLong, SGetCString, SGetBlock, SFindStruct, SReadStruct,
   SReadInfo, SNextsRsrc, SNextTypesRsrc, SRsrcInfo, SReadDrvrName,
   SFindDevBase, SCkCardStatus; others keep answering as now. Test as
   Crystal Quest calls them, through the trap.
2. **A video driver for the main screen.** Open it at start-up so its DCE
   is in the unit table, with `dCtlSlot` the card's slot, and give the main
   GDevice its refnum. Status: cscGetMode, cscGetEntries, cscGetPages,
   cscGetBaseAddr, cscGetGray. Control: cscSetEntries (the screen's colors),
   cscSetGray, cscSetMode (through SetDepth), cscGrayPage. Anything else
   answers controlErr or statusErr.
3. **Check the games.** Crystal Quest starts without the alert. The others
   that run today (Shufflepuck Cafe, Prince of Persia 1 and 2, Armor Alley,
   A-10 Attack!, Out of This World, Maelstrom, EV Override) still reach
   their first scenes, natively and in the browser, since every program
   now sees a driver where there was none.

The second stage changes what every program sees of the main screen, so
it needs the third stage's checks before it ships.

## Status (2026-12-14)

All three stages are done. With the card, Crystal Quest 2.2c at 640 x 480
and 256 colors makes 14 Slot Manager calls (SNextTypeSRsrc, then SFindStruct
and SGetBlock for six modes and the SFindStruct that ends them) and starts
at its title; without it, one call answers smEmptySlot and the game alerts.
In the browser (headless Chromium, the site built from the same tree) it
starts the same way and reaches its instructions in color.

The other games were run natively on both builds with the same steps
(Continue on Executor's 32-bit warning, frames at 7 and 12 seconds):
Shufflepuck Cafe, Prince of Persia 1 and 2, Armor Alley, A-10 Attack!, Out
of This World, Maelstrom, EV Override and Hellcats. None calls the Slot
Manager or the screen driver in that time. Where a pair of frames differed
(EV Override, Hellcats, Prince of Persia 2, Shufflepuck), a second run of
each build matched, or the control differed as much from its own first
run: start-up timing, not the card.

Along the way: `gdMode` did not follow SetDepth (fixed first, with its own
test), and the Virtual Memory Manager tests ran only their first selector,
because rewritten code ran syn68k's old translation (they now discard it).
