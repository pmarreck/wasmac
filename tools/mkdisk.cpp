/* executor-tool mkdisk: makes an HFS disk image holding host files and
 * folders (copied with everything in them), with the files' resource forks
 * and Finder information.
 *
 * The files are read through Executor's own File Manager, so a file whose
 * resource fork and Finder information live in an AppleDouble or MacBinary
 * form on the host arrives on the disk as the Mac file it stands for. */

#include <base/common.h>
#include <FileMgr.h>
#include <MemoryMgr.h>
#include <file/file.h>
#include <hfs/hfs.h>
#include <mkvol/mkvol.h>
#include <rsys/filesystem.h>

#include <fcntl.h>
#include <unistd.h>

#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <iostream>
#include <optional>
#include <string>
#include <vector>

using namespace Executor;


namespace
{
[[noreturn]] void die(const std::string &msg)
{
    std::cerr << "executor-tool: " << msg << "\n";
    std::exit(1);
}

constexpr LONGINT rootDirID = 2;
constexpr int sectorBytes = 512;
/* An 800K floppy, the smallest image made. */
constexpr int minSectors = 1600;

size_t writeToFd(int fd, const void *buf, size_t len)
{
    return ::write(fd, buf, len);
}

std::string pstring(const unsigned char *p)
{
    return std::string((const char *)p + 1, p[0]);
}

LONGINT forkSize(const FSSpec &f, bool resource)
{
    GUEST<INTEGER> ref;
    OSErr err = resource ? HOpenRF(f.vRefNum, f.parID, f.name, fsRdPerm, &ref)
                         : HOpenDF(f.vRefNum, f.parID, f.name, fsRdPerm, &ref);
    if(err != noErr)
        return 0;
    GUEST<LONGINT> eof = 0;
    GetEOF(ref, &eof);
    FSClose(ref);
    return eof;
}

void copyFork(const FSSpec &from, INTEGER vRefNum, LONGINT dirID, ConstStringPtr name, bool resource)
{
    GUEST<INTEGER> in, out;
    OSErr err = resource ? HOpenRF(from.vRefNum, from.parID, from.name, fsRdPerm, &in)
                         : HOpenDF(from.vRefNum, from.parID, from.name, fsRdPerm, &in);
    if(err != noErr)
        return;  // no such fork
    err = resource ? HOpenRF(vRefNum, dirID, name, fsRdWrPerm, &out)
                   : HOpenDF(vRefNum, dirID, name, fsRdWrPerm, &out);
    if(err != noErr)
        die("mkdisk: cannot open the copy of '" + pstring(name) + "' (" + std::to_string(err) + ")");

    /* Copy through guest memory: File Manager buffers must be addressable
     * by the guest. */
    constexpr LONGINT chunk = 32 * 1024;
    Ptr buffer = NewPtr(chunk);
    for(;;)
    {
        GUEST<LONGINT> count = chunk;
        OSErr readErr = FSRead(in, &count, buffer);
        if(count > 0)
        {
            GUEST<LONGINT> written = count;
            if(FSWrite(out, &written, buffer) != noErr || written != count)
                die("mkdisk: the disk is full");
        }
        if(readErr != noErr)
            break;  // eofErr ends the fork
    }
    DisposePtr(buffer);
    FSClose(in);
    FSClose(out);
}

/* The directory ID of `f` if it is a folder. */
std::optional<LONGINT> folderID(const FSSpec &f)
{
    Str255 name;
    std::memcpy(name, f.name, f.name[0] + 1);
    CInfoPBRec pb = {};
    pb.hFileInfo.ioNamePtr = name;
    pb.hFileInfo.ioVRefNum = f.vRefNum;
    pb.hFileInfo.ioDirID = f.parID;
    if(PBGetCatInfo(&pb, false) != noErr || !(pb.hFileInfo.ioFlAttrib & ATTRIB_ISADIR))
        return std::nullopt;
    return LONGINT(pb.dirInfo.ioDrDirID);
}

/* Everything directly in folder `dirID` of volume `vRefNum`. */
std::vector<FSSpec> contents(INTEGER vRefNum, LONGINT dirID)
{
    std::vector<FSSpec> found;
    for(INTEGER index = 1;; index++)
    {
        Str255 name = { 0 };
        CInfoPBRec pb = {};
        pb.hFileInfo.ioNamePtr = name;
        pb.hFileInfo.ioVRefNum = vRefNum;
        pb.hFileInfo.ioDirID = dirID;
        pb.hFileInfo.ioFDirIndex = index;
        if(PBGetCatInfo(&pb, false) != noErr)
            break;
        FSSpec child = {};
        child.vRefNum = vRefNum;
        child.parID = dirID;
        std::memcpy(child.name, name, name[0] + 1);
        found.push_back(child);
    }
    return found;
}

/* The bytes in `f`'s forks, or in everything inside it if it is a folder. */
uint64_t treeBytes(const FSSpec &listed)
{
    FSSpec f = listed;
    if(auto id = folderID(f))
    {
        uint64_t bytes = 0;
        for(const FSSpec &child : contents(f.vRefNum, *id))
            bytes += treeBytes(child);
        return bytes;
    }
    return forkSize(f, false) + forkSize(f, true);
}

/* Copies `listed` into folder `dirID` of volume `vRefNum`: a file with its
 * forks and Finder information, or a folder with everything in it. `path`
 * names it for the listing. */
void copyTree(const FSSpec &listed, INTEGER vRefNum, LONGINT dirID, const std::string &path)
{
    /* Traps take guest-addressable pointers: the stack is, a vector's heap
     * storage is not. */
    FSSpec f = listed;
    if(auto id = folderID(f))
    {
        HParamBlockRec pb = {};
        pb.fileParam.ioNamePtr = (StringPtr)f.name;
        pb.fileParam.ioVRefNum = vRefNum;
        pb.fileParam.ioDirID = dirID;
        OSErr err = PBDirCreate(&pb, false);
        if(err != noErr)
            die("mkdisk: cannot create the folder '" + path + "' (" + std::to_string(err) + ")");
        LONGINT created = pb.fileParam.ioDirID;  // the new folder's ID comes back here
        std::cout << path << ":\n";
        for(const FSSpec &child : contents(f.vRefNum, *id))
            copyTree(child, vRefNum, created, path + ":" + pstring(child.name));
        return;
    }
    FInfo info;
    if(HGetFInfo(f.vRefNum, f.parID, f.name, &info) != noErr)
        die("mkdisk: cannot read the Finder information of '" + path + "'");
    OSErr err = HCreate(vRefNum, dirID, f.name, info.fdCreator, info.fdType);
    if(err != noErr)
        die("mkdisk: cannot create '" + path + "' (" + std::to_string(err) + ")");
    copyFork(f, vRefNum, dirID, f.name, false);
    copyFork(f, vRefNum, dirID, f.name, true);

    HParamBlockRec pb = {};
    pb.fileParam.ioNamePtr = (StringPtr)f.name;
    pb.fileParam.ioVRefNum = vRefNum;
    pb.fileParam.ioDirID = dirID;
    if(PBHGetFInfo(&pb, false) == noErr)
    {
        pb.fileParam.ioFlFndrInfo.fdFlags = info.fdFlags;
        pb.fileParam.ioDirID = dirID;
        PBHSetFInfo(&pb, false);
    }
    std::cout << path << "\n";
}

std::optional<INTEGER> mount(const std::string &image)
{
    GUEST<LONGINT> message;
    ROMlib_openharddisk(image.c_str(), &message);
    LONGINT m = message;
    if(m == 0 || (m >> 16) != noErr)
        return std::nullopt;
    HVCB *vcb = ROMlib_vcbbydrive(INTEGER(m & 0xFFFF));
    if(!vcb)
        return std::nullopt;
    return INTEGER(vcb->vcbVRefNum);
}
}

void cmdMkdisk(const std::vector<std::string> &args)
{
    if(args.size() < 3)
        die("usage: executor-tool mkdisk <image> <volume name> <file>...");
    const std::string &image = args[0];
    const std::string &volumeName = args[1];
    if(volumeName.empty() || volumeName.size() > 27)
        die("mkdisk: a volume name has 1 to 27 characters");

    std::vector<FSSpec> files;
    uint64_t bytes = 0;
    for(size_t i = 2; i < args.size(); i++)
    {
        auto spec = cmdlinePathToFSSpec(args[i]);
        if(!spec)
            die("mkdisk: cannot find '" + args[i] + "'");
        files.push_back(*spec);
        bytes += treeBytes(*spec);
    }

    /* Room for the files plus the volume's own structures, generously. */
    uint64_t sectors = (bytes + bytes / 8 + 128 * 1024) / sectorBytes + 1;
    int nsecs = int(std::max<uint64_t>(minSectors, sectors));

    int fd = ::open(image.c_str(), O_CREAT | O_TRUNC | O_WRONLY, 0644);
    if(fd < 0)
        die("mkdisk: cannot create '" + image + "'");
    format_disk(GUEST<uint32_t>(0), volumeName.c_str(), nsecs, writeToFd, fd);
    ::close(fd);

    auto vRefNum = mount(image);
    if(!vRefNum)
        die("mkdisk: the new image did not mount");

    for(const FSSpec &listed : files)
        copyTree(listed, *vRefNum, rootDirID, pstring(listed.name));

    if(UnmountVol(nullptr, *vRefNum) != noErr)
        die("mkdisk: could not write the volume back");
}
