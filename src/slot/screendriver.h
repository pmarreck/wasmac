/* The main screen's video driver, ".Display_Video_Apple_Executor": in the
 * unit table from start-up, with the screen card's slot in its DCE, as the
 * main GDevice's gdRefNum.  A program finds the screen's card through it
 * (Crystal Quest does) and may set the screen's mode and colors with it.
 * Inside Macintosh: Designing Cards and Drivers, chapter 9. */
#pragma once

#include <base/common.h>

namespace Executor::slot
{
/* Unit 46, below MacTCP's 47 at the top of the 48-entry unit table. */
constexpr int16_t screenDriverRefNum = -47;

/* Opens the driver if it is not open, and returns its refnum. */
int16_t openScreenDriver();

/* Names it among the built-in drivers (InitBuiltinDrivers), so opening it
 * by name, as a program may after SReadDrvrName, finds it open. */
void registerScreenDriver();

/* The Control calls it answers. */
enum : int16_t
{
    cscKillIO = 1,
    cscSetMode = 2,
    cscSetEntries = 3,
    cscSetGamma = 4,
    cscSetGray = 6,
};

/* The Status calls it answers. */
enum : int16_t
{
    cscGetMode = 2,
    cscGetEntries = 3,
    cscGetPages = 4,
    cscGetBaseAddr = 5,
    cscGetGray = 6,
};

/* cscSetMode and cscGetMode's record. */
struct VDPageInfo
{
    GUEST_STRUCT;
    GUEST<int16_t> csMode;
    GUEST<int32_t> csData;
    GUEST<int16_t> csPage;
    GUEST<Ptr> csBaseAddr;
};

/* cscSetEntries and cscGetEntries' record: csCount is one less than the
 * number of entries; csStart -1 takes each entry's value as its index. */
struct VDSetEntryRecord
{
    GUEST_STRUCT;
    GUEST<Ptr> csTable;
    GUEST<int16_t> csStart;
    GUEST<int16_t> csCount;
};
}
