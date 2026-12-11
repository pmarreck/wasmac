#pragma once

#include <chrono>
#include <vector>
#include <functional>
#include <syn68k_public.h>

class PowerCore;

namespace Executor
{
extern void syncint_init();
extern void syncint_shutdown();
extern void syncint_post(std::chrono::microseconds usecs, bool fromLast = false);
extern void syncint_wait_interrupt();
extern void syncint_check_interrupt();

#if defined(EXECUTOR_SINGLE_THREADED)
/* Single-threaded hosts have no thread or signal to deliver the timer
 * interrupt; it is polled instead (src/time/syncint.cpp).  The front end
 * supplies how to hand control back to its event loop.  The host returns
 * after at most `maxWait`, or at once when `maxWait` is zero, having let the
 * page paint and deliver input.  Input must only be queued while the host
 * has control (runOnEmulatorThread does that). */
using HostYield = void (*)(std::chrono::microseconds maxWait);
extern void syncint_set_host_yield(HostYield yield);
#endif


class Interrupt
{
    int index = -1;

    static void handleCommon();

public:
    Interrupt() = default;
    explicit Interrupt(std::function<void ()> f);

    void trigger();


    static syn68k_addr_t handle68K(syn68k_addr_t interrupt_pc, void *unused);
    static void handlePowerPC(PowerCore& cpu);
};

}
