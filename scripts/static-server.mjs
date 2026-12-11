// A static file server for the built site: tests run it on an ephemeral
// port, and `nix run .#serve-site` runs it for the tailnet. It sets the MIME
// types browsers insist on for modules, Wasm and the manifest, and asks for
// revalidation on every request; the service worker keeps the offline copy.
//
// usage: node scripts/static-server.mjs SITE_DIR
//        (WASMAC_HOST, default 127.0.0.1; WASMAC_PORT, default 9091)

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript', '.js': 'text/javascript',
  '.css': 'text/css', '.wasm': 'application/wasm', '.png': 'image/png',
  '.webmanifest': 'application/manifest+json', '.json': 'application/json',
};

// Serves `root`; resolves to {url, close}.
export function serve(root, { host = '127.0.0.1', port = 0 } = {}) {
  root = normalize(resolve(root));
  const server = createServer(async (request, response) => {
    // The path as the request line gives it: parsing it as a URL would
    // read a leading "//" as the start of a host name.
    let path;
    try {
      path = decodeURIComponent(request.url.split(/[?#]/)[0]);
    } catch {
      response.writeHead(400).end();
      return;
    }
    if (path.endsWith('/')) path += 'index.html';
    const file = normalize(join(root, path));
    if (!file.startsWith(root + '/')) { response.writeHead(403).end(); return; }
    try {
      if (!(await stat(file)).isFile()) throw new Error('not a file');
      response.writeHead(200, {
        'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
        'cache-control': 'no-cache',
      });
      response.end(await readFile(file));
    } catch {
      response.writeHead(404).end();
    }
  });
  return new Promise((done, fail) => {
    server.once('error', fail);
    server.listen(port, host, () => done({
      url: `http://${host}:${server.address().port}/`,
      close: () => new Promise((closed) => server.close(closed)),
    }));
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const site = process.argv[2];
  if (!site || process.argv.length > 3) {
    console.error('usage: static-server.mjs SITE_DIR');
    process.exit(2);
  }
  const port = Number(process.env.WASMAC_PORT ?? 9091);
  const { url } = await serve(site, { host: process.env.WASMAC_HOST ?? '127.0.0.1', port });
  console.log(`serving ${resolve(site)} at ${url}`);
}
