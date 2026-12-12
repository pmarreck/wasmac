// The Wasmac page as a desktop browser has it (a mouse, no touch screen), in
// headless Chromium, with redistributable data only: Executor's own Browser
// application on a disk.
//
// 1. Settings show the mouse and keys, with the Mac's Command key a choice
//    (Alt by default on Linux, as here) and no key pad or touch settings.
// 2. A disk plays on a 640 x 480 screen with thousands of colors (16 bits),
//    and the Mac's own cursor is drawn where the pointer is.
// 3. A click captures the mouse (Pointer Lock); its motion moves the Mac's
//    pointer; Esc lets it go and does not reach the Mac.
// 4. With the Windows key chosen as Command, Windows-N reaches the Mac as
//    Command-N; Shift-Return switches full screen on and off.
// 5. A file the Mac writes to its Preferences folder is there again after
//    the page reloads.
// 6. "Export a backup" saves the disks and preferences in a zip, and adding
//    a backup restores its disks, preferences and settings.
// 7. Colors: the 16-bit screen shows each color at 5 bits per channel,
//    widened to 8 bits by repeating the top bits (DD becomes DE), and a
//    4-bit screen shows only the 16 colors of the Mac's standard table, the
//    disk icons in its yellow.
//
// usage: CHROMIUM=path node tests/browser/desktop.mjs SITE_DIR DISK OUT_DIR

import { mkdir, mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { launchChromium, until } from './chromium.mjs';
import { serve } from '../../scripts/static-server.mjs';
import { makeBackup, readBackup } from '../../web/backup.mjs';

const [site, disk, out] = process.argv.slice(2);
if (!site || !disk || !out) {
  console.error('usage: desktop.mjs SITE_DIR DISK OUT_DIR');
  process.exit(2);
}
await mkdir(out, { recursive: true });
const downloads = await mkdtemp(join(tmpdir(), 'wasmac-downloads-'));
const server = await serve(resolve(site));
const browser = await launchChromium();
let failed = false;
let page = null;
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failed = true;
};
const PREFS = '/home/web_user/.executor/System Folder/Preferences';
// The Mac's standard 16-color table (clut 4), as RGB hex.
const STANDARD_16 = ['ffffff', 'fcf305', 'ff6402', 'dd0806', 'f20884', '4600a5', '0000d4', '02abea',
                     '1fb714', '006411', '562c05', '90713a', 'c0c0c0', '808080', '404040', '000000'];
const fiveToEight = (v) => (v << 3) | (v >> 2);
const WIDENED = new Set(Array.from({ length: 32 }, (_, v) => fiveToEight(v)));
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

try {
  page = await browser.page('', { width: 1100, height: 760, mobile: false, touch: false });
  await browser.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });
  const shelf = async (query = '') => {
    await page.navigate(server.url + query);
    await page.wait(`document.readyState === 'complete' && !!globalThis.wasmac`, 'the page', 30000);
  };
  const importFile = async (path) => {
    const { root } = await page.cdp('DOM.getDocument');
    const { nodeId } = await page.cdp('DOM.querySelector', { nodeId: root.nodeId, selector: '#file' });
    await page.cdp('DOM.setFileInputFiles', { nodeId, files: [resolve(path)] });
  };
  const mouse = (type, x, y, extra = {}) =>
    page.cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, ...extra });
  const centerOf = (selector) => page.evaluate(`(() => {
    const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
  })()`);
  const key = (type, code, keyName, vk, modifiers = 0) =>
    page.cdp('Input.dispatchKeyEvent', { type, code, key: keyName, windowsVirtualKeyCode: vk, modifiers });
  const playing = () => page.wait(`wasmac.state.mac && wasmac.state.mac.yields > 20`, 'the Mac runs', 60000);
  // The shelf draws its disks from IndexedDB after the page has loaded, so
  // each reload waits for the floppy before clicking it, where it is now.
  const playDisk = async () => {
    await page.wait(`document.querySelector('#disks .play') !== null`, 'the disk is on the shelf', 30000);
    const play = await centerOf('#disks .play');
    await mouse('mousePressed', play.x, play.y);
    await mouse('mouseReleased', play.x, play.y);
    await playing();
  };
  // The screen's colors, as RGB hex with pixel counts, leaving out the 16 x
  // 16 square the Mac's cursor is drawn in (it inverts what is under it).
  const colors = () => page.evaluate(`(() => {
    const c = document.getElementById('screen'), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    const [h, v] = wasmac.state.mac.pointer.position, counts = {};
    for (let y = 0; y < c.height; y++)
      for (let x = 0; x < c.width; x++) {
        if (x >= h - 16 && x < h + 16 && y >= v - 16 && y < v + 16) continue;
        const i = (y * c.width + x) * 4;
        const hex = ((d[i] << 16) | (d[i + 1] << 8) | d[i + 2]).toString(16).padStart(6, '0');
        counts[hex] = (counts[hex] ?? 0) + 1;
      }
    return counts;
  })()`);
  const channels = (hex) => [0, 2, 4].map((at) => parseInt(hex.slice(at, at + 2), 16));
  // Dark pixels where the Browser's menu titles go: it has drawn its menus.
  // A blank or all-black canvas (before the Mac's first frame) is not a
  // menu bar: titles are some dark pixels on a mostly white bar.
  const menuInk = () => page.evaluate(`(() => {
    const c = document.getElementById('screen'), d = c.getContext('2d').getImageData(20, 4, 280, 12).data;
    let ink = 0, paper = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i] < 80 && d[i + 1] < 80 && d[i + 2] < 80) ink++;
      else if (d[i] > 200 && d[i + 1] > 200 && d[i + 2] > 200) paper++;
    }
    return paper > (12 * 280) / 2 ? ink : 0;
  })()`);

  // 1. Settings on a desktop.
  await shelf();
  await page.evaluate(`document.getElementById('open-settings').click()`);
  const settings = await page.evaluate(`(() => {
    const d = document.getElementById('dialog-device');
    return { text: d.textContent, command: d.querySelector('input:checked')?.value ?? null,
             touch: /Trackpad|Key pad/.test(d.textContent) };
  })()`);
  check(/Command key/.test(settings.text) && settings.command === 'alt' && !settings.touch,
        `desktop settings: Command key ${settings.command}, no touch settings: ${!settings.touch}`);
  await page.evaluate(`document.getElementById('settings-dialog').close()`);

  // 2. A 16-bit screen, and the Mac's cursor.
  await importFile(disk);
  await page.wait(`document.querySelector('#disks .play') !== null`, 'the disk is listed', 30000);
  await shelf('?screen=640x480&depth=16');
  await playDisk();
  const drawn = await until(menuInk, (ink) => ink >= 20, 'the menus draw', 30000).then(() => true, () => false);
  const mode = await page.evaluate(`({ w: document.getElementById('screen').width, h: document.getElementById('screen').height })`);
  check(drawn && mode.w === 640 && mode.h === 480, `thousands of colors at 640 x 480: ${mode.w} x ${mode.h}, menus drawn ${drawn}`);
  const thousands = await colors();
  const unwidened = Object.keys(thousands).filter((hex) => !channels(hex).every((c) => WIDENED.has(c)));
  check(unwidened.length === 0 && thousands.dedede > 0 && thousands.ffffce > 0,
        `16-bit colors are 5 bits per channel, widened (the toolbar's DDDDDD is DEDEDE, the icons' FFFFCC is FFFFCE): ${JSON.stringify(thousands)}`);
  // Hover over the screen: the pointer follows, and the cursor is drawn there.
  const box = await page.evaluate(`(() => { const r = document.getElementById('screen').getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`);
  const at = (h, v) => ({ x: box.x + (h + 0.5) * box.w / 640, y: box.y + (v + 0.5) * box.h / 480 });
  await mouse('mouseMoved', at(300, 200).x, at(300, 200).y, { button: 'none' });
  // The arrow's tip (its hotspot) is black, under two white outline pixels
  // side by side, which the desktop's checkerboard gray never shows.
  const cursor = await until(() => page.evaluate(`(() => {
    const [h, v] = wasmac.state.mac.pointer.position;
    const d = document.getElementById('screen').getContext('2d').getImageData(h - 1, v - 1, 2, 2).data;
    return { h, v, aboveLeft: d[0], above: d[4], tip: d[12] };
  })()`), (c) => c.h === 300 && c.v === 200 && c.tip < 40 && c.aboveLeft > 200 && c.above > 200,
  'the cursor is drawn', 10000).catch((error) => error.message);
  check(typeof cursor === 'object', `the Mac's cursor is drawn at the pointer: ${JSON.stringify(cursor)}`);
  check(await page.evaluate(`getComputedStyle(document.getElementById('screen')).cursor`) === 'none',
        'the browser\'s cursor is hidden over the screen');

  // 3. Capture the mouse.
  await mouse('mousePressed', at(300, 200).x, at(300, 200).y);
  await mouse('mouseReleased', at(300, 200).x, at(300, 200).y);
  const locked = await page.wait(`document.pointerLockElement === document.getElementById('screen')`,
                                 'the mouse is captured', 10000).then(() => true, () => false);
  check(locked, 'a click captures the mouse');
  if (locked) {
    const before = await page.evaluate(`wasmac.state.mac.pointer.position`);
    await mouse('mouseMoved', at(300, 200).x + 20, at(300, 200).y + 10, { button: 'none' });
    const after = await until(() => page.evaluate(`wasmac.state.mac.pointer.position`),
                              (p) => p[0] !== before[0], 'the pointer moves', 5000).catch(() => before);
    check(after[0] > before[0] && after[1] > before[1], `captured motion moves the Mac's pointer: ${before} to ${after}`);
    // A program can move the pointer itself (A-10 Attack! centers it when a
    // flight starts): the page draws it there, and motion goes on from there.
    const runtimePointer = `(() => { const w = wasmac.state.mac.Module._wasmac_mouse_location();
                                     return [w >>> 16, w & 0xffff]; })()`;
    await page.evaluate(`wasmac.state.mac.Module._wasmac_mouse_move(100, 120)`);
    const warped = await until(() => page.evaluate(`wasmac.state.mac.pointer.position`),
                               (p) => p[0] === 100 && p[1] === 120, 'the pointer follows the Mac', 5000)
      .catch(() => null);
    check(warped !== null, 'the pointer goes where a program moved it');
    await mouse('mouseMoved', at(300, 200).x + 30, at(300, 200).y + 20, { button: 'none' });
    const onFrom = await until(() => page.evaluate(runtimePointer), (p) => p[0] !== 100, 'the Mac moves the pointer on',
                               5000).catch(() => [100, 120]);
    check(onFrom[0] > 100 && onFrom[0] < 160 && onFrom[1] > 120 && onFrom[1] < 180,
          `captured motion goes on from where the program put the pointer: ${onFrom}`);
    const keysBefore = await page.evaluate(`wasmac.state.mac.keys.length`);
    await page.evaluate(`document.exitPointerLock()`);  // what the browser's Esc does
    await key('keyDown', 'Escape', 'Escape', 27);
    await key('keyUp', 'Escape', 'Escape', 27);
    const released = await page.evaluate(`document.pointerLockElement === null`);
    const escapes = await page.evaluate(`wasmac.state.mac.keys.slice(${keysBefore}).filter((k) => k.code === 0x35).length`);
    check(released && escapes === 0, `Esc lets the mouse go and does not reach the Mac: ${escapes} Escape keys`);
  }

  // 4. The Windows key as Command, and full screen.
  await page.evaluate(`wasmac.prefs.commandKey = 'meta'`);
  const sentBefore = await page.evaluate(`wasmac.state.mac.keys.length`);
  await key('keyDown', 'MetaLeft', 'Meta', 91, 4);
  await key('keyDown', 'KeyN', 'n', 78, 4);
  await key('keyUp', 'KeyN', 'n', 78, 4);
  await key('keyUp', 'MetaLeft', 'Meta', 91, 0);
  const sent = await page.evaluate(`JSON.stringify(wasmac.state.mac.keys.slice(${sentBefore}).map((k) => (k.down ? '+' : '-') + k.code))`);
  check(sent === JSON.stringify(['+55', '+45', '-45', '-55']), `with the Windows key as Command, Windows-N is Command-N: ${sent}`);
  await page.evaluate(`wasmac.prefs.commandKey = 'alt'`);
  await key('keyDown', 'Enter', 'Enter', 13, 8);
  const full = await page.wait(`document.fullscreenElement !== null`, 'full screen', 5000).then(() => true, () => false);
  await key('keyUp', 'Enter', 'Enter', 13, 8);
  await key('keyDown', 'Enter', 'Enter', 13, 8);
  const back = await page.wait(`document.fullscreenElement === null`, 'out of full screen', 5000).then(() => true, () => false);
  await key('keyUp', 'Enter', 'Enter', 13, 8);
  check(full && back, `Shift-Return switches full screen on (${full}) and off (${back})`);

  // 5. The Preferences folder outlives the page.
  await page.evaluate(`wasmac.state.mac.Module.FS.writeFile(${JSON.stringify(`${PREFS}/Wasmac Test Prefs`)}, 'kept')`);
  await page.evaluate(`document.getElementById('flip').click()`);
  await page.wait(`wasmac.state.phase === 'paused'`, 'paused', 5000);
  await sleep(500);  // the pause keeps the disk and the preferences
  await shelf();
  await playDisk();
  const kept = await page.evaluate(`(() => { try {
    return new TextDecoder().decode(wasmac.state.mac.Module.FS.readFile(${JSON.stringify(`${PREFS}/Wasmac Test Prefs`)}));
  } catch (e) { return 'missing'; } })()`);
  check(kept === 'kept', `a file in the Preferences folder survives a reload: ${kept}`);

  // 6. Export a backup, and restore one.
  await shelf();
  await page.evaluate(`document.getElementById('export-everything').click()`);
  const exported = await until(() => readdir(downloads), (names) => names.some((n) => n.endsWith('.zip')),
                               'the backup downloads', 20000).catch(() => []);
  const zipName = exported.find((n) => n.endsWith('.zip'));
  const backup = zipName ? await readBackup((await readFile(join(downloads, zipName))).buffer) : null;
  check(backup && backup.disks.some((d) => d.name.endsWith('.dsk')) && backup.preferences.some((p) => p.path === 'Wasmac Test Prefs'),
        `the backup holds the disks and preferences: ${zipName} with ${backup?.disks.length} disks, ${backup?.preferences.length} preference files`);
  const bytes = await readFile(disk);
  const restore = makeBackup({
    disks: [{ name: 'Restored.dsk', bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length) }],
    preferences: [{ path: 'From Backup', bytes: new TextEncoder().encode('restored').buffer }],
    settings: { 'wasmac.command': 'control' },
  });
  await writeFile(join(out, 'restore.zip'), new Uint8Array(restore));
  await page.evaluate(`window.confirm = () => true`);
  await importFile(join(out, 'restore.zip'));
  const restored = await until(() => page.evaluate(`({
    listed: [...document.querySelectorAll('#disks .play')].some((b) => b.getAttribute('aria-label') === 'Play Restored.dsk'),
    command: localStorage.getItem('wasmac.command'),
    status: document.getElementById('status').textContent })`), (r) => r.listed, 'the backup restores', 20000)
    .catch((error) => ({ error: error.message }));
  const prefs = await page.evaluate(`import(new URL('library.mjs', location.href).href)
    .then(async ({ loadState }) => ((await loadState('preferences')) ?? []).map((p) => p.path))`);
  check(restored.listed && restored.command === 'control' && prefs.includes('From Backup'),
        `adding a backup restores its disks, settings and preferences: ${JSON.stringify({ ...restored, prefs })}`);

  // 7. A 4-bit screen.
  await shelf('?screen=640x480&depth=4');
  await playDisk();
  await until(menuInk, (ink) => ink >= 20, 'the menus draw at 4 bits', 30000);
  await until(colors, (c) => (c.fcf305 ?? 0) > 100 || Object.keys(c).length > 16, 'the icons draw', 15000).catch(() => null);
  const sixteen = await colors();
  const outside = Object.keys(sixteen).filter((hex) => !STANDARD_16.includes(hex));
  check(outside.length === 0 && sixteen.fcf305 > 100,
        `a 4-bit screen shows only the standard 16 colors, the icons in yellow FCF305: ${JSON.stringify(sixteen)}`);

  check(browser.errors.length === 0, `no page errors${browser.errors.length ? ': ' + browser.errors.join('; ') : ''}`);
} catch (error) {
  console.log(`FAIL ${error.message}`);
  failed = true;
  const said = await page?.evaluate(`({ status: document.getElementById('status')?.textContent,
    phase: globalThis.wasmac?.state.phase, log: globalThis.wasmac?.state.log.slice(-20) })`).catch((e) => e.message);
  console.log('page state:', JSON.stringify(said, null, 1));
  if (browser.errors.length) console.log('page errors:', browser.errors.join('\n'));
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
