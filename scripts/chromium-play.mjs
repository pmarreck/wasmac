// Plays a disk image in the built site under headless Chromium, moving the
// mouse over the screen and saving what the canvas shows: for checking a game
// by eye. The disk is the player's own and stays local; nothing here is a
// committed test.
//
// usage: CHROMIUM=path node scripts/chromium-play.mjs SITE_DIR DISK OUT_DIR [SECONDS]
//        (WASMAC_QUERY, such as screen=640x480&depth=8, goes on the page's address;
//        WASMAC_APP, a program's path on the disk, answers the page when it
//        asks which of several to run; WASMAC_STEPS, as JSON, is a list of
//        {"at": seconds, "click": [h, v]}, {"at": seconds, "move": [h, v]},
//        {"at": seconds, "key": {"code", "key", "keyCode", "modifiers"}}, or
//        "down" or "up" with a key alone (to hold a modifier, as a keyboard
//        does, around a key), or "eval" with an expression whose value is
//        printed (to read or reset counters), done as their times pass, each
//        followed a second later by a saved frame, step-N.png; with steps the mouse
//        stays where it last clicked or moved instead of sweeping the screen;
//        WASMAC_PROFILE, "FROM,TO" in seconds, saves a CPU profile of that
//        span as profile.cpuprofile)

import { writeFile, mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { launchChromium } from '../tests/browser/chromium.mjs';
import { serve } from './static-server.mjs';

const [site, disk, out, seconds = '30'] = process.argv.slice(2);
if (!site || !disk || !out) {
  console.error('usage: chromium-play.mjs SITE_DIR DISK OUT_DIR [SECONDS]');
  process.exit(2);
}
await mkdir(out, { recursive: true });

const server = await serve(resolve(site));
const browser = await launchChromium({ flags: ['--autoplay-policy=no-user-gesture-required'] });
try {
  const page = await browser.page('', { width: 1100, height: 760, mobile: false });
  const address = server.url + (process.env.WASMAC_QUERY ? `?${process.env.WASMAC_QUERY}` : '');
  await page.navigate(address);
  await page.wait(`document.readyState === 'complete' && !!globalThis.wasmac`, 'page', 30000);

  // Import the disk through the page's own file input.
  const { root } = await page.cdp('DOM.getDocument');
  const { nodeId } = await page.cdp('DOM.querySelector', { nodeId: root.nodeId, selector: '#file' });
  await page.cdp('DOM.setFileInputFiles', { nodeId, files: [resolve(disk)] });
  await page.wait(`document.querySelector('#disks .play') !== null`, 'import', 30000);
  console.log(await page.evaluate(`document.getElementById('status').textContent`));

  await page.evaluate(`document.querySelector('#disks .play').click()`);
  await page.wait(`(wasmac.state.mac && wasmac.state.mac.yields > 0) || document.getElementById('program-dialog').open`,
                  'start', 60000);
  if (await page.evaluate(`document.getElementById('program-dialog').open`)) {
    const programs = await page.evaluate(`[...document.querySelectorAll('#program-list .program')].map((b) => b.dataset.path)`);
    const wanted = process.env.WASMAC_APP;
    if (!wanted || !programs.includes(wanted)) {
      console.log(`The disk holds several programs; set WASMAC_APP to one of:\n  ${programs.join('\n  ')}`);
      process.exitCode = 2;
      throw new Error(wanted ? `no program ${wanted} on this disk` : 'WASMAC_APP is not set');
    }
    await page.evaluate(`[...document.querySelectorAll('#program-list .program')]
      .find((b) => b.dataset.path === ${JSON.stringify(wanted)}).click()`);
    console.log(`running ${wanted}`);
  }
  await page.wait(`wasmac.state.mac && wasmac.state.mac.yields > 5`, 'start', 60000);
  const box = await page.evaluate(`(() => { const c = document.getElementById('screen'), r = c.getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height, width: c.width, height: c.height }; })()`);

  const capture = async (name) => {
    const url = await page.evaluate(`document.getElementById('screen').toDataURL('image/png')`);
    await writeFile(join(out, name), Buffer.from(url.split(',')[1], 'base64'));
  };
  const mouse = (type, h, v) => page.cdp('Input.dispatchMouseEvent', {
    type, button: 'left', clickCount: type === 'mouseMoved' ? 0 : 1,
    x: box.x + (h + 0.5) * box.w / box.width, y: box.y + (v + 0.5) * box.h / box.height,
  });

  const steps = JSON.parse(process.env.WASMAC_STEPS ?? '[]');
  const sweep = steps.length === 0;
  const stepShots = [];
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  const started = Date.now();
  let shot = 0, done = 0;
  const [profileFrom, profileTo] = (process.env.WASMAC_PROFILE ?? '').split(',').map(Number);
  let profiling = false, profiled = !(profileTo > profileFrom);
  while (Date.now() - started < Number(seconds) * 1000) {
    const t = (Date.now() - started) / 1000;
    // Sweep the mouse in a slow figure eight over the lower screen.
    if (sweep) await mouse('mouseMoved', 256 + 180 * Math.sin(t), 250 + 60 * Math.sin(2 * t));
    while (steps.length && t >= steps[0].at) {
      const step = steps.shift();
      if (step.click) {
        const [h, v] = step.click;
        await mouse('mouseMoved', h, v);
        await mouse('mousePressed', h, v);
        await pause(100);
        await mouse('mouseReleased', h, v);
      }
      // Moves the pointer without pressing: a game that steers by the
      // mouse (A-10 Attack!'s stick) reads where it is.
      if (step.move) {
        const [h, v] = step.move;
        await mouse('mouseMoved', h, v);
      }
      // A key going down or up alone: a held modifier sends its own events
      // first, as a keyboard does, and the page maps those.
      for (const [type, k] of [['keyDown', step.down], ['keyUp', step.up]]) {
        if (!k) continue;
        const { code, key, keyCode, modifiers = 0 } = k;
        await page.cdp('Input.dispatchKeyEvent', { type, code, key, windowsVirtualKeyCode: keyCode, modifiers });
      }
      if (step.key) {
        // modifiers is CDP's bit mask: 1 Alt, 2 Control, 4 Meta, 8 Shift.
        const { code, key, keyCode, modifiers = 0 } = step.key;
        await page.cdp('Input.dispatchKeyEvent', { type: 'keyDown', code, key, windowsVirtualKeyCode: keyCode, modifiers });
        await pause(100);
        await page.cdp('Input.dispatchKeyEvent', { type: 'keyUp', code, key, windowsVirtualKeyCode: keyCode, modifiers });
      }
      // An expression evaluated in the page, its value printed: to read or
      // reset counters at a moment of the run.
      if (step.eval) console.log(`eval at ${t.toFixed(1)} s:`, JSON.stringify(await page.evaluate(step.eval)));
      stepShots.push({ at: t + 1, name: `step-${String(++done).padStart(2, '0')}.png` });
    }
    while (stepShots.length && t >= stepShots[0].at) await capture(stepShots.shift().name);
    if (Math.floor(t) % 5 === 0 && Math.floor(t) / 5 >= shot) {
      await capture(`frame-${String(shot).padStart(2, '0')}.png`);
      shot++;
    }
    if (!profiled && !profiling && t >= profileFrom) {
      await page.cdp('Profiler.enable');
      await page.cdp('Profiler.setSamplingInterval', { interval: 500 });
      await page.cdp('Profiler.start');
      profiling = true;
    }
    if (profiling && t >= profileTo) {
      const { profile } = await page.cdp('Profiler.stop');
      await writeFile(join(out, 'profile.cpuprofile'), JSON.stringify(profile));
      profiling = false;
      profiled = true;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  const stats = await page.evaluate(`({ yields: wasmac.state.mac.yields, phase: wasmac.state.phase,
    audioPlayed: wasmac.audio.played, audioDropped: wasmac.audio.dropped,
    audioRunning: wasmac.audio.running, log: wasmac.state.log.slice(-15) })`);
  console.log(JSON.stringify(stats, null, 1));
  if (browser.errors.length) console.log('page errors:', browser.errors);
} finally {
  await browser.close();
  await server.close();
}
