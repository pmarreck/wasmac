/* The main screen's GDevice (quickdraw/qGDevice.cpp).  Native only: it
 * changes the screen's depth. */

#include "gtest/gtest.h"

#include <CQuickDraw.h>
#include <quickdraw/cquick.h>

using namespace Executor;

/* gdMode names the screen's current mode, so a program that compares the
 * mode it wants with gdMode (as Crystal Quest does before it switches)
 * sees the depth the screen has now, not the one it started with. */
TEST(GDevice, theModeFollowsTheDepth)
{
    GDHandle screen = LM(MainDevice);
    const std::pair<int, int32_t> modes[] = {
        { 8, 0x83 }, { 32, 0x85 }, { 4, 0x82 }, { 16, 0x84 }, { 2, 0x81 }, { 1, 0x80 },
    };
    for(auto [bpp, mode] : modes)
    {
        ASSERT_EQ(noErr, SetDepth(screen, bpp, 0, 0)) << bpp << " bits";
        EXPECT_EQ(mode, GD_MODE(screen)) << bpp << " bits";
    }
}
