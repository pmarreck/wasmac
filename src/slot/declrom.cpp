/* The screen card's declaration ROM (slot/declrom.h). */

#include <slot/declrom.h>

#include <base/common.h>
#include <MemoryMgr.h>
#include <mman/mman.h>
#include <vdriver/vdriver.h>

#include <algorithm>
#include <cstring>

using namespace Executor;

namespace
{
/* gdType values a mode's mDevType gives. */
constexpr uint16_t devClut = 0;
constexpr uint16_t devDirect = 2;
/* vpPixelType of a direct mode. */
constexpr uint16_t rgbDirect = 16;
/* 72 dots per inch, as a Fixed. */
constexpr uint32_t dpi72 = 72 << 16;
constexpr uint16_t executorBoardId = 0x4578;

/* Lays out sResource lists and the data they point to.  An entry that
 * points to data is written first and resolved when its data is placed:
 * its low 24 bits become the signed distance from the entry to the data. */
class RomWriter
{
public:
    size_t here() const { return bytes_.size(); }

    void byte(uint8_t b) { bytes_.push_back(b); }
    void word(uint16_t w)
    {
        byte(w >> 8);
        byte(w);
    }
    void longword(uint32_t l)
    {
        word(l >> 16);
        word(l);
    }
    void cString(const char *s)
    {
        do
            byte(*s);
        while(*s++);
        if(here() & 1)
            byte(0);
    }

    /* An entry whose low 24 bits are its data, a byte or a word. */
    void dataEntry(uint8_t id, uint32_t value) { longword(uint32_t(id) << 24 | (value & 0xFFFFFF)); }
    /* An entry that points to data placed later; resolve() places it. */
    size_t offsetEntry(uint8_t id)
    {
        size_t at = here();
        longword(uint32_t(id) << 24);
        return at;
    }
    void endList() { longword(uint32_t(slot::endOfList) << 24); }

    /* Points the entry at `entry` to what is written next. */
    void resolve(size_t entry)
    {
        uint32_t offset = uint32_t(here() - entry);
        bytes_[entry + 1] = offset >> 16;
        bytes_[entry + 2] = offset >> 8;
        bytes_[entry + 3] = offset;
    }

    std::vector<uint8_t> take() { return std::move(bytes_); }

private:
    std::vector<uint8_t> bytes_;
};

/* A mode's VPBlock, as an sBlock: its length (with the length itself),
 * then the block. */
void videoParameters(RomWriter &w, int width, int height, int bpp)
{
    bool direct = bpp > 8;
    w.longword(4 + 42);
    w.longword(0);                                /* vpBaseOffset */
    w.word(((width * bpp + 31) / 32) * 4);        /* vpRowBytes */
    w.word(0);                                    /* vpBounds */
    w.word(0);
    w.word(height);
    w.word(width);
    w.word(0);                                    /* vpVersion */
    w.word(0);                                    /* vpPackType */
    w.longword(0);                                /* vpPackSize */
    w.longword(dpi72);                            /* vpHRes */
    w.longword(dpi72);                            /* vpVRes */
    w.word(direct ? rgbDirect : 0);               /* vpPixelType */
    w.word(bpp);                                  /* vpPixelSize */
    w.word(direct ? 3 : 1);                       /* vpCmpCount */
    w.word(direct ? (bpp == 16 ? 5 : 8) : bpp);   /* vpCmpSize */
    w.longword(0);                                /* vpPlaneBytes */
}

Ptr theROM = nullptr;
size_t theROMSize = 0;
std::vector<slot::VideoMode> theModes;
}

std::vector<slot::VideoMode> slot::numberModes(const std::vector<int> &depths)
{
    std::vector<VideoMode> modes;
    uint8_t id = 0x80;
    for(int bpp : depths)
        modes.push_back({ id++, bpp });
    return modes;
}

std::vector<uint8_t> slot::buildDeclarationROM(int width, int height,
                                               const std::vector<VideoMode> &modes)
{
    RomWriter w;

    /* The sResource directory. */
    size_t boardEntry = w.offsetEntry(boardSRsrc);
    size_t screenEntry = w.offsetEntry(screenSRsrc);
    w.endList();

    /* The board sResource. */
    w.resolve(boardEntry);
    size_t boardType = w.offsetEntry(sRsrcType);
    size_t boardName = w.offsetEntry(sRsrcName);
    w.dataEntry(boardId, executorBoardId);
    w.endList();

    /* The screen's sResource, with a list for each mode. */
    w.resolve(screenEntry);
    size_t screenType = w.offsetEntry(sRsrcType);
    size_t screenName = w.offsetEntry(sRsrcName);
    w.dataEntry(sRsrcHWDevId, 1);
    size_t base = w.offsetEntry(minorBaseOS);
    std::vector<size_t> modeEntries;
    for(const VideoMode &mode : modes)
        modeEntries.push_back(w.offsetEntry(mode.id));
    w.endList();

    w.resolve(boardType);
    w.word(catBoard);
    w.word(0);
    w.word(0);
    w.word(0);
    w.resolve(boardName);
    w.cString("Executor");

    w.resolve(screenType);
    w.word(catDisplay);
    w.word(typeVideo);
    w.word(drSwApple);
    w.word(drHwExecutor);
    w.resolve(screenName);
    w.cString("Display_Video_Apple_Executor");
    /* The screen starts at the card's base address. */
    w.resolve(base);
    w.longword(0);

    for(size_t i = 0; i < modes.size(); i++)
    {
        w.resolve(modeEntries[i]);
        size_t params = w.offsetEntry(mVidParams);
        w.dataEntry(mPageCnt, 1);
        w.dataEntry(mDevType, modes[i].bpp > 8 ? devDirect : devClut);
        w.endList();
        w.resolve(params);
        videoParameters(w, width, height, modes[i].bpp);
    }
    return w.take();
}

void slot::describeScreen()
{
    std::vector<int> depths;
    for(int bpp : { 1, 2, 4, 8, 16, 32 })
        if(vdriver->isAcceptableMode(0, 0, bpp, vdriver->isGrayscale()))
            depths.push_back(bpp);
    theModes = numberModes(depths);
    std::vector<uint8_t> rom = buildDeclarationROM(vdriver->width(), vdriver->height(), theModes);

    /* The same depths give a ROM of the same length, so a program's
     * pointers into it stay good when the screen changes size. */
    if(theROM && theROMSize != rom.size())
    {
        DisposePtr(theROM);
        theROM = nullptr;
    }
    if(!theROM)
    {
        TheZoneGuard guard(LM(SysZone));
        theROM = NewPtrClear(rom.size());
        theROMSize = theROM ? rom.size() : 0;
    }
    if(theROM)
        std::memcpy(theROM, rom.data(), rom.size());
}

const uint8_t *slot::declarationROM()
{
    return (const uint8_t *)theROM;
}

size_t slot::declarationROMSize()
{
    return theROMSize;
}

uint8_t slot::modeForDepth(int bpp)
{
    auto mode = std::find_if(theModes.begin(), theModes.end(),
                             [bpp](const VideoMode &m) { return m.bpp == bpp; });
    return mode == theModes.end() ? 0 : mode->id;
}

int slot::depthForMode(uint8_t id)
{
    auto mode = std::find_if(theModes.begin(), theModes.end(),
                             [id](const VideoMode &m) { return m.id == id; });
    return mode == theModes.end() ? 0 : mode->bpp;
}
