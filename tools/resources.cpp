/* executor-tool types, res and dump: a resource file's types, its
 * resources, and one resource's bytes written to a host file. */

#include "tool.h"

#include <cstdio>
#include <fstream>
#include <iostream>

using namespace Executor;

namespace tool
{
/* ------------------------------------------------------------------ */
/* sub-command: types                                                  */
/* ------------------------------------------------------------------ */

void cmdTypes(const std::vector<std::string> &args)
{
    if(args.size() != 1)
        die("usage: executor-tool types <file>");

    ResFile rf(args[0]);

    INTEGER n = CountTypes();
    for(INTEGER i = 1; i <= n; i++)
    {
        GUEST<ResType> t;
        GetIndType(&t, i);
        std::printf("%s  %d\n", fourcc(t).c_str(), (int)CountResources(t));
    }
}

/* ------------------------------------------------------------------ */
/* sub-command: res                                                    */
/* ------------------------------------------------------------------ */

static void listResources(ResType t)
{
    INTEGER n = CountResources(t);
    for(INTEGER i = 1; i <= n; i++)
    {
        Handle h = GetIndResource(t, i);
        if(!h)
            continue;

        GUEST<INTEGER> id;
        GUEST<ResType> type;
        Str255 name = { 0 };
        GetResInfo(h, &id, &type, name);

        std::printf("%s %6d  %6ld  %s\n", fourcc(type).c_str(), (int)id,
                    (long)GetResourceSizeOnDisk(h), pstring(name).c_str());
    }
}

void cmdRes(const std::vector<std::string> &args)
{
    if(args.empty() || args.size() > 2)
        die("usage: executor-tool res <file> [<type>]");

    ResFile rf(args[0]);

    if(args.size() == 2)
    {
        ResType t;
        if(!parseResType(args[1], t))
            die("bad resource type '" + args[1] + "'");
        listResources(t);
    }
    else
    {
        INTEGER n = CountTypes();
        for(INTEGER i = 1; i <= n; i++)
        {
            GUEST<ResType> t;
            GetIndType(&t, i);
            listResources(t);
        }
    }
}

/* ------------------------------------------------------------------ */
/* sub-command: dump                                                   */
/* ------------------------------------------------------------------ */

void cmdDump(const std::vector<std::string> &args)
{
    if(args.size() != 4)
        die("usage: executor-tool dump <file> <type> <id> <outfile>");

    ResType t;
    int16_t id;
    if(!parseResType(args[1], t))
        die("bad resource type '" + args[1] + "'");
    if(!parseId(args[2], id))
        die("bad resource id '" + args[2] + "'");

    ResFile rf(args[0]);
    auto bytes = getResourceBytes(t, id);

    std::ofstream out(args[3], std::ios::binary);
    if(!out)
        die("cannot write '" + args[3] + "'");
    out.write((const char *)bytes.data(), bytes.size());
    std::cerr << "wrote " << bytes.size() << " bytes to " << args[3] << "\n";
}
}
