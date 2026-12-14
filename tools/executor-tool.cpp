/*
 * executor-tool - inspect classic Mac files, resources and 68K code.
 *
 * This is an ordinary host program (not a classic Mac program): console
 * output and files written to the host go through std::cout / std::ofstream
 * rather than the File Manager.
 *
 * It initializes just enough of Executor to get the File Manager, the HFS /
 * LocalVolume back ends and the Resource Manager running, then exposes them
 * through a handful of sub-commands.  68K disassembly reuses cxmon's
 * disassembler, so the output has the usual MacOS syntax and A-line trap
 * numbers are replaced by their names.
 */

#include "tool.h"

#include <file/hostdisk.h>

#include <cstdio>
#include <cstdlib>
#if !defined(_WIN32)
#include <fcntl.h>
#include <unistd.h>
#endif
#include <iostream>
#include <string>
#include <vector>

using namespace Executor;
using namespace tool;

namespace
{
#if !defined(_WIN32)
    int g_savedFd[2] = { -1, -1 };
#endif

    bool g_verbose = false;

    /* Executor's start-up prints machine-level chatter to stdout/stderr
     * ("Volume ... mounted ...", "PBOpenWD: ..."), which would corrupt the
     * tool's own, parseable output.  Silence it while it runs. */
    void silenceOutput()
    {
#if !defined(_WIN32)
        if(g_verbose)
            return;
        std::cout.flush();
        std::cerr.flush();
        g_savedFd[0] = ::dup(1);
        g_savedFd[1] = ::dup(2);
        int devnull = ::open("/dev/null", O_WRONLY);
        if(devnull >= 0)
        {
            ::dup2(devnull, 1);
            ::dup2(devnull, 2);
            ::close(devnull);
        }
#endif        
    }

    void unsilenceOutput()
    {
#if !defined(_WIN32)
        if(g_savedFd[0] < 0)
            return;
        std::cout.flush();
        std::cerr.flush();
        ::dup2(g_savedFd[0], 1);
        ::dup2(g_savedFd[1], 2);
        ::close(g_savedFd[0]);
        ::close(g_savedFd[1]);
        g_savedFd[0] = g_savedFd[1] = -1;
#endif
    }
}

/* ------------------------------------------------------------------ */
/* main                                                                */
/* ------------------------------------------------------------------ */


static void usage()
{
    std::cout <<
        "usage: executor-tool [--volume <image>]... <command> [args]\n"
        "\n"
        "Inspect classic Mac files, resources and 68K code.  <file> arguments\n"
        "are either host paths or Mac paths ('Volume:Folder:File'; host paths\n"
        "are reachable through the volume named '/').  Disk images can be\n"
        "mounted with --volume (or via the MacVolumes environment variable).\n"
        "\n"
        "commands:\n"
        "  volumes                          list mounted volumes\n"
        "  ls [<path-or-image>]             list a directory (or all volumes)\n"
        "  types <file>                     list resource types and counts\n"
        "  res <file> [<type>]              list resources\n"
        "  dump <file> <type> <id> <out>    write resource data to <out>\n"
        "  dis <hostfile> [<start>] [<end>]          disassemble a host file\n"
        "  disres <file> <type> <id> [<s>] [<e>]     disassemble a resource\n"
        "  mkdisk <image> <volume name> <file>...    make an HFS disk image\n"
        "                                   holding these files, with their\n"
        "                                   resource forks and Finder info\n"
        "  install <image> <volume name> <floppy image>\n"
        "                                   make an HFS disk image with the\n"
        "                                   floppy installed in a folder named\n"
        "                                   like it\n"
        "\n"
        "--lowmem names low-memory globals in address operands (cxmon's behavior;\n"
        "off by default because it also mislabels branch targets in a raw blob).\n"
        "\n"
        "<type> is 4 characters (e.g. PACK) or 0xRRGGBBAA; <id> is -32768..65535;\n"
        "<start>/<end> are hex byte offsets.\n";
}

int main(int argc, char **argv)
{
    std::vector<std::string> volumesToMount;
    std::vector<std::string> args;

    int i = 1;
    for(; i < argc; i++)
    {
        std::string a = argv[i];
        if(a == "--volume")
        {
            if(i + 1 >= argc)
                die("--volume needs an argument");
            volumesToMount.push_back(argv[++i]);
        }
        else if(a == "--verbose")
            g_verbose = true;
        else if(a == "--lowmem")
            g_lowmem = true;
        else if(a == "-h" || a == "--help")
        {
            usage();
            return 0;
        }
        else
            break;   /* first non-option: the command */
    }

    if(i >= argc)
    {
        usage();
        return 1;
    }

    std::string command = argv[i++];
    for(; i < argc; i++)
        args.push_back(argv[i]);

    /* Must be a *stack* address (see initForFileWork). */
    char thingOnStack;
    silenceOutput();
    initForFileWork(&thingOnStack);

    std::string failedVolume;
    for(const auto &v : volumesToMount)
        if(!mountImage(v))
        {
            failedVolume = v;
            break;
        }
    unsilenceOutput();

    if(!failedVolume.empty())
        die("could not mount '" + failedVolume + "'");

    if(command == "volumes")
        cmdVolumes();
    else if(command == "ls")
        cmdLs(args);
    else if(command == "types")
        cmdTypes(args);
    else if(command == "res")
        cmdRes(args);
    else if(command == "dump")
        cmdDump(args);
    else if(command == "dis")
        cmdDis(args);
    else if(command == "disres")
        cmdDisRes(args);
    else if(command == "mkdisk")
        cmdMkdisk(args);
    else if(command == "install")
        cmdInstall(args);
    else
    {
        std::cerr << "executor-tool: unknown command '" << command << "'\n";
        usage();
        return 1;
    }

    return 0;
}
