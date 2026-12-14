/* executor-tool dis and disres: 68K disassembly of a host file or a
 * resource, through cxmon's disassembler, so the output has the usual MacOS
 * syntax and A-line trap numbers are replaced by their names. */

#include "tool.h"

#include <mon.h>
#include <disass/dis-asm.h>

#include <algorithm>
#include <cstdarg>
#include <cstdio>
#include <fstream>
#include <iostream>
#include <iterator>


/* defined in cxmon's mon_disass.cpp; controls generic_print_address()'s
 * substitution of low-memory global names */
extern "C" 
{
    extern bool lookup_lowmem;
}

using namespace Executor;

namespace tool
{
bool g_lowmem = false;

/* ------------------------------------------------------------------ */
/* sub-commands: dis / disres                                          */
/* ------------------------------------------------------------------ */

namespace
{
    std::vector<uint8_t> g_code;

    uint32_t readCode(mon_addr_t adr)
    {
        return adr < g_code.size() ? g_code[adr] : 0;
    }

    std::string g_text;

    int appendText(std::string *out, const char *fmt, ...)
    {
        char buf[1024];
        va_list ap;
        va_start(ap, fmt);
        int n = std::vsnprintf(buf, sizeof buf, fmt, ap);
        va_end(ap);
        if(n > 0)
            out->append(buf, std::min<size_t>(n, sizeof buf - 1));
        return n;
    }

    /* Print addresses numerically.  cxmon's own generic_print_address()
     * substitutes low-memory global names for *any* address in 0x100..0x3000,
     * which for a blob disassembled at offset 0 would mislabel branch targets
     * too; that behavior is available via --lowmem.  A-line traps are always
     * named (via mon_macos_mode). */
    void printAddressNumber(bfd_vma addr, disassemble_info *info)
    {
        info->fprintf_func(info->stream, "$%08x", (unsigned)addr);
    }

    void disassemble(const std::vector<uint8_t> &code, uint32_t start, uint32_t end)
    {
        if(code.empty())
        {
            std::cerr << "(empty)\n";
            return;
        }

        g_code = code;
        mon_read_byte = readCode;
        mon_macos_mode = true;    /* name A-line traps */

        uint32_t last = code.size() - 1;
        if(end > last)
            end = last;

        for(uint32_t pc = start; pc <= end;)
        {
            g_text.clear();
            disassemble_info info;
            INIT_DISASSEMBLE_INFO(info, &g_text, (fprintf_ftype)appendText);
            if(g_lowmem)
            {
                lookup_lowmem = true;
                info.print_address_func = generic_print_address;
            }
            else
                info.print_address_func = printAddressNumber;

            int n = print_insn_m68k(pc, &info);

            std::printf("%08x: ", pc);
            for(int i = 0; i < 6; i += 2)
                if(n > i)
                    std::printf("%04x ", mon_read_half(pc + i));
                else
                    std::printf("     ");
            if(n == 8)
                std::printf("%04x\t", mon_read_half(pc + 6));
            else if(n > 8)
                std::printf("...\t");
            else
                std::printf("   \t");
            std::puts(g_text.c_str());

            pc += (n > 0 ? n : 2);
        }
    }

    std::vector<uint8_t> readHostFile(const std::string &path)
    {
        std::ifstream in(path, std::ios::binary);
        if(!in)
            die("cannot read '" + path + "'");
        return std::vector<uint8_t>(std::istreambuf_iterator<char>(in),
                                    std::istreambuf_iterator<char>());
    }

    void parseRange(const std::vector<std::string> &args, size_t first,
                    uint32_t &start, uint32_t &end, size_t size)
    {
        start = 0;
        end = size ? size - 1 : 0;
        if(args.size() > first && !args[first].empty())
            if(!parseU32(args[first], start))
                die("bad start address '" + args[first] + "'");
        if(args.size() > first + 1 && !args[first + 1].empty())
            if(!parseU32(args[first + 1], end))
                die("bad end address '" + args[first + 1] + "'");
    }
}

void cmdDis(const std::vector<std::string> &args)
{
    if(args.empty() || args.size() > 3)
        die("usage: executor-tool dis <hostfile> [<start>] [<end>]");

    auto code = readHostFile(args[0]);
    uint32_t start, end;
    parseRange(args, 1, start, end, code.size());
    disassemble(code, start, end);
}

void cmdDisRes(const std::vector<std::string> &args)
{
    if(args.size() < 3 || args.size() > 5)
        die("usage: executor-tool disres <file> <type> <id> [<start>] [<end>]");

    ResType t;
    int16_t id;
    if(!parseResType(args[1], t))
        die("bad resource type '" + args[1] + "'");
    if(!parseId(args[2], id))
        die("bad resource id '" + args[2] + "'");

    ResFile rf(args[0]);
    auto code = getResourceBytes(t, id);

    uint32_t start, end;
    parseRange(args, 3, start, end, code.size());
    disassemble(code, start, end);
}
}
