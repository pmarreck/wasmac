/* Relative pointer moves for a captured host mouse (vdriver/eventsink.cpp):
 * they go on from wherever the Mac has the pointer, within the screen. */

#include "gtest/gtest.h"

#include <base/mactype.h>
#include <vdriver/vdriver.h>

using namespace Executor;

namespace
{
Point at(int h, int v)
{
    return Point{ (int16_t)v, (int16_t)h };
}
}

TEST(PointerMovedBy, goesOnFromWhereTheMacHasIt)
{
    /* A program moved the pointer to the center; the next motion starts
     * there, not where the host last put it. */
    Point p = pointerMovedBy(at(320, 240), 5, -3, 640, 480);
    EXPECT_EQ(325, p.h);
    EXPECT_EQ(237, p.v);
}

TEST(PointerMovedBy, staysOnTheScreen)
{
    Point p = pointerMovedBy(at(630, 5), 50, -50, 640, 480);
    EXPECT_EQ(639, p.h);
    EXPECT_EQ(0, p.v);

    p = pointerMovedBy(at(3, 470), -10, 30, 640, 480);
    EXPECT_EQ(0, p.h);
    EXPECT_EQ(479, p.v);
}
