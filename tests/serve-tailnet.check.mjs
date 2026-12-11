// Adapted from the Air Hockey project (tests/serve-tailnet.check.mjs, MIT
// License, Copyright (c) 2026 Peter Marreck), by the same author.
//
// Tests scripts/serve-tailnet.bash against fake tailscale, systemctl and
// systemd-run commands that record every call. The real daemons are never
// touched. Run with SERVE_TAILNET set to the built helper; the flake's
// serve-tailnet-check derivation does this, and ./test builds it on Linux.
import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:http';
import {chmod, mkdir, mkdtemp, readFile, writeFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const helper = process.env.SERVE_TAILNET;
assert.ok(helper, 'SERVE_TAILNET must name the built wasmac-serve-tailnet');

const fakes = {
  tailscale: `printf 'tailscale %s\\n' "$*" >> "$FAKE_LOG"
case "$*" in
  'serve status --json') cat "$FAKE_SERVE_JSON" ;;
  'status --json') printf '{"Self":{"DNSName":"box.invalid."}}\\n' ;;
esac`,
  systemctl: `printf 'systemctl %s\\n' "$*" >> "$FAKE_LOG"
case "$*" in *is-active*) [ "$FAKE_ACTIVE" = 1 ] || exit 3 ;; esac`,
  'systemd-run': `printf 'systemd-run %s\\n' "$*" >> "$FAKE_LOG"`,
  journalctl: `printf 'journalctl %s\\n' "$*" >> "$FAKE_LOG"`,
};
// Calls that change the machine: serve config edits, service stops and starts.
const mutating = line => /^tailscale serve --|^systemctl .*\bstop\b|^systemd-run /.test(line);

// The serve config shape another service on this layout would have.
const proxyEntry = (port, target = `http://127.0.0.1:${port}`) => ({
  TCP: {[port]: {HTTPS: true}},
  Web: {[`box.invalid:${port}`]: {Handlers: {'/': {Proxy: target}}}},
});

async function sandbox(config) {
  const dir = await mkdtemp(join(tmpdir(), 'serve-tailnet-'));
  const bin = join(dir, 'bin'), site = join(dir, 'site'), disks = join(dir, 'disks');
  await mkdir(bin);
  await mkdir(site);
  await mkdir(disks);
  for (const [name, body] of Object.entries(fakes)) {
    await writeFile(join(bin, name), '#!/bin/sh\n' + body + '\n');
    await chmod(join(bin, name), 0o755);
  }
  // The two files that mark a built site.
  await writeFile(join(site, 'index.html'), '');
  await writeFile(join(site, 'executor.wasm'), '');
  await writeFile(join(dir, 'serve.json'), JSON.stringify(config));
  await writeFile(join(dir, 'calls.log'), '');
  const state = join(dir, 'state', 'wasmac', 'tailnet-port');
  return {
    dir, site, disks, state,
    async record(port) {
      await mkdir(join(dir, 'state', 'wasmac'), {recursive: true});
      await writeFile(state, port + '\n');
    },
    run(args, {port, active = false, cwd} = {}) {
      const env = {...process.env, PATH: bin + ':' + process.env.PATH, HOME: dir,
        XDG_STATE_HOME: join(dir, 'state'), FAKE_LOG: join(dir, 'calls.log'),
        FAKE_SERVE_JSON: join(dir, 'serve.json'), FAKE_ACTIVE: active ? '1' : '0'};
      if (port !== undefined) env.WASMAC_TAILNET_PORT = String(port);
      else delete env.WASMAC_TAILNET_PORT;
      return new Promise((resolve, reject) => {
        const child = spawn(helper, args, {env, cwd, stdio: ['ignore', 'pipe', 'pipe']});
        let stderr = '';
        child.stderr.on('data', chunk => { stderr += chunk; });
        child.on('error', reject);
        child.on('close', async code => {
          const calls = (await readFile(join(dir, 'calls.log'), 'utf8')).split('\n').filter(Boolean);
          resolve({code, stderr, calls});
        });
      });
    },
  };
}

test('refuses Funnel-capable ports before calling tailscale', async () => {
  const box = await sandbox({});
  for (const port of [443, 8443, 10000]) {
    const result = await box.run([box.site], {port});
    assert.equal(result.code, 2);
    assert.deepEqual(result.calls, []);
  }
});

test('checks its arguments before calling anything', async () => {
  // Regression: `./serve-tailnet --help` redeployed the site.
  const box = await sandbox(proxyEntry(9091));
  const help = await box.run(['--help'], {active: true});
  assert.equal(help.code, 0, help.stderr);
  assert.deepEqual(help.calls, []);
  for (const args of [['--bogus'], [], [box.site, '--stop'], [box.site + '-missing'],
                      [box.site, box.disks + '-missing'], [box.site, join(box.site, 'index.html')],
                      ['--stop', box.disks], ['--help', box.disks], [box.site, box.disks, 'more']]) {
    const result = await box.run(args, {active: true});
    assert.equal(result.code, 2, `${JSON.stringify(args)}: ${result.stderr}`);
    assert.match(result.stderr, /usage:/);
    assert.deepEqual(result.calls, [], JSON.stringify(args));
  }
});

test('leaves a look-alike proxy it did not record untouched', async () => {
  // Regression: another service used the same port-for-port layout, and the
  // helper treated its serve entry as its own and then removed it on --stop.
  const box = await sandbox(proxyEntry(8137));
  for (const args of [[box.site], ['--stop']]) {
    const result = await box.run(args, {port: 8137, active: true});
    assert.equal(result.code, 1, result.stderr);
    assert.match(result.stderr, /did not set up/);
    assert.deepEqual(result.calls.filter(mutating), []);
  }
});

test('leaves a recorded port alone once something else replaced its entry', async () => {
  const box = await sandbox(proxyEntry(9091, 'http://127.0.0.1:3000'));
  await box.record(9091);
  const result = await box.run(['--stop'], {active: true});
  assert.equal(result.code, 1, result.stderr);
  assert.deepEqual(result.calls.filter(mutating), []);
  assert.ok(existsSync(box.state));
});

test('will not move to a new port while another is recorded', async () => {
  const box = await sandbox(proxyEntry(9091));
  await box.record(9091);
  const result = await box.run([box.site], {port: 9191, active: true});
  assert.equal(result.code, 1, result.stderr);
  assert.match(result.stderr, /recorded as published on port 9091/);
  assert.deepEqual(result.calls.filter(mutating), []);
});

test('--stop removes only the recorded entry and service', async () => {
  const box = await sandbox(proxyEntry(9091));
  await box.record(9091);
  const result = await box.run(['--stop'], {active: true});
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(result.calls.filter(mutating),
    ['tailscale serve --https=9091 off', 'systemctl --user stop wasmac-tailnet']);
  assert.ok(!existsSync(box.state));
});

test('publishing records the port before claiming it', async () => {
  const server = createServer((req, res) => res.end('ok'));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  try {
    const box = await sandbox({});
    const result = await box.run([box.site], {port});
    // The final check through the tailnet name fails here because box.invalid
    // never resolves; everything before it must already have happened.
    assert.notEqual(result.code, 0);
    assert.equal((await readFile(box.state, 'utf8')).trim(), String(port));
    const changes = result.calls.filter(mutating);
    assert.equal(changes.length, 2, changes.join('\n'));
    assert.match(changes[0], new RegExp(`^systemd-run .*--setenv=WASMAC_PORT=${port} `));
    assert.equal(changes[1], `tailscale serve --bg --https=${port} http://127.0.0.1:${port}`);
  } finally {
    server.close();
  }
});

test('a folder of disks reaches the server as an absolute path', async () => {
  const server = createServer((req, res) => res.end('ok'));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  try {
    const box = await sandbox({});
    // Given relative to where the helper runs; the service runs elsewhere.
    const result = await box.run([box.site, 'disks'], {port, cwd: box.dir});
    const start = result.calls.find(line => line.startsWith('systemd-run '));
    assert.ok(start, result.stderr);
    assert.match(start, new RegExp(` --setenv=WASMAC_DISKS=${box.disks} `));
    const without = await (await sandbox({})).run([box.site], {port});
    assert.doesNotMatch(without.calls.find(line => line.startsWith('systemd-run ')), /WASMAC_DISKS/);
  } finally {
    server.close();
  }
});
