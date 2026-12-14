// Evaluated in the Wasmac page during a Shufflepuck match (an "eval" step of
// scripts/chromium-play.mjs): records when each pointer move reaches the
// screen canvas and, for each frame the page paints there, when it was
// painted and where the player's paddle is in it. The paddle is the longest
// white run of the screen row ROW (the near end of the table, where the
// paddle sits with the pointer low). latency-report.js reads the record.
(() => {
  const ROW = 310;
  const canvas = document.getElementById('screen');
  const record = globalThis.__latency = { row: ROW, moves: [], paints: [], presents: [] };
  // The emulator presents its damage at each yield to the page: a yield
  // after which the frame serial has moved is a present. Its paddle is read
  // from the frame buffer the page paints from.
  const M = wasmac.state.mac.Module;
  const frame = () => M.HEAPU32.subarray(M._wasmac_frame() >>> 2, (M._wasmac_frame() >>> 2) + 8);
  let seen = frame()[7];
  const originalYield = M.wasmacYield;
  M.wasmacYield = (ms) => {
    const [pixels, width, height, , , , , serial] = frame();
    if (serial !== seen && width > 0) {
      seen = serial;
      const image = { width, data: new Uint8Array(M.HEAPU8.buffer, pixels, width * height * 4) };
      record.presents.push({ t: performance.now(), ...paddleCenter(image) });
    }
    return originalYield(ms);
  };
  canvas.addEventListener('pointermove', (event) => {
    record.moves.push({ t: performance.now(), event: event.timeStamp, x: event.clientX });
  }, { capture: true });
  const paddleCenter = (image) => {
    const data = image.data, rowStart = ROW * image.width * 4;
    let best = 0, bestCenter = -1, run = 0;
    for (let h = 0; h <= image.width; h++) {
      const white = h < image.width && data[rowStart + h * 4] > 128;
      if (white) { run++; continue; }
      if (run > best) { best = run; bestCenter = h - run / 2; }
      run = 0;
    }
    return { center: bestCenter, width: best };
  };
  const put = CanvasRenderingContext2D.prototype.putImageData;
  CanvasRenderingContext2D.prototype.putImageData = function (image, ...rest) {
    const result = put.call(this, image, ...rest);
    // The frame's paints, not the cursor's own small surface.
    if (this.canvas === canvas && image.width === canvas.width) {
      const [, , x = 0, y = 0, w = image.width, h = image.height] = rest;
      record.paints.push({ t: performance.now(), rect: [x, y, w, h], ...paddleCenter(image) });
    }
    return result;
  };
  return 'installed';
})()
