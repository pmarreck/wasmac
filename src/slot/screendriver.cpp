/* The main screen's video driver (slot/screendriver.h). */

#include <slot/screendriver.h>
#include <slot/declrom.h>
#include <slot/slotmanager.h>

#include <CQuickDraw.h>
#include <DeviceMgr.h>
#include <FileMgr.h>
#include <MemoryMgr.h>
#include <file/file.h>
#include <mman/mman.h>
#include <quickdraw/cquick.h>
#include <rsys/device.h>
#include <base/traps.impl.h>

#include <cstring>

using namespace Executor;
using namespace Executor::slot;

namespace
{
/* The fields a slot device's DCE has after the DCtlEntry (AuxDCE). */
struct AuxFields
{
    GUEST_STRUCT;
    GUEST<uint8_t> dCtlSlot;
    GUEST<uint8_t> dCtlSlotId;
    GUEST<Ptr> dCtlDevBase;
    GUEST<Ptr> dCtlOwner;
    GUEST<uint8_t> dCtlExtDev;
    GUEST<uint8_t> fillByte;
    GUEST<uint32_t> dCtlNodeID;
};
static_assert(sizeof(DCtlEntry) == 40 && sizeof(AuxFields) == 16);

/* cscSetGray's and cscGetGray's record. */
struct VDGrayRecord
{
    GUEST_STRUCT;
    GUEST<uint8_t> csMode;
    GUEST<uint8_t> filler;
};

bool grayMapping = false;

/* A video driver call's record: csParam holds a pointer to it. */
template<typename T>
T *record(ParmBlkPtr pb)
{
    return ptr_from_longint<T *>(*(GUEST<uint32_t> *)pb->cntrlParam.csParam);
}

GDHandle screen()
{
    return LM(MainDevice);
}

Ptr screenBase()
{
    return PIXMAP_BASEADDR(GD_PMAP(screen()));
}

OSErr setEntries(const VDSetEntryRecord *entries)
{
    if(GD_TYPE(screen()) != clutType)
        return controlErr;
    GUEST<GDHandle> saved = LM(TheGDevice);
    LM(TheGDevice) = screen();
    C_SetEntries(entries->csStart, entries->csCount, (ColorSpec *)(Ptr)entries->csTable);
    LM(TheGDevice) = saved;
    return noErr;
}

OSErr getEntries(VDSetEntryRecord *entries)
{
    if(GD_TYPE(screen()) != clutType)
        return statusErr;
    CTabHandle ctab = PIXMAP_TABLE(GD_PMAP(screen()));
    int size = CTAB_SIZE(ctab) + 1;
    ColorSpec *table = (ColorSpec *)(Ptr)entries->csTable;
    for(int i = 0; i <= entries->csCount; i++)
    {
        int index = entries->csStart < 0 ? int(table[i].value) : entries->csStart + i;
        if(index < 0 || index >= size)
            return statusErr;
        if(entries->csStart >= 0)
            table[i].value = index;
        table[i].rgb = CTAB_TABLE(ctab)[index].rgb;
    }
    return noErr;
}
}

static OSErr C_screenOpen(ParmBlkPtr pb, DCtlPtr dce);
REGISTER_FUNCTION_PTR(screenOpen, D0(A0, A1));
static OSErr C_screenPrime(ParmBlkPtr pb, DCtlPtr dce);
REGISTER_FUNCTION_PTR(screenPrime, D0(A0, A1));
static OSErr C_screenControl(ParmBlkPtr pb, DCtlPtr dce);
REGISTER_FUNCTION_PTR(screenControl, D0(A0, A1));
static OSErr C_screenStatus(ParmBlkPtr pb, DCtlPtr dce);
REGISTER_FUNCTION_PTR(screenStatus, D0(A0, A1));
static OSErr C_screenClose(ParmBlkPtr pb, DCtlPtr dce);
REGISTER_FUNCTION_PTR(screenClose, D0(A0, A1));

static OSErr C_screenOpen(ParmBlkPtr, DCtlPtr dce)
{
    dce->dCtlFlags |= DRIVEROPENBIT;
    return noErr;
}

static OSErr C_screenPrime(ParmBlkPtr, DCtlPtr)
{
    return noErr;
}

static OSErr C_screenControl(ParmBlkPtr pb, DCtlPtr)
{
    switch(pb->cntrlParam.csCode)
    {
        case cscKillIO:
        case cscSetGamma:
            return noErr;
        case cscSetMode:
        {
            VDPageInfo *page = record<VDPageInfo>(pb);
            int bpp = depthForMode(page->csMode);
            if(!bpp || C_SetDepth(screen(), bpp, 0, 0) != noErr)
                return controlErr;
            page->csBaseAddr = screenBase();
            return noErr;
        }
        case cscSetEntries:
            return setEntries(record<VDSetEntryRecord>(pb));
        case cscSetGray:
            grayMapping = record<VDGrayRecord>(pb)->csMode != 0;
            return noErr;
    }
    return controlErr;
}

static OSErr C_screenStatus(ParmBlkPtr pb, DCtlPtr)
{
    switch(pb->cntrlParam.csCode)
    {
        case cscGetMode:
        {
            VDPageInfo *page = record<VDPageInfo>(pb);
            page->csMode = GD_MODE(screen());
            page->csPage = 0;
            page->csBaseAddr = screenBase();
            return noErr;
        }
        case cscGetEntries:
            return getEntries(record<VDSetEntryRecord>(pb));
        case cscGetPages:
            record<VDPageInfo>(pb)->csPage = 1;
            return noErr;
        case cscGetBaseAddr:
        {
            VDPageInfo *page = record<VDPageInfo>(pb);
            if(page->csPage != 0)
                return statusErr;
            page->csBaseAddr = screenBase();
            return noErr;
        }
        case cscGetGray:
            record<VDGrayRecord>(pb)->csMode = grayMapping;
            return noErr;
    }
    return statusErr;
}

static OSErr C_screenClose(ParmBlkPtr, DCtlPtr)
{
    /* The screen's driver has nothing to release: its DCE stays in the
     * unit table, as the main GDevice's refnum. */
    return noErr;
}

void slot::registerScreenDriver()
{
    RegisterDriver({ &screenOpen, &screenPrime, &screenControl, &screenStatus,
                     &screenClose, (StringPtr) "\035.Display_Video_Apple_Executor",
                     screenDriverRefNum });
}

int16_t slot::openScreenDriver()
{
    int unit = -screenDriverRefNum - 1;
    if(!LM(UTableBase)[unit])
    {
        TheZoneGuard guard(LM(SysZone));
        DCtlHandle h = (DCtlHandle)NewHandleClear(sizeof(DCtlEntry) + sizeof(AuxFields));
        umacdriverptr driver = (umacdriverptr)NewPtrClear(sizeof(umacdriver));
        driver->udrvrOpen = &screenOpen;
        driver->udrvrPrime = &screenPrime;
        driver->udrvrCtl = &screenControl;
        driver->udrvrStatus = &screenStatus;
        driver->udrvrClose = &screenClose;
        str255assign(driver->udrvrName, (StringPtr) "\035.Display_Video_Apple_Executor");
        (*h)->dCtlDriver = driver;
        (*h)->dCtlRefNum = screenDriverRefNum;
        AuxFields *aux = (AuxFields *)((char *)*h + sizeof(DCtlEntry));
        aux->dCtlSlot = screenSlot;
        aux->dCtlSlotId = screenSRsrc;
        aux->dCtlDevBase = screenBase();
        LM(UTableBase)[unit] = h;

        ParamBlockRec pb = {};
        pb.cntrlParam.ioCRefNum = screenDriverRefNum;
        ROMlib_dispatch(&pb, false, Open, 0);
    }
    setScreenDriver(screenDriverRefNum);
    return screenDriverRefNum;
}
