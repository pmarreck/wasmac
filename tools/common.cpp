/* executor-tool's shared helpers (tool.h). */

#include "tool.h"

#include <MemoryMgr.h>

#include <cstdlib>
#include <iostream>
#include <set>

using namespace Executor;

namespace tool
{
void die(const std::string &msg)
{
    std::cerr << "executor-tool: " << msg << "\n";
    std::exit(1);
}

std::string fourcc(ResType t)
{
    std::string s(4, '.');
    s[0] = (t >> 24) & 0xFF;
    s[1] = (t >> 16) & 0xFF;
    s[2] = (t >> 8) & 0xFF;
    s[3] = t & 0xFF;
    return s;
}

bool parseResType(const std::string &s, ResType &out)
{
    if(s.size() == 4)
    {
        out = ((uint32_t)(uint8_t)s[0] << 24) | ((uint32_t)(uint8_t)s[1] << 16) | ((uint32_t)(uint8_t)s[2] << 8) | (uint8_t)s[3];
        return true;
    }
    if(s.size() > 2 && s[0] == '0' && (s[1] == 'x' || s[1] == 'X'))
    {
        out = std::strtoul(s.c_str(), nullptr, 16);
        return true;
    }
    return false;
}

bool parseId(const std::string &s, int16_t &out)
{
    char *end = nullptr;
    long v = std::strtol(s.c_str(), &end, 0);
    if(!end || *end || v < -32768 || v > 65535)
        return false;
    out = (int16_t)v;
    return true;
}

bool parseU32(const std::string &s, uint32_t &out)
{
    if(s.empty())
        return false;
    char *end = nullptr;
    unsigned long v = std::strtoul(s.c_str(), &end, 16);   /* default: hex */
    if(!end || *end)
        return false;
    out = (uint32_t)v;
    return true;
}

std::string pstring(const uint8_t *p)
{
    return std::string((const char *)p + 1, p[0]);
}

std::optional<FSSpec> resolvePath(const std::string &path)
{
    return cmdlinePathToFSSpec(path);
}

std::vector<VCBExtra *> volumes()
{
    std::vector<VCBExtra *> v;
    for(auto vcb = (VCBExtra *)LM(VCBQHdr).qHead; vcb; vcb = (VCBExtra *)vcb->vcb.qLink)
        v.push_back(vcb);
    return v;
}

/* Mount a disk image; returns the vRefNum of the newly mounted volume (or
 * std::nullopt). */
std::optional<INTEGER> mountImage(const std::string &path)
{
    std::set<INTEGER> before;
    for(auto vcb : volumes())
        before.insert(vcb->vcb.vcbVRefNum);

    GUEST<LONGINT> msg;
    ROMlib_openharddisk(path.c_str(), &msg);

    for(auto vcb : volumes())
        if(!before.count(vcb->vcb.vcbVRefNum))
            return vcb->vcb.vcbVRefNum;

    return std::nullopt;
}

ResFile::ResFile(const std::string &path)
{
    auto spec = resolvePath(path);
    if(!spec)
        die("cannot resolve resource file '" + path + "'");
    ref_ = FSpOpenResFile(&*spec, fsRdPerm);
    if(ref_ == -1)
        die("cannot open resource file '" + path + "' (ResError " + std::to_string(ResError()) + ")");
}

ResFile::~ResFile()
{
    if(ref_ != -1)
        CloseResFile(ref_);
}

std::vector<uint8_t> getResourceBytes(ResType t, int16_t id)
{
    /* NB: GetResource() deliberately redirects 'PACK' lookups (Executor's
     * ResEdit "icky hack"), so use the current-file-only Get1Resource(). */
    Handle h = Get1Resource(t, id);
    if(!h)
        die("resource '" + fourcc(t) + "':" + std::to_string(id) + " not found");

    LoadResource(h);
    HLock(h);
    Size n = GetHandleSize(h);
    const uint8_t *p = (const uint8_t *)*h;
    return std::vector<uint8_t>(p, p + n);
}
}
