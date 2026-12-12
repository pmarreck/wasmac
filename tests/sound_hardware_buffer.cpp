/* The Macintosh Plus sound buffer at SoundBase (sound/hardwarebuffer.cpp),
 * which Crystal Quest fills from a VBL task: each tick plays what is there. */

#include "gtest/gtest.h"
#include "recording_sound.h"

#include <base/mactype.h>
#include <SoundDvr.h>
#include <prefs/prefs.h>
#include <sound/hardwarebuffer.h>
#include <sound/soundopts.h>
#include <time/vbl.h>

using namespace Executor;

namespace
{
class HardwareSoundBuffer : public testing::Test
{
protected:
    RecordingSound driver;
    SoundDriver *savedDriver;
    sound_t savedMode;

    HardwareSoundBuffer()
    {
        savedDriver = sound_driver;
        savedMode = ROMlib_PretendSound;
        sound_driver = &driver;
        ROMlib_PretendSound = soundon;
        hardware_buffer_reset();
    }
    ~HardwareSoundBuffer()
    {
        fill(RecordingSound::silence, RecordingSound::silence);
        hardware_buffer_reset();
        sound_driver = savedDriver;
        ROMlib_PretendSound = savedMode;
    }

    /* Samples 0 to 184 at one level and 185 to 369 at another, in the even
     * bytes, as the machine reads them. */
    void fill(uint8_t first, uint8_t second)
    {
        uint8_t *base = (uint8_t *)(Ptr)LM(SoundBase);
        for(int i = 0; i < 370; i++)
            base[2 * i] = i < 185 ? first : second;
    }
};
}

TEST_F(HardwareSoundBuffer, eachTickPlaysTheFrameInTheBuffer)
{
    fill(0x30, 0xD0);
    ROMlib_tick_tasks(1);
    EXPECT_EQ(1, driver.goCalls) << "a frame starts the mixer";

    sound_callback(0, nullptr);

    /* From the read pointer at the VBL tasks (sample 26) around to it. */
    size_t a = driver.run(0, 0x30);
    size_t b = driver.run(a, 0xD0);
    size_t c = driver.run(a + b, 0x30);
    EXPECT_NEAR(185 - 26, a, 1);
    EXPECT_NEAR(185, b, 1);
    EXPECT_NEAR(26, c, 2);
}

TEST_F(HardwareSoundBuffer, framesPlayOneAfterAnother)
{
    fill(0x30, 0x30);
    ROMlib_tick_tasks(1);
    fill(0xD0, 0xD0);
    ROMlib_tick_tasks(1);

    sound_callback(0, nullptr);
    sound_callback(0, nullptr);

    EXPECT_NEAR(370, driver.run(0, 0x30), 2);
    EXPECT_NEAR(370, driver.run(driver.run(0, 0x30), 0xD0), 2);
}

TEST_F(HardwareSoundBuffer, aSilentBufferPlaysNothing)
{
    ROMlib_tick_tasks(1);
    EXPECT_EQ(0, driver.goCalls);
    EXPECT_FALSE(hardware_buffer_mix(driver.HungerStart()));
}
