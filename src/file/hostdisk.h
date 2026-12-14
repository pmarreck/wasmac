#pragma once
/* Disks made from host files, for tools and for the browser front end:
 * starting just enough of Executor to work with files, making an HFS image
 * that holds host files and folders, and installing a floppy's image on a
 * new one. */

#include <functional>
#include <string>
#include <vector>

namespace Executor
{
/* Starts memory, the 68k emulator, the traps, low memory, the File Manager
 * (the host root as a LocalVolume) and a minimal Resource Manager, without
 * running a program. `stackMarker` must be a stack address: InitMemory()
 * maps the stack into guest memory from it. */
void initForFileWork(char *stackMarker);

/* Makes an HFS image at `image`, named `volumeName` (1 to 27 characters),
 * holding the host files and folders at `paths`: folders with everything in
 * them, files with their resource forks and Finder information (read
 * through the File Manager, so AppleDouble and MacBinary forms on the host
 * arrive as the Mac files they stand for). `listed` hears each path copied,
 * Mac style ("Folder:File"), folders with a trailing colon. Throws
 * std::runtime_error naming what failed. */
void makeDisk(const std::string &image, const std::string &volumeName,
              const std::vector<std::string> &paths,
              const std::function<void(const std::string &)> &listed);

/* Installs the disk image `floppy` as its owner would install a game from
 * its floppy: makes an HFS image at `image`, named `volumeName`, holding a
 * folder named like the floppy's volume with everything on the floppy in
 * it. A game that refuses to run from its original floppy, knowing the
 * floppy by its volume name, then runs from the folder. `listed` and the
 * errors are as makeDisk's. */
void installDisk(const std::string &image, const std::string &volumeName,
                 const std::string &floppy,
                 const std::function<void(const std::string &)> &listed);
}
