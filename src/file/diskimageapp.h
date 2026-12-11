#pragma once

#include <FileMgr.h>

#include <optional>
#include <string>

namespace Executor
{
/* The application to run from a disk image, as its Mac path from the
 * volume's root ("Folder:Application"), from the --app option; empty for
 * the first one. */
extern std::string ROMlib_diskApplication;

/* If `hostPath` is a disk image (HFS or MFS, as the Mac's own floppies and
 * hard disk images), mounts it and returns its application: the one
 * ROMlib_diskApplication names, or else the first file of type APPL,
 * searched breadth first from the root directory (with a warning when the
 * named one is missing).  Returns nothing, and mounts nothing, for any
 * other file.  Executor uses it for an application argument that names a
 * disk image, so `executor game.dsk` runs the game. */
std::optional<FSSpec> applicationOnDiskImage(const std::string &hostPath);

/* The application at `macPath` ("Folder:Application", from the root) on a
 * mounted volume, if there is one there. */
std::optional<FSSpec> applicationAtPath(INTEGER vRefNum, const std::string &macPath);

/* The first application on a mounted volume, searched breadth first from
 * the root directory in catalog (name) order. */
std::optional<FSSpec> applicationOnVolume(INTEGER vRefNum);
}
