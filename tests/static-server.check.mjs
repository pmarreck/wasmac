// scripts/static-server.mjs: what it serves, and what it refuses.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request } from 'node:http';
import { serve } from '../scripts/static-server.mjs';

// A raw GET, so paths reach the server exactly as written.
function get(url, path) {
  const { hostname, port } = new URL(url);
  return new Promise((resolve, reject) => {
    const req = request({ hostname, port, path, method: 'GET' }, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'],
                                    cache: res.headers['cache-control'], body }));
    });
    req.on('error', reject);
    req.end();
  });
}

async function site() {
  const root = await mkdtemp(join(tmpdir(), 'static-server-'));
  await writeFile(join(root, 'index.html'), 'page');
  await writeFile(join(root, 'executor.wasm'), 'wasm');
  await writeFile(join(root, 'app.mjs'), 'module');
  await writeFile(join(root, 'licenses.txt'), 'licenses');
  await mkdir(join(root, 'icons'));
  await writeFile(join(root, 'icons', 'a.png'), 'png');
  await writeFile(join(tmpdir(), 'outside-the-site.txt'), 'secret');
  return root;
}

test('serves files with the types browsers require', async () => {
  const server = await serve(await site());
  try {
    for (const [path, type, body] of [
      ['/', 'text/html; charset=utf-8', 'page'],
      ['/executor.wasm', 'application/wasm', 'wasm'],
      ['/app.mjs', 'text/javascript', 'module'],
      ['/icons/a.png', 'image/png', 'png'],
      ['/app.mjs?v=1', 'text/javascript', 'module'],
      ['/licenses.txt', 'text/plain; charset=utf-8', 'licenses'],
    ]) {
      const res = await get(server.url, path);
      assert.equal(res.status, 200, path);
      assert.equal(res.type, type, path);
      assert.equal(res.body, body, path);
      assert.equal(res.cache, 'no-cache', path);
    }
  } finally {
    await server.close();
  }
});

test('reads a doubled slash as a path, not a host', async () => {
  const server = await serve(await site());
  try {
    assert.equal((await get(server.url, '//')).body, 'page');
    assert.equal((await get(server.url, '//app.mjs')).body, 'module');
  } finally {
    await server.close();
  }
});

test('refuses what is outside the site or missing', async () => {
  const server = await serve(await site());
  try {
    for (const path of ['/../outside-the-site.txt', '/%2e%2e/outside-the-site.txt', '/missing', '/icons'])
      assert.notEqual((await get(server.url, path)).status, 200, path);
    assert.equal((await get(server.url, '/%E0%A4%A')).status, 400);
  } finally {
    await server.close();
  }
});

// The owner's disks, offered from a folder outside the site (WASMAC_DISKS).
async function disks() {
  const dir = await mkdtemp(join(tmpdir(), 'static-server-disks-'));
  await writeFile(join(dir, 'Game.dsk'), 'game bytes');
  await writeFile(join(dir, 'A Disk #1.img'), 'a');
  await writeFile(join(dir, '.hidden'), 'no');
  await mkdir(join(dir, 'folder'));
  await writeFile(join(dir, 'folder', 'inner.dsk'), 'no');
  const elsewhere = join(await mkdtemp(join(tmpdir(), 'static-server-target-')), 'target.dsk');
  await writeFile(elsewhere, 'linked');
  await symlink(elsewhere, join(dir, 'Linked.dsk'));
  return dir;
}

test('lists and serves the offered disks, and nothing else in their folder', async () => {
  const server = await serve(await site(), { disks: await disks() });
  try {
    const index = await get(server.url, '/disks/index.json');
    assert.equal(index.status, 200);
    assert.equal(index.type, 'application/json');
    assert.equal(index.cache, 'no-store');
    assert.deepEqual(JSON.parse(index.body), [
      { name: 'A Disk #1.img', size: 1 },
      { name: 'Game.dsk', size: 10 },
      { name: 'Linked.dsk', size: 6 },
    ]);
    for (const [path, body] of [['/disks/Game.dsk', 'game bytes'],
                                ['/disks/A%20Disk%20%231.img', 'a'],
                                ['/disks/Linked.dsk', 'linked']]) {
      const res = await get(server.url, path);
      assert.equal(res.status, 200, path);
      assert.equal(res.body, body, path);
      assert.equal(res.type, 'application/octet-stream', path);
      assert.equal(res.cache, 'no-store', path);
    }
    for (const path of ['/disks/.hidden', '/disks/folder', '/disks/folder/inner.dsk',
                        '/disks/missing.dsk', '/disks/', '/disks/..%2fdisks%2fGame.dsk',
                        '/disks/%2e%2e/outside-the-site.txt'])
      assert.equal((await get(server.url, path)).status, 404, path);
    // The site is still served beside them.
    assert.equal((await get(server.url, '/app.mjs')).body, 'module');
  } finally {
    await server.close();
  }
});

test('offers no disks unless given a folder of them', async () => {
  const server = await serve(await site());
  try {
    assert.equal((await get(server.url, '/disks/index.json')).status, 404);
  } finally {
    await server.close();
  }
  await assert.rejects(serve(await site(), { disks: join(tmpdir(), 'no-such-folder-for-disks') }));
});
