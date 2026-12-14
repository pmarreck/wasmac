/* Disks made from host files (see hostdisk.h): Executor started for file
 * work alone, and HFS images holding host files and folders. Used by
 * executor-tool mkdisk and by the browser front end. */

#include <file/hostdisk.h>

#include <base/common.h>
#include <base/traps.h>
#include <mman/mman.h>
#include <rsys/executor.h>
#include <FileMgr.h>
#include <MemoryMgr.h>
#include <ResourceMgr.h>
#include <file/file.h>
#include <hfs/hfs.h>
#include <mkvol/mkvol.h>
#include <res/resource.h>
#include <rsys/filesystem.h>
#include <syn68k_public.h>

#include <fcntl.h>
#include <unistd.h>

#include <algorithm>
#include <cstring>
#include <optional>
#include <stdexcept>
#include <string>
#include <vector>

using namespace Executor;

void Executor::initForFileWork(char *stackMarker)
{
    InitMemory(stackMarker);
    initialize_68k_emulator(nullptr, false, (uint32_t *)SYN68K_TO_US(0), 0);
    traps::init(false);
    InitLowMem();
    EM_A5 = EM_A7 = ptr_to_longint(LM(MemTop) - 4);

    /* Sets up the FCBs, mounts the host root as a LocalVolume, mounts
     * anything in $MacVolumes, and locates the (built-in) System file. */
    ROMlib_fileinit();

    /* Minimal Resource Manager start-up.  We deliberately do *not* call
     * InitResources(), which opens the boot volume's System file and
     * exit()s if it is missing. */
    LM(TopMapHndl) = nullptr;
    LM(SysMapHndl) = nullptr;
    LM(SysMap) = 0;
    LM(CurMap) = 0;
    ROMlib_setreserr(noErr);
    SetResLoad(true);
}

namespace
{
[[noreturn]] void fail(const std::string &msg)
{
    throw std::runtime_error(msg);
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
        fail("cannot open the copy of '" + pstring(name) + "' (" + std::to_string(err) + ")");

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
                fail("the disk is full");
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

/* Makes the folder `name` in folder `dirID` of volume `vRefNum`, and
 * returns its ID. `path` names it in the error. */
LONGINT createFolder(INTEGER vRefNum, LONGINT dirID, ConstStringPtr name, const std::string &path)
{
    HParamBlockRec pb = {};
    pb.fileParam.ioNamePtr = (StringPtr)name;
    pb.fileParam.ioVRefNum = vRefNum;
    pb.fileParam.ioDirID = dirID;
    OSErr err = PBDirCreate(&pb, false);
    if(err != noErr)
        fail("cannot create the folder '" + path + "' (" + std::to_string(err) + ")");
    return pb.fileParam.ioDirID;  // the new folder's ID comes back here
}

/* Copies `listed` into folder `dirID` of volume `vRefNum`: a file with its
 * forks and Finder information, or a folder with everything in it. `path`
 * names it for the listing. */
void copyTree(const FSSpec &spec, INTEGER vRefNum, LONGINT dirID, const std::string &path,
              const std::function<void(const std::string &)> &listed)
{
    /* Traps take guest-addressable pointers: the stack is, a vector's heap
     * storage is not. */
    FSSpec f = spec;
    if(auto id = folderID(f))
    {
        LONGINT created = createFolder(vRefNum, dirID, f.name, path);
        listed(path + ":");
        for(const FSSpec &child : contents(f.vRefNum, *id))
            copyTree(child, vRefNum, created, path + ":" + pstring(child.name), listed);
        return;
    }
    FInfo info;
    if(HGetFInfo(f.vRefNum, f.parID, f.name, &info) != noErr)
        fail("cannot read the Finder information of '" + path + "'");
    OSErr err = HCreate(vRefNum, dirID, f.name, info.fdCreator, info.fdType);
    if(err != noErr)
        fail("cannot create '" + path + "' (" + std::to_string(err) + ")");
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
    listed(path);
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

/* Whether `f`, at a volume's root, is the Finder's database of that
 * volume (System 6's Desktop file, System 7's Desktop DB and Desktop DF):
 * the volume's, not part of what is on it. Known by type and creator, as
 * the names may be translated. */
bool desktopDatabase(const FSSpec &spec)
{
    FSSpec f = spec;  // on the stack, for the trap
    FInfo info;
    if(HGetFInfo(f.vRefNum, f.parID, f.name, &info) != noErr)
        return false;
    OSType type = info.fdType, creator = info.fdCreator;
    return (type == "FNDR"_4 && creator == "ERIK"_4)
        || ((type == "BTFL"_4 || type == "DTFL"_4) && creator == "DMGR"_4);
}

/* Formats a new HFS image at `image`, named `volumeName`, with room for
 * `bytes` of files, and mounts it. */
INTEGER formatAndMount(const std::string &image, const std::string &volumeName, uint64_t bytes)
{
    if(volumeName.empty() || volumeName.size() > 27)
        fail("a volume name has 1 to 27 characters");

    /* Room for the files plus the volume's own structures, generously. */
    uint64_t sectors = (bytes + bytes / 8 + 128 * 1024) / sectorBytes + 1;
    int nsecs = int(std::max<uint64_t>(minSectors, sectors));

    int fd = ::open(image.c_str(), O_CREAT | O_TRUNC | O_WRONLY, 0644);
    if(fd < 0)
        fail("cannot create '" + image + "'");
    format_disk(GUEST<uint32_t>(0), volumeName.c_str(), nsecs, writeToFd, fd);
    ::close(fd);

    auto vRefNum = mount(image);
    if(!vRefNum)
        fail("the new image did not mount");
    return *vRefNum;
}

void unmount(INTEGER vRefNum)
{
    if(UnmountVol(nullptr, vRefNum) != noErr)
        fail("could not write the volume back");
}
}

void Executor::makeDisk(const std::string &image, const std::string &volumeName,
                        const std::vector<std::string> &paths,
                        const std::function<void(const std::string &)> &listed)
{
    std::vector<FSSpec> files;
    uint64_t bytes = 0;
    for(const std::string &path : paths)
    {
        auto spec = cmdlinePathToFSSpec(path);
        if(!spec)
            fail("cannot find '" + path + "'");
        files.push_back(*spec);
        bytes += treeBytes(*spec);
    }

    INTEGER vRefNum = formatAndMount(image, volumeName, bytes);
    for(const FSSpec &spec : files)
        copyTree(spec, vRefNum, rootDirID, pstring(spec.name), listed);
    unmount(vRefNum);
}

void Executor::installDisk(const std::string &image, const std::string &volumeName,
                           const std::string &floppy,
                           const std::function<void(const std::string &)> &listed)
{
    auto from = mount(floppy);
    if(!from)
        fail("'" + floppy + "' is not a Mac volume this can read");

    /* The floppy's own name, for the folder its files go in. */
    Str255 name = { 0 };
    HParamBlockRec pb = {};
    pb.volumeParam.ioNamePtr = name;
    pb.volumeParam.ioVRefNum = *from;
    if(PBHGetVInfo(&pb, false) != noErr || name[0] == 0)
        fail("cannot read the name of '" + floppy + "'");

    std::vector<FSSpec> files = contents(*from, rootDirID);
    std::erase_if(files, desktopDatabase);  // the new disk makes its own
    uint64_t bytes = 0;
    for(const FSSpec &spec : files)
        bytes += treeBytes(spec);

    INTEGER vRefNum = formatAndMount(image, volumeName, bytes);
    std::string folder = pstring(name);
    LONGINT folderID = createFolder(vRefNum, rootDirID, name, folder);
    listed(folder + ":");
    for(const FSSpec &spec : files)
        copyTree(spec, vRefNum, folderID, folder + ":" + pstring(spec.name), listed);
    unmount(vRefNum);
    unmount(*from);
}
