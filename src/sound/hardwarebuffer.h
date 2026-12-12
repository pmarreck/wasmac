#pragma once

#include <sound/sounddriver.h>

namespace Executor
{
/* The sound buffer of the Macintosh 128K, 512K and Plus: 370 samples in the
 * even bytes of the 740 at SoundBase (Inside Macintosh III-21), which the
 * machine plays one per scanline, a frame's worth each tick (22254.54 Hz).
 * Some programs fill it from a VBL task instead of using the Sound Driver
 * (Crystal Quest).  Executor plays what is there after each tick's VBL
 * tasks, through the Sound Manager's mixer. */

/* Called each tick, after the VBL tasks: takes the frame the program left
 * in the buffer, unless it is silence. */
void hardware_buffer_tick();

/* Called by the mixer for each buffer it fills.  Returns whether a frame is
 * playing. */
bool hardware_buffer_mix(const HungerInfo &info);

/* Drops the frames not yet played (emulator shutdown, tests). */
void hardware_buffer_reset();
}
