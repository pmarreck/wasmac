// web/keys.mjs: which Mac key a hardware key stands for, given the key the
// player uses as the Mac's Command key.
import test from 'node:test';
import assert from 'node:assert/strict';
import { macKeyFor, isFullscreenKey, hostKind, defaultCommandKey, COMMAND_KEYS, MAC_KEYS } from '../web/keys.mjs';

const COMMAND = 0x37, OPTION = 0x3a, RIGHT_OPTION = 0x3d, CONTROL = 0x3b, RIGHT_CONTROL = 0x3e;
const keys = (event, host, command) => macKeyFor(event, { host, command });

test('Command on Control: Alt is Option; a PC\'s Windows key is Control, a Mac\'s Command the browser\'s', () => {
  assert.equal(keys({ code: 'ControlLeft' }, 'mac', 'control'), COMMAND);
  assert.equal(keys({ code: 'ControlRight' }, 'pc', 'control'), COMMAND);
  assert.equal(keys({ code: 'AltLeft' }, 'mac', 'control'), OPTION);
  assert.equal(keys({ code: 'AltRight' }, 'pc', 'control'), RIGHT_OPTION);
  assert.equal(keys({ code: 'MetaLeft' }, 'pc', 'control'), CONTROL);
  assert.equal(keys({ code: 'MetaLeft' }, 'mac', 'control'), undefined);
  assert.equal(keys({ code: 'KeyR', metaKey: true }, 'mac', 'control'), undefined, 'Command-R reloads on a Mac');
  assert.equal(keys({ code: 'KeyN', ctrlKey: true }, 'mac', 'control'), MAC_KEYS.KeyN);
});

test('Command on Alt: Control is Option and the Windows key Control', () => {
  assert.equal(keys({ code: 'AltLeft' }, 'pc', 'alt'), COMMAND);
  assert.equal(keys({ code: 'AltRight' }, 'pc', 'alt'), COMMAND);
  assert.equal(keys({ code: 'ControlLeft' }, 'pc', 'alt'), OPTION);
  assert.equal(keys({ code: 'ControlRight' }, 'pc', 'alt'), RIGHT_OPTION);
  assert.equal(keys({ code: 'MetaRight' }, 'pc', 'alt'), RIGHT_CONTROL);
  assert.equal(keys({ code: 'KeyQ', altKey: true }, 'pc', 'alt'), MAC_KEYS.KeyQ, 'Alt-Q is Command-Q');
});

test('Command on the Windows key: Alt is Option and Control Control', () => {
  assert.equal(keys({ code: 'MetaLeft' }, 'pc', 'meta'), COMMAND);
  assert.equal(keys({ code: 'AltLeft' }, 'pc', 'meta'), OPTION);
  assert.equal(keys({ code: 'ControlLeft' }, 'pc', 'meta'), CONTROL);
  assert.equal(keys({ code: 'KeyN', metaKey: true }, 'pc', 'meta'), MAC_KEYS.KeyN);
  assert.equal(keys({ code: 'KeyN', metaKey: true }, 'mac', 'meta'), MAC_KEYS.KeyN,
               'on a Mac, only if the player gives the Mac its Command key');
});

test('each host gets a Command key its browser and desktop leave alone', () => {
  assert.equal(defaultCommandKey({ platform: 'MacIntel' }), 'control');
  assert.equal(defaultCommandKey({ userAgentData: { platform: 'Windows' } }), 'meta');
  assert.equal(defaultCommandKey({ platform: 'Linux x86_64' }), 'alt', 'Linux desktops often take Super');
  assert.deepEqual(COMMAND_KEYS, ['control', 'alt', 'meta']);
});

test('Shift-Return is the page\'s full screen switch, not a Mac key', () => {
  assert.equal(isFullscreenKey({ code: 'Enter', shiftKey: true }), true);
  assert.equal(isFullscreenKey({ code: 'Enter' }), false);
  assert.equal(isFullscreenKey({ code: 'Enter', shiftKey: true, ctrlKey: true }), false);
  assert.equal(keys({ code: 'Enter', shiftKey: true }, 'pc', 'alt'), undefined);
  assert.equal(keys({ code: 'Enter' }, 'pc', 'alt'), MAC_KEYS.Enter);
});

test('keys with no Mac counterpart are the browser\'s', () => {
  assert.equal(keys({ code: 'BrowserBack' }, 'pc', 'alt'), undefined);
});

test('the host kind comes from the platform the browser names', () => {
  assert.equal(hostKind({ userAgentData: { platform: 'macOS' } }), 'mac');
  assert.equal(hostKind({ platform: 'MacIntel' }), 'mac', 'Safari on a Mac, and on an iPad');
  assert.equal(hostKind({ platform: 'iPhone' }), 'mac');
  assert.equal(hostKind({ userAgentData: { platform: 'Windows' } }), 'windows');
  assert.equal(hostKind({ platform: 'Win32' }), 'windows');
  assert.equal(hostKind({ platform: 'Linux x86_64' }), 'linux');
  assert.equal(hostKind({}), 'linux');
});
