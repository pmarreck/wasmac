// The Wasmac page: the library of the player's disks, and the Mac that
// plays them, with its settings on the back of the screen.

import { startMac } from './host.mjs';
import { MacAudio } from './audio.mjs';
import { deleteDisk, freeName, identifyDisk, listDisks, loadDisk, loadState, saveDisk, saveState } from './library.mjs';
import { makeBackup, readBackup } from './backup.mjs';
import { requestPersistence } from './persistence.mjs';
import { findContents } from './archive.mjs';
import { buildDisk, diskNameFor, installable, installDisk, installedName } from './diskbuild.mjs';
import { createKeypad } from './keypad.mjs';
import { defaultCommandKey, hostKind, isFullscreenKey } from './keys.mjs';
import { createPrefs, screenFor } from './prefs.mjs';
import { diskTile, floppy, labelName, offeredTile } from './shelf.mjs';
import { programPlace, renderDeviceSettings, renderProgramChoice, renderScreenChoice } from './settings-ui.mjs';
import { applications } from './volume.mjs';

const $ = (id) => document.getElementById(id);
const library = $('library'), list = $('disks'), empty = $('empty');
const offeredSection = $('offered'), offeredList = $('offered-disks');
const file = $('file'), status = $('status');
const stage = $('stage'), card = $('card'), back = $('back'), flip = $('flip');
const canvas = $('screen');

// The host decides which key starts as the Mac's Command key (web/keys.mjs).
const host = hostKind(navigator);
const prefs = createPrefs(localStorage, { commandKey: defaultCommandKey(navigator) });
const audio = new MacAudio();
const state = { phase: 'library', disk: null, mac: null, keypad: null, log: [] };
// For tests and debugging.
globalThis.wasmac = { state, audio, prefs };

let statusTimer = 0;
function say(text) {
  status.textContent = text;
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => { status.textContent = ''; }, 8000);
}

// ---- The library ---------------------------------------------------------

$('import').prepend(floppy({ title: 'Add a disk', detail: 'Disk image, .zip or .sit', kind: 'blank' }));

// Disk images the server offers (scripts/static-server.mjs, WASMAC_DISKS):
// the owner's own copies, served to their own devices. None offline.
async function fetchOffered() {
  try {
    const response = await fetch('disks/index.json', { cache: 'no-store' });
    const offered = response.ok ? await response.json() : [];
    return Array.isArray(offered) ? offered.filter((d) => typeof d?.name === 'string') : [];
  } catch {
    return [];
  }
}

// Copies an offered disk onto this device.
async function copyOffered(name, button) {
  button.disabled = true;
  say(`Copying ${name}…`);
  try {
    const response = await fetch(`disks/${encodeURIComponent(name)}`, { cache: 'no-store' });
    if (!response.ok) throw new Error(`the server answered ${response.status}`);
    await addDisk(name, await response.arrayBuffer());
  } catch (error) {
    say(`Could not copy ${name}: ${error.message}`);
    button.disabled = false;
  }
}

// Each call draws the shelf from scratch once its data is in, and only the
// latest call draws, so calls that overlap cannot list a disk twice. The
// disks on the device go up as soon as they are read: a server slow to say
// what it offers (or a network that never answers) holds back only its own
// section.
let shelfDrawing = 0;
async function showShelf() {
  const mine = ++shelfDrawing;
  const offering = fetchOffered();
  const disks = await listDisks();
  if (mine !== shelfDrawing) return;
  for (const tile of list.querySelectorAll('.tile:not(.import)')) tile.remove();
  const importTile = list.querySelector('.import');
  for (const disk of disks)
    importTile.before(diskTile({
      name: disk.name,
      detail: `${Math.round(disk.size / 1024).toLocaleString()} KB`,
      onPlay: () => play(disk.name),
      onOptions: () => showDiskOptions(disk.name),
    }));
  empty.hidden = disks.length > 0;
  const offered = await offering;
  if (mine !== shelfDrawing) return;
  const onDevice = new Set(disks.map((disk) => disk.name));
  offeredList.replaceChildren(...offered.filter(({ name }) => !onDevice.has(name))
    .map(({ name }) => offeredTile({ name, onAdd: (button) => copyOffered(name, button) })));
  offeredSection.hidden = offeredList.children.length === 0;
}

file.addEventListener('change', async () => {
  const chosen = file.files?.[0];
  file.value = '';
  if (!chosen) return;
  await addDisk(chosen.name, await chosen.arrayBuffer());
});

// Stores every disk in the file `name` (a disk image, or an archive holding
// some) on this device, as the raw volumes Executor mounts. An archive of a
// game's files, with no disk image in it, becomes one disk holding them. A
// disk named like one already here gets a new name rather than replacing
// it, so the games saved on the one here survive. Then the browser is asked
// to keep the site's storage (web/persistence.mjs), without waiting for
// its answer.
async function addDisk(name, bytes) {
  const backup = await readBackup(bytes);
  if (backup) return restoreBackup(name, backup);
  let disks, files;
  try {
    ({ disks, files } = await findContents(name, bytes));
    if (disks.length === 0 && files.length > 0) disks = [await diskOfFiles(name, files)];
  } catch (error) {
    say(error.message);
    return;
  }
  if (disks.length === 0) {
    say(`${name} holds no Macintosh disk image (HFS or MFS) and no Mac files.`);
    return;
  }
  const taken = new Set((await listDisks()).map((disk) => disk.name));
  const added = [];
  for (const disk of disks) {
    const stored = freeName(disk.name, taken);
    taken.add(stored);
    await saveDisk(stored, disk.volume);
    added.push(`${stored} (${disk.kind} volume “${disk.volumeName}”)`);
  }
  say(`Added ${added.join(', ')}.`);
  requestPersistence();
  showShelf();
}

// ---- Saved games -----------------------------------------------------------
// Games save onto their own disks, which stay in this browser, and some into
// Executor's Preferences folder, which the page keeps here too. A backup zip
// holds all of it, and the page's settings; adding one brings it back.

function download(name, bytes, type = 'application/octet-stream') {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const link = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

const SETTINGS_PREFIX = 'wasmac.';
function pageSettings() {
  const settings = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key.startsWith(SETTINGS_PREFIX)) settings[key] = localStorage.getItem(key);
    }
  } catch { /* private mode */ }
  return settings;
}

async function exportEverything() {
  const disks = [];
  for (const { name } of await listDisks()) disks.push({ name, bytes: await loadDisk(name) });
  const backup = makeBackup({ disks, preferences: (await loadState('preferences')) ?? [], settings: pageSettings() });
  download(`wasmac-backup-${new Date().toISOString().slice(0, 10)}.zip`, backup, 'application/zip');
  say(`Exported ${disks.length} ${disks.length === 1 ? 'disk' : 'disks'} and the saved preferences.`);
}

async function restoreBackup(name, backup) {
  const count = `${backup.disks.length} ${backup.disks.length === 1 ? 'disk' : 'disks'}`;
  if (!confirm(`Restore ${name}? Its ${count} replace any with the same names on this device, `
               + 'and its saved preferences and settings replace these.')) return;
  for (const disk of backup.disks) await saveDisk(disk.name, disk.bytes);
  await saveState('preferences', backup.preferences);
  try {
    for (const [key, value] of Object.entries(backup.settings))
      if (key.startsWith(SETTINGS_PREFIX) && typeof value === 'string') localStorage.setItem(key, value);
  } catch { /* private mode */ }
  say(`Restored ${count} and the saved preferences from ${name}.`);
  requestPersistence();
  showShelf();
}

// A disk made of an archive's files, by Executor in a runtime of its own.
async function diskOfFiles(name, files) {
  const diskName = diskNameFor(name, files);
  say(`Making a disk of the ${files.length} files in ${name}…`);
  const { default: createExecutor } = await import('./executor.mjs');
  const image = await buildDisk({ createExecutor, name: diskName, files });
  const disk = identifyDisk(image);
  if (!disk) throw new Error(`The disk made of the files in ${name} did not come out right.`);
  return { name: `${diskName}.dsk`, ...disk };
}

// The library's Settings dialog: how this device plays.
$('open-settings').addEventListener('click', () => {
  renderDeviceSettings($('dialog-device'), prefs, undefined, { touch: touchDevice, host });
  $('settings-dialog').showModal();
});

// A disk's options: which of its programs runs (when it holds several),
// its screen, installing it on a hard disk (when it may be a floppy), and
// removing it.
let optionsFor = null;
async function showDiskOptions(name) {
  optionsFor = name;
  $('disk-title').textContent = labelName(name);
  const bytes = await loadDisk(name);
  const disk = bytes && identifyDisk(bytes);
  $('install-disk').hidden = !(disk && installable(bytes, disk.volumeName));
  const apps = bytes ? applications(bytes) : [];
  $('disk-program').hidden = apps.length < 2;
  const showScreen = (path) => {
    prefs.suggestScreen(name, apps.length === 1 ? apps[0] : apps.find((a) => a.path === path));
    renderScreenChoice($('disk-screen'), prefs, name, {
      note: 'Wasmac suggests a screen from the program’s resources. Your choice applies to the whole disk.',
    });
  };
  if (apps.length > 1)
    renderProgramChoice($('disk-program'), prefs, name, apps, {
      note: 'The one that runs when you play this disk.', on: showScreen,
    });
  showScreen(prefs.program(name, apps));
  $('disk-dialog').showModal();
}

// Asks which of a disk's programs to run: the path of the one picked, or
// null for none. Each choice is a tap, so it may start audio.
function chooseProgram(apps) {
  const dialog = $('program-dialog');
  const list = $('program-list');
  list.replaceChildren(...apps.map((app) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'program';
    button.dataset.path = app.path;
    const name = document.createElement('span');
    name.className = 'program-name';
    name.textContent = app.name;
    const place = document.createElement('span');
    place.className = 'program-place';
    place.textContent = programPlace(app);
    button.append(name, place);
    button.addEventListener('click', () => { audio.unlock(); dialog.close(app.path); });
    return button;
  }));
  dialog.returnValue = '';
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue || null), { once: true });
    dialog.showModal();
  });
}
// Installs the disk `name` on a new hard disk, as its owner would install
// a game from its floppy (web/diskbuild.mjs), for a game that refuses to
// run from its original floppy. The floppy stays, and the new disk plays
// on the screen chosen for it.
async function installFloppy(name) {
  const bytes = name && await loadDisk(name);
  if (!bytes) return;
  $('disk-dialog').close();
  say(`Installing ${labelName(name)} on a hard disk…`);
  const { default: createExecutor } = await import('./executor.mjs');
  const image = await installDisk({ createExecutor, floppy: bytes });
  if (!identifyDisk(image)) throw new Error(`The hard disk made of ${labelName(name)} did not come out right.`);
  const taken = new Set((await listDisks()).map((disk) => disk.name));
  const stored = freeName(installedName(labelName(name)), taken);
  await saveDisk(stored, image);
  prefs.copyScreen(name, stored);
  say(`Installed ${labelName(name)} on a hard disk: ${labelName(stored)}.`);
  requestPersistence();
  showShelf();
}
$('install-disk').addEventListener('click', () => installFloppy(optionsFor).catch((error) => say(error.message)));
$('export-disk').addEventListener('click', async () => {
  const bytes = optionsFor && await loadDisk(optionsFor);
  if (bytes) download(optionsFor, bytes);
});
$('export-everything').addEventListener('click', () => exportEverything().catch((error) => say(error.message)));
$('remove-disk').addEventListener('click', async () => {
  const name = optionsFor;
  if (!name || !confirm(`Remove ${name} from this device? Games saved on it go too.`)) return;
  $('disk-dialog').close();
  await deleteDisk(name);
  prefs.forget(name);
  say(`Removed ${name}.`);
  showShelf();
});

// ---- Playing -------------------------------------------------------------

// A touch screen (a phone or tablet) is the main way to point, or a mouse
// is: desktop browsers get plain mouse play, captured by a click, and no
// key pad or touch settings.
const touchDevice = matchMedia('(pointer: coarse)').matches;

// The key pad (prefs.keypad: 'off' or a web/keypad.mjs layout) gets a
// column of its own at the left, and one at the right for a layout with a
// right group; the screen centers in the rest, so no key covers the game.
function showKeypad(layout) {
  state.keypad?.remove();
  state.keypad = layout !== 'off' && touchDevice && state.mac
    ? createKeypad({ parent: stage, keyboard: state.mac.keyboard, layout }) : null;
  stage.classList.toggle('with-keypad', !!state.keypad);
  stage.classList.toggle('with-keypad-right', !!state.keypad?.right);
}

async function play(name) {
  audio.unlock();  // inside the tap, as iPhone Safari requires
  const bytes = await loadDisk(name);
  if (!bytes) { say(`${name} is gone.`); return; }
  // A disk of several programs runs the one chosen for it, asking once.
  const apps = applications(bytes);
  let app = apps.length > 1 ? prefs.program(name, apps) : null;
  if (apps.length > 1 && !app) {
    app = await chooseProgram(apps);
    if (!app) return;
    prefs.setProgram(name, app);
  }
  prefs.suggestScreen(name, app ? apps.find((a) => a.path === app) : apps[0]);
  library.hidden = true;
  stage.hidden = false;
  state.phase = 'playing';
  state.disk = name;
  const preferences = (await loadState('preferences')) ?? [];
  state.mac = await startMac({
    canvas, audio, disk: { name, bytes }, app, pointerMode: prefs.touch, captureMouse: !touchDevice, preferences,
    keyOptions: () => ({ host, command: prefs.commandKey }),
    ...screenFor(prefs, name, location.search),
    onLog: (line) => { state.log.push(line); if (state.log.length > 200) state.log.shift(); },
    onExit: () => { state.phase = 'exited'; keep().finally(() => location.reload()); },
  });
  showKeypad(prefs.keypad);
}

// Turning the screen over pauses the Mac and shows the settings on its back.
function pause() {
  if (state.phase !== 'playing') return;
  state.phase = 'paused';
  state.mac.pause();
  state.mac.keyboard.releaseAll();
  state.mac.releaseMouse();
  keep();
  $('back-disk').textContent = labelName(state.disk);
  renderDeviceSettings($('back-device'), prefs, (setting, value) => {
    if (setting === 'touch') state.mac.pointer.mode = value;
    if (setting === 'keypad') showKeypad(value);
  }, { touch: touchDevice, host });
  renderScreenChoice($('back-screen'), prefs, state.disk, { note: 'A new screen applies the next time this disk plays.' });
  stage.classList.add('paused');
  card.classList.add('flipped');
  card.querySelector('.front').inert = true;
  back.inert = false;
  flip.hidden = true;
  $('resume').focus({ preventScroll: true });
}

function resume() {
  if (state.phase !== 'paused') return;
  state.phase = 'playing';
  card.classList.remove('flipped');
  stage.classList.remove('paused');
  back.inert = true;
  card.querySelector('.front').inert = false;
  flip.hidden = false;
  audio.unlock();
  state.mac.play();
}

flip.addEventListener('click', pause);
$('resume').addEventListener('click', resume);
$('quit').addEventListener('click', () => keep().finally(() => location.reload()));
window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && state.phase === 'paused') resume();
  if (isFullscreenKey(event)) {
    event.preventDefault();
    toggleFullscreen();
  }
});

// Full screen: the whole page, so the settings and dialogs come along.
// Safari on an iPhone has none for a page; the button stays hidden there.
const fullscreenElement = () => document.fullscreenElement ?? document.webkitFullscreenElement ?? null;
const canFullscreen = Boolean(document.documentElement.requestFullscreen ?? document.documentElement.webkitRequestFullscreen);
function toggleFullscreen() {
  const page = document.documentElement;
  const request = fullscreenElement()
    ? (document.exitFullscreen ?? document.webkitExitFullscreen)?.call(document)
    : (page.requestFullscreen ?? page.webkitRequestFullscreen)?.call(page);
  Promise.resolve(request)
    // In full screen, Chrome and Edge let a page have the keys the browser
    // and desktop otherwise keep (Control-W, the Super key's shortcuts);
    // others have no Keyboard Lock and keep them.
    .then(() => { if (fullscreenElement()) navigator.keyboard?.lock?.().catch(() => {}); })
    .catch(() => say('This browser would not switch to full screen.'));
}
for (const id of ['fullscreen', 'back-fullscreen']) {
  $(id).hidden = !canFullscreen;
  $(id).addEventListener('click', toggleFullscreen);
}
const showFullscreen = () => {
  const on = Boolean(fullscreenElement());
  $('fullscreen').setAttribute('aria-pressed', String(on));
  $('back-fullscreen').textContent = on ? 'Leave full screen' : 'Full screen';
};
document.addEventListener('fullscreenchange', showFullscreen);
document.addEventListener('webkitfullscreenchange', showFullscreen);

// Keep what the game wrote to its disk (saved games, high scores).
async function keep() {
  const bytes = state.mac?.readDisk();
  if (bytes && state.disk) await saveDisk(state.disk, bytes.slice().buffer);
  if (state.mac) await saveState('preferences', state.mac.readPreferences());
}
document.addEventListener('visibilitychange', () => {
  if (state.phase !== 'playing' && state.phase !== 'paused') return;
  // In the background the Mac stops, as on the back of the screen; it goes
  // on when the page shows again, unless it was turned over.
  if (document.visibilityState === 'hidden') { keep(); state.mac?.pause(); }
  else if (state.phase === 'playing') state.mac?.play();
});
window.addEventListener('pagehide', () => { if (state.mac) keep(); });

if ('serviceWorker' in navigator && location.protocol !== 'file:')
  navigator.serviceWorker.register('service-worker.js').catch(() => {});

showShelf();
