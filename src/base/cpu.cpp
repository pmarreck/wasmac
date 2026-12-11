#include <base/cpu.h>
#include <PowerCore.h>
#include <prefs/prefs.h>
#include <error/system_error.h>
#include <SegmentLdr.h>

namespace Executor
{
    CPUMode currentCPUMode = CPUMode::none;
    syn68k_addr_t currentM68KPC = 0;
    uint32_t currentTrapPC = 0;
}

namespace
{
    PowerCore powerCore;
}

PowerCore& Executor::getPowerCore()
{
    return powerCore;
}

void Executor::execute68K(uint32_t addr)
{
    currentCPUMode = CPUMode::m68k;
    CALL_EMULATOR(addr);
}
/* There is no PowerPC interpreter (src/powercore-stub/PowerCore.h): a 68K
 * program that calls PowerPC code is told so and ends. */
void Executor::executePPC(uint32_t addr)
{
    (void)addr;
    system_error("That application called PowerPC code.  This version of "
                 "Executor doesn't run PowerPC code.",
                 0, "OK", nullptr, nullptr, nullptr, nullptr, nullptr);
    C_ExitToShell();
}


/*
 * NOTE: ROMlib_destroy_blocks is a wrapper routine that either destroys
 *	 a limited range or flushes the entire cache.  Apple's semantics
 *	 say that you must flush the entire cache in certain circumstances.
 *	 However, 99% of all programs need to destroy only a range of
 *	 addresses.
 */

unsigned long Executor::ROMlib_destroy_blocks(
    syn68k_addr_t start, uint32_t count, bool flush_only_faulty_checksums)
{
    unsigned long num_blocks_destroyed;

    if(ROMlib_flushoften)
    {
        start = 0;
        count = ~0;
    }
    if(count)
    {
        if(flush_only_faulty_checksums)
            num_blocks_destroyed = destroy_blocks_with_checksum_mismatch(start, count);
        else
            num_blocks_destroyed = destroy_blocks(start, count);
    }
    else
        num_blocks_destroyed = 0;

    return num_blocks_destroyed;
}