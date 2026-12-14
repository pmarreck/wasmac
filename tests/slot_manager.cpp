/* The Slot Manager (slot/slotmanager.cpp) over the screen card's
 * declaration ROM (slot/declrom.cpp), called as programs call it:
 * MOVEQ #selector,D0, the _SlotManager trap, an SpBlock in A0.  Crystal
 * Quest looks for the screen's card this way to learn its modes' depths. */

#include "gtest/gtest.h"

#include <base/cpu.h>
#include <base/mactype.h>
#include <CQuickDraw.h>
#include <MemoryMgr.h>
#include <quickdraw/cquick.h>
#include <slot/declrom.h>
#include <slot/slotmanager.h>

#include <algorithm>
#include <cstring>
#include <string>
#include <vector>

using namespace Executor;
using namespace Executor::slot;

namespace
{
constexpr uint16_t slotManagerTrap = 0xA06E;

class SlotManager : public testing::Test
{
protected:
    Ptr code = NewPtrClear(16);
    SpBlock *block = (SpBlock *)NewPtrClear(sizeof(SpBlock));

    ~SlotManager()
    {
        DisposePtr((Ptr)block);
        DisposePtr(code);
    }

    /* Runs MOVEQ #selector,D0; _SlotManager; RTS with the block in A0.  The
     * code is rewritten for each call, so its old translation goes first,
     * as a program flushes the cache after writing code. */
    int16_t call(int selector)
    {
        const uint16_t words[] = { uint16_t(0x7000 | (selector & 0xFF)), slotManagerTrap, 0x4E75 };
        std::copy(std::begin(words), std::end(words), (GUEST<uint16_t> *)code);
        ROMlib_destroy_blocks(ptr_to_longint(code), sizeof words, false);
        EM_A0 = ptr_to_longint(block);
        execute68K(ptr_to_longint(code));
        return EM_D0 & 0xFFFF;
    }

    /* The VPBlock's word at `offset`. */
    static int vpWord(Ptr vp, int offset)
    {
        return (uint8_t)vp[offset] << 8 | (uint8_t)vp[offset + 1];
    }
};
}

/* As Crystal Quest's CODE 1 at 0x712e: a display sResource in the slot of
 * the main screen, then each mode's VPBlock from 0x80 until there is no
 * next mode. */
TEST_F(SlotManager, findsTheScreensModesAsCrystalQuestDoes)
{
    block->spSlot = screenSlot;
    block->spID = 0;
    block->spCategory = catDisplay;
    block->spCType = typeVideo;
    block->spDrvrSW = drSwApple;
    block->spTBMask = 1;  // any DrvrHW
    ASSERT_EQ(noErr, call(sNextTypeSRsrc));
    EXPECT_EQ(screenSRsrc, block->spID);
    EXPECT_EQ(drHwExecutor, block->spDrvrHW);
    Ptr screen = block->spsPointer;

    std::vector<int> depths, componentCounts;
    for(int mode = 0x80;; mode++)
    {
        block->spID = mode;
        block->spsPointer = screen;
        if(call(sFindStruct) != noErr)
            break;
        block->spID = mVidParams;
        ASSERT_EQ(noErr, call(sGetBlock)) << "mode " << mode;
        Ptr vp = ptr_from_longint<Ptr>(block->spResult);
        depths.push_back(vpWord(vp, 0x20));          // vpPixelSize
        componentCounts.push_back(vpWord(vp, 0x22)); // vpCmpCount
        if(vpWord(vp, 0x22) == 1)
            EXPECT_EQ(vpWord(vp, 0x20), vpWord(vp, 0x24)) << "vpCmpSize, mode " << mode;
        DisposePtr(vp);
    }
    EXPECT_EQ((std::vector<int>{ 1, 2, 4, 8, 16, 32 }), depths);
    EXPECT_EQ((std::vector<int>{ 1, 1, 1, 1, 3, 3 }), componentCounts);
}

/* The card numbers its modes as the main screen's gdMode names them, so a
 * program that finds the mode it wants already set does not switch. */
TEST_F(SlotManager, theScreensModeIsTheCardsModeForItsDepth)
{
    GDHandle screen = LM(MainDevice);
    for(int bpp : { 8, 1 })
    {
        ASSERT_EQ(noErr, SetDepth(screen, bpp, 0, 0));
        block->spSlot = screenSlot;
        block->spID = screenSRsrc;
        ASSERT_EQ(noErr, call(sRsrcInfo));
        block->spID = GD_MODE(screen);
        ASSERT_EQ(noErr, call(sFindStruct)) << bpp << " bits";
        block->spID = mVidParams;
        ASSERT_EQ(noErr, call(sGetBlock));
        Ptr vp = ptr_from_longint<Ptr>(block->spResult);
        EXPECT_EQ(bpp, vpWord(vp, 0x20));
        DisposePtr(vp);
    }
}

TEST_F(SlotManager, theDriverNameHasAPeriod)
{
    Str255 name = { 0 };
    block->spSlot = screenSlot;
    block->spID = screenSRsrc;
    block->spResult = ptr_to_longint(name);
    ASSERT_EQ(noErr, call(sReadDrvrName));
    EXPECT_EQ(".Display_Video_Apple_Executor", std::string((char *)name + 1, name[0]));
}

TEST_F(SlotManager, onlyTheScreensSlotHasACard)
{
    block->spSlot = screenSlot;
    EXPECT_EQ(noErr, call(sCkCardStatus));
    block->spSlot = 9;
    EXPECT_EQ(smEmptySlot, call(sCkCardStatus));
    block->spID = 0;
    EXPECT_EQ(smNoMoresRsrcs, call(sNextsRsrc));
}

/* The board, then the screen, then nothing more. */
TEST_F(SlotManager, nextsRsrcWalksTheDirectory)
{
    block->spSlot = screenSlot;
    block->spID = 0;
    ASSERT_EQ(noErr, call(sNextsRsrc));
    EXPECT_EQ(boardSRsrc, block->spID);
    EXPECT_EQ(catBoard, block->spCategory);
    ASSERT_EQ(noErr, call(sNextsRsrc));
    EXPECT_EQ(screenSRsrc, block->spID);
    EXPECT_EQ(catDisplay, block->spCategory);
    EXPECT_EQ(smNoMoresRsrcs, call(sNextsRsrc));
}

TEST_F(SlotManager, readsAnEntrysDataAndAMissingEntryIsABadRefId)
{
    block->spSlot = screenSlot;
    block->spID = screenSRsrc;
    ASSERT_EQ(noErr, call(sRsrcInfo));
    Ptr screen = block->spsPointer;

    block->spID = sRsrcHWDevId;
    ASSERT_EQ(noErr, call(sReadByte));
    EXPECT_EQ(1, block->spResult);
    EXPECT_EQ(1, block->spHWDev);

    block->spsPointer = screen;
    block->spID = minorBaseOS;
    ASSERT_EQ(noErr, call(sReadLong));
    EXPECT_EQ(0, block->spResult);

    block->spsPointer = screen;
    block->spID = sRsrcName;
    ASSERT_EQ(noErr, call(sGetCString));
    Ptr name = ptr_from_longint<Ptr>(block->spResult);
    EXPECT_STREQ("Display_Video_Apple_Executor", name);
    DisposePtr(name);

    block->spsPointer = screen;
    block->spID = 0x7F;
    EXPECT_EQ(smBadRefId, call(sReadByte));
}

/* A pointer outside the card's ROM is refused, not followed. */
TEST_F(SlotManager, aPointerOutsideTheROMIsRefused)
{
    block->spsPointer = code;
    block->spID = sRsrcType;
    EXPECT_EQ(smBadsPtrErr, call(sFindStruct));
}

/* The selectors it does not answer still say the slot is empty. */
TEST_F(SlotManager, otherSelectorsStillAnswerEmptySlot)
{
    EXPECT_EQ(smEmptySlot, call(17));  // sReadPRAMRec
    EXPECT_EQ(0xFFFFFED4u, EM_D0) << "sign-extended";
}
