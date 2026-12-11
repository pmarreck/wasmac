/* The agent control socket for builds without sockets (the browser build).
 * Asking for an endpoint is reported, as a failure to open one is in the
 * full implementation, and is not fatal. */

#include <control/controlserver.h>

#include <cstdio>

void Executor::control::startServer(const std::string &endpoint)
{
    if(!endpoint.empty() && endpoint != "off")
        std::fprintf(stderr,
                     "executor: --control %s: this build has no control socket\n",
                     endpoint.c_str());
}

void Executor::control::requestStop()
{
}

void Executor::control::join()
{
}
