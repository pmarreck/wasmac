#pragma once

#include <vdriver/vdriver.h>

#include <cstdint>
#include <vector>

/* The browser front end (docs/subsystems/browser-host.md).
 *
 * Executor runs on the page's only thread.  Whenever it waits, or has run
 * guest code for a while, the polled timer hands control to the page through
 * the host yield, which first converts what changed on screen into an RGBA
 * frame the page can paint.  While the page has control it reads that frame
 * and sends input through the exported wasmac_* functions, which only queue
 * work for the emulator. */
class BrowserVideoDriver : public Executor::VideoDriver
{
public:
    BrowserVideoDriver(Executor::IEventListener *listener, int &argc, char *argv[]);
    ~BrowserVideoDriver() override;

    bool setMode(int width, int height, int bpp, bool grayscale_p) override;
    void runEventLoop() override {}
    void endEventLoop() override;
    void beepAtUser() override;
    void setTitle(const std::string &name) override;

    /* Converts the rectangles that changed since the last call into the
     * RGBA frame and widens the frame's pending damage to cover them. */
    void present();

    Executor::IEventListener *listener() { return callbacks_; }

    /* The frame the page paints.  The page reads it in place: `pixels` is
     * width*height pixels, R,G,B,A bytes each, top-down.  The damage
     * rectangle covers everything changed since the page last acknowledged
     * the frame (empty when bottom <= top).  `serial` increases whenever
     * the damage grows or the mode changes. */
    struct Frame
    {
        uint32_t pixels;  // address of the pixels in Wasm memory
        int32_t width, height;
        int32_t top, left, bottom, right;
        uint32_t serial;
    };
    const Frame &frame() const { return frame_; }
    void acknowledgeFrame();

    /* The Mac's cursor, which the page draws over the screen (the guest
     * cursor is never part of the framebuffer): 16 x 16 pixels, one bit
     * each, rows of two bytes, most significant bit leftmost, as the Mac
     * keeps them. data 1 + mask 1 is black, data 0 + mask 1 white, data 0 +
     * mask 0 transparent, data 1 + mask 0 inverts. `serial` increases with
     * every change, `visible` follows ShowCursor and HideCursor. */
    struct Cursor
    {
        uint32_t serial;
        int32_t visible;
        int32_t hotspotX, hotspotY;
        uint8_t data[32];
        uint8_t mask[32];
    };
    const Cursor &cursor() const { return cursor_; }

    void setCursor(char *cursor_data, uint16_t cursor_mask[16],
                   int hotspot_x, int hotspot_y) override;
    void setCursorVisible(bool show_p) override;

private:
    void requestUpdate() override {}

    std::vector<uint32_t> rgba_;
    Frame frame_ = {};
    Cursor cursor_ = { 0, 1, 0, 0, {}, {} };
};
