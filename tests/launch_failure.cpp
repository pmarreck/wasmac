/* Which programs the launcher runs, from the code they hold
 * (launchFailureFor, src/launch.cpp). */

#include "gtest/gtest.h"

#include <base/common.h>
#include <rsys/launch.h>

using namespace Executor;

TEST(LaunchFailure, sixtyEightKCodeRuns)
{
    EXPECT_EQ(launch_no_failure, launchFailureFor(true, false, false));
    EXPECT_EQ(launch_no_failure, launchFailureFor(true, true, false)) << "a fat program runs its 68K code";
}

TEST(LaunchFailure, powerPCOnlyIsRefused)
{
    EXPECT_EQ(launch_ppc_only, launchFailureFor(false, true, false));
    EXPECT_EQ(launch_ppc_only, launchFailureFor(false, true, true));
}

TEST(LaunchFailure, neitherIsCFM68KOrDamaged)
{
    EXPECT_EQ(launch_cfm_requiring, launchFailureFor(false, false, true));
    EXPECT_EQ(launch_damaged, launchFailureFor(false, false, false));
}
