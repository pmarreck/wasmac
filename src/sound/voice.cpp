/* A channel's instrument: a sampled sound played at a note or rate, looping.
 * See voice.h. */

#include <base/common.h>
#include <SoundMgr.h>
#include <sound/voice.h>
#include <sound/sounddriver.h>
#include <error/error.h>

#include <algorithm>
#include <cmath>

using namespace Executor;

namespace
{
/* rateCmd's unit: 22254.54 Hz, in 16.16. */
constexpr uint64_t rateUnit = 0x56EE8BA3;

/* The note a sound plays at its own rate when it does not say. */
constexpr int middleC = 60;

const uint8_t *samples(const SoundHeader *h)
{
    return h->samplePtr ? (const uint8_t *)(Ptr)h->samplePtr : (const uint8_t *)h->sampleArea;
}

/* As the mixer adds two samples: their sum about 0x80, kept in range. */
uint8_t mix(uint8_t a, uint8_t b)
{
    return (uint8_t)std::clamp(int(a) + int(b) - 0x80, 0, 0xFF);
}

/* The rate that plays `h` at MIDI note `note`: its own rate at its
 * baseFrequency, twice that an octave higher. */
uint32_t noteRate(const SoundHeader *h, int note)
{
    int base = h->baseFrequency ? (int)h->baseFrequency : middleC;
    double rate = double(uint32_t(h->sampleRate)) * std::exp2((note - base) / 12.0);
    return (uint32_t)std::min(rate, double(UINT32_MAX));
}
}

bool Executor::voice_command(Voice &voice, const SndCommand &cmd)
{
    switch(cmd.cmd)
    {
        case soundCmd:
        {
            auto h = guest_cast<SoundHeader *>(cmd.param2);
            if(!h || h->encode != stdSH)
            {
                warning_unimplemented("soundCmd with a %s sound header",
                                      h ? "compressed or extended" : "nil");
                voice = silentVoice;
                return true;
            }
            voice = { h, 0, 0, false };
            return true;
        }

        case freqCmd:
        {
            if(!voice.header)
                return true;
            /* The high byte is an amplitude, which the mixer ignores. */
            int note = (int)(uint32_t(cmd.param2) & 0xFFFFFF);
            if(note > 127)
            {
                warning_unimplemented("freqCmd frequency 0x%x (not a MIDI note)",
                                      (unsigned)note);
                note &= 0x7F;
            }
            voice.rate = noteRate(voice.header, note);
            if(!voice.playing)
            {
                voice.position = 0;
                voice.playing = true;
            }
            return true;
        }

        case rateCmd:
            voice.rate = uint32_t((uint64_t(uint32_t(cmd.param2)) * rateUnit) >> 16);
            return true;

        default:
            return false;
    }
}

void Executor::voice_mix(Voice &voice, const HungerInfo &info, uint64_t *time)
{
    const SoundHeader *h = voice.header;
    const uint8_t *in = samples(h);
    uint32_t length = h->length, loopStart = h->loopStart, loopEnd = h->loopEnd;
    bool loops = loopEnd > loopStart + 1 && loopEnd <= length;
    uint64_t end = uint64_t(loops ? loopEnd : length) << 32;
    uint64_t loopLength = uint64_t(loopEnd - loopStart) << 32;

    /* Input samples per output sample, 32.32. */
    uint64_t step = (uint64_t(voice.rate) << 32) / (uint64_t(info.rate) << 16);

    snd_time t = *time;
    while(t < info.t3)
    {
        while(loops && voice.position >= end)
            voice.position -= loopLength;
        if(voice.position >= end)
        {
            voice.playing = false;
            break;
        }
        if(info.buf)
        {
            uint8_t &out = info.buf[t % info.bufsize];
            out = mix(in[voice.position >> 32], out);
        }
        voice.position += step;
        t++;
    }
    *time = t;
}
