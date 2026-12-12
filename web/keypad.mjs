// The on-screen key pad: keys over the screen's margins, for games played
// from the keyboard on a device without one. Every finger holds its keys
// under its own name, so two keys can be held at once while another finger
// drives the pointer.

import { MAC_KEYS } from './keys.mjs';

// The keys a player can choose (web/prefs.mjs's KEYPADS), as rows of
// browser key codes: a `left` group, and a `right` one for the other thumb.
// A null leaves its place empty.
export const PAD_LAYOUTS = Object.freeze({
  // Dark Castle's.
  letters: Object.freeze({ left: [['KeyQ', 'KeyW', 'KeyE'], ['KeyA', 'KeyS', 'KeyD'], ['KeyZ', 'KeyX', 'KeyC']] }),
  // Out of This World's: the arrows move, Shift acts (it runs, draws the
  // gun and fires while an arrow is held), so it has a thumb of its own.
  arrows: Object.freeze({ left: [[null, 'ArrowUp', null], ['ArrowLeft', 'ArrowDown', 'ArrowRight']],
                          right: [['ShiftLeft']] }),
});

const LABELS = Object.freeze({ ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', ShiftLeft: 'Shift' });

// What a pad key shows: its letter, an arrow, or the key's name.
export function padLabel(name) {
  return LABELS[name] ?? name.replace(/^Key/, '');
}

// One group of keys, pressing and releasing through `keyboard`.
function group(rows, keyboard, side) {
  const pad = document.createElement('div');
  pad.className = side === 'right' ? 'keypad right' : 'keypad';
  pad.setAttribute('role', 'group');
  pad.setAttribute('aria-label', side === 'right' ? 'Key pad, right' : 'Key pad');
  pad.style.gridTemplateColumns = `repeat(${Math.max(...rows.map((row) => row.length))}, var(--pad-key))`;
  for (const row of rows)
    for (const name of row) {
      if (name === null) {
        pad.append(document.createElement('span'));
        continue;
      }
      const code = MAC_KEYS[name];
      if (code === undefined) throw new Error(`no Mac key for ${name}`);
      const key = document.createElement('button');
      key.type = 'button';
      key.className = 'pad-key';
      key.dataset.code = name;
      key.textContent = padLabel(name);
      const fingers = new Set();
      key.addEventListener('pointerdown', (event) => {
        event.preventDefault();
        key.setPointerCapture(event.pointerId);
        fingers.add(event.pointerId);
        keyboard.press(`pad:${event.pointerId}`, code);
        key.classList.add('down');
      });
      const lift = (event) => {
        if (!fingers.delete(event.pointerId)) return;
        keyboard.release(`pad:${event.pointerId}`, code);
        if (fingers.size === 0) key.classList.remove('down');
      };
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'])
        key.addEventListener(type, lift);
      pad.append(key);
    }
  return pad;
}

// Adds the pad `layout` (a PAD_LAYOUTS name) to `parent`; its keys press
// and release through `keyboard` (web/keyboard.mjs). Returns {elements,
// right (whether it has a right group), remove}.
export function createKeypad({ parent, keyboard, layout = 'letters' }) {
  const chosen = PAD_LAYOUTS[layout];
  if (!chosen) throw new Error(`no key pad ${layout}`);
  const elements = [group(chosen.left, keyboard, 'left')];
  if (chosen.right) elements.push(group(chosen.right, keyboard, 'right'));
  parent.append(...elements);
  return { elements, right: !!chosen.right, remove: () => elements.forEach((pad) => pad.remove()) };
}
