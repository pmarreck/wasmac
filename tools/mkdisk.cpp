/* executor-tool mkdisk: makes an HFS disk image holding host files and
 * folders (copied with everything in them), with the files' resource forks
 * and Finder information. executor-tool install: makes one with a floppy's
 * image installed on it, in a folder named like the floppy. The work is
 * Executor::makeDisk and Executor::installDisk (file/hostdisk.h), which the
 * browser front end shares. */

#include "tool.h"

#include <file/hostdisk.h>

#include <cstdlib>
#include <iostream>
#include <stdexcept>
#include <string>
#include <vector>

namespace tool
{
void cmdMkdisk(const Args &args)
{
    if(args.size() < 3)
    {
        std::cerr << "executor-tool: usage: executor-tool mkdisk <image> <volume name> <file>...\n";
        std::exit(1);
    }
    try
    {
        Executor::makeDisk(args[0], args[1], { args.begin() + 2, args.end() },
                           [](const std::string &path) { std::cout << path << "\n"; });
    }
    catch(const std::runtime_error &error)
    {
        std::cerr << "executor-tool: mkdisk: " << error.what() << "\n";
        std::exit(1);
    }
}

void cmdInstall(const Args &args)
{
    if(args.size() != 3)
    {
        std::cerr << "executor-tool: usage: executor-tool install <image> <volume name> <floppy image>\n";
        std::exit(1);
    }
    try
    {
        Executor::installDisk(args[0], args[1], args[2],
                              [](const std::string &path) { std::cout << path << "\n"; });
    }
    catch(const std::runtime_error &error)
    {
        std::cerr << "executor-tool: install: " << error.what() << "\n";
        std::exit(1);
    }
}
}
