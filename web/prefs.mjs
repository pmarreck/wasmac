// What a player sets, kept on this device: how touches drive the pointer,
// whether the on-screen key pad shows, and the screen each disk plays on.
// `storage` is the page's localStorage, or any getItem/setItem object.

// The 68K Mac's colors: a Macintosh Plus's black and white, and a
// Macintosh II's 16, 256 and thousands.
export const DEPTHS = Object.freeze([
  Object.freeze({ depth: 1, label: 'Black and white', hint: 'The first Macintoshes' }),
  Object.freeze({ depth: 4, label: '16 colors', hint: '4 bits' }),
  Object.freeze({ depth: 8, label: '256 colors', hint: '8 bits, most color games' }),
  Object.freeze({ depth: 16, label: 'Thousands of colors', hint: '16 bits' }),
]);

// Screen sizes: a Macintosh Plus's, then a Macintosh II's monitors.
export const SIZES = Object.freeze([
  Object.freeze({ size: '512x342', width: 512, height: 342, label: '512 × 342' }),
  Object.freeze({ size: '640x480', width: 640, height: 480, label: '640 × 480' }),
  Object.freeze({ size: '800x600', width: 800, height: 600, label: '800 × 600' }),
  Object.freeze({ size: '1024x768', width: 1024, height: 768, label: '1024 × 768' }),
]);

const DEFAULT_SCREEN = Object.freeze({ depth: 1, size: '512x342' });
// What the first screen choices, 'classic' and 'color', stood for.
const EARLIER = Object.freeze({ classic: DEFAULT_SCREEN, color: Object.freeze({ depth: 8, size: '640x480' }) });

const depthOf = (depth) => DEPTHS.find((d) => d.depth === depth);
const sizeOf = (size) => SIZES.find((s) => s.size === size);

const KEYS = Object.freeze({ touch: 'wasmac.touch', keypad: 'wasmac.keypad', screens: 'wasmac.screens',
                             programs: 'wasmac.programs', command: 'wasmac.command' });
const COMMAND_KEYS = Object.freeze(['control', 'alt', 'meta']);  // web/keys.mjs's
// The on-screen key pad: off, or which keys it offers (web/keypad.mjs's
// layouts). 'on', from before there was a choice, was the letters.
export const KEYPADS = Object.freeze(['off', 'letters', 'arrows']);
const EARLIER_KEYPAD = Object.freeze({ on: 'letters' });

// `commandKey`: the hardware key that is the Mac's Command key until the
// player chooses one (web/keys.mjs's defaultCommandKey for this host).
export function createPrefs(storage, { commandKey: hostCommandKey = 'alt' } = {}) {
  const read = (key) => { try { return storage.getItem(key); } catch { return null; } };
  const write = (key, value) => { try { storage.setItem(key, value); } catch { /* private mode */ } };
  // A map of disk name -> value kept under `key`; damaged reads as empty.
  const perDisk = (key) => {
    try {
      const all = JSON.parse(read(key) ?? '{}');
      return all && typeof all === 'object' && !Array.isArray(all) ? all : {};
    } catch {
      return {};
    }
  };
  const screens = () => perDisk(KEYS.screens);
  const colorDisks = new Set();
  // {depth, size} as kept for `disk`, earlier choices read as what they
  // stood for, anything else as the default.
  const chosenScreen = (disk) => {
    const fallback = colorDisks.has(disk) ? EARLIER.color : DEFAULT_SCREEN;
    const all = screens();
    const kept = Object.hasOwn(all, disk) ? all[disk] : null;
    const earlier = typeof kept === 'string' && Object.hasOwn(EARLIER, kept) ? EARLIER[kept] : null;
    const value = earlier ?? (kept && typeof kept === 'object' ? kept : {});
    return { depth: depthOf(value.depth) ? value.depth : fallback.depth,
             size: sizeOf(value.size) ? value.size : fallback.size };
  };
  const choose = (disk, screen) => {
    const all = screens();
    all[disk] = screen;
    write(KEYS.screens, JSON.stringify(all));
  };
  return {
    get touch() { return read(KEYS.touch) === 'direct' ? 'direct' : 'trackpad'; },
    set touch(mode) { write(KEYS.touch, mode === 'direct' ? 'direct' : 'trackpad'); },
    get commandKey() {
      const chosen = read(KEYS.command);
      return COMMAND_KEYS.includes(chosen) ? chosen : hostCommandKey;
    },
    set commandKey(key) {
      if (!COMMAND_KEYS.includes(key)) throw new Error(`no Command key ${key}`);
      write(KEYS.command, key);
    },
    get keypad() {
      const kept = read(KEYS.keypad);
      const earlier = Object.hasOwn(EARLIER_KEYPAD, kept) ? EARLIER_KEYPAD[kept] : kept;
      return KEYPADS.includes(earlier) ? earlier : 'off';
    },
    set keypad(pad) {
      if (!KEYPADS.includes(pad)) throw new Error(`no key pad ${pad}`);
      write(KEYS.keypad, pad);
    },
    // A suggestion belongs to the selected application. Only an explicit
    // choice persists across programs or transfers to an installed disk.
    suggestScreen(disk, app) {
      if (app?.color) colorDisks.add(disk);
      else colorDisks.delete(disk);
    },
    screen(disk) {
      const { depth, size } = chosenScreen(disk);
      const { width, height } = sizeOf(size);
      return { width, height, depth };
    },
    setDepth(disk, depth) {
      if (!depthOf(depth)) throw new Error(`no ${depth}-bit screen`);
      choose(disk, { ...chosenScreen(disk), depth });
    },
    setSize(disk, size) {
      if (!sizeOf(size)) throw new Error(`no ${size} screen`);
      choose(disk, { ...chosenScreen(disk), size });
    },
    // Gives `to` the screen chosen for `from`, as for a disk installed
    // from it.
    copyScreen(from, to) {
      if (Object.hasOwn(screens(), from)) choose(to, chosenScreen(from));
    },
    // The program chosen to run from `disk` (its path on the disk), if it
    // is still among `applications` (web/volume.mjs); else null.
    program(disk, applications) {
      const path = perDisk(KEYS.programs)[disk];
      return applications.some((app) => app.path === path) ? path : null;
    },
    setProgram(disk, path) {
      const all = perDisk(KEYS.programs);
      all[disk] = path;
      write(KEYS.programs, JSON.stringify(all));
    },
    // Drops what was set for a disk that is gone.
    forget(disk) {
      colorDisks.delete(disk);
      for (const key of [KEYS.screens, KEYS.programs]) {
        const all = perDisk(key);
        delete all[disk];
        write(key, JSON.stringify(all));
      }
    },
  };
}

// {screen: {width, height}, depth} for playing `disk`: the address's
// ?screen=WxH&depth=N when it names a usable one, or else the disk's own.
export function screenFor(prefs, disk, search = '') {
  const chosen = prefs.screen(disk);
  const result = { screen: { width: chosen.width, height: chosen.height }, depth: chosen.depth };
  const query = new URLSearchParams(search);
  const size = /^(\d{3,4})x(\d{3,4})$/.exec(query.get('screen') ?? '');
  const width = Number(size?.[1]), height = Number(size?.[2]);
  if (size && width >= 512 && height >= 342 && width <= 1600 && height <= 1200)
    result.screen = { width, height };
  const depth = Number(query.get('depth'));
  if ([1, 2, 4, 8, 16].includes(depth)) result.depth = depth;
  return result;
}
