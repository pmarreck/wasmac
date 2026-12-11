#if !defined(_LAUNCH_H_)
#define _LAUNCH_H_

/*
 * Copyright 1999 by Abacus Research and Development, Inc.
 * All rights reserved.
 *

 */
namespace Executor
{
extern uint32_t ROMlib_version_long;

typedef enum {
    launch_no_failure,
    launch_cfm_requiring,
    launch_ppc_only,
    launch_damaged,
    launch_compressed_ge7,
    launch_compressed_lt7,
} launch_failure_t;

/* Why a program cannot start, from the code it holds: 68K code (CODE 0)
 * runs, a fat program included; a program with only PowerPC code is
 * refused, since Executor here has no PowerPC interpreter; one with neither
 * is a CFM-68K program or damaged. */
launch_failure_t launchFailureFor(bool has68KCode, bool hasPowerPCCode, bool hasCFM68KCode);

struct vers_t
{
    GUEST_STRUCT;
    GUEST<unsigned char[4]> c;
    GUEST<int16_t> loc;
    GUEST<unsigned char[1]> shortname;
};

extern launch_failure_t ROMlib_launch_failure;
extern INTEGER ROMlib_exevrefnum;

static_assert(sizeof(vers_t) == 8);

struct ExitToShellException {};

}
#endif
