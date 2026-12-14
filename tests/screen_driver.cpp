/* The main screen's video driver (slot/screendriver.cpp), with the Slot
 * Manager it is found through.  Native only: it changes the screen's
 * depth. */

#include "gtest/gtest.h"

#include <CQuickDraw.h>
#include <DeviceMgr.h>
#include <FileMgr.h>
#include <MemoryMgr.h>
#include <quickdraw/cquick.h>
#include <slot/declrom.h>
#include <slot/screendriver.h>
#include <slot/slotmanager.h>

#include <vector>

using namespace Executor;
using namespace Executor::slot;

namespace
{
GDHandle screen()
{
    return LM(MainDevice);
}

/* The DCE of the main screen's driver, as a program reaches it:
 * UTableBase[~gdRefNum]. */
uint8_t *screenDCE()
{
    int unit = ~int(GD_REF_NUM(screen()));
    return (uint8_t *)(Ptr)*LM(UTableBase)[unit];
}

OSErr control(int16_t code, void *record)
{
    ParamBlockRec pb = {};
    pb.cntrlParam.ioCRefNum = GD_REF_NUM(screen());
    pb.cntrlParam.csCode = code;
    *(GUEST<uint32_t> *)pb.cntrlParam.csParam = ptr_to_longint(record);
    return PBControlSync(&pb);
}

OSErr status(int16_t code, void *record)
{
    ParamBlockRec pb = {};
    pb.cntrlParam.ioCRefNum = GD_REF_NUM(screen());
    pb.cntrlParam.csCode = code;
    *(GUEST<uint32_t> *)pb.cntrlParam.csParam = ptr_to_longint(record);
    return PBStatusSync(&pb);
}

/* An 8-bit screen for one test, and the 1-bit one back after it. */
struct EightBitScreen
{
    EightBitScreen() { EXPECT_EQ(noErr, SetDepth(screen(), 8, 0, 0)); }
    ~EightBitScreen() { SetDepth(screen(), 1, 0, 0); }
};
}

TEST(ScreenDriver, theScreenHasADriverInItsCardsSlot)
{
    EXPECT_EQ(screenDriverRefNum, GD_REF_NUM(screen()));
    uint8_t *dce = screenDCE();
    EXPECT_EQ(screenSlot, dce[0x28]) << "dCtlSlot";
    EXPECT_EQ(screenSRsrc, dce[0x29]) << "dCtlSlotId";

    SpBlock block = {};
    block.spSlot = screenSlot;
    block.spID = screenSRsrc;
    ASSERT_EQ(noErr, dispatch(sRsrcInfo, &block));
    EXPECT_EQ(screenDriverRefNum, block.spRefNum);

    GUEST<INTEGER> refNum;
    EXPECT_EQ(noErr, OpenDriver((ConstStringPtr) "\035.Display_Video_Apple_Executor", &refNum));
    EXPECT_EQ(screenDriverRefNum, refNum) << "opening it by name finds it open";
}

/* Crystal Quest's whole path: the slot from the screen's DCE, the card's
 * modes from the Slot Manager, and the mode it wants for 8 bits compared
 * with gdMode.  On an 8-bit screen they match, so it does not switch. */
TEST(ScreenDriver, crystalQuestFindsTheModeItWantsAlreadySet)
{
    EightBitScreen eightBits;

    SpBlock block = {};
    block.spSlot = screenDCE()[0x28];
    block.spCategory = catDisplay;
    block.spCType = typeVideo;
    block.spDrvrSW = drSwApple;
    block.spTBMask = 1;
    ASSERT_EQ(noErr, dispatch(sNextTypeSRsrc, &block));
    Ptr card = block.spsPointer;

    int eightBitMode = 0;
    for(int mode = 0x80;; mode++)
    {
        block.spID = mode;
        block.spsPointer = card;
        if(dispatch(sFindStruct, &block) != noErr)
            break;
        block.spID = mVidParams;
        ASSERT_EQ(noErr, dispatch(sGetBlock, &block));
        Ptr vp = ptr_from_longint<Ptr>(block.spResult);
        if((uint8_t)vp[0x21] == 8 && (uint8_t)vp[0x23] == 1)
            eightBitMode = mode;
        DisposePtr(vp);
    }
    ASSERT_NE(0, eightBitMode);
    EXPECT_EQ(eightBitMode, GD_MODE(screen()) & 0xFFFF);
}

TEST(ScreenDriver, getModeAnswersTheScreensMode)
{
    EightBitScreen eightBits;
    VDPageInfo page = {};
    ASSERT_EQ(noErr, status(cscGetMode, &page));
    EXPECT_EQ(GD_MODE(screen()), page.csMode);
    EXPECT_EQ(0, page.csPage);
    EXPECT_EQ(PIXMAP_BASEADDR(GD_PMAP(screen())), page.csBaseAddr);
}

TEST(ScreenDriver, setModeChangesTheScreensDepth)
{
    VDPageInfo page = {};
    page.csMode = modeForDepth(8);
    ASSERT_EQ(noErr, control(cscSetMode, &page));
    EXPECT_EQ(8, PIXMAP_PIXEL_SIZE(GD_PMAP(screen())));
    EXPECT_EQ(modeForDepth(8), GD_MODE(screen()));

    page.csMode = modeForDepth(1);
    ASSERT_EQ(noErr, control(cscSetMode, &page));
    EXPECT_EQ(1, PIXMAP_PIXEL_SIZE(GD_PMAP(screen())));

    page.csMode = 0x9F;
    EXPECT_EQ(controlErr, control(cscSetMode, &page)) << "a mode the card does not have";
}

TEST(ScreenDriver, setEntriesChangesTheScreensColors)
{
    EightBitScreen eightBits;
    ColorSpec red = { 0, { 0xFFFF, 0, 0 } };
    VDSetEntryRecord entries = {};
    entries.csTable = (Ptr)&red;
    entries.csStart = 5;
    entries.csCount = 0;
    ASSERT_EQ(noErr, control(cscSetEntries, &entries));
    RGBColor shown = CTAB_TABLE(PIXMAP_TABLE(GD_PMAP(screen())))[5].rgb;
    EXPECT_EQ(0xFFFF, shown.red);
    EXPECT_EQ(0, shown.green);

    ColorSpec read = {};
    entries.csTable = (Ptr)&read;
    ASSERT_EQ(noErr, status(cscGetEntries, &entries));
    EXPECT_EQ(5, read.value);
    EXPECT_EQ(0xFFFF, read.rgb.red);
}

TEST(ScreenDriver, otherCallsAreRefused)
{
    VDPageInfo page = {};
    EXPECT_EQ(controlErr, control(99, &page));
    EXPECT_EQ(statusErr, status(99, &page));
}
