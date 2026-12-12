/* The Macintosh Plus sound buffer at SoundBase, played through the Sound
 * Manager's mixer.  See hardwarebuffer.h. */

#include <base/common.h>
#include <SoundDvr.h>
#include <sound/hardwarebuffer.h>
#include <sound/soundmix.h>
#include <sound/soundopts.h>
#include <prefs/prefs.h>

#include <array>
#include <deque>

using namespace Executor;

namespace
{
constexpr int frameSamples = 370;

/* 22254.54 Hz, in 16.16: one sample per scanline. */
constexpr uint32_t bufferRate = 0x56EE8BA3;

/* Where the machine's read pointer is when VBL tasks run.  A program that
 * fills the buffer from a VBL task writes from there on and wraps around
 * (Crystal Quest writes samples 26 to 369, then 0 to 25), so a frame plays
 * from there. */
constexpr int readAtTasks = 26;

/* Frames waiting to play: a few ticks' worth bounds the delay. */
constexpr size_t maxFrames = 4;

using Frame = std::array<uint8_t, frameSamples>;
std::deque<Frame> frames;

/* Resampler state of the frame at the front; frames play without a gap. */
snd_time voiceTime = 0;
snd_time voiceStart = 0;
uint8_t prevSample = 0x80;

bool inMixer = false;

constexpr uint8_t silence = 0x80;
}

void Executor::hardware_buffer_tick()
{
    if(ROMlib_PretendSound != soundon || !sound_driver
       || !sound_driver->sound_works())
        return;
    const uint8_t *base = (const uint8_t *)(Ptr)LM(SoundBase);
    if(!base)
        return;

    Frame frame;
    bool silent = true;
    for(int i = 0; i < frameSamples; i++)
    {
        frame[i] = base[2 * ((readAtTasks + i) % frameSamples)];
        silent = silent && frame[i] == silence;
    }
    if(silent)
        return;

    if(frames.size() >= maxFrames)
        frames.pop_front();
    frames.push_back(frame);
    if(!inMixer)
        sound_driver->sound_go();
}

bool Executor::hardware_buffer_mix(const HungerInfo &info)
{
    bool playing = false;
    inMixer = true;

    while(!frames.empty())
    {
        /* Nothing played while no frame waited: start now. */
        if(voiceTime < info.t2)
        {
            snd_time gap = info.t2 - voiceTime;
            voiceTime += gap;
            voiceStart += SND_PROMOTE(gap);
        }
        playing = true;
        if(voiceTime >= info.t3)
            break;

        if(!sound_resample(frames.front().data(), info.buf, frameSamples,
                           info.bufsize, bufferRate, uint32_t(info.rate) << 16,
                           &voiceStart, &prevSample, &voiceTime, info.t3))
            break;
        frames.pop_front();
    }

    inMixer = false;
    return playing;
}

void Executor::hardware_buffer_reset()
{
    frames.clear();
    voiceTime = 0;
    voiceStart = 0;
    prevSample = silence;
}
