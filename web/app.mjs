// The Wasmac page: the player's disk shelf, and the Mac that plays them.

import { startMac } from './host.mjs';
import { MacAudio } from './audio.mjs';
import { deleteDisk, identifyDisk, listDisks, loadDisk, saveDisk } from './library.mjs';

const canvas = document.getElementById('screen');
const shelf = document.getElementById('shelf');
const list = document.getElementById('disks');
const offeredSection = document.getElementById('offered');
const offeredList = document.getElementById('offered-disks');
const file = document.getElementById('file');
const status = document.getElementById('status');

// How touches drive the Mac's pointer (web/pointer.mjs), kept per device.
const TOUCH_KEY = 'wasmac.touch';
const touchMode = () => document.querySelector('#touch input:checked')?.value ?? 'trackpad';
for (const input of document.querySelectorAll('#touch input')) {
  input.checked = input.value === (localStorage.getItem(TOUCH_KEY) ?? 'trackpad');
  input.addEventListener('change', () => localStorage.setItem(TOUCH_KEY, touchMode()));
}

const audio = new MacAudio();
const state = { phase: 'shelf', disk: null, mac: null, log: [] };
// For tests and debugging.
globalThis.wasmac = { state, audio };

function say(text) { status.textContent = text; }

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
// latest call draws, so calls that overlap cannot list a disk twice.
let shelfDrawing = 0;
async function showShelf() {
  const mine = ++shelfDrawing;
  const disks = await listDisks();
  const offered = await fetchOffered();
  if (mine !== shelfDrawing) return;
  const onDevice = new Set(disks.map((disk) => disk.name));
  offeredList.replaceChildren(...offered.filter(({ name }) => !onDevice.has(name)).map(({ name }) => {
    const item = document.createElement('li');
    const add = document.createElement('button');
    add.className = 'add';
    add.textContent = `Add ${name}`;
    add.addEventListener('click', () => copyOffered(name, add));
    item.append(add);
    return item;
  }));
  offeredSection.hidden = offeredList.children.length === 0;
  list.replaceChildren();
  for (const disk of disks) {
    const item = document.createElement('li');
    const play = document.createElement('button');
    play.className = 'play';
    play.textContent = `Play ${disk.name}`;
    play.addEventListener('click', () => play_(disk.name));
    const remove = document.createElement('button');
    remove.className = 'remove';
    remove.textContent = 'Remove';
    remove.setAttribute('aria-label', `Remove ${disk.name}`);
    remove.addEventListener('click', async () => {
      if (!confirm(`Remove ${disk.name} from this device?`)) return;
      await deleteDisk(disk.name);
      showShelf();
    });
    item.append(play, remove);
    list.append(item);
  }
}

file.addEventListener('change', async () => {
  const chosen = file.files?.[0];
  file.value = '';
  if (!chosen) return;
  await addDisk(chosen.name, await chosen.arrayBuffer());
});

// Stores a disk image on this device as the raw volume Executor mounts.
async function addDisk(name, bytes) {
  const disk = identifyDisk(bytes);
  if (!disk) {
    say(`${name} is not a Macintosh disk image (HFS or MFS).`);
    return;
  }
  await saveDisk(name, disk.volume);
  say(`Added ${name} (${disk.kind} volume “${disk.volumeName}”).`);
  showShelf();
}

async function play_(name) {
  audio.unlock();  // inside the tap, as iPhone Safari requires
  const bytes = await loadDisk(name);
  if (!bytes) { say(`${name} is gone.`); return; }
  shelf.hidden = true;
  state.phase = 'playing';
  state.disk = name;
  state.mac = await startMac({
    canvas, audio, disk: { name, bytes }, pointerMode: touchMode(),
    onLog: (line) => { state.log.push(line); if (state.log.length > 200) state.log.shift(); },
    onExit: () => { state.phase = 'exited'; keep().finally(() => location.reload()); },
  });
}

// Keep what the game wrote to its disk (saved games, high scores).
async function keep() {
  const bytes = state.mac?.readDisk();
  if (bytes && state.disk) await saveDisk(state.disk, bytes.slice().buffer);
}
document.addEventListener('visibilitychange', () => {
  if (state.phase !== 'playing') return;
  if (document.visibilityState === 'hidden') { keep(); state.mac?.suspend(); }
  else state.mac?.resume();
});
window.addEventListener('pagehide', () => { if (state.phase === 'playing') keep(); });

if ('serviceWorker' in navigator && location.protocol !== 'file:')
  navigator.serviceWorker.register('service-worker.js').catch(() => {});

showShelf();
