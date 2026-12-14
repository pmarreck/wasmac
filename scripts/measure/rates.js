// Evaluated in the Wasmac page (an "eval" step of scripts/chromium-play.mjs):
// over two seconds, how many animation frames the browser ran, how many
// rectangles the emulator published (its frame serial counts rectangles),
// in how many presents (yields to the page after which the serial had moved:
// the emulator presents at each yield) and how many frames the page painted
// onto the screen canvas (needs latency-install.js first).
new Promise((resolve) => {
  const M = wasmac.state.mac.Module;
  const serial = () => M.HEAPU32[(M._wasmac_frame() >>> 2) + 7];
  const s0 = serial(), p0 = globalThis.__latency?.paints.length ?? 0, t0 = performance.now();
  let animationFrames = 0, presents = 0, yields = 0, seen = s0;
  const originalYield = M.wasmacYield;
  M.wasmacYield = (ms) => {
    yields++;
    const now = serial();
    if (now !== seen) { presents++; seen = now; }
    return originalYield(ms);
  };
  const tick = () => {
    animationFrames++;
    if (performance.now() - t0 < 2000) requestAnimationFrame(tick);
    else {
      const seconds = (performance.now() - t0) / 1000;
      M.wasmacYield = originalYield;
      resolve({
        animationFramesPerSecond: +(animationFrames / seconds).toFixed(1),
        rectanglesPerSecond: +((serial() - s0) / seconds).toFixed(1),
        presentsPerSecond: +(presents / seconds).toFixed(1),
        yieldsPerSecond: +(yields / seconds).toFixed(1),
        paintsPerSecond: +(((globalThis.__latency?.paints.length ?? 0) - p0) / seconds).toFixed(1),
      });
    }
  };
  requestAnimationFrame(tick);
})
