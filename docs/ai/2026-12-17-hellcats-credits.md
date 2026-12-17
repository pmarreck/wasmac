# About Hellcats and QuickDraw pen patterns

On the installed disk at 640 × 480 with 256 colors, accept the pilot,
cancel the mission and drag from the Apple menu to About Hellcats.
The left panel starts with a repeating texture behind the text. The
texture differs between native Executor and Chromium. Later lines can
look fine as the panel scrolls.

The dialog uses a separate picture for the plane. The credits are a
version 1 PICT (131) containing text and drawing commands. Its PenPat
opcode (0x09) sets all eight bytes to zero before PaintRect (0x31)
paints the white backing. A native trap trace shows DrawPicture filling
the clipped panel, then CopyBits shifting the previous contents up one
row and DrawPicture drawing just the exposed bottom row.

In qPicstuff.cpp, eatPattern consumed all eight bytes but wrote them to
a copy of the Pattern struct. The caller then used uninitialized bytes.
Passing the destination by reference also preserves patterns read for
BackPat, FillPat and the monochrome fallback in a PixPat.

QuickDraw.DrawPicturePenPatterns uses a synthetic version 1 picture
with white and diagonal pen patterns on adjacent rectangles. Checking
both halves catches both discarded data and a constant white fallback.
