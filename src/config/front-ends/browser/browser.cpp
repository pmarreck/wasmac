#include "browser.h"
#include "browser_sound.h"

#include <OSEvent.h>
#include <file/hostdisk.h>
#include <prefs/prefs.h>
#include <sound/sounddriver.h>
#include <time/syncint.h>

#include <emscripten.h>

#include <algorithm>
#include <cstdio>
#include <cstring>
#include <string>
#include <chrono>

using namespace Executor;

namespace
{
BrowserVideoDriver *instance = nullptr;

/* Hands control to the page.  The page's Module.wasmacYield(ms) decides when
 * to resume (after painting, after a timeout, or as soon as possible) and
 * returns a promise; without one, a timer resumes after `ms`. */
EM_ASYNC_JS(void, wasmac_yield_to_page, (double maxWaitMs), {
    if (Module.wasmacYield)
        await Module.wasmacYield(maxWaitMs);
    else
        await new Promise(resolve => setTimeout(resolve, maxWaitMs));
});

void hostYield(std::chrono::microseconds maxWait)
{
    if(instance)
        instance->present();
    wasmac_yield_to_page(maxWait.count() / 1000.0);
}

/* Premultiplied 0xAARRGGBB, as the shared blitter writes it, to the R,G,B,A
 * byte order of a canvas ImageData on a little-endian host. */
inline uint32_t argbToRgbaBytes(uint32_t p)
{
    return (p & 0xFF00FF00) | ((p >> 16) & 0xFF) | ((p & 0xFF) << 16);
}
}

BrowserVideoDriver::BrowserVideoDriver(IEventListener *listener, int &, char *[])
    : VideoDriver(listener)
{
    instance = this;
    syncint_set_host_yield(&hostYield);

    /* Sound goes to the page; with a working driver, the Sound Manager
       plays rather than only pretending to. */
    sound_driver = new BrowserSound();
    ROMlib_PretendSound = soundon;
}

BrowserVideoDriver::~BrowserVideoDriver()
{
    syncint_set_host_yield(nullptr);
    if(instance == this)
        instance = nullptr;
}

bool BrowserVideoDriver::setMode(int width, int height, int bpp, bool grayscale_p)
{
    if(width == 0 || height == 0)
    {
        width = framebuffer_.width ? framebuffer_.width : VDRIVER_MIN_SCREEN_WIDTH;
        height = framebuffer_.height ? framebuffer_.height : VDRIVER_MIN_SCREEN_HEIGHT;
    }
    if(bpp == 0)
        bpp = framebuffer_.bpp ? framebuffer_.bpp : 8;

    /* The screen keeps its memory, and so its address, when only the
       depth changes: this 32-bit build's guest sees host addresses. */
    framebuffer_ = framebuffer_.reshaped(width, height, bpp);
    framebuffer_.grayscale = grayscale_p;

    rgba_.assign(size_t(width) * height, 0xFF000000);
    frame_.pixels = uint32_t(uintptr_t(rgba_.data()));
    frame_.width = width;
    frame_.height = height;
    frame_.top = frame_.left = frame_.bottom = frame_.right = 0;
    frame_.serial++;

    {
        std::lock_guard lk(mutex_);
        dirtyRects_.add(0, 0, height, width);
    }

    EM_ASM({ if (Module.wasmacSetMode) Module.wasmacSetMode($0, $1, $2); },
           width, height, bpp);
    return true;
}

void BrowserVideoDriver::setCursor(char *cursor_data, uint16_t cursor_mask[16],
                                   int hotspot_x, int hotspot_y)
{
    /* Both arrive in the Mac's byte order, rows of two bytes. */
    std::memcpy(cursor_.data, cursor_data, sizeof cursor_.data);
    std::memcpy(cursor_.mask, cursor_mask, sizeof cursor_.mask);
    cursor_.hotspotX = hotspot_x;
    cursor_.hotspotY = hotspot_y;
    cursor_.serial++;
}

void BrowserVideoDriver::setCursorVisible(bool show_p)
{
    if(cursor_.visible != int32_t(show_p))
    {
        cursor_.visible = show_p;
        cursor_.serial++;
    }
}

void BrowserVideoDriver::present()
{
    DirtyRects::Rects rects;
    {
        std::lock_guard lk(mutex_);
        if(dirtyRects_.empty())
            return;
        rects = dirtyRects_.getAndClear();
    }

    const int w = width(), h = height();
    updateBuffer(framebuffer_, rgba_.data(), w, h, rects);

    for(const auto &r : rects)
    {
        const int top = std::max(0, int(r.top)), bottom = std::min(h, int(r.bottom));
        const int left = std::max(0, int(r.left)), right = std::min(w, int(r.right));
        if(top >= bottom || left >= right)
            continue;

        for(int y = top; y < bottom; y++)
        {
            uint32_t *row = &rgba_[size_t(y) * w];
            for(int x = left; x < right; x++)
                row[x] = argbToRgbaBytes(row[x]);
        }

        if(frame_.bottom <= frame_.top)
        {
            frame_.top = top;
            frame_.left = left;
            frame_.bottom = bottom;
            frame_.right = right;
        }
        else
        {
            frame_.top = std::min(frame_.top, top);
            frame_.left = std::min(frame_.left, left);
            frame_.bottom = std::max(frame_.bottom, bottom);
            frame_.right = std::max(frame_.right, right);
        }
        frame_.serial++;
    }
}

void BrowserVideoDriver::acknowledgeFrame()
{
    frame_.top = frame_.left = frame_.bottom = frame_.right = 0;
}

void BrowserVideoDriver::endEventLoop()
{
    EM_ASM({ if (Module.wasmacExited) Module.wasmacExited(); });
}

void BrowserVideoDriver::beepAtUser()
{
    EM_ASM({ if (Module.wasmacBeep) Module.wasmacBeep(); });
}

void BrowserVideoDriver::setTitle(const std::string &name)
{
    EM_ASM({ if (Module.wasmacSetTitle) Module.wasmacSetTitle(UTF8ToString($0)); },
           name.c_str());
}

namespace
{
void printListed(const std::string &path)
{
    std::printf("%s\n", path.c_str());
}

/* Runs `work` in a runtime kept for file work, starting Executor for it the
 * first time. Returns 0, or 1 with `what` and the reason on stderr. */
template<typename Work>
int fileWork(const char *what, Work work)
{
    static bool started = false;
    char stackMarker;  // see initForFileWork
    try
    {
        if(!started)
        {
            Executor::initForFileWork(&stackMarker);
            started = true;
        }
        work();
        return 0;
    }
    catch(const std::exception &error)
    {
        std::fprintf(stderr, "%s: %s\n", what, error.what());
        return 1;
    }
}
}

/* The page's entry points.  They run while the page has control and only
 * queue work for the emulator (EventSink uses runOnEmulatorThread). */
extern "C" {

EMSCRIPTEN_KEEPALIVE const BrowserVideoDriver::Frame *wasmac_frame()
{
    static const BrowserVideoDriver::Frame none = {};
    return instance ? &instance->frame() : &none;
}

EMSCRIPTEN_KEEPALIVE const BrowserVideoDriver::Cursor *wasmac_cursor()
{
    static const BrowserVideoDriver::Cursor none = { 0, 0, 0, 0, {}, {} };
    return instance ? &instance->cursor() : &none;
}

EMSCRIPTEN_KEEPALIVE void wasmac_frame_acknowledge()
{
    if(instance)
        instance->acknowledgeFrame();
}

EMSCRIPTEN_KEEPALIVE void wasmac_mouse_move(int h, int v)
{
    if(instance)
        instance->listener()->mouseMoved(h, v);
}

EMSCRIPTEN_KEEPALIVE void wasmac_mouse_button(int down, int h, int v)
{
    if(instance)
        instance->listener()->mouseButtonEvent(down != 0, h, v);
}

/* A captured mouse: the page sends its motion, and presses wherever the Mac
 * has the pointer, so a program that moves the pointer keeps it there. */
EMSCRIPTEN_KEEPALIVE void wasmac_mouse_by(int dh, int dv)
{
    if(instance)
        instance->listener()->mouseMovedBy(dh, dv);
}

EMSCRIPTEN_KEEPALIVE void wasmac_mouse_press(int down)
{
    if(instance)
        instance->listener()->mouseButtonEvent(down != 0);
}

/* Where the Mac has the pointer, as (h << 16) | v, for drawing it. */
EMSCRIPTEN_KEEPALIVE int wasmac_mouse_location()
{
    Point at = LM(MouseLocation);
    return (int)((uint32_t)(uint16_t)at.h << 16 | (uint16_t)at.v);
}

EMSCRIPTEN_KEEPALIVE void wasmac_key(int down, int mkvkey)
{
    if(instance)
        instance->listener()->keyboardEvent(down != 0, (unsigned char)mkvkey);
}

EMSCRIPTEN_KEEPALIVE void wasmac_suspend()
{
    if(instance)
        instance->listener()->suspendEvent();
}

EMSCRIPTEN_KEEPALIVE void wasmac_resume()
{
    if(instance)
        instance->listener()->resumeEvent(false);
}

EMSCRIPTEN_KEEPALIVE void wasmac_quit()
{
    if(instance)
        instance->listener()->requestQuit();
}

/* Makes an HFS image at `image`, named `volumeName`, holding the file or
 * folder at `source` in the runtime's file system (folders with everything
 * in them; resource forks and Finder information from AppleDouble
 * companions). For a runtime whose main has not run: the page makes a fresh
 * one for this. Executor starts for file work the first time. Returns 0, or
 * 1 with the reason on stderr. */
EMSCRIPTEN_KEEPALIVE int wasmac_make_disk(const char *image, const char *volumeName, const char *source)
{
    return fileWork("wasmac_make_disk", [&] {
        Executor::makeDisk(image, volumeName, { source }, printListed);
    });
}

/* Makes an HFS image at `image`, named `volumeName`, with the disk image at
 * `floppy` installed on it: everything on the floppy, in a folder named
 * like the floppy's volume (Executor::installDisk). For a runtime whose main
 * has not run, as wasmac_make_disk. Returns 0, or 1 with the reason on
 * stderr. */
EMSCRIPTEN_KEEPALIVE int wasmac_install_disk(const char *image, const char *volumeName, const char *floppy)
{
    return fileWork("wasmac_install_disk", [&] {
        Executor::installDisk(image, volumeName, floppy, printListed);
    });
}
}
