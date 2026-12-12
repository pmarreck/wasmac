#if !defined(__RSYS_VBL__)
#define __RSYS_VBL__

#include <base/traps.h>
#include <ExMacTypes.h>


namespace Executor
{
extern void ROMlib_clockonoff(LONGINT onoroff);

/* Runs the cursor task (JCrsrTask), as each tick's interrupt does. */
extern void ROMlib_cursor_task();
}

#endif /* !defined(__RSYS_VBL__) */
