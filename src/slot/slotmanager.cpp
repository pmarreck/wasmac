/* The Slot Manager (slot/slotmanager.h), over the screen card's declaration
 * ROM (slot/declrom.h): Inside Macintosh: Designing Cards and Drivers,
 * chapter 8.  An sResource list is a run of 4-byte entries ending with ID
 * 0xFF; an entry's low 24 bits are its data (a byte or a word) or the
 * signed distance from the entry to its data.  Selectors it does not
 * answer keep answering smEmptySlot, as before it had a card. */

#include <slot/slotmanager.h>
#include <slot/declrom.h>

#include <DeviceMgr.h>
#include <MemoryMgr.h>
#include <QuickDraw.h>
#include <base/cpu.h>
#include <quickdraw/cquick.h>

#include <cstring>

using namespace Executor;
using namespace Executor::slot;

namespace
{
int16_t screenDriver = 0;

bool inROM(const uint8_t *p, size_t length = 4)
{
    const uint8_t *rom = declarationROM();
    return rom && p >= rom && p + length <= rom + declarationROMSize();
}

uint32_t field(const uint8_t *entry)
{
    return uint32_t(entry[1]) << 16 | uint32_t(entry[2]) << 8 | entry[3];
}

const uint8_t *target(const uint8_t *entry)
{
    int32_t offset = int32_t(field(entry) << 8) >> 8;
    return entry + offset;
}

uint32_t readLong(const uint8_t *p)
{
    return uint32_t(p[0]) << 24 | uint32_t(p[1]) << 16 | uint32_t(p[2]) << 8 | p[3];
}

uint16_t readWord(const uint8_t *p)
{
    return uint16_t(p[0] << 8 | p[1]);
}

/* The entry with this ID in the list at `list`, or nullptr. */
const uint8_t *findEntry(const uint8_t *list, uint8_t id)
{
    for(const uint8_t *entry = list; inROM(entry); entry += 4)
    {
        if(entry[0] == endOfList)
            return nullptr;
        if(entry[0] == id)
            return entry;
    }
    return nullptr;
}

/* The sResource with this ID in this slot, or nullptr. */
const uint8_t *findSRsrc(int slotNumber, uint8_t id)
{
    if(slotNumber != screenSlot || !declarationROM())
        return nullptr;
    const uint8_t *entry = findEntry(declarationROM(), id);
    return entry ? target(entry) : nullptr;
}

/* Fills in what sNextsRsrc and sRsrcInfo give about an sResource. */
void describe(SpBlock *block, uint8_t id, const uint8_t *sRsrc)
{
    block->spID = id;
    block->spExtDev = 0;
    block->spsPointer = (Ptr)sRsrc;
    block->spRefNum = id == screenSRsrc ? screenDriver : 0;
    block->spIOReserved = 0;
    if(const uint8_t *type = findEntry(sRsrc, sRsrcType))
    {
        const uint8_t *t = target(type);
        block->spCategory = readWord(t);
        block->spCType = readWord(t + 2);
        block->spDrvrSW = readWord(t + 4);
        block->spDrvrHW = readWord(t + 6);
    }
    const uint8_t *hwDev = findEntry(sRsrc, sRsrcHWDevId);
    block->spHWDev = hwDev ? uint8_t(field(hwDev)) : 0;
}

/* spTBMask: bit 3 ignores the category, 2 the cType, 1 DrvrSW, 0 DrvrHW. */
bool typeMatches(const SpBlock *block, const uint8_t *sRsrc)
{
    const uint8_t *type = findEntry(sRsrc, sRsrcType);
    if(!type)
        return false;
    const uint8_t *t = target(type);
    uint8_t mask = block->spTBMask;
    int16_t wanted[] = { block->spDrvrHW, block->spDrvrSW, block->spCType, block->spCategory };
    for(int bit = 0; bit < 4; bit++)
        if(!(mask & (1 << bit)) && readWord(t + 6 - 2 * bit) != uint16_t(wanted[bit]))
            return false;
    return true;
}

/* sNextsRsrc and sNextTypeSRsrc: the first sResource after spSlot and spID
 * (of the type asked for, with `typed`). */
OSErr nextSRsrc(SpBlock *block, bool typed)
{
    const uint8_t *rom = declarationROM();
    if(!rom || block->spSlot > screenSlot)
        return smNoMoresRsrcs;
    for(const uint8_t *entry = rom; inROM(entry) && entry[0] != endOfList; entry += 4)
    {
        if(entry[0] <= block->spID && block->spSlot == screenSlot)
            continue;
        const uint8_t *sRsrc = target(entry);
        if(typed && !typeMatches(block, sRsrc))
            continue;
        block->spSlot = screenSlot;
        describe(block, entry[0], sRsrc);
        return noErr;
    }
    return smNoMoresRsrcs;
}

/* The entry spID in the list at spsPointer, for the selectors that read
 * one. */
OSErr entryAt(const SpBlock *block, const uint8_t **entry)
{
    const uint8_t *list = (const uint8_t *)(Ptr)block->spsPointer;
    if(!inROM(list))
        return smBadsPtrErr;
    *entry = findEntry(list, block->spID);
    return *entry ? noErr : smBadRefId;
}

/* A copy of `length` bytes in a new block of the current heap. */
OSErr copyOut(SpBlock *block, const uint8_t *from, size_t length)
{
    if(!inROM(from, length))
        return smBadsPtrErr;
    Ptr copy = NewPtr(length);
    if(!copy)
        return smNewPErr;
    std::memcpy(copy, from, length);
    block->spResult = ptr_to_longint(copy);
    return noErr;
}
}

void slot::setScreenDriver(int16_t refNum)
{
    screenDriver = refNum;
}

OSErr slot::dispatch(uint16_t selector, SpBlock *block)
{
    const uint8_t *entry = nullptr;
    OSErr err;
    switch(selector)
    {
        case sReadByte:
        case sReadWord:
        case sReadLong:
        case sGetCString:
        case sGetBlock:
        case sFindStruct:
        case sReadStruct:
            if((err = entryAt(block, &entry)) != noErr)
                return err;
            break;
    }

    switch(selector)
    {
        case sReadByte:
            block->spResult = field(entry) & 0xFF;
            return noErr;
        case sReadWord:
            block->spResult = field(entry) & 0xFFFF;
            return noErr;
        case sReadLong:
            if(!inROM(target(entry)))
                return smBadsPtrErr;
            block->spResult = readLong(target(entry));
            return noErr;
        case sGetCString:
        {
            const uint8_t *s = target(entry);
            size_t length = 0;
            while(inROM(s + length, 1) && s[length])
                length++;
            return copyOut(block, s, length + 1);
        }
        case sGetBlock:
        {
            /* An sBlock's length counts the length itself, which the copy
             * leaves out. */
            const uint8_t *b = target(entry);
            if(!inROM(b) || readLong(b) < 4)
                return smBadsPtrErr;
            return copyOut(block, b + 4, readLong(b) - 4);
        }
        case sFindStruct:
            block->spsPointer = (Ptr)target(entry);
            return noErr;
        case sReadStruct:
            if(!inROM(target(entry), block->spSize))
                return smBadsPtrErr;
            std::memcpy(ptr_from_longint<void *>(block->spResult), target(entry), block->spSize);
            return noErr;

        case sNextsRsrc:
            return nextSRsrc(block, false);
        case sNextTypeSRsrc:
            return nextSRsrc(block, true);
        case sRsrcInfo:
        {
            const uint8_t *sRsrc = findSRsrc(block->spSlot, block->spID);
            if(!sRsrc)
                return smRecNotFnd;
            describe(block, block->spID, sRsrc);
            return noErr;
        }
        case sCkCardStatus:
            return block->spSlot == screenSlot && declarationROM() ? noErr : smEmptySlot;
        case sReadDrvrName:
        {
            /* The sResource's name with a period before it, as a Pascal
             * string in the caller's buffer. */
            const uint8_t *sRsrc = findSRsrc(block->spSlot, block->spID);
            const uint8_t *name = sRsrc ? findEntry(sRsrc, sRsrcName) : nullptr;
            if(!name)
                return smRecNotFnd;
            const char *s = (const char *)target(name);
            size_t length = std::min<size_t>(std::strlen(s), 254);
            uint8_t *out = ptr_from_longint<uint8_t *>(block->spResult);
            out[0] = length + 1;
            out[1] = '.';
            std::memcpy(out + 2, s, length);
            return noErr;
        }
        case sFindDevBase:
            if(!findSRsrc(block->spSlot, block->spID))
                return smRecNotFnd;
            block->spResult = ptr_to_longint((Ptr)PIXMAP_BASEADDR(GD_PMAP(LM(MainDevice))));
            return noErr;
    }
    return smEmptySlot;
}

RAW_68K_IMPLEMENTATION(SlotManager)
{
    /* Sign-extended into D0, as the smEmptySlot it answered before was. */
    EM_D0 = int32_t(slot::dispatch(EM_D0 & 0xFFFF, ptr_from_longint<SpBlock *>(EM_A0)));
    return POPADDR();
}
