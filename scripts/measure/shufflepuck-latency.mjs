// Measures, in headless Chromium, how long a pointer move takes to reach the
// screen in Shufflepuck Café 1.0: from the move reaching the page to the
// emulator presenting a frame with the paddle moved, and from there to the
// page painting it. Plays the player's own disk through
// scripts/chromium-play.mjs: picks Eneg at the bar, then moves the pointer
// back and forth along the near end of the table 40 times.
//
// usage: CHROMIUM=path node scripts/measure/shufflepuck-latency.mjs SITE_DIR DISK OUT_DIR
//        (the disk is the player's v1.0 image; nothing of the game is in
//        the repository. OUT_DIR gets steps.json, run.log and the frames.)

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const [site, disk, out] = process.argv.slice(2);
if (!site || !disk || !out) {
  console.error('usage: CHROMIUM=path node scripts/measure/shufflepuck-latency.mjs SITE_DIR DISK OUT_DIR');
  process.exit(2);
}
const page = async (name) => readFile(join(here, name), 'utf8');
const [install, rates, report] = await Promise.all(['latency-install.js', 'rates.js', 'latency-report.js'].map(page));

// Eneg sits at (160, 195) at the bar; the match is on screen by 20 s. The
// moves alternate between two points of the near end, 0.61 s apart (not a
// multiple of the game's frame), with the pointer low so the paddle crosses
// row 310.
const moves = Array.from({ length: 40 }, (_, i) => ({ at: 24 + i * 0.61, move: i % 2 ? [320, 300] : [190, 300] }));
const steps = [{ at: 16, click: [160, 195] }, { at: 20, eval: install }, { at: 21, eval: rates },
               ...moves, { at: 49, eval: report }];

await mkdir(out, { recursive: true });
await writeFile(join(out, 'steps.json'), JSON.stringify(steps));
const play = spawn(process.execPath, [join(here, '..', 'chromium-play.mjs'), site, disk, out, '52'],
                   { env: { ...process.env, WASMAC_STEPS: JSON.stringify(steps) }, stdio: ['ignore', 'pipe', 'inherit'] });
let log = '';
play.stdout.on('data', (chunk) => { log += chunk; });
const code = await new Promise((resolve) => play.on('close', resolve));
await writeFile(join(out, 'run.log'), log);
for (const line of log.split('\n').filter((l) => l.startsWith('eval at'))) console.log(line);
process.exitCode = code;
