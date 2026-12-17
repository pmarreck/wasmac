// The Wasmac page in headless Chromium, end to end, with redistributable
// data only: a disk image holding Executor's own 68k Browser application.
//
// 1. The page loads without errors and its service worker takes control.
//    Every file of the site comes with a type a browser can use, so none
//    is offered as a download.
// 2. The server offers the disk (scripts/static-server.mjs, `disks`), and
//    a tap on it under "On this server" stores it on the device. It also
//    offers a StuffIt archive of the tone application's files, with no
//    disk in it: a tap unpacks it with the site's unpack.wasm, and the
//    runtime makes a disk of the files (web/diskbuild.mjs). Adding a disk
//    asks the browser to keep the site's storage (web/persistence.mjs);
//    the answer never comes here, as when a Firefox player leaves the
//    question open, and the page carries on without it, asking once.
// 3. Playing it launches the application from the disk: the screen draws.
// 4. A click on the menu bar opens a menu: input reaches the guest. Then
//    Command-N from a hardware keyboard opens the Browser's New Folder
//    dialog, and the on-screen key pad (switched on before it had a choice
//    of keys, so its letters) sends one press and one release per tap, and
//    holds two keys under two fingers. Arrows, chosen on the back of the
//    screen, put the arrow keys at the left and Shift at the right.
//    Executor's Emulation Settings switch the running Mac to 256 colors,
//    as Out of This World asks to, and the screen keeps drawing.
// 5. While the server has yet to say what it offers, the shelf already
//    lists the disks on the device. Offline, the page reloads from its
//    service worker, shows nothing "On this server", and plays the stored
//    disk again.
// 6. A tap plays the tone disk (scripts/make-tone-app.mjs), imported as a
//    DiskCopy 4.2 image with tag data inside a zip, through the page's file
//    input: the page finds it, stores the raw volume, the application
//    starts, and sound it writes to the old Sound Driver reaches Web Audio.
//    Then the disk made of the archive's files plays the tone too: the
//    application kept its type, creator and resource fork. The tone
//    floppy's options offer to install it on a hard disk (a disk the page
//    made offers no such thing), and the installed disk, the floppy's
//    files in a folder named like it, plays the tone too. Then a disk of
//    three programs, whose first (the one Executor finds first) is not the
//    tone: the page asks which to run, runs the one picked, and remembers
//    it the next time.
// 7. ?screen=640x480&depth=8 on the address starts the Mac with that
//    screen, as color games need.
// 8. The shelf's list of disks comes without reading a disk image, from an
//    index kept with them (web/library.mjs). A library from before the
//    index, and disks saved or removed by an older page without it, are
//    still listed right.
//
// usage: CHROMIUM=path node tests/browser/page.mjs SITE_DIR DISK TONE_DISK TONE_APP_SIT APPS_DISK OUT_DIR

import { copyFile, mkdtemp, readdir, readFile, stat, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { crc32, deflateRawSync } from 'node:zlib';
import { basename, join, resolve } from 'node:path';
import { launchChromium, until } from './chromium.mjs';
import { serve } from '../../scripts/static-server.mjs';

const [site, disk, toneDisk, toneSit, appsDisk, out] = process.argv.slice(2);
if (!site || !disk || !toneDisk || !toneSit || !appsDisk || !out) {
  console.error('usage: page.mjs SITE_DIR DISK TONE_DISK TONE_SIT OUT_DIR');
  process.exit(2);
}
await mkdir(out, { recursive: true });

// `bytes` as a DiskCopy 4.2 image: an 84-byte header, the volume, then 12
// bytes of tag data per 512-byte block, as DiskCopy writes for a floppy.
function diskCopy(bytes) {
  const tags = (bytes.length / 512) * 12;
  const image = Buffer.alloc(84 + bytes.length + tags);
  image[0] = 4;
  image.write('Tone', 1, 'latin1');
  image.writeUInt32BE(bytes.length, 0x40);
  image.writeUInt32BE(tags, 0x44);
  image[0x50] = 1;
  image[0x51] = 0x22;
  image.writeUInt16BE(0x0100, 0x52);
  bytes.copy(image, 84);
  return image;
}

// A zip holding `data` as `name`, deflated.
function zipOf(name, data) {
  const fileName = Buffer.from(name, 'latin1');
  const body = deflateRawSync(data);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(crc32(data), 14);
  local.writeUInt32LE(body.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(fileName.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(crc32(data), 16);
  central.writeUInt32LE(body.length, 20);
  central.writeUInt32LE(data.length, 24);
  central.writeUInt16LE(fileName.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(46 + fileName.length, 12);
  end.writeUInt32LE(30 + fileName.length + body.length, 16);
  return Buffer.concat([local, fileName, body, central, fileName, end]);
}

// The folder of disks the server offers: the test disk, and the tone files
// in a StuffIt archive.
const offered = await mkdtemp(join(tmpdir(), 'wasmac-offered-'));
for (const path of [disk, toneSit]) await copyFile(path, join(offered, basename(path)));
const server = await serve(resolve(site), { disks: offered });
const browser = await launchChromium();
let failed = false;
let page = null;
const check = (ok, what) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failed = true;
};

try {
  // The browser never answers the page's request to keep its storage,
  // and the page counts the requests it makes.
  const unanswered = `(() => {
    globalThis.keepRequests = 0;
    StorageManager.prototype.persisted = () => Promise.resolve(false);
    StorageManager.prototype.persist = () => { globalThis.keepRequests++; return new Promise(() => {}); };
  })()`;
  page = await browser.page(unanswered, { width: 1100, height: 760, mobile: false });

  // The canvas, as {width, height, pixels: [r,g,b,a,...]} sampled rows.
  const screen = () => page.evaluate(`(() => {
    const c = document.getElementById('screen');
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height);
    return { width: c.width, height: c.height, data: Array.from(d.data) };
  })()`);
  const differs = (a, b, top, bottom) => {
    for (let y = top; y < bottom; y++)
      for (let x = 0; x < a.width; x++) {
        const i = (y * a.width + x) * 4;
        if (a.data[i] !== b.data[i]) return true;
      }
    return false;
  };
  const capture = async (name) => {
    const url = await page.evaluate(`document.getElementById('screen').toDataURL('image/png')`);
    await writeFile(join(out, name), Buffer.from(url.split(',')[1], 'base64'));
  };
  // The whole page, for what is drawn around the Mac's screen.
  const snapshot = async (name) => {
    const { data } = await page.cdp('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(out, name), Buffer.from(data, 'base64'));
  };
  // Dark pixels where an application's menu titles go. The bare desktop's
  // menu bar is blank here, so this tells an application that has drawn
  // its menus from one that has not, or from the wrong disk.
  // A blank or all-black canvas (before the Mac's first frame) is not a
  // menu bar: titles are some dark pixels on a mostly white bar.
  const menuInk = (s) => {
    let ink = 0, paper = 0;
    for (let y = 4; y < 16; y++)
      for (let x = 20; x < 300; x++) {
        const v = s.data[(y * s.width + x) * 4];
        if (v < 128) ink++;
        else if (v > 200) paper++;
      }
    return paper > (12 * 280) / 2 ? ink : 0;
  };
  // Plays the disk named `name`, by name: the shelf lists the newest disk
  // first, so a button's position says nothing about its disk.
  const play = async (name, width = 512) => {
    await until(() => page.evaluate(`(() => {
      const b = [...document.querySelectorAll('#disks .play')].find((b) => b.getAttribute('aria-label') === ${JSON.stringify(`Play ${name}`)});
      if (b) b.click();
      return !!b;
    })()`), Boolean, `${name} is on the shelf`, 30000);
    await page.wait(`wasmac.state.mac && wasmac.state.mac.yields > 20`, 'the Mac starts', 60000);
    return until(screen, (s) => s.width === width && menuInk(s) >= 20, 'menu titles', 60000).catch(() => {
      throw new Error(`${name}: its application did not draw its menu titles`);  // not the whole screen
    });
  };

  // 1. Load; the service worker takes control after one reload.
  await page.navigate(server.url);
  await page.wait(`document.readyState === 'complete' && !!globalThis.wasmac`, 'the page loads');
  await page.evaluate(`localStorage.setItem('wasmac.keypad', 'on')`);
  await page.wait(`navigator.serviceWorker.ready.then(() => true)`, 'the service worker installs');
  await page.navigate(server.url);
  await page.wait(`!!navigator.serviceWorker.controller && document.readyState === 'complete' && !!globalThis.wasmac`,
                  'the service worker controls the loaded page');
  check(true, 'page loads; service worker controls it');
  const untyped = [];
  for (const path of await readdir(site, { recursive: true })) {
    if (!(await stat(join(site, path))).isFile()) continue;
    const response = await fetch(new URL(path, server.url));
    await response.arrayBuffer();
    const type = response.headers.get('content-type') ?? 'application/octet-stream';
    if (type === 'application/octet-stream') untyped.push(path);
  }
  check(untyped.length === 0, `every file of the site has a type${untyped.length ? `, but not ${untyped.join(', ')}` : ''}`);

  // 2. Add the disk the server offers.
  const offeredNames = () => page.evaluate(`[...document.querySelectorAll('#offered-disks .add')]
    .map((b) => b.getAttribute('aria-label'))`);
  const listed = await until(offeredNames, (names) => names.length === 2, 'the server offers two disks', 30000);
  check(!(await page.evaluate(`document.getElementById('offered').hidden`)) &&
        listed.includes(`Add ${basename(disk)}`), `offered: ${listed.join(', ')}`);
  await page.evaluate(`[...document.querySelectorAll('#offered-disks .add')]
    .find((b) => b.getAttribute('aria-label') === 'Add ${basename(disk)}').click()`);
  await page.wait(`document.querySelector('#disks .play') !== null`, 'the disk is listed');
  const status = await page.evaluate(`document.getElementById('status').textContent`);
  check(/HFS volume “Wasmac Test”/.test(status), `added from the server: ${status}`);
  const keepRequests = () => page.evaluate(`globalThis.keepRequests`);
  check(await keepRequests() === 1,
        `adding a disk asks the browser to keep the site's storage, and lists the disk without its answer: ${await keepRequests()}`);
  check(JSON.stringify(await offeredNames()) === JSON.stringify([`Add ${basename(toneSit)}`]),
        'a disk on the device is no longer offered');
  await page.evaluate(`document.querySelector('#offered-disks .add').click()`);
  const madeName = `${basename(toneSit, '.sit')}.dsk`;
  const unpacked = await until(() => page.evaluate(`document.getElementById('status').textContent`),
                               (text) => /^Added|StuffIt|could not|holds no/.test(text),
                               'a disk is made of the StuffIt archive\'s files', 60000)
    .catch((error) => error.message);
  check(unpacked === `Added ${madeName} (HFS volume “Macintosh HD”).`,
        `a disk made of the files in a StuffIt archive: ${unpacked}`);
  check(await keepRequests() === 1, `another disk, while the browser has yet to answer, asks nothing new: ${await keepRequests()}`);

  const importDisk = async (path) => {
    const { root } = await page.cdp('DOM.getDocument');
    const { nodeId } = await page.cdp('DOM.querySelector', { nodeId: root.nodeId, selector: '#file' });
    await page.cdp('DOM.setFileInputFiles', { nodeId, files: [resolve(path)] });
  };

  // Browser has color resources. Choose the classic screen explicitly
  // for the live depth switch below and the offline replay.
  await page.evaluate(`document.querySelector('#disks .options[aria-label="Options for ${basename(disk)}"]').click()`);
  await page.wait('document.getElementById("disk-dialog").open', 'disk options');
  const suggested = await page.evaluate(`[...document.querySelectorAll('#disk-screen input:checked')].map(i => i.value)`);
  check(suggested.join() === '8,640x480', 'the disk options suggest a color screen for Browser');
  await page.evaluate(`document.querySelector('#disk-screen input[value="1"]').click();
    document.querySelector('#disk-screen input[value="512x342"]').click();
    document.getElementById('disk-dialog').close()`);

  // 3. Play.
  const drawn = await play(basename(disk));
  await capture('launched.png');
  check(drawn.width === 512 && drawn.height === 342, 'the application draws a 512 x 342 screen');

  // 4. Click "File" in the menu bar; its menu covers part of the screen.
  const box = await page.evaluate(`(() => { const r = document.getElementById('screen').getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`);
  const at = (h, v) => ({ x: box.x + (h + 0.5) * box.w / 512, y: box.y + (v + 0.5) * box.h / 342 });
  const before = await screen();
  await page.cdp('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...at(40, 9) });
  const opened = await until(screen, (s) => differs(before, s, 20, 120), 'the File menu opens', 20000)
    .then(() => true, () => false);
  await capture('menu.png');
  await page.cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...at(40, 9) });
  check(opened, 'a press on the menu bar opens a menu');

  // 4b. Command-N from a hardware keyboard: on Linux, as here, Alt is the
  // Mac's Command key unless the player picks another (web/keys.mjs).
  await new Promise((resolve) => setTimeout(resolve, 500));  // the menu closes
  const desk = await screen();
  const keyEvent = (type, code, key, vk, modifiers) =>
    page.cdp('Input.dispatchKeyEvent', { type, code, key, windowsVirtualKeyCode: vk, modifiers });
  await keyEvent('keyDown', 'AltLeft', 'Alt', 18, 1);
  await keyEvent('keyDown', 'KeyN', 'n', 78, 1);
  await keyEvent('keyUp', 'KeyN', 'n', 78, 1);
  await keyEvent('keyUp', 'AltLeft', 'Alt', 18, 0);
  const dialog = await until(screen, (s) => differs(desk, s, 120, 260), 'the New Folder dialog opens', 20000)
    .then(() => true, () => false);
  await capture('command-n.png');
  const sent = await page.evaluate(`JSON.stringify(wasmac.state.mac.keys.map((k) => (k.down ? '+' : '-') + k.code))`);
  check(dialog && sent === JSON.stringify(['+55', '+45', '-45', '-55']),
        `Alt-N, Command-N on the Mac, opens the New Folder dialog: keys ${sent}`);

  // 4c. The on-screen key pad.
  const keyCenter = (name) => page.evaluate(`(() => {
    const r = document.querySelector('.pad-key[data-code="${name}"]')?.getBoundingClientRect();
    return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
  })()`);
  const q = await keyCenter('KeyQ'), d = await keyCenter('KeyD');
  await page.evaluate(`wasmac.state.mac.keys.length = 0`);
  for (const type of ['mousePressed', 'mouseReleased'])
    await page.cdp('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, ...q });
  const tapped = await page.evaluate(`JSON.stringify(wasmac.state.mac.keys.map((k) => (k.down ? '+' : '-') + k.code))`);
  await page.cdp('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await page.cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...q, id: 1 }, { ...d, id: 2 }] });
  const both = await page.evaluate(`JSON.stringify(wasmac.state.mac.keyboard.held().sort((a, b) => a - b))`);
  await page.cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const after = await page.evaluate(`JSON.stringify(wasmac.state.mac.keyboard.held())`);
  await page.cdp('Emulation.setTouchEmulationEnabled', { enabled: false });
  check(!!q && tapped === JSON.stringify(['+12', '-12']) && both === '[2,12]' && after === '[]',
        `the key pad: a tap ${tapped}, two fingers hold ${both}, lifted ${after}`);

  // 4d. Turning the screen over pauses the Mac; Resume starts it again.
  const yields = () => page.evaluate(`wasmac.state.mac.yields`);
  await page.evaluate(`document.getElementById('flip').click()`);
  await new Promise((resolve) => setTimeout(resolve, 300));
  const pausedAt = await yields();
  await new Promise((resolve) => setTimeout(resolve, 1000));
  const stillAt = await yields();
  const backShown = await page.evaluate(`wasmac.state.phase === 'paused'
    && document.getElementById('card').classList.contains('flipped') && !document.getElementById('back').inert`);
  await capture('paused.png');
  await page.evaluate(`document.querySelector('#back-device input[value="arrows"]').click()`);
  await page.evaluate(`document.getElementById('resume').click()`);
  const going = await until(yields, (n) => n > stillAt + 10, 'the Mac runs again', 10000).then(() => true, () => false);
  check(backShown && stillAt === pausedAt && going && await page.evaluate(`wasmac.state.phase`) === 'playing',
        `the flip pauses the Mac (${pausedAt} then ${stillAt} yields) and Resume restarts it`);

  // 4e. The arrows chosen while paused: arrows at the left, Shift at the
  // right of the screen, each tap one press and one release. Measured once
  // the screen has turned back over (its card's transform is gone).
  await page.wait(`getComputedStyle(document.getElementById('card')).transform === 'none'`,
                  'the screen has turned back over', 10000);
  const layout = await page.evaluate(`(() => {
    const span = (r) => r ? [Math.round(r.left), Math.round(r.right)] : null;
    const at = (name) => span(document.querySelector('.pad-key[data-code="' + name + '"]')?.getBoundingClientRect());
    return { screen: span(document.getElementById('screen').getBoundingClientRect()), width: innerWidth,
             letters: !!at('KeyQ'), up: at('ArrowUp'), shift: at('ShiftLeft'), saved: localStorage.getItem('wasmac.keypad') };
  })()`);
  const sides = !layout.letters && !!layout.up && !!layout.shift
    && layout.up[1] <= layout.screen[0] && layout.shift[0] >= layout.screen[1];
  // The whole page, pads and all, for a person to look at.
  const pageShot = await page.cdp('Page.captureScreenshot', { format: 'png' });
  await writeFile(join(out, 'arrows-page.png'), Buffer.from(pageShot.data, 'base64'));
  const tapKey = async (name) => {
    const at = await keyCenter(name);
    await page.evaluate(`wasmac.state.mac.keys.length = 0`);
    for (const type of ['mousePressed', 'mouseReleased'])
      await page.cdp('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, ...at });
    return page.evaluate(`JSON.stringify(wasmac.state.mac.keys.map((k) => (k.down ? '+' : '-') + k.code))`);
  };
  const upTap = await tapKey('ArrowUp'), shiftTap = await tapKey('ShiftLeft');
  check(sides && layout.saved === 'arrows'
        && upTap === JSON.stringify(['+126', '-126']) && shiftTap === JSON.stringify(['+56', '-56']),
        `the arrows key pad: ${JSON.stringify(layout)}, Up ${upTap}, Shift ${shiftTap}`);

  // 4f. Executor's Emulation Settings (Command-Shift-5, so Alt-Shift-5
  // here) switch the running Mac to 256 colors. The screen keeps its
  // memory, as a Mac's does, so the menu bar and windows already open
  // redraw on it; and the page keeps painting after the change. Before,
  // this 32-bit build moved the screen to new memory those ports never
  // saw, and the page stopped painting at the change.
  const panelBox = await page.evaluate(`(() => { const r = document.getElementById('screen').getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height }; })()`);
  const onScreen = (h, v) => ({ x: panelBox.x + (h + 0.5) * panelBox.w / 512, y: panelBox.y + (v + 0.5) * panelBox.h / 342 });
  const clickOn = async (h, v) => {
    for (const type of ['mousePressed', 'mouseReleased'])
      await page.cdp('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, ...onScreen(h, v) });
  };
  const beforePanel = await screen();
  await keyEvent('keyDown', 'AltLeft', 'Alt', 18, 1);
  await keyEvent('keyDown', 'ShiftLeft', 'Shift', 16, 9);
  await keyEvent('keyDown', 'Digit5', '%', 53, 9);
  await keyEvent('keyUp', 'Digit5', '%', 53, 9);
  await keyEvent('keyUp', 'ShiftLeft', 'Shift', 16, 1);
  await keyEvent('keyUp', 'AltLeft', 'Alt', 18, 0);
  const panel = await until(screen, (s) => differs(beforePanel, s, 150, 260), 'the Emulation Settings open', 20000)
    .catch(() => null);
  await capture('settings.png');
  await clickOn(247, 207);  // Number of Colors: 256
  await new Promise((resolve) => setTimeout(resolve, 1000));
  await clickOn(254, 246);  // OK
  const redrawn = await until(screen, (s) => menuInk(s) >= 20 && !!panel && differs(panel, s, 150, 260),
                              'the panel closes and the menu bar redraws at 256 colors', 20000)
    .then(() => true, () => false);
  const colors = await screen();
  await capture('256-colors.png');
  await page.cdp('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', clickCount: 1, ...onScreen(40, 9) });
  const menuAfter = await until(screen, (s) => differs(colors, s, 20, 120), 'the File menu opens at 256 colors', 20000)
    .then(() => true, () => false);
  await page.cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', clickCount: 1, ...onScreen(40, 9) });
  check(!!panel && redrawn && menuAfter,
        `256 colors from Emulation Settings: the screen redraws (${redrawn}) and a menu opens after (${menuAfter})`);

  // 5. Hold the page's request for what the server offers, as a slow
  // network would, and look for the stored disk on the shelf meanwhile.
  const held = [];
  const stopHearing = page.on('Fetch.requestPaused', ({ requestId }) => held.push(requestId));
  await page.cdp('Fetch.enable', { patterns: [{ urlPattern: '*disks/index.json*' }] });
  await page.navigate(server.url);
  await until(() => held.length, (n) => n > 0, 'the page asks what the server offers', 30000);
  const listedWhileHeld = await page.wait(`document.querySelector('#disks .play') !== null`,
                                          'the stored disk is listed', 10000).then(() => true, () => false);
  for (const requestId of held) await page.cdp('Fetch.continueRequest', { requestId });
  stopHearing();
  await page.cdp('Fetch.disable');
  check(listedWhileHeld, 'the shelf lists the stored disk before the server says what it offers');

  // Offline: reload from the service worker and play the stored disk.
  await page.cdp('Network.emulateNetworkConditions',
                 { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  await page.navigate(server.url);
  await page.wait(`document.querySelector('#disks .play') !== null`, 'offline: the stored disk is listed', 30000);
  check(await page.evaluate(`document.getElementById('offered').hidden`), 'offline: nothing is offered');
  const again = await play(basename(disk)).then(() => true, () => false);
  await capture('offline.png');
  check(again, 'offline: the page reloads and plays the stored disk');

  // 6. Sound: import the tone disk as a DiskCopy image in a zip and tap its
  // button, a real gesture, as browsers require before audio may start.
  await page.navigate(server.url);
  await page.wait(`document.querySelector('#disks .play') !== null`, 'the shelf is back', 30000);
  const tone = await readFile(toneDisk);
  const name = 'wasmac-tone.dc42';
  await writeFile(join(out, 'wasmac-tone.zip'), zipOf(name, diskCopy(tone)));
  await importDisk(join(out, 'wasmac-tone.zip'));
  // A real tap (a gesture, as audio needs) on the element `find` returns.
  const tap = async (find, what) => {
    const at = await until(() => page.evaluate(`(() => {
      const b = (${find})();
      if (!b) return null;
      const r = b.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`), Boolean, what, 30000);
    for (const type of ['mousePressed', 'mouseReleased'])
      await page.cdp('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, ...at });
  };
  const playButton = (diskName) => `() => [...document.querySelectorAll('#disks .play')]
    .find((b) => b.getAttribute('aria-label') === 'Play ${diskName}')`;
  const listen = () => page.wait(`wasmac.audio.running && wasmac.audio.played >= 20`, 'the tone plays', 60000)
    .then(() => true, () => false);
  // A tap on a disk's floppy, then the tone from its application.
  const tapAndListen = async (diskName) => {
    await tap(playButton(diskName), `${diskName} is listed`);
    const heard = await listen();
    const audio = await page.evaluate(`({ played: wasmac.audio.played, dropped: wasmac.audio.dropped,
      running: wasmac.audio.running })`);
    return { heard, audio };
  };
  const fromZip = await tapAndListen(name);
  check(fromZip.heard, `a tap starts audio and the tone plays: ${JSON.stringify(fromZip.audio)}`);
  const stored = await page.evaluate(`import(new URL('library.mjs', location.href).href).then(async ({ loadDisk }) =>
    (await loadDisk('${name}')).byteLength)`);
  check(stored === tone.length, `the DiskCopy image is stored as its ${tone.length}-byte volume: ${stored}`);

  // The disk made of the archive's files in step 2 plays the same tone.
  await page.navigate(server.url);
  await page.wait(`document.querySelector('#disks .play') !== null`, 'the shelf is back', 30000);
  const fromFiles = await tapAndListen(madeName);
  check(fromFiles.heard, `the disk made of the archive's files plays the tone: ${JSON.stringify(fromFiles.audio)}`);

  // The tone floppy installed on a hard disk (web/diskbuild.mjs): offered
  // in a floppy's options, not in those of a disk the page made; the
  // installed disk holds the floppy's files in a folder named like it, and
  // plays the tone.
  await page.navigate(server.url);
  await page.wait(`document.querySelector('#disks .play') !== null`, 'the shelf is back', 30000);
  const offersInstall = async (diskName) => {
    await tap(`() => document.querySelector('#disks .options[aria-label="Options for ${diskName}"]')`,
              `${diskName}'s options`);
    await page.wait(`document.getElementById('disk-dialog').open`, `${diskName}'s options open`, 30000);
    return page.evaluate(`!document.getElementById('install-disk').hidden`);
  };
  const madeOffers = await offersInstall(madeName);
  await page.evaluate(`document.getElementById('disk-dialog').close()`);
  const floppyOffers = await offersInstall(name);
  check(floppyOffers && !madeOffers,
        `a floppy's options offer to install it, a disk the page made does not: ${JSON.stringify({ floppyOffers, madeOffers })}`);
  await tap(`() => document.getElementById('install-disk')`, 'the install button');
  const installed = 'wasmac-tone (installed).dsk';
  const fromInstalled = await tapAndListen(installed);
  const onDisk = await page.evaluate(`Promise.all(['library.mjs', 'volume.mjs'].map((m) => import(new URL(m, location.href).href)))
    .then(async ([{ identifyDisk, loadDisk }, { applications }]) => {
      const floppy = identifyDisk(await loadDisk('${name}')), disk = identifyDisk(await loadDisk('${installed}'));
      return { floppy: floppy.volumeName, volume: disk.volumeName, apps: applications(disk.volume).map((a) => a.path) };
    })`);
  check(onDisk.volume === 'Macintosh HD' && onDisk.apps.length > 0
        && onDisk.apps.every((path) => path.startsWith(`${onDisk.floppy}:`)),
        `the installed disk holds the floppy's files in a folder named like it: ${JSON.stringify(onDisk)}`);
  check(fromInstalled.heard, `the installed disk plays the tone: ${JSON.stringify(fromInstalled.audio)}`);

  // A disk of several programs: asked once, then remembered.
  await page.navigate(server.url);
  await page.wait(`document.querySelector('#disks .play') !== null`, 'the shelf is back', 30000);
  await importDisk(appsDisk);
  await tap(playButton(basename(appsDisk)), 'the disk of programs is listed');
  await page.wait(`document.getElementById('program-dialog').open`, 'the page asks which program', 30000);
  const offered = await page.evaluate(`[...document.querySelectorAll('#program-list .program')].map((b) => b.dataset.path)`);
  await snapshot('program-chooser.png');
  check(JSON.stringify(offered) === JSON.stringify(['Installer', 'Game:Wasmac Tone', 'Game:Data:Extra:Editor']),
        `a disk of three programs asks which to run: ${offered.join(', ')}`);
  await tap(`() => document.querySelector('#program-list .program[data-path="Game:Wasmac Tone"]')`, 'the tone program');
  const picked = await listen();
  check((await screen()).width === 512, 'Tone stays classic on a disk with color programs');
  check(picked, `the program picked runs (the tone, not the first, Installer): ${JSON.stringify(
    await page.evaluate(`({ played: wasmac.audio.played, log: wasmac.state.log.slice(-3) })`))}`);
  await page.navigate(server.url);
  await page.wait(`document.querySelector('#disks .play') !== null`, 'the shelf is back', 30000);
  const remembered = await tapAndListen(basename(appsDisk));
  const askedAgain = await page.evaluate(`document.getElementById('program-dialog').open`);
  check(remembered.heard && !askedAgain, `the next time, it runs without asking: ${JSON.stringify({ ...remembered.audio, askedAgain })}`);

  await page.navigate(server.url);
  await page.wait(`document.querySelector('#disks .play') !== null`, 'the shelf is back');
  await page.evaluate(`wasmac.prefs.setProgram('${basename(appsDisk)}', 'Installer')`);
  const automatic = await play(basename(appsDisk), 640);
  check(automatic.height === 480 && await page.evaluate(`wasmac.state.log.some(line => line.includes('--bpp 8'))`),
        'selecting Browser on the same disk starts it at 640 x 480 with 256 colors');

  // 7. A larger color screen, from the address.
  await page.navigate(`${server.url}?screen=640x480&depth=8`);
  await page.wait(`document.querySelector('#disks .play') !== null`, 'the shelf is back', 30000);
  const color = await play(basename(disk), 640).then((s) => `${s.width} x ${s.height}`, (e) => e.message);
  check(color === '640 x 480', `?screen=640x480&depth=8 starts a 640 x 480 screen: ${color}`);

  // 8. Another device's library, made as the page before the index did.
  const other = await browser.page('', { width: 1100, height: 760, mobile: false, separate: true });
  await other.navigate(`${server.url}licenses.txt`);  // the site's origin, without the page
  await other.wait(`location.pathname.endsWith('/licenses.txt') && document.readyState === 'complete'`,
                   'the licenses load');
  const store = (work) => other.evaluate(`new Promise((resolve, reject) => {
    const request = indexedDB.open('wasmac', 2);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('disks', { keyPath: 'name' });
      request.result.createObjectStore('state', { keyPath: 'key' });
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const tx = request.result.transaction('disks', 'readwrite');
      (${work})(tx.objectStore('disks'));
      tx.oncomplete = () => { request.result.close(); resolve(true); };
      tx.onerror = () => reject(tx.error);
    };
  })`);
  await store(`(disks) => {
    disks.put({ name: 'old.dsk', bytes: new ArrayBuffer(4096), added: 1 });
    disks.put({ name: 'older.dsk', bytes: new ArrayBuffer(8192), added: 0 });
  }`);
  // Lists the disks, counting the requests that read disk images.
  const listing = () => other.evaluate(`(async () => {
    if (globalThis.diskReads === undefined) {
      globalThis.diskReads = 0;
      for (const method of ['get', 'getAll', 'openCursor']) {
        const original = IDBObjectStore.prototype[method];
        IDBObjectStore.prototype[method] = function (...rest) {
          if (this.name === 'disks') globalThis.diskReads++;
          return original.apply(this, rest);
        };
      }
    }
    const { listDisks } = await import(new URL('library.mjs', location.href).href);
    const before = globalThis.diskReads;
    const disks = await listDisks();
    return { disks: disks.map((d) => d.name + ':' + d.size).join(' '), reads: globalThis.diskReads - before };
  })()`);
  const library = (call) => other.evaluate(
    `import(new URL('library.mjs', location.href).href).then((l) => (${call})(l)).then(() => true)`);
  const steps = [['an old library', await listing(), 'old.dsk:4096 older.dsk:8192', 2]];
  steps.push(['listed again', await listing(), 'old.dsk:4096 older.dsk:8192', 0]);
  await library(`(l) => l.saveDisk('new.dsk', new ArrayBuffer(1024), 5)`);
  steps.push(['a disk saved', await listing(), 'new.dsk:1024 old.dsk:4096 older.dsk:8192', 0]);
  await library(`(l) => l.deleteDisk('old.dsk')`);
  steps.push(['a disk removed', await listing(), 'new.dsk:1024 older.dsk:8192', 0]);
  await store(`(disks) => disks.put({ name: 'tab.dsk', bytes: new ArrayBuffer(2048), added: 9 })`);
  steps.push(['a disk an older page saved', await listing(), 'tab.dsk:2048 new.dsk:1024 older.dsk:8192', 1]);
  await store(`(disks) => disks.delete('new.dsk')`);
  steps.push(['a disk an older page removed', await listing(), 'tab.dsk:2048 older.dsk:8192', 0]);
  for (const [what, got, disks, reads] of steps)
    check(got.disks === disks && got.reads === reads,
          `${what}: listed ${got.disks} with ${got.reads} requests reading disk images (expected ${disks} with ${reads})`);

  check(browser.errors.length === 0, `no page errors${browser.errors.length ? ': ' + browser.errors.join('; ') : ''}`);
} catch (error) {
  console.log(`FAIL ${error.message}`);
  failed = true;
  // What the page said, for diagnosis.
  const said = await page?.evaluate(`({ status: document.getElementById('status')?.textContent,
    phase: globalThis.wasmac?.state.phase, log: globalThis.wasmac?.state.log.slice(-20) })`).catch((e) => e.message);
  console.log('page state:', JSON.stringify(said, null, 1));
  if (browser.errors.length) console.log('page errors:', browser.errors.join('\n'));
} finally {
  await browser.close();
  await server.close();
}
process.exit(failed ? 1 : 0);
