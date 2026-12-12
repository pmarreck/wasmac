#pragma once

#include <SoundMgr.h>

#include <cstdint>

namespace Executor
{
struct HungerInfo;

/* A channel's instrument: soundCmd installs a sampled sound as the channel's
 * voice; freqCmd plays it at a MIDI note (the sound's baseFrequency plays
 * it at its own rate), from its start and then looping between loopStart
 * and loopEnd, until quietCmd; rateCmd changes the rate it plays at, as a
 * multiple of 22254.54 Hz.  A-10 Attack! plays its engines this way. */
struct Voice
{
    SoundHeader *header;
    uint64_t position;  // in samples of the sound, 32.32
    uint32_t rate;      // Hz, 16.16
    bool playing;
};

/* A channel's voice before any soundCmd. */
constexpr Voice silentVoice = { nullptr, 0, 0, false };

/* Carries out soundCmd, freqCmd or rateCmd on the voice.  Returns whether
 * `cmd` was one of them. */
bool voice_command(Voice &voice, const SndCommand &cmd);

/* Mixes the playing voice into the mixer's buffer from `*time` until
 * `info.t3`, or until a sound without a loop ends. */
void voice_mix(Voice &voice, const HungerInfo &info, uint64_t *time);
}
