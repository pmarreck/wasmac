/* The Slot Manager (_SlotManager, 0xA06E): the selector in D0, an SpBlock
 * in A0, the result in D0.  It answers from the one card Executor
 * describes, the main screen's (slot/declrom.h). */
#pragma once

#include <base/common.h>

namespace Executor
{
/* The Slot Manager's parameter block (Slots.h). */
struct SpBlock
{
    GUEST_STRUCT;
    GUEST<int32_t> spResult;
    GUEST<Ptr> spsPointer;
    GUEST<int32_t> spSize;
    GUEST<int32_t> spOffsetData;
    GUEST<Ptr> spIOFileName;
    GUEST<Ptr> spsExecPBlk;
    GUEST<int32_t> spParamData;
    GUEST<int32_t> spMisc;
    GUEST<int32_t> spReserved;
    GUEST<int16_t> spIOReserved;
    GUEST<int16_t> spRefNum;
    GUEST<int16_t> spCategory;
    GUEST<int16_t> spCType;
    GUEST<int16_t> spDrvrSW;
    GUEST<int16_t> spDrvrHW;
    GUEST<uint8_t> spTBMask;
    GUEST<uint8_t> spSlot;
    GUEST<uint8_t> spID;
    GUEST<uint8_t> spExtDev;
    GUEST<uint8_t> spHWDev;
    GUEST<uint8_t> spByteLanes;
    GUEST<uint8_t> spFlags;
    GUEST<uint8_t> spKey;
};
static_assert(sizeof(SpBlock) == 56);

namespace slot
{
/* The Slot Manager's selectors that it answers. */
enum : uint16_t
{
    sReadByte = 0,
    sReadWord = 1,
    sReadLong = 2,
    sGetCString = 3,
    sGetBlock = 5,
    sFindStruct = 6,
    sReadStruct = 7,
    sNextsRsrc = 20,
    sNextTypeSRsrc = 21,
    sRsrcInfo = 22,
    sCkCardStatus = 24,
    sReadDrvrName = 25,
    sFindDevBase = 27,
};

/* The Slot Manager's errors. */
enum : int16_t
{
    smEmptySlot = -300,
    smBadRefId = -330,
    smNewPErr = -339,
    smNoMoresRsrcs = -344,
    smBadsPtrErr = -346,
    smRecNotFnd = -351,
};

/* The refnum of the screen's driver, which sNextsRsrc, sNextTypeSRsrc and
 * sRsrcInfo give for the screen's sResource (0 until a driver is set). */
void setScreenDriver(int16_t refNum);

/* Runs one call, as the trap does. */
OSErr dispatch(uint16_t selector, SpBlock *block);
}
}
