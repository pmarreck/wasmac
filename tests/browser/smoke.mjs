// Smoke test for the browser runtime under Node.
//
// Runs the real browser front end (the same executor.mjs/executor.wasm the
// page loads) with no application, so Executor starts its own 68k Browser
// application from the resources compiled into the runtime: no Apple ROM,
// no System file, no player data.  Passes when the guest has drawn a screen
// that is not one flat color and the emulator keeps handing control back.
//
// usage: node tests/browser/smoke.mjs RUNTIME_DIR [TIMEOUT_SECONDS [SCREENSHOT.png]]

import { pathToFileURL } from 'node:url';
import { writeFileSync } from 'node:fs';
import { deflateSync, crc32 } from 'node:zlib';
import path from 'node:path';

const runtimeDir = process.argv[2];
const timeoutSeconds = Number(process.argv[3] ?? 60);
const screenshotPath = process.argv[4];
if (!runtimeDir) {
  console.error('usage: smoke.mjs RUNTIME_DIR [TIMEOUT_SECONDS [SCREENSHOT.png]]');
  process.exit(2);
}

// An RGBA frame as a PNG file.
function writePng(file, rgba, width, height) {
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4);
  header[8] = 8; header[9] = 6;  // 8 bits per channel, RGBA
  const rows = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++)
    Buffer.from(rgba.buffer, rgba.byteOffset + y * width * 4, width * 4)
      .copy(rows, y * (width * 4 + 1) + 1);
  writeFileSync(file, Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0)),
  ]));
}

const { default: createExecutor } =
  await import(pathToFileURL(path.join(runtimeDir, 'executor.mjs')).href);

const log = [];
let yields = 0;
let mode = null;
let exited = false;

function fail(message) {
  console.error(`FAIL: ${message}`);
  console.error(log.slice(-30).join('\n'));
  process.exit(1);
}
process.on('unhandledRejection', (reason) =>
  fail(`runtime stopped: ${reason?.status !== undefined ? `exit status ${reason.status}` : (reason?.stack ?? reason)}`));
process.on('uncaughtException', (error) => fail(`runtime error: ${error?.stack ?? error}`));

const Module = await createExecutor({
  print: (s) => log.push(s),
  printErr: (s) => log.push(s),
  wasmacSetMode: (width, height, bpp) => { mode = { width, height, bpp }; },
  wasmacExited: () => { exited = true; },
  wasmacYield: (ms) => {
    yields++;
    return new Promise((resolve) => setTimeout(resolve, Math.min(ms, 16)));
  },
});

// main() runs until the emulator first yields; the rest continues from the
// event loop.
Module.callMain(['--size', '512x342', '--bpp', '8']);

function readFrame() {
  const p = Module._wasmac_frame() >>> 2;
  const u32 = Module.HEAPU32;
  const [pixels, width, height] = [u32[p], u32[p + 1] | 0, u32[p + 2] | 0];
  return { pixels, width, height, serial: u32[p + 7] };
}

function distinctColors(frame) {
  const seen = new Set();
  const view = new Uint32Array(Module.HEAPU8.buffer, frame.pixels,
                               frame.width * frame.height);
  for (let i = 0; i < view.length && seen.size < 3; i += 7)
    seen.add(view[i]);
  return seen.size;
}

const deadline = Date.now() + timeoutSeconds * 1000;
let result = null;
while (Date.now() < deadline && !exited) {
  await new Promise((resolve) => setTimeout(resolve, 250));
  const frame = readFrame();
  if (frame.width > 0 && distinctColors(frame) >= 2 && yields > 10) {
    result = frame;
    break;
  }
}

const tail = log.slice(-20).join('\n');
if (!result) {
  console.error(`FAIL: no drawn screen within ${timeoutSeconds}s` +
                ` (mode ${JSON.stringify(mode)}, yields ${yields}, exited ${exited})`);
  console.error(tail);
  process.exit(1);
}
if (screenshotPath) {
  // Let the guest finish drawing what it started.
  await new Promise((resolve) => setTimeout(resolve, 1500));
  const frame = readFrame();
  writePng(screenshotPath,
           new Uint8Array(Module.HEAPU8.buffer, frame.pixels, frame.width * frame.height * 4),
           frame.width, frame.height);
}
console.log(`PASS: ${result.width}x${result.height} screen drawn,` +
            ` frame serial ${result.serial}, ${yields} yields`);
process.exit(0);
