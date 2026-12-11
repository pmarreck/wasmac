/* The PowerPC CPU state without an interpreter; see PowerCore.h. */

#include "PowerCore.h"

#include <cstdio>
#include <cstdlib>

uint32_t PowerCore::getXER() const
{
    return (SO ? 1u << 31 : 0) | (OV ? 1u << 30 : 0) | (CA ? 1u << 29 : 0);
}

void PowerCore::setXER(uint32_t xer)
{
    SO = xer & (1u << 31);
    OV = xer & (1u << 30);
    CA = xer & (1u << 29);
}

void PowerCore::requestInterrupt()
{
    interruptFlag.test_and_set();
}

void PowerCore::cancelInterrupt()
{
    interruptFlag.clear();
}

void PowerCore::execute()
{
    /* Executor stops before this: a PowerPC-only program is refused at
     * launch, and executePPC refuses PowerPC code called from 68K code. */
    std::fprintf(stderr, "executor: this build runs no PowerPC code (at 0x%08x)\n", unsigned(CIA));
    std::abort();
}
