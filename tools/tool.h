/* What executor-tool's commands share: a fatal error, argument parsing,
 * paths and volumes, and resource files. Each family of commands has a file
 * of its own: files.cpp (volumes, ls), resources.cpp (types, res, dump),
 * disassemble.cpp (dis, disres) and mkdisk.cpp (mkdisk). */
#pragma once

#include <base/common.h>
#include <file/file.h>
#include <hfs/hfs.h>

#include <FileMgr.h>
#include <ResourceMgr.h>

#include <cstdint>
#include <optional>
#include <string>
#include <vector>

namespace tool
{
using Args = std::vector<std::string>;

/* --lowmem: name low-memory globals in disassembled address operands. */
extern bool g_lowmem;

[[noreturn]] void die(const std::string &msg);

std::string fourcc(Executor::ResType t);
bool parseResType(const std::string &s, Executor::ResType &out);
bool parseId(const std::string &s, int16_t &out);
bool parseU32(const std::string &s, uint32_t &out);
std::string pstring(const uint8_t *p);

std::optional<Executor::FSSpec> resolvePath(const std::string &path);
std::vector<Executor::VCBExtra *> volumes();
/* Mount a disk image; returns the vRefNum of the newly mounted volume (or
 * std::nullopt). */
std::optional<Executor::INTEGER> mountImage(const std::string &path);

/* RAII wrapper: opens a resource file and closes it again. */
class ResFile
{
public:
    explicit ResFile(const std::string &path);
    ~ResFile();

    Executor::INTEGER ref() const { return ref_; }

private:
    Executor::INTEGER ref_ = -1;
};

/* The bytes of resource `t`:`id` in the current resource file. */
std::vector<uint8_t> getResourceBytes(Executor::ResType t, int16_t id);

void cmdVolumes();
void cmdLs(const Args &args);
void cmdTypes(const Args &args);
void cmdRes(const Args &args);
void cmdDump(const Args &args);
void cmdDis(const Args &args);
void cmdDisRes(const Args &args);
void cmdMkdisk(const Args &args);
void cmdInstall(const Args &args);
}
