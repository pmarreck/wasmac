/* The declaration ROM of the one card Executor describes: the main
 * screen's video card, in slot 0, where a Quadra 610 has its built-in
 * video.  The Slot Manager (slot/slotmanager.cpp) reads it as it would a
 * card's ROM.  It uses all four byte lanes, so an offset in it counts bytes.
 * Inside Macintosh: Designing Cards and Drivers, chapter 8. */
#pragma once

#include <cstddef>
#include <cstdint>
#include <vector>

namespace Executor::slot
{
constexpr int screenSlot = 0;

/* The sResources in the directory. */
constexpr uint8_t boardSRsrc = 0x01;
constexpr uint8_t screenSRsrc = 0x80;

/* Entry IDs in an sResource. */
constexpr uint8_t sRsrcType = 1;
constexpr uint8_t sRsrcName = 2;
constexpr uint8_t sRsrcHWDevId = 8;
constexpr uint8_t minorBaseOS = 10;
constexpr uint8_t boardId = 32;
constexpr uint8_t endOfList = 0xFF;

/* Entry IDs in a video mode's list. */
constexpr uint8_t mVidParams = 1;
constexpr uint8_t mPageCnt = 3;
constexpr uint8_t mDevType = 4;

/* An sResource's type: category, cType, DrvrSW and DrvrHW. */
constexpr uint16_t catBoard = 1;
constexpr uint16_t catDisplay = 3;
constexpr uint16_t typeVideo = 1;
constexpr uint16_t drSwApple = 1;
/* The screen's DrvrHW, Executor's own: no real card has it. */
constexpr uint16_t drHwExecutor = 0x4578;

/* A mode of the screen: its ID and its depth. */
struct VideoMode
{
    uint8_t id;
    int bpp;
};

/* The modes for these depths, numbered from 0x80 upward, as a card
 * numbers the modes it has. */
std::vector<VideoMode> numberModes(const std::vector<int> &depths);

/* The ROM's bytes for a screen of this size with these modes. */
std::vector<uint8_t> buildDeclarationROM(int width, int height,
                                         const std::vector<VideoMode> &modes);

/* (Re)builds the ROM in guest memory for the main screen as it is now:
 * its size and the depths it accepts.  The main device calls this each
 * time it is set up, so the ROM stays where it is once made. */
void describeScreen();

/* The ROM in guest memory and its length, or nullptr before the screen is
 * described. */
const uint8_t *declarationROM();
size_t declarationROMSize();

/* The mode the screen's card gives this depth, or 0 when it has none. */
uint8_t modeForDepth(int bpp);

/* The depth of one of the card's modes, or 0 for a mode it does not have. */
int depthForMode(uint8_t mode);
}
