// What a player sets, kept on this device: how touches drive the pointer,
// whether the on-screen key pad shows, and the screen each disk plays on.
// `storage` is the page's localStorage, or any getItem/setItem object.

export const SCREENS = Object.freeze({
  classic: Object.freeze({ width: 512, height: 342, depth: 1, label: 'Black and white, 512 × 342' }),
  color: Object.freeze({ width: 640, height: 480, depth: 8, label: '256 colors, 640 × 480' }),
});

const KEYS = Object.freeze({ touch: 'wasmac.touch', keypad: 'wasmac.keypad', screens: 'wasmac.screens',
                             programs: 'wasmac.programs' });

export function createPrefs(storage) {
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
  return {
    get touch() { return read(KEYS.touch) === 'direct' ? 'direct' : 'trackpad'; },
    set touch(mode) { write(KEYS.touch, mode === 'direct' ? 'direct' : 'trackpad'); },
    get keypad() { return read(KEYS.keypad) === 'on'; },
    set keypad(on) { write(KEYS.keypad, on ? 'on' : 'off'); },
    // The name of the screen `disk` plays on: 'classic' unless chosen.
    screenName(disk) {
      const name = screens()[disk];
      return Object.hasOwn(SCREENS, name) ? name : 'classic';
    },
    setScreen(disk, name) {
      if (!Object.hasOwn(SCREENS, name)) throw new Error(`no screen named ${name}`);
      const all = screens();
      all[disk] = name;
      write(KEYS.screens, JSON.stringify(all));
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
  const chosen = SCREENS[prefs.screenName(disk)];
  const result = { screen: { width: chosen.width, height: chosen.height }, depth: chosen.depth };
  const query = new URLSearchParams(search);
  const size = /^(\d{3,4})x(\d{3,4})$/.exec(query.get('screen') ?? '');
  const width = Number(size?.[1]), height = Number(size?.[2]);
  if (size && width >= 512 && height >= 342 && width <= 1600 && height <= 1200)
    result.screen = { width, height };
  const depth = Number(query.get('depth'));
  if ([1, 2, 4, 8].includes(depth)) result.depth = depth;
  return result;
}
