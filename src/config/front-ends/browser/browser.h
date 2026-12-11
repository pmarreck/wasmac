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

private:
    void requestUpdate() override {}

    std::vector<uint32_t> rgba_;
    Frame frame_ = {};
};
