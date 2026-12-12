/* A channel's instrument (sound/voice.cpp): soundCmd, freqCmd, rateCmd and
 * quietCmd, through SndDoImmediate and the mixer, as A-10 Attack! plays its
 * engines. */

#include "gtest/gtest.h"
#include "recording_sound.h"

#include <base/mactype.h>
#include <MemoryMgr.h>
#include <SoundMgr.h>
#include <prefs/prefs.h>
#include <sound/soundopts.h>

#include <algorithm>
#include <vector>

using namespace Executor;

namespace
{
class Instrument : public testing::Test
{
protected:
    RecordingSound driver;
    SoundDriver *savedDriver;
    sound_t savedMode;
    GUEST<SndChannelPtr> chan = nullptr;
    SoundHeader *sound;

    Instrument()
    {
        savedDriver = sound_driver;
        savedMode = ROMlib_PretendSound;
        sound_driver = &driver;
        ROMlib_PretendSound = soundon;
        EXPECT_EQ(noErr, SndNewChannel(&chan, sampledSynth, 0, nullptr));

        /* 100 samples at 22254.54 Hz, recorded at middle C: 50 at one
         * level, then a loop of 50 at another. */
        sound = (SoundHeader *)NewPtrClear(sizeof(SoundHeader) + 100);
        sound->samplePtr = nullptr;
        sound->length = 100;
        sound->sampleRate = 0x56EE8BA3;
        sound->loopStart = 50;
        sound->loopEnd = 100;
        sound->encode = stdSH;
        sound->baseFrequency = 60;
        uint8_t *data = (uint8_t *)sound->sampleArea;
        std::fill_n(data, 50, 0x30);
        std::fill_n(data + 50, 50, 0xD0);
    }
    ~Instrument()
    {
        SndDisposeChannel(chan, true);
        DisposePtr((Ptr)sound);
        sound_driver = savedDriver;
        ROMlib_PretendSound = savedMode;
    }

    void command(int16_t cmd, int32_t param2)
    {
        SndCommand c;
        c.cmd = cmd;
        c.param1 = 0;
        c.param2 = param2;
        EXPECT_EQ(noErr, SndDoImmediate(chan, &c));
    }

    void mix(int buffers)
    {
        for(int i = 0; i < buffers; i++)
            sound_callback(0, nullptr);
    }
};
}

TEST_F(Instrument, aNoteAtItsBasePlaysAtItsRateAndLoops)
{
    command(soundCmd, ptr_to_longint(sound));
    command(freqCmd, 60);
    mix(2);

    EXPECT_NEAR(50, driver.run(0, 0x30), 1) << "the start, once";
    EXPECT_NEAR(2 * RecordingSound::hunger - 50, driver.run(driver.run(0, 0x30), 0xD0), 1)
        << "then the loop, until the end of what was mixed";
}

TEST_F(Instrument, anOctaveUpPlaysTwiceAsFast)
{
    command(soundCmd, ptr_to_longint(sound));
    command(freqCmd, 72);
    mix(1);

    EXPECT_NEAR(25, driver.run(0, 0x30), 1);
}

TEST_F(Instrument, rateCmdSetsTheRate)
{
    command(soundCmd, ptr_to_longint(sound));
    command(freqCmd, 60);
    command(rateCmd, 0x8000);  // half of 22254.54 Hz
    mix(1);

    EXPECT_NEAR(100, driver.run(0, 0x30), 2);
}

TEST_F(Instrument, quietCmdStopsIt)
{
    command(soundCmd, ptr_to_longint(sound));
    command(freqCmd, 60);
    mix(1);
    command(quietCmd, 0);
    size_t before = driver.played.size();
    mix(1);

    EXPECT_EQ(RecordingSound::hunger, driver.run(before, RecordingSound::silence));
}

TEST_F(Instrument, aSoundWithoutALoopPlaysOnce)
{
    sound->loopStart = 0;
    sound->loopEnd = 0;
    command(soundCmd, ptr_to_longint(sound));
    command(freqCmd, 60);
    mix(1);

    size_t a = driver.run(0, 0x30);
    size_t b = driver.run(a, 0xD0);
    EXPECT_NEAR(50, a, 1);
    EXPECT_NEAR(50, b, 2);
    EXPECT_EQ(RecordingSound::hunger - a - b, driver.run(a + b, RecordingSound::silence));
}

/* A rate change while the sound plays goes on from where it is, as A-10
 * Attack!'s engines spool up. */
TEST_F(Instrument, rateCmdKeepsItsPlaceWhilePlaying)
{
    SoundHeader *longer = (SoundHeader *)NewPtrClear(sizeof(SoundHeader) + 1000);
    longer->length = 1000;
    longer->sampleRate = 0x56EE8BA3;
    longer->encode = stdSH;
    longer->baseFrequency = 60;
    uint8_t *data = (uint8_t *)longer->sampleArea;
    std::fill_n(data, 500, 0x30);
    std::fill_n(data + 500, 500, 0xD0);

    command(soundCmd, ptr_to_longint(longer));
    command(freqCmd, 60);
    mix(1);  // 512 of the 1000 samples
    command(rateCmd, 0x8000);
    mix(3);

    size_t a = driver.run(0, 0x30);
    EXPECT_NEAR(500, a, 1);
    EXPECT_NEAR(12 + 2 * 488, driver.run(a, 0xD0), 3)
        << "the rest of the sound, at half the rate, without starting over";

    command(quietCmd, 0);
    DisposePtr((Ptr)longer);
}

/* freqCmd's high byte is an amplitude: the note is in the low bytes. */
TEST_F(Instrument, freqCmdIgnoresTheAmplitudeByte)
{
    command(soundCmd, ptr_to_longint(sound));
    command(freqCmd, int32_t(0x7F000000 | 72));
    mix(1);

    EXPECT_NEAR(25, driver.run(0, 0x30), 1);
}

/* A buffer queued after the voice stops plays from its first sample: the
 * voice keeps the channel's start time in step with its time, as an idle
 * channel does. */
TEST_F(Instrument, aBufferAfterTheVoicePlaysFromItsStart)
{
    command(soundCmd, ptr_to_longint(sound));
    command(freqCmd, 60);
    mix(1);
    command(quietCmd, 0);

    SoundHeader *buffer = (SoundHeader *)NewPtrClear(sizeof(SoundHeader) + 100);
    buffer->length = 100;
    buffer->sampleRate = 0x56EE8BA3;
    buffer->encode = stdSH;
    std::fill_n((uint8_t *)buffer->sampleArea, 100, 0x60);
    SndCommand c;
    c.cmd = bufferCmd;
    c.param1 = 0;
    c.param2 = ptr_to_longint(buffer);
    EXPECT_EQ(noErr, SndDoCommand(chan, &c, true));
    size_t before = driver.played.size();
    mix(1);

    EXPECT_NEAR(100, driver.run(before, 0x60), 2);
    DisposePtr((Ptr)buffer);
}
