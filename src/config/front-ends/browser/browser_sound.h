#pragma once

#include <sound/sounddriver.h>
#include <syn68k_public.h>

#include <cstdint>

/* Sound for the browser front end.  The Sound Manager's mixer fills short
 * 8-bit buffers at the Mac's 22 kHz rate, paced by the Time Manager in real
 * time, and each finished buffer goes to the page (Module.wasmacAudio),
 * which plays it through Web Audio.  See docs/subsystems/browser-host.md. */
class BrowserSound : public Executor::SoundDriver
{
public:
    bool sound_init() override;
    void sound_shutdown() override;
    bool sound_works() override { return !shutDown_; }
    bool sound_silent() override { return false; }
    void sound_go() override;
    void sound_stop() override {}
    Executor::HungerInfo HungerStart() override;
    void HungerFinish() override;
    void sound_clear_pending() override;

    /* 512 samples is 23 ms: short enough for a hit to sound when it
     * happens, long enough that the page is not flooded with buffers. */
    static constexpr int bufferSamples = 512;
    /* The mixer's output rate, as in Executor's other drivers. */
    static constexpr int rate = 22255;

private:
    static syn68k_addr_t timerFired(syn68k_addr_t, void *self);
    void requestMore();
    void armTimer();

    Executor::snd_time t1_ = 0;
    int inFlight_ = 0;      // buffers handed out and not yet played
    bool shutDown_ = false;
    syn68k_addr_t timerCallback_ = 0;
    /* When the buffer now playing ends, in msecs_elapsed() time.  Kept as a
     * fraction so whole-millisecond timers do not drift. */
    double nextDueMs_ = 0;
};
