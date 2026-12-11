/* Launching the application on a disk image.  See diskimageapp.h. */

#include <base/common.h>
#include <FileMgr.h>
#include <file/diskimageapp.h>
#include <file/file.h>
#include <hfs/hfs.h>

#include <util/macstrings.h>

#include <cstdio>
#include <deque>

using namespace Executor;

std::string Executor::ROMlib_diskApplication;

namespace
{
/* Every HFS and MFS volume's root directory has ID 2. */
constexpr LONGINT rootDirID = 2;
}

std::optional<FSSpec> Executor::applicationAtPath(INTEGER vRefNum, const std::string &macPath)
{
    LONGINT dirID = rootDirID;
    std::string::size_type start = 0;
    for(;;)
    {
        auto colon = macPath.find(':', start);
        mac_string element = toMacRomanFilename(macPath.substr(start, colon == std::string::npos
                                                                         ? std::string::npos : colon - start));
        if(element.empty() || element.size() > 31)
            return std::nullopt;
        Str255 name;
        assignPString(name, element, 31);
        CInfoPBRec pb = {};
        pb.hFileInfo.ioNamePtr = name;
        pb.hFileInfo.ioVRefNum = vRefNum;
        pb.hFileInfo.ioDirID = dirID;
        pb.hFileInfo.ioFDirIndex = 0;
        if(PBGetCatInfo(&pb, false) != noErr)
            return std::nullopt;
        bool folder = pb.hFileInfo.ioFlAttrib & ATTRIB_ISADIR;
        if(colon == std::string::npos)
        {
            if(folder || pb.hFileInfo.ioFlFndrInfo.fdType != "APPL"_4)
                return std::nullopt;
            FSSpec spec;
            spec.vRefNum = vRefNum;
            spec.parID = dirID;
            str255assign(spec.name, name);
            return spec;
        }
        if(!folder)
            return std::nullopt;
        dirID = pb.dirInfo.ioDrDirID;
        start = colon + 1;
    }
}

std::optional<FSSpec> Executor::applicationOnVolume(INTEGER vRefNum)
{
    std::deque<LONGINT> directories;
    directories.push_back(rootDirID);
    while(!directories.empty())
    {
        LONGINT dirID = directories.front();
        directories.pop_front();

        for(INTEGER index = 1;; index++)
        {
            Str255 name;
            CInfoPBRec pb = {};
            pb.hFileInfo.ioNamePtr = name;
            pb.hFileInfo.ioVRefNum = vRefNum;
            pb.hFileInfo.ioDirID = dirID;
            pb.hFileInfo.ioFDirIndex = index;
            if(PBGetCatInfo(&pb, false) != noErr)
                break;

            if(pb.hFileInfo.ioFlAttrib & ATTRIB_ISADIR)
                directories.push_back(LONGINT(pb.dirInfo.ioDrDirID));
            else if(pb.hFileInfo.ioFlFndrInfo.fdType == "APPL"_4)
            {
                FSSpec spec;
                spec.vRefNum = vRefNum;
                spec.parID = dirID;
                str255assign(spec.name, name);
                return spec;
            }
        }
    }
    return std::nullopt;
}

std::optional<FSSpec> Executor::applicationOnDiskImage(const std::string &hostPath)
{
    GUEST<LONGINT> message;
    ROMlib_openharddisk(hostPath.c_str(), &message);

    /* The disk-inserted message: the error in the high word, the drive
     * number in the low word; zero when nothing was mounted. */
    LONGINT m = message;
    if(m == 0 || (m >> 16) != noErr)
        return std::nullopt;

    HVCB *vcb = ROMlib_vcbbydrive(INTEGER(m & 0xFFFF));
    if(!vcb)
        return std::nullopt;
    if(!ROMlib_diskApplication.empty())
    {
        if(auto named = applicationAtPath(vcb->vcbVRefNum, ROMlib_diskApplication))
            return named;
        std::fprintf(stderr, "executor: no application \"%s\" on %s; running the first one\n",
                     ROMlib_diskApplication.c_str(), hostPath.c_str());
    }
    return applicationOnVolume(vcb->vcbVRefNum);
}
