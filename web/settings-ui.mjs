// The settings a player can change, drawn into a container: the library's
// Settings dialog and disk options, and the back of the screen during play.
// Every control writes through to `prefs` (web/prefs.mjs) at once.

import { DEPTHS, SIZES } from './prefs.mjs';

let unique = 0;

const element = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

// A group of choices, one of which is on: [{value, label, hint}].
// A choice of one option: cards with hints, or with `compact` a row of
// short labels.
function choice({ legend, options, value, note, change, compact = false }) {
  const group = element('fieldset', compact ? 'choice compact' : 'choice');
  group.append(element('legend', '', legend));
  const name = `choice-${++unique}`;
  for (const option of options) {
    const label = element('label', 'option');
    const input = element('input');
    input.type = 'radio';
    input.name = name;
    input.value = option.value;
    input.checked = option.value === value;
    input.addEventListener('change', () => input.checked && change(option.value));
    const text = element('span', 'option-text');
    text.append(element('span', 'option-label', option.label));
    if (option.hint) text.append(element('span', 'option-hint', option.hint));
    label.append(input, text);
    group.append(label);
  }
  if (note) group.append(element('p', 'note', note));
  return group;
}

// An on/off switch.
function toggle({ label, hint, checked, change }) {
  const row = element('label', 'toggle');
  const input = element('input');
  input.type = 'checkbox';
  input.setAttribute('role', 'switch');
  input.checked = checked;
  input.addEventListener('change', () => change(input.checked));
  const text = element('span', 'option-text');
  text.append(element('span', 'option-label', label));
  if (hint) text.append(element('span', 'option-hint', hint));
  row.append(text, input);
  return row;
}

// How touches drive the pointer, and the key pad. `on(name, value)` hears
// each change ('touch', 'keypad').
// How this device plays. A touch screen chooses how a finger drives the
// pointer and whether the key pad shows; a desktop browser has a mouse and
// a keyboard, and only learns how they work here.
export function renderDeviceSettings(container, prefs, on = () => {}, { touch = true, host = 'linux' } = {}) {
  if (!touch) {
    const metaName = host === 'mac' ? 'Command' : host === 'windows' ? 'Windows key' : 'Super (Windows) key';
    const name = { control: 'Control', alt: host === 'mac' ? 'Option' : 'Alt', meta: metaName };
    const others = { control: ['alt', 'meta'], alt: ['control', 'meta'], meta: ['alt', 'control'] };
    const fillIns = () => {
      const [option, control] = others[prefs.commandKey];
      const controlLine = host === 'mac' && control === 'meta' ? '' : ` and ${name[control]} its Control`;
      return `${name[option]} is the Mac's Option key${controlLine}.`;
    };
    const roles = element('p', 'note', fillIns());
    const group = element('div', 'about-input');
    group.append(
      choice({
        legend: 'The Mac\'s Command key',
        compact: true,
        value: prefs.commandKey,
        options: ['control', 'alt', 'meta'].map((key) => ({ value: key, label: name[key] })),
        note: host === 'mac'
          ? 'Command keeps the browser\'s own shortcuts unless you give it to the Mac.'
          : 'Browsers keep some Control shortcuts (Control-W closes the tab), and many desktops keep the Super key.',
        change: (key) => { prefs.commandKey = key; roles.textContent = fillIns(); on('commandKey', key); },
      }),
      roles,
      element('p', 'note', 'Click into the screen to give the mouse to the Mac; Esc gives it back.'),
      element('p', 'note', 'Shift-Return switches full screen on and off.'),
    );
    container.replaceChildren(group);
    return;
  }
  container.replaceChildren(
    choice({
      legend: 'Touch',
      value: prefs.touch,
      options: [
        { value: 'trackpad', label: 'Trackpad', hint: 'Drag to move the pointer, tap to click' },
        { value: 'direct', label: 'Direct', hint: 'The pointer goes under your finger' },
      ],
      change: (mode) => { prefs.touch = mode; on('touch', mode); },
    }),
    toggle({
      label: 'Key pad',
      hint: 'Q W E, A S D and Z X C keys at the left of the screen',
      checked: prefs.keypad,
      change: (shown) => { prefs.keypad = shown; on('keypad', shown); },
    }),
  );
}

// The screen `disk` plays on. `note` explains when a change applies.
// Where a program sits on its disk, for people: its folders, outermost
// first, or the top of the disk.
export function programPlace(app) {
  const folders = app.path.split(':').slice(0, -1);
  return folders.length ? `In ${folders.join(' › ')}` : 'At the top of the disk';
}

// Which of the programs on `disk` (web/volume.mjs's applications) to run.
export function renderProgramChoice(container, prefs, disk, applications, { note } = {}) {
  container.replaceChildren(choice({
    legend: 'Program',
    value: prefs.program(disk, applications),
    options: applications.map((app) => ({ value: app.path, label: app.name, hint: programPlace(app) })),
    note,
    change: (path) => prefs.setProgram(disk, path),
  }));
}

export function renderScreenChoice(container, prefs, disk, { note, on = () => {} } = {}) {
  const { width, height, depth } = prefs.screen(disk);
  container.replaceChildren(
    choice({
      legend: 'Colors',
      value: depth,
      options: DEPTHS.map((d) => ({ value: d.depth, label: d.label, hint: d.hint })),
      change: (chosen) => { prefs.setDepth(disk, chosen); on('depth', chosen); },
    }),
    choice({
      legend: 'Screen size',
      compact: true,
      value: `${width}x${height}`,
      options: SIZES.map((s) => ({ value: s.size, label: s.label })),
      note,
      change: (chosen) => { prefs.setSize(disk, chosen); on('size', chosen); },
    }),
  );
}
