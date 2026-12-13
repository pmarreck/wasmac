/* Framebuffer::reshaped (vdriver/vdriver.cpp): the screen's memory across a
 * change of mode.  A change of depth keeps the memory, and so its address,
 * as a Mac's video memory stays where it is; a mode that does not fit gets
 * new memory, with room for every depth at its size. */

#include "gtest/gtest.h"

#include <vdriver/vdriver.h>

using namespace Executor;

TEST(Framebuffer, theFirstModeHasRoomForEveryDepth)
{
    Framebuffer fb = Framebuffer().reshaped(512, 342, 1);
    ASSERT_NE(nullptr, fb.data.get());
    EXPECT_EQ(512, fb.width);
    EXPECT_EQ(342, fb.height);
    EXPECT_EQ(1, fb.bpp);
    EXPECT_EQ(64, fb.rowBytes);
    EXPECT_EQ(size_t(512 * 4 * 342), fb.capacity);
}

TEST(Framebuffer, aNewDepthKeepsTheMemory)
{
    const Framebuffer oneBit = Framebuffer().reshaped(512, 342, 1);
    for(int depth : { 2, 4, 8, 16, 32, 1 })
    {
        Framebuffer fb = oneBit.reshaped(512, 342, depth);
        EXPECT_EQ(oneBit.data.get(), fb.data.get()) << depth << " bits";
        EXPECT_EQ(depth, fb.bpp);
        EXPECT_EQ(512 * depth / 8, fb.rowBytes) << depth << " bits";
        EXPECT_EQ(oneBit.capacity, fb.capacity);
    }
    EXPECT_EQ(1, oneBit.bpp) << "reshaping leaves the original as it was";
    EXPECT_EQ(64, oneBit.rowBytes);
}

TEST(Framebuffer, aModeThatDoesNotFitGetsNewMemory)
{
    const Framebuffer small = Framebuffer().reshaped(512, 342, 8);
    Framebuffer fits = small.reshaped(640, 480, 8);      // 307,200 of 700,416 bytes
    EXPECT_EQ(small.data.get(), fits.data.get());
    Framebuffer larger = small.reshaped(1024, 768, 8);   // 786,432 bytes
    EXPECT_NE(small.data.get(), larger.data.get());
    EXPECT_EQ(size_t(1024 * 4 * 768), larger.capacity);
    EXPECT_EQ(1024, larger.rowBytes);
}

TEST(Framebuffer, theConstructorAllocatesTheModeAlone)
{
    Framebuffer fb(512, 342, 8);
    EXPECT_EQ(512, fb.rowBytes);
    EXPECT_EQ(size_t(512 * 342), fb.capacity);
    EXPECT_NE(fb.data.get(), fb.reshaped(512, 342, 32).data.get()) << "32 bits do not fit an 8-bit allocation";
    EXPECT_EQ(fb.data.get(), fb.reshaped(512, 342, 4).data.get());
}
