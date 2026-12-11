// Browser key codes (KeyboardEvent.code) to Macintosh virtual key codes, the
// codes Executor's keyboard takes (src/include/rsys/keyboard.h).
export const MAC_KEYS = Object.freeze({
  Escape: 0x35, F1: 0x7a, F2: 0x78, F3: 0x63, F4: 0x76, F5: 0x60, F6: 0x61,
  F7: 0x62, F8: 0x64, F9: 0x65, F10: 0x6d, F11: 0x67, F12: 0x6f,
  Backquote: 0x32, Digit1: 0x12, Digit2: 0x13, Digit3: 0x14, Digit4: 0x15,
  Digit5: 0x17, Digit6: 0x16, Digit7: 0x1a, Digit8: 0x1c, Digit9: 0x19,
  Digit0: 0x1d, Minus: 0x1b, Equal: 0x18, Backspace: 0x33, Tab: 0x30,
  KeyQ: 0x0c, KeyW: 0x0d, KeyE: 0x0e, KeyR: 0x0f, KeyT: 0x11, KeyY: 0x10,
  KeyU: 0x20, KeyI: 0x22, KeyO: 0x1f, KeyP: 0x23, BracketLeft: 0x21,
  BracketRight: 0x1e, Backslash: 0x2a, CapsLock: 0x39, KeyA: 0x00, KeyS: 0x01,
  KeyD: 0x02, KeyF: 0x03, KeyG: 0x05, KeyH: 0x04, KeyJ: 0x26, KeyK: 0x28,
  KeyL: 0x25, Semicolon: 0x29, Quote: 0x27, Enter: 0x24, ShiftLeft: 0x38,
  KeyZ: 0x06, KeyX: 0x07, KeyC: 0x08, KeyV: 0x09, KeyB: 0x0b, KeyN: 0x2d,
  KeyM: 0x2e, Comma: 0x2b, Period: 0x2f, Slash: 0x2c, ShiftRight: 0x3c,
  ControlLeft: 0x3b, AltLeft: 0x3a, MetaLeft: 0x37, MetaRight: 0x37,
  Space: 0x31, AltRight: 0x3d, ControlRight: 0x3e, Help: 0x72, Home: 0x73,
  PageUp: 0x74, Delete: 0x75, End: 0x77, PageDown: 0x79, ArrowUp: 0x7e,
  ArrowLeft: 0x7b, ArrowRight: 0x7c, ArrowDown: 0x7d, NumLock: 0x47,
  NumpadEqual: 0x51, NumpadDivide: 0x4b, NumpadMultiply: 0x43, Numpad7: 0x59,
  Numpad8: 0x5b, Numpad9: 0x5c, NumpadSubtract: 0x4e, Numpad4: 0x56,
  Numpad5: 0x57, Numpad6: 0x58, NumpadAdd: 0x45, Numpad1: 0x53, Numpad2: 0x54,
  Numpad3: 0x55, NumpadEnter: 0x4c, Numpad0: 0x52, NumpadDecimal: 0x41,
});

// The host: 'mac' (a Mac, iPad or iPhone, whose Command key belongs to the
// browser and system), 'windows' or 'linux'. `nav` is the page's navigator.
export function hostKind(nav) {
  const platform = nav.userAgentData?.platform ?? nav.platform ?? '';
  if (/mac|iphone|ipad|ipod/i.test(platform)) return 'mac';
  return /win/i.test(platform) ? 'windows' : 'linux';
}

// The hardware key that is the Mac's Command key: no one key suits every
// host. A Mac's browser keeps Command, Windows and Linux browsers keep
// Ctrl+W, Ctrl+T and Ctrl+N, and Linux desktops often take the Windows
// (Super) key for themselves. So the player chooses, starting from the key
// each host leaves alone.
export const COMMAND_KEYS = Object.freeze(['control', 'alt', 'meta']);
export function defaultCommandKey(nav) {
  return { mac: 'control', windows: 'meta', linux: 'alt' }[hostKind(nav)];
}

const COMMAND = 0x37, OPTION = [0x3a, 0x3d], CONTROL = [0x3b, 0x3e];
const pair = (left, right, [l, r]) => ({ [left]: l, [right]: r });
const both = (left, right, code) => ({ [left]: code, [right]: code });
// What the three PC modifier keys are on the Mac, by the Command key chosen:
// the other two fill in Option first, then Control.
const MODIFIERS = Object.freeze({
  control: { ...both('ControlLeft', 'ControlRight', COMMAND), ...pair('AltLeft', 'AltRight', OPTION),
             ...pair('MetaLeft', 'MetaRight', CONTROL) },
  alt: { ...both('AltLeft', 'AltRight', COMMAND), ...pair('ControlLeft', 'ControlRight', OPTION),
         ...pair('MetaLeft', 'MetaRight', CONTROL) },
  meta: { ...both('MetaLeft', 'MetaRight', COMMAND), ...pair('AltLeft', 'AltRight', OPTION),
          ...pair('ControlLeft', 'ControlRight', CONTROL) },
});

// Shift-Return switches the page to full screen and back.
export function isFullscreenKey({ code, shiftKey = false, ctrlKey = false, altKey = false, metaKey = false }) {
  return code === 'Enter' && shiftKey && !ctrlKey && !altKey && !metaKey;
}

// The Mac key a hardware key event stands for, or undefined for one that
// stays with the browser, on `host` with `command` (one of COMMAND_KEYS) as
// the Command key. On a Mac whose Command key the player left to the
// browser, that key and anything pressed with it stay there, so the Mac's
// own shortcuts keep working; everywhere, Shift-Return is the page's.
export function macKeyFor(event, { host = 'linux', command = 'alt' } = {}) {
  if (isFullscreenKey(event)) return undefined;
  const browsersCommand = host === 'mac' && command !== 'meta';
  if (browsersCommand && (event.metaKey || event.code === 'MetaLeft' || event.code === 'MetaRight')) return undefined;
  const modifiers = MODIFIERS[command] ?? MODIFIERS.alt;
  return Object.hasOwn(modifiers, event.code) ? modifiers[event.code] : MAC_KEYS[event.code];
}
