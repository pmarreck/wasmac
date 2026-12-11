#include "browser_sound.h"

#include <base/common.h>
#include <base/m68kint.h>
#include <time/time.h>
#include <TimeMgr.h>

#include <emscripten.h>

#include <algorithm>
#include <cmath>
#include <cstring>

using namespace Executor;

namespace
{
/* Guest-visible state lives in static storage, which guest code can
 * address, like the fake driver's. */
TMTask timerTask;
uint8_t buffer[BrowserSound::bufferSamples];

constexpr double bufferMs = 1000.0 * BrowserSound::bufferSamples / BrowserSound::rate;

/* Keep two buffers ahead of the one playing, as the fake driver does. */
constexpr int maxInFlight = 2;

constexpr uint8_t silence = 0x80;
}

bool BrowserSound::sound_init()
{
    timerCallback_ = callback_install(timerFired, this);
    shutDown_ = false;
    inFlight_ = 0;
    std::memset(buffer, silence, sizeof buffer);
    return true;
}

void BrowserSound::sound_shutdown()
{
    shutDown_ = true;
    inFlight_ = 0;
}

HungerInfo BrowserSound::HungerStart()
{
    HungerInfo info;
    info.buf = buffer;
    info.bufsize = bufferSamples;
    info.rate = rate;
    info.t2 = t1_ + bufferSamples;
    info.t3 = info.t2 + bufferSamples;
    return info;
}

void BrowserSound::HungerFinish()
{
    /* The buffer now holds samples t2..t3 in ring order; t2 is a multiple
     * of the buffer size, so that is also time order. */
    EM_ASM({
        if (Module.wasmacAudio)
            Module.wasmacAudio(HEAPU8.subarray($0, $0 + $1), $2);
    }, buffer, bufferSamples, rate);
    std::memset(buffer, silence, sizeof buffer);

    t1_ += bufferSamples;
    if(++inFlight_ == 1)
    {
        nextDueMs_ = msecs_elapsed() + bufferMs;
        armTimer();
    }
    requestMore();
}

void BrowserSound::sound_go()
{
    requestMore();
}

void BrowserSound::sound_clear_pending()
{
    timerTask.tmCount = -1;
    inFlight_ = 0;
}

void BrowserSound::requestMore()
{
    if(!shutDown_ && inFlight_ < maxInFlight)
        sound_callback(0, nullptr);
}

void BrowserSound::armTimer()
{
    timerTask.tmAddr = guest_cast<ProcPtr>((uint32_t)timerCallback_);
    InsTime((QElemPtr)&timerTask);
    long ms = std::lround(nextDueMs_ - double(msecs_elapsed()));
    PrimeTime((QElemPtr)&timerTask, std::max(1L, ms));
}

syn68k_addr_t BrowserSound::timerFired(syn68k_addr_t, void *self)
{
    auto *sound = static_cast<BrowserSound *>(self);
    if(sound->inFlight_ > 0)
        --sound->inFlight_;

    if(!sound->shutDown_ && sound->inFlight_ > 0)
    {
        M68kReg savedRegs[16];
        CCRElement ccnz = cpu_state.ccnz, ccn = cpu_state.ccn, ccc = cpu_state.ccc,
                   ccv = cpu_state.ccv, ccx = cpu_state.ccx;
        std::memcpy(savedRegs, &cpu_state.regs, sizeof savedRegs);

        sound->nextDueMs_ += bufferMs;
        sound->armTimer();
        sound->requestMore();

        std::memcpy(&cpu_state.regs, savedRegs, sizeof savedRegs);
        cpu_state.ccnz = ccnz;
        cpu_state.ccn = ccn;
        cpu_state.ccc = ccc;
        cpu_state.ccv = ccv;
        cpu_state.ccx = ccx;
    }
    return POPADDR();
}
