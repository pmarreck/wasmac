// The library's shelf: each disk drawn as a 3.5-inch floppy with a typed
// paper label, its shell one of a few deep colors picked by its name, so a
// disk keeps its color from one visit to the next.

const SHELLS = Object.freeze(['#2b4c7e', '#7a2e2e', '#3b3f46', '#23615b', '#8c6a1e', '#4a3b6b']);

export function shellColor(name) {
  let hash = 0;
  for (const c of name) hash = (hash * 31 + c.codePointAt(0)) >>> 0;
  return SHELLS[hash % SHELLS.length];
}

// The name to type on a label: without the disk image's extension.
export function labelName(name) {
  return name.replace(/\.(dsk|img|image|hfv|dc42|diskcopy|dsk\.img)$/i, '');
}

const element = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

// A floppy drawing: shutter, label (`title`, a smaller `detail`) and the
// write-protect notch. `kind` is 'disk', 'blank' (add a disk) or 'sleeve'
// (offered by the server, not yet on this device).
export function floppy({ title, detail = '', name = title, kind = 'disk' }) {
  const shell = element('span', `floppy ${kind}`);
  shell.setAttribute('aria-hidden', 'true');
  if (kind !== 'blank') shell.style.setProperty('--shell', shellColor(name));
  const shutter = element('span', 'shutter');
  shutter.append(element('span', 'slot'));
  const label = element('span', 'label');
  label.append(element('span', 'label-title', title), element('span', 'label-detail', detail));
  shell.append(shutter, label, element('span', 'notch'));
  return shell;
}

// One disk on the shelf: a Play button showing its floppy, and a button
// for its options.
export function diskTile({ name, detail, onPlay, onOptions }) {
  const item = element('li', 'tile');
  item.dataset.disk = name;
  const play = element('button', 'play');
  play.type = 'button';
  play.setAttribute('aria-label', `Play ${name}`);
  play.append(floppy({ title: labelName(name), detail, name }));
  play.addEventListener('click', onPlay);
  const options = element('button', 'options', '•••');
  options.type = 'button';
  options.setAttribute('aria-label', `Options for ${name}`);
  options.addEventListener('click', onOptions);
  item.append(play, options);
  return item;
}

// One disk the server offers, in its sleeve: a tap copies it here.
export function offeredTile({ name, onAdd }) {
  const item = element('li', 'tile');
  item.dataset.disk = name;
  const add = element('button', 'add');
  add.type = 'button';
  add.setAttribute('aria-label', `Add ${name}`);
  add.append(floppy({ title: labelName(name), detail: 'Tap to copy', name, kind: 'sleeve' }));
  add.addEventListener('click', () => onAdd(add));
  item.append(add);
  return item;
}
