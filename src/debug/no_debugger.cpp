/* Executor without cxmon (EXECUTOR_DEBUGGER off, as in the browser build).
 * cxmon is GPL 2 or later; leaving it out keeps the binary under Executor's
 * own license. There is no debugger: base::Debugger::instance stays null,
 * which every caller allows, and the options that drive the debugger only
 * say they are ignored. */

#include <debug/mon_debugger.h>

#include <cstdio>

void Executor::InitMonDebugger()
{
}

void Executor::RunDebuggerCommands(const std::vector<std::string>& commands)
{
    if(!commands.empty())
        std::fprintf(stderr, "executor: this build has no debugger; --debug-cmd ignored\n");
}
