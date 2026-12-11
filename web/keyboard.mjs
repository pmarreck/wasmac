// The Mac's keyboard, fed by every source of keys: a hardware keyboard
// (Bluetooth or built in) and the on-screen key pad. Each source holds keys
// under its own name ('keyboard', 'pad:<pointer id>'); the Mac sees a key go
// down when its first holder presses it and up when its last lets go, so a
// key held two ways, or by two fingers, is one press. A holder pressing a
// key it already holds (a browser key repeat) sends nothing: the Mac makes
// its own repeats.

// send(code, down) passes a Mac virtual key code to the emulator.
export function createKeyboard(send) {
  const held = new Map();  // Mac key code -> Set of holders
  return {
    // Whether this press was new for the holder.
    press(holder, code) {
      let holders = held.get(code);
      if (!holders) held.set(code, (holders = new Set()));
      if (holders.has(holder)) return false;
      holders.add(holder);
      if (holders.size === 1) send(code, true);
      return true;
    },
    release(holder, code) {
      const holders = held.get(code);
      if (!holders?.delete(holder) || holders.size > 0) return;
      held.delete(code);
      send(code, false);
    },
    // Lets go of everything, as when the page loses the keyboard.
    releaseAll() {
      const codes = [...held.keys()];
      held.clear();
      for (const code of codes) send(code, false);
    },
    held: () => [...held.keys()],
  };
}
