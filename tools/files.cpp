/* executor-tool volumes and ls: the mounted volumes, and a folder's or a
 * disk image's contents. */

#include "tool.h"

#include <rsys/filesystem.h>

#include <cstdio>
#include <iostream>

using namespace Executor;

namespace tool
{
/* ------------------------------------------------------------------ */
/* sub-command: volumes                                                */
/* ------------------------------------------------------------------ */

void cmdVolumes()
{
    for(auto vcb : volumes())
    {
        std::string name = pstring(vcb->vcb.vcbVN);
        std::cout << "'" << name << "'  vRefNum " << (int)vcb->vcb.vcbVRefNum << "\n";
    }
}

/* ------------------------------------------------------------------ */
/* sub-command: ls                                                     */
/* ------------------------------------------------------------------ */

/* Lists folder `dirID`. With `recursive`, the contents of its folders
 * follow each folder, named by their path from it ("Folder:File"). */
static void listDir(INTEGER vref, LONGINT dirID, bool recursive = false,
                    const std::string &prefix = "")
{
    for(int idx = 1;; idx++)
    {
        CInfoPBRec pb = {};
        Str255 name = { 0 };

        pb.dirInfo.ioVRefNum = vref;
        pb.dirInfo.ioDrDirID = dirID;
        pb.dirInfo.ioFDirIndex = idx;
        pb.dirInfo.ioNamePtr = name;

        OSErr err = PBGetCatInfoSync(&pb);
        if(err != noErr)
            break;

        std::string nm = prefix + pstring(name);

        if(pb.dirInfo.ioFlAttrib & ATTRIB_ISADIR)
        {
            std::printf("d            %s\n", nm.c_str());
            if(recursive)
                listDir(vref, pb.dirInfo.ioDrDirID, true, nm + ":");
        }
        else
            std::printf("f %8u %8u %s\n",
                        (unsigned)pb.hFileInfo.ioFlLgLen,
                        (unsigned)pb.hFileInfo.ioFlRLgLen,
                        nm.c_str());
    }
}

void cmdLs(const std::vector<std::string> &args)
{
    if(args.empty())
    {
        for(auto vcb : volumes())
        {
            std::cout << pstring(vcb->vcb.vcbVN) << ":\n";
            listDir(vcb->vcb.vcbVRefNum, 2);
        }
        return;
    }

    const std::string &path = args[0];

    /* A plain host file: try to mount it as a disk image and list the volume
     * that appears. */
    if(path.find(':') == std::string::npos && !fs::is_directory(path) && fs::exists(path))
    {
        auto vref = mountImage(path);
        if(!vref)
            die("'" + path + "' is neither a directory nor a mountable disk image");
        listDir(*vref, 2, true);
        return;
    }

    /* Otherwise it is a Mac path ("Volume:Folder:...") or a host directory. */
    auto spec = resolvePath(path);
    if(!spec)
        die("cannot resolve '" + path + "'");

    CInfoPBRec pb = {};
    pb.dirInfo.ioNamePtr = spec->name;
    pb.dirInfo.ioVRefNum = spec->vRefNum;
    pb.dirInfo.ioDrDirID = spec->parID;
    pb.dirInfo.ioFDirIndex = 0;
    if(PBGetCatInfoSync(&pb) != noErr)
        die("cannot stat '" + path + "'");
    if(!(pb.dirInfo.ioFlAttrib & ATTRIB_ISADIR))
        die("'" + path + "' is not a directory");

    std::string label = path;
    if(label.empty() || label.back() != ':')
        label += ':';
    std::cout << label << "\n";
    listDir(spec->vRefNum, pb.dirInfo.ioDrDirID);
}
}
