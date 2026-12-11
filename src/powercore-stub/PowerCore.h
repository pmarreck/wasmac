#pragma once
/* Wasmac builds Executor without a PowerPC interpreter: the games it is for
 * are 68K programs, and a fat program's 68K code runs. This header gives
 * Executor's code the PowerPC CPU state it is written against (registers,
 * memory bases, hooks), so that code compiles unchanged; execute() is never
 * reached, because Executor refuses PowerPC-only programs at launch and
 * PowerPC code called from 68K code (executePPC). It is Wasmac's own, in
 * place of the PowerCore interpreter (github.com/autc04/PowerCore). */

#include <atomic>
#include <cstdint>

struct PowerCoreState
{
    uint32_t r[32] = { 0 };
    double f[32] = { 0.0 };
    uint32_t cr = 0;
    uint32_t lr = 0;
    uint32_t ctr = 0;
    uint32_t CIA = 0;  // the current instruction's address
    bool SO = false, OV = false, CA = false;
};

class PowerCore : public PowerCoreState
{
public:
    void *memoryBases[4] = { nullptr, nullptr, nullptr, nullptr };
    std::atomic_flag interruptFlag = ATOMIC_FLAG_INIT;

    uint32_t getXER() const;
    void setXER(uint32_t xer);

    uint32_t (*syscall)(PowerCore &) = nullptr;
    void (*handleInterrupt)(PowerCore &) = nullptr;
    void requestInterrupt();
    void cancelInterrupt();

    void (*debugger)(PowerCore &) = nullptr;
    uint32_t (*getNextBreakpoint)(uint32_t addr) = nullptr;

    /* There is no interpreter: this ends the program (see above). */
    [[noreturn]] void execute();
    void flushCache() {}
    void flushCache(uint32_t, uint32_t) {}
};
