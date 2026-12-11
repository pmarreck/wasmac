// scripts/static-server.mjs: what it serves, and what it refuses.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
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
