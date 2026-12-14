#include "gtest/gtest.h"

#include "quickdraw_offscreen.h"

TEST(QuickDraw, CopyBit8)
{
    if(!hasDeepGWorlds())
        return;
    OffscreenWorld world1(8);

    world1.data(0,0) = 1;
    world1.data(0,1) = 2;
    world1.data(1,0) = 3;
    world1.data(1,1) = 4;
    OffscreenWorld world2(8);
    EraseRect(&world2.r);

    RgnHandle rgn1 = NewRgn();
    SetRectRgn(rgn1, 0,0,2,1);
    RgnHandle rgn2 = NewRgn();
    SetRectRgn(rgn2, 0,0,1,2);
    UnionRgn(rgn1, rgn2, rgn1);
    DisposeRgn(rgn2);

    CopyBits(
        &GrafPtr(world1.world)->portBits,
        &GrafPtr(world2.world)->portBits,
        &world1.r, &world2.r, srcCopy, rgn1);

    DisposeRgn(rgn1);

    EXPECT_EQ(1, world2.data(0,0));
    EXPECT_EQ(2, world2.data(0,1));
    EXPECT_EQ(3, world2.data(1,0));
    EXPECT_EQ(0, world2.data(1,1));
}

/* CopyBits between two 8-bit pixmaps while a plain (black and white)
   GrafPort is the current port, as Armor Alley builds its color sprites.
   The port's colors are black on white, which in the 8-bit color table are
   pixels 255 and 0: the copy must not colorize. */
TEST(QuickDraw, CopyBit8FromPlainPort)
{
    if(!hasDeepGWorlds())
        return;
    OffscreenWorld world1(8);

    world1.data(0,0) = 1;
    world1.data(0,1) = 0x42;
    world1.data(1,0) = 0xF0;
    world1.data(1,1) = 0xFF;
    OffscreenWorld world2(8);
    world2.data(0,0) = 0x10;
    world2.data(0,1) = 0x10;
    world2.data(1,0) = 0x10;
    world2.data(1,1) = 0x10;
    OffscreenPort plain;

    CopyBits(
        &GrafPtr(world1.world)->portBits,
        &GrafPtr(world2.world)->portBits,
        &world1.r, &world2.r, srcCopy, nullptr);

    EXPECT_EQ(1, world2.data(0,0));
    EXPECT_EQ(0x42, world2.data(0,1));
    EXPECT_EQ(0xF0, world2.data(1,0));
    EXPECT_EQ(0xFF, world2.data(1,1));

    world2.data(0,0) = 0x10;
    world2.data(0,1) = 0x10;
    world2.data(1,0) = 0x10;
    world2.data(1,1) = 0x10;
    CopyBits(
        &GrafPtr(world1.world)->portBits,
        &GrafPtr(world2.world)->portBits,
        &world1.r, &world2.r, srcOr, nullptr);

    EXPECT_EQ(0x11, world2.data(0,0));
    EXPECT_EQ(0x52, world2.data(0,1));
    EXPECT_EQ(0xF0, world2.data(1,0));
    EXPECT_EQ(0xFF, world2.data(1,1));
}

/* An 8-bit world copied to 1 bit after its color table was recolored in
   place, keeping its seed, as Out of This World recolors its offscreen
   worlds' tables when it plays on a 1-bit screen ("Play slow"): CopyBits
   maps the colors the table has now, not those of an earlier copy. */
TEST(QuickDraw, CopyBit8To1AfterRecoloringInPlace)
{
    if(!hasDeepGWorlds())
        return;
    OffscreenWorld deep(8);
    for(int row = 0; row < 2; row++)
        for(int col = 0; col < 2; col++)
            deep.data(row, col) = 5;
    CTabHandle table = (*deep.world->portPixMap)->pmTable;
    RGBColor black = { 0, 0, 0 }, white = { 0xFFFF, 0xFFFF, 0xFFFF };
    (*table)->ctTable[5].rgb = black;

    OffscreenWorld bw(1);
    bw.data(0, 0) = 0;
    bw.data(1, 0) = 0;
    CopyBits(
        &GrafPtr(deep.world)->portBits,
        &GrafPtr(bw.world)->portBits,
        &deep.r, &bw.r, srcCopy, nullptr);
    EXPECT_EQ(0xC0, bw.data(0, 0) & 0xC0) << "pixel 5 in black";
    EXPECT_EQ(0xC0, bw.data(1, 0) & 0xC0);

    (*table)->ctTable[5].rgb = white;
    CopyBits(
        &GrafPtr(deep.world)->portBits,
        &GrafPtr(bw.world)->portBits,
        &deep.r, &bw.r, srcCopy, nullptr);
    EXPECT_EQ(0x00, bw.data(0, 0) & 0xC0) << "pixel 5 recolored white, the seed unchanged";
    EXPECT_EQ(0x00, bw.data(1, 0) & 0xC0);
}

TEST(QuickDraw, CopyBit32)
{
    if(!hasDeepGWorlds())
        return;
    OffscreenWorld world1(32);

    world1.data(0,3) = 1;
    world1.data(0,7) = 2;
    world1.data(1,3) = 3;
    world1.data(1,7) = 4;
    OffscreenWorld world2(32);
    EraseRect(&world2.r);

    RgnHandle rgn1 = NewRgn();
    SetRectRgn(rgn1, 0,0,2,1);
    RgnHandle rgn2 = NewRgn();
    SetRectRgn(rgn2, 0,0,1,2);
    UnionRgn(rgn1, rgn2, rgn1);
    DisposeRgn(rgn2);

    CopyBits(
        &GrafPtr(world1.world)->portBits,
        &GrafPtr(world2.world)->portBits,
        &world1.r, &world2.r, srcCopy, rgn1);

    DisposeRgn(rgn1);

    EXPECT_EQ(1, world2.data(0,3));
    EXPECT_EQ(2, world2.data(0,7));
    EXPECT_EQ(3, world2.data(1,3));
    EXPECT_EQ(255, world2.data(1,7));
}

TEST(QuickDraw, CopyMask8)
{
    if(!hasDeepGWorlds())
        return;
    OffscreenPort mask;

    mask.data(0,0) = 0xC0;
    mask.data(1,0) = 0x80;
    
    OffscreenWorld world1(8);

    world1.data(0,0) = 1;
    world1.data(0,1) = 2;
    world1.data(1,0) = 3;
    world1.data(1,1) = 4;
    OffscreenWorld world2(8);
    EraseRect(&world2.r);

    CopyMask(
        &GrafPtr(world1.world)->portBits,
        &mask.port.portBits,
        &GrafPtr(world2.world)->portBits,
        &world1.r, &mask.r, &world2.r);


    EXPECT_EQ(1, world2.data(0,0));
    EXPECT_EQ(2, world2.data(0,1));
    EXPECT_EQ(3, world2.data(1,0));
    EXPECT_EQ(0, world2.data(1,1));
}

TEST(QuickDraw, CopyMask32)
{
    if(!hasDeepGWorlds())
        return;
    OffscreenPort mask;

    mask.data(0,0) = 0xC0;
    mask.data(1,0) = 0x80;
    
    OffscreenWorld world1(32);

    world1.data(0,3) = 1;
    world1.data(0,7) = 2;
    world1.data(1,3) = 3;
    world1.data(1,7) = 4;
    OffscreenWorld world2(32);
    EraseRect(&world2.r);

    CopyMask(
        &GrafPtr(world1.world)->portBits,
        &mask.port.portBits,
        &GrafPtr(world2.world)->portBits,
        &world1.r, &mask.r, &world2.r);


    EXPECT_EQ(1, world2.data(0,3));
    EXPECT_EQ(2, world2.data(0,7));
    EXPECT_EQ(3, world2.data(1,3));
    EXPECT_EQ(255, world2.data(1,7));
}
