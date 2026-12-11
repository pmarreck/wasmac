/* Launching the application on a disk image (file/diskimageapp.cpp). */

#include "gtest/gtest.h"

#include <FileMgr.h>
#include <file/diskimageapp.h>
#include <hfs/hfs.h>
#include <mkvol/mkvol.h>
#include <rsys/filesystem.h>
#include <util/macstrings.h>

#include <fcntl.h>
#include <unistd.h>

#include <fstream>

using namespace Executor;

extern fs::path ExecutorTestTempDir;

namespace
{
constexpr LONGINT rootDirID = 2;

size_t writeToFd(int fd, const void *buf, size_t len)
{
    return ::write(fd, buf, len);
}

/* An empty 800K HFS volume image named `name`. */
fs::path formattedImage(const char *file, const char *name)
{
    fs::path path = ExecutorTestTempDir / file;
    int fd = ::open(path.string().c_str(), O_CREAT | O_TRUNC | O_WRONLY, 0644);
    EXPECT_GE(fd, 0);
    format_disk(GUEST<uint32_t>(0), name, 1600, writeToFd, fd);
    ::close(fd);

    /* An 800K HFS volume: 1600 sectors, signature 'BD' at byte 1024. */
    std::ifstream in(path, std::ios::binary);
    std::string bytes((std::istreambuf_iterator<char>(in)), {});
    EXPECT_EQ(819200u, bytes.size());
    EXPECT_EQ("BD", bytes.size() > 1026 ? bytes.substr(1024, 2) : "");
    return path;
}

/* The volume's vRefNum, or 0 when the image did not mount. */
INTEGER mount(const fs::path &image)
{
    GUEST<LONGINT> message;
    ROMlib_openharddisk(image.string().c_str(), &message);
    LONGINT m = message;
    EXPECT_NE(0, m);
    EXPECT_EQ(noErr, m >> 16);
    HVCB *vcb = ROMlib_vcbbydrive(INTEGER(m & 0xFFFF));
    EXPECT_NE(nullptr, vcb);
    return vcb ? INTEGER(vcb->vcbVRefNum) : 0;
}

void create(INTEGER vRefNum, LONGINT dirID, const char *name, OSType type)
{
    mac_string pname = toMacRoman(std::u32string(name, name + strlen(name)));
    Str255 p;
    assignPString(p, pname);
    ASSERT_EQ(noErr, HCreate(vRefNum, dirID, p, "TEST"_4, type));
}

LONGINT createFolder(INTEGER vRefNum, const char *name)
{
    mac_string pname = toMacRoman(std::u32string(name, name + strlen(name)));
    Str255 p;
    assignPString(p, pname);
    HParamBlockRec pb = {};
    pb.fileParam.ioNamePtr = p;
    pb.fileParam.ioVRefNum = vRefNum;
    pb.fileParam.ioDirID = rootDirID;
    EXPECT_EQ(noErr, PBDirCreate(&pb, false));
    return pb.fileParam.ioDirID;
}

std::string name(const FSSpec &spec)
{
    return std::string((const char *)spec.name + 1, spec.name[0]);
}
}

TEST(DiskImageApp, findsTheApplicationBreadthFirst)
{
    INTEGER v = mount(formattedImage("search.dsk", "Search Test"));
    ASSERT_NE(0, v);
    create(v, rootDirID, "Read Me", "TEXT"_4);
    LONGINT game = createFolder(v, "Game");
    create(v, game, "Puck", "APPL"_4);
    LONGINT deeper = createFolder(v, "Zzz");
    create(v, deeper, "Aardvark", "APPL"_4);

    auto app = applicationOnVolume(v);
    ASSERT_TRUE(app);
    EXPECT_EQ("Puck", name(*app)) << "first folder in catalog order";
    EXPECT_EQ(game, app->parID);

    create(v, rootDirID, "Zebra", "APPL"_4);
    app = applicationOnVolume(v);
    ASSERT_TRUE(app);
    EXPECT_EQ("Zebra", name(*app)) << "the root directory comes first";
}

TEST(DiskImageApp, volumeWithoutAnApplication)
{
    INTEGER v = mount(formattedImage("empty.dsk", "No Apps"));
    ASSERT_NE(0, v);
    create(v, rootDirID, "Letter", "TEXT"_4);
    EXPECT_FALSE(applicationOnVolume(v));
}

TEST(DiskImageApp, launchesFromAFreshImage)
{
    fs::path image = formattedImage("launch.dsk", "Launch Test");
    INTEGER v = mount(image);
    ASSERT_NE(0, v);
    create(v, rootDirID, "Game", "APPL"_4);
    ASSERT_EQ(noErr, UnmountVol(nullptr, v));

    auto app = applicationOnDiskImage(image.string());
    ASSERT_TRUE(app);
    EXPECT_EQ("Game", name(*app));
}

TEST(DiskImageApp, otherFilesAreNotImages)
{
    fs::path text = ExecutorTestTempDir / "notes.txt";
    std::ofstream(text) << "not a disk image\n";
    EXPECT_FALSE(applicationOnDiskImage(text.string()));
}

TEST(DiskImageApp, findsAnApplicationByItsPath)
{
    INTEGER v = mount(formattedImage("paths.dsk", "Path Test"));
    ASSERT_NE(0, v);
    create(v, rootDirID, "Installer", "APPL"_4);
    LONGINT game = createFolder(v, "Game");
    create(v, game, "Play Me", "APPL"_4);
    create(v, game, "Notes", "TEXT"_4);

    auto app = applicationAtPath(v, "Game:Play Me");
    ASSERT_TRUE(app);
    EXPECT_EQ("Play Me", name(*app));
    EXPECT_EQ(game, app->parID);
    app = applicationAtPath(v, "Installer");
    ASSERT_TRUE(app);
    EXPECT_EQ(rootDirID, app->parID);

    EXPECT_FALSE(applicationAtPath(v, "Game:Notes")) << "not an application";
    EXPECT_FALSE(applicationAtPath(v, "Game")) << "a folder";
    EXPECT_FALSE(applicationAtPath(v, "Game:Missing"));
    EXPECT_FALSE(applicationAtPath(v, "Installer:Play Me")) << "a file is not a folder";
    EXPECT_FALSE(applicationAtPath(v, "")) << "no name";
    EXPECT_FALSE(applicationAtPath(v, "Game:")) << "no name at the end";
}

TEST(DiskImageApp, launchesTheNamedApplication)
{
    fs::path image = formattedImage("named.dsk", "Named Test");
    INTEGER v = mount(image);
    ASSERT_NE(0, v);
    create(v, rootDirID, "Patcher", "APPL"_4);
    LONGINT game = createFolder(v, "Game");
    create(v, game, "The Game", "APPL"_4);
    ASSERT_EQ(noErr, UnmountVol(nullptr, v));

    ROMlib_diskApplication = "Game:The Game";
    auto app = applicationOnDiskImage(image.string());
    ASSERT_TRUE(app);
    EXPECT_EQ("The Game", name(*app));
    ASSERT_EQ(noErr, UnmountVol(nullptr, app->vRefNum));

    ROMlib_diskApplication = "Game:Gone";
    app = applicationOnDiskImage(image.string());
    ROMlib_diskApplication.clear();
    ASSERT_TRUE(app);
    EXPECT_EQ("Patcher", name(*app)) << "a missing one falls back to the first";
}
