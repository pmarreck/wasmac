#pragma once

#include <FileMgr.h>

#include <optional>
#include <string>

namespace Executor
{
/* If `hostPath` is a disk image (HFS or MFS, as the Mac's own floppies and
 * hard disk images), mounts it and returns its application: the first file
 * of type APPL, searched breadth first from the root directory.  Returns
 * nothing, and mounts nothing, for any other file.  Executor uses it for an
 * application argument that names a disk image, so `executor game.dsk`
 * runs the game. */
std::optional<FSSpec> applicationOnDiskImage(const std::string &hostPath);

/* The first application on a mounted volume, searched breadth first from
 * the root directory in catalog (name) order. */
std::optional<FSSpec> applicationOnVolume(INTEGER vRefNum);
}
