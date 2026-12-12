/* A sound driver for tests: it mixes only when a test runs the mixer
 * (sound_callback), and keeps every sample it is given. */
#pragma once

#include <sound/sounddriver.h>

#include <algorithm>
#include <vector>

namespace Executor
{
class RecordingSound : public SoundDriver
{
public:
    static constexpr uint8_t silence = 0x80;
    static constexpr int hunger = 512;

    bool sound_init() override { return true; }
    void sound_shutdown() override {}
    bool sound_works() override { return true; }
    bool sound_silent() override { return false; }
    void sound_go() override { goCalls++; }
    void sound_stop() override {}
    HungerInfo HungerStart() override
    {
        HungerInfo info;
        info.buf = buffer;
        info.bufsize = hunger;
        info.rate = 22255;
        info.t2 = time;
        info.t3 = time + hunger;
        return info;
    }
    void HungerFinish() override
    {
        played.insert(played.end(), buffer, buffer + hunger);
        std::fill_n(buffer, hunger, silence);
        time += hunger;
    }

    /* The length of the run of `level` starting at `from`. */
    size_t run(size_t from, uint8_t level) const
    {
        size_t n = 0;
        while(from + n < played.size() && played[from + n] == level)
            n++;
        return n;
    }

    uint8_t buffer[hunger];
    snd_time time = 0;
    std::vector<uint8_t> played;
    int goCalls = 0;

    RecordingSound() { std::fill_n(buffer, hunger, silence); }
};
}
