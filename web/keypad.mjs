// The on-screen key pad: three rows of keys at the left of the screen, for
// games played from the keyboard (Dark Castle's Q W E / A S D / Z X C) on a
// device without one. Every finger holds its keys under its own name, so
// two keys can be held at once while another finger drives the pointer.

import { MAC_KEYS } from './keys.mjs';

export const PAD_ROWS = Object.freeze([['KeyQ', 'KeyW', 'KeyE'], ['KeyA', 'KeyS', 'KeyD'], ['KeyZ', 'KeyX', 'KeyC']]);

// Adds the pad to `parent`; its keys press and release through `keyboard`
// (web/keyboard.mjs). Returns {element, remove}.
export function createKeypad({ parent, keyboard, rows = PAD_ROWS }) {
  const pad = document.createElement('div');
  pad.className = 'keypad';
  pad.setAttribute('role', 'group');
  pad.setAttribute('aria-label', 'Key pad');
  pad.style.gridTemplateColumns = `repeat(${Math.max(...rows.map((row) => row.length))}, var(--pad-key))`;
  for (const row of rows)
    for (const name of row) {
      const code = MAC_KEYS[name];
      if (code === undefined) throw new Error(`no Mac key for ${name}`);
      const key = document.createElement('button');
      key.type = 'button';
      key.className = 'pad-key';
      key.dataset.code = name;
      key.textContent = name.replace(/^Key/, '');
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
  parent.append(pad);
  return { element: pad, remove: () => pad.remove() };
}
