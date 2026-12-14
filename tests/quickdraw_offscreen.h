/* Offscreen drawing targets for the QuickDraw tests: a plain GrafPort and a
 * GWorld, each set current while it lives and the previous port restored
 * when it goes. */
#pragma once

#include "compat.h"

#ifdef EXECUTOR
#include <CQuickDraw.h>
#else
#include <Quickdraw.h>
#include <QDOffscreen.h>
#include <Windows.h>
#endif

struct OffscreenPort
{
    GrafPort port;
    Rect r;
    GUEST<GrafPtr> savedPort;

    OffscreenPort(int width = 2, int height = 2)
    {
        GetPort(&savedPort);
        OpenPort(&port);

        short rowBytes = (width + 31) / 31 * 4;
        port.portBits.rowBytes = rowBytes;
        port.portBits.baseAddr = NewPtrClear(rowBytes * height);
        SetRect(&r, 0,0,width,height);
        port.portBits.bounds = r;

        set();
    }

    ~OffscreenPort()
    {
        // ClosePort does not change the current port, so put the previous one
        // back first; otherwise we leave a closed port current.
        SetPort(savedPort);
        ClosePort(&port);
    }

    void set()
    {
        SetPort(&port);
    }

    uint8_t& data(int row, int offset)
    {
        return reinterpret_cast<uint8_t&>(
            port.portBits.baseAddr[row * port.portBits.rowBytes + offset]);
    }
};

struct OffscreenWorld
{
    GWorldPtr world = nullptr;
    Rect r;
    GUEST<CGrafPtr> savedPort;
    GUEST<GDHandle> savedGDevice;

    OffscreenWorld(int depth, int height = 2, int width = 2)
    {
        GetGWorld(&savedPort, &savedGDevice);
        SetRect(&r,0,0,2,2);
        NewGWorld(PTR(world), depth, &r, nullptr, nullptr, 0);
        LockPixels(world->portPixMap);
        set();
    }

    ~OffscreenWorld()
    {
        // SetGWorld changed the current port and device; restore them before
        // disposing the world so we don't leave the disposed world current.
        SetGWorld(savedPort, savedGDevice);
        DisposeGWorld(world);
    }

    void set()
    {
        SetGWorld(world, nullptr);
    }

    uint8_t& data(int row, int offset)
    {
        Ptr baseAddr = (*world->portPixMap)->baseAddr;
        uint8_t *data = (uint8_t*)baseAddr;
        short rowBytes = (*world->portPixMap)->rowBytes;
        rowBytes &= 0x3FFF;

        return data[row * rowBytes + offset];
    }

    uint16_t data16(int row, int offset)
    {
        return data(row, offset*2) * 256 + data(row, offset*2+1);
    }
    uint32_t data32(int row, int offset)
    {
        return data16(row, offset*2) * 65536 + data16(row, offset*2+1);
    }
};
