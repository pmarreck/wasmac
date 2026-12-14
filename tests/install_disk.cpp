/* Installing a floppy's image on a new hard disk (file/hostdisk.cpp,
 * Executor::installDisk): what the page does for a game that refuses to run
 * from its original floppy. */

#include "gtest/gtest.h"

#include <FileMgr.h>
#include <file/file.h>
#include <file/hostdisk.h>
#include <hfs/hfs.h>
#include <mkvol/mkvol.h>
#include <rsys/filesystem.h>
#include <util/macstrings.h>

#include <fcntl.h>
#include <unistd.h>

#include <fstream>
#include <stdexcept>
#include <string>
#include <vector>

using namespace Executor;

extern fs::path ExecutorTestTempDir;

namespace
{
constexpr LONGINT rootDirID = 2;

size_t writeToFd(int fd, const void *buf, size_t len)
{
    return ::write(fd, buf, len);
}

struct PName
{
    Str255 p;
    explicit PName(const std::string &name)
    {
        assignPString(p, toMacRoman(std::u32string(name.begin(), name.end())));
    }
};

INTEGER mount(const fs::path &image)
{
    GUEST<LONGINT> message;
    ROMlib_openharddisk(image.string().c_str(), &message);
    LONGINT m = message;
    EXPECT_EQ(noErr, m >> 16);
    HVCB *vcb = m ? ROMlib_vcbbydrive(INTEGER(m & 0xFFFF)) : nullptr;
    EXPECT_NE(nullptr, vcb);
    return vcb ? INTEGER(vcb->vcbVRefNum) : 0;
}

LONGINT makeFolder(INTEGER vRefNum, LONGINT dirID, const std::string &name)
{
    PName p(name);
    HParamBlockRec pb = {};
    pb.fileParam.ioNamePtr = p.p;
    pb.fileParam.ioVRefNum = vRefNum;
    pb.fileParam.ioDirID = dirID;
    EXPECT_EQ(noErr, PBDirCreate(&pb, false));
    return pb.fileParam.ioDirID;
}

void writeFork(INTEGER vRefNum, LONGINT dirID, const std::string &name, bool resource,
               const std::string &bytes)
{
    PName p(name);
    GUEST<INTEGER> ref;
    ASSERT_EQ(noErr, resource ? HOpenRF(vRefNum, dirID, p.p, fsRdWrPerm, &ref)
                              : HOpenDF(vRefNum, dirID, p.p, fsRdWrPerm, &ref));
    char buffer[256];  // on the stack, so the guest can address it
    ASSERT_LE(bytes.size(), sizeof buffer);
    std::copy(bytes.begin(), bytes.end(), buffer);
    GUEST<LONGINT> count = LONGINT(bytes.size());
    EXPECT_EQ(noErr, FSWrite(ref, &count, buffer));
    FSClose(ref);
}

std::string readFork(INTEGER vRefNum, LONGINT dirID, const std::string &name, bool resource)
{
    PName p(name);
    GUEST<INTEGER> ref;
    OSErr err = resource ? HOpenRF(vRefNum, dirID, p.p, fsRdPerm, &ref)
                         : HOpenDF(vRefNum, dirID, p.p, fsRdPerm, &ref);
    if(err != noErr)
        return "(cannot open: " + std::to_string(err) + ")";
    char buffer[256];
    GUEST<LONGINT> count = LONGINT(sizeof buffer);
    FSRead(ref, &count, buffer);
    FSClose(ref);
    return std::string(buffer, LONGINT(count));
}

void makeFile(INTEGER vRefNum, LONGINT dirID, const std::string &name, OSType type,
              OSType creator, const std::string &data, const std::string &resource)
{
    PName p(name);
    ASSERT_EQ(noErr, HCreate(vRefNum, dirID, p.p, creator, type));
    writeFork(vRefNum, dirID, name, false, data);
    writeFork(vRefNum, dirID, name, true, resource);
}

/* Names in folder `dirID`, in catalog order, folders with a colon. */
std::vector<std::string> listing(INTEGER vRefNum, LONGINT dirID)
{
    std::vector<std::string> names;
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
        bool folder = pb.hFileInfo.ioFlAttrib & ATTRIB_ISADIR;
        names.push_back(std::string((const char *)name + 1, name[0]) + (folder ? ":" : ""));
    }
    return names;
}

LONGINT folderIn(INTEGER vRefNum, LONGINT dirID, const std::string &name)
{
    PName p(name);
    CInfoPBRec pb = {};
    pb.hFileInfo.ioNamePtr = p.p;
    pb.hFileInfo.ioVRefNum = vRefNum;
    pb.hFileInfo.ioDirID = dirID;
    EXPECT_EQ(noErr, PBGetCatInfo(&pb, false));
    return pb.dirInfo.ioDrDirID;
}

std::string volumeName(INTEGER vRefNum)
{
    Str255 name = { 0 };
    HParamBlockRec pb = {};
    pb.volumeParam.ioNamePtr = name;
    pb.volumeParam.ioVRefNum = vRefNum;
    EXPECT_EQ(noErr, PBHGetVInfo(&pb, false));
    return std::string((const char *)name + 1, name[0]);
}

/* Whether a volume named `name` is mounted, going through them all by
 * index. */
bool mounted(const std::string &name)
{
    for(INTEGER index = 1;; index++)
    {
        Str255 volume = { 0 };
        HParamBlockRec pb = {};
        pb.volumeParam.ioNamePtr = volume;
        pb.volumeParam.ioVolIndex = index;
        if(PBHGetVInfo(&pb, false) != noErr)
            return false;
        if(std::string((const char *)volume + 1, volume[0]) == name)
            return true;
    }
}

/* An 800K floppy named "Hellcats", as its game knows it: the game at the
 * root, its data in a folder. */
fs::path hellcatsFloppy()
{
    fs::path path = ExecutorTestTempDir / "hellcats-floppy.dsk";
    int fd = ::open(path.string().c_str(), O_CREAT | O_TRUNC | O_WRONLY, 0644);
    EXPECT_GE(fd, 0);
    format_disk(GUEST<uint32_t>(0), "Hellcats", 1600, writeToFd, fd);
    ::close(fd);

    INTEGER v = mount(path);
    makeFile(v, rootDirID, "Hellcats Over the Pacific", "APPL"_4, "HCAT"_4, "game code", "game resources");
    LONGINT pilots = makeFolder(v, rootDirID, "Pilots");
    makeFile(v, pilots, "Roster", "DATA"_4, "HCAT"_4, "Ace, Buzz", "");
    EXPECT_EQ(noErr, UnmountVol(nullptr, v));
    return path;
}
}

TEST(InstallDisk, theFloppysFilesGoInAFolderNamedLikeIt)
{
    fs::path floppy = hellcatsFloppy();
    fs::path image = ExecutorTestTempDir / "hellcats-installed.dsk";
    std::vector<std::string> listed;
    installDisk(image.string(), "Macintosh HD", floppy.string(),
                [&](const std::string &path) { listed.push_back(path); });

    EXPECT_EQ((std::vector<std::string>{ "Hellcats:", "Hellcats:Hellcats Over the Pacific",
                                         "Hellcats:Pilots:", "Hellcats:Pilots:Roster" }),
              listed);

    INTEGER v = mount(image);
    ASSERT_NE(0, v);
    EXPECT_EQ("Macintosh HD", volumeName(v));
    /* Its own Desktop file, from formatting; the floppy's is not copied. */
    EXPECT_EQ((std::vector<std::string>{ "Desktop", "Hellcats:" }), listing(v, rootDirID));
    LONGINT folder = folderIn(v, rootDirID, "Hellcats");
    EXPECT_EQ((std::vector<std::string>{ "Hellcats Over the Pacific", "Pilots:" }), listing(v, folder));

    PName game("Hellcats Over the Pacific");
    FInfo info;
    ASSERT_EQ(noErr, HGetFInfo(v, folder, game.p, &info));
    EXPECT_EQ("APPL"_4, OSType(info.fdType));
    EXPECT_EQ("HCAT"_4, OSType(info.fdCreator));
    EXPECT_EQ("game code", readFork(v, folder, "Hellcats Over the Pacific", false));
    EXPECT_EQ("game resources", readFork(v, folder, "Hellcats Over the Pacific", true));
    EXPECT_EQ("Ace, Buzz", readFork(v, folderIn(v, folder, "Pilots"), "Roster", false));
    EXPECT_EQ(noErr, UnmountVol(nullptr, v));
}

TEST(InstallDisk, theFloppyIsLeftUnmountedAndWhole)
{
    fs::path floppy = hellcatsFloppy();
    installDisk((ExecutorTestTempDir / "installed-again.dsk").string(), "Installed Test",
                floppy.string(), [](const std::string &) {});
    EXPECT_FALSE(mounted("Hellcats"));
    EXPECT_FALSE(mounted("Installed Test"));

    INTEGER v = mount(floppy);
    ASSERT_NE(0, v);
    EXPECT_TRUE(mounted("Hellcats"));  // the check above sees a mounted one
    EXPECT_EQ("Hellcats", volumeName(v));
    EXPECT_EQ((std::vector<std::string>{ "Desktop", "Hellcats Over the Pacific", "Pilots:" }),
              listing(v, rootDirID));
    EXPECT_EQ(noErr, UnmountVol(nullptr, v));
}

TEST(InstallDisk, aFileThatIsNoVolumeIsRefused)
{
    fs::path notADisk = ExecutorTestTempDir / "not-a-disk.dsk";
    std::ofstream(notADisk) << std::string(819200, 'x');
    EXPECT_THROW(installDisk((ExecutorTestTempDir / "never.dsk").string(), "Macintosh HD",
                             notADisk.string(), [](const std::string &) {}),
                 std::runtime_error);
}
