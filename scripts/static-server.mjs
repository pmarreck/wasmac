// A static file server for the built site: tests run it on an ephemeral
// port, and `nix run .#serve-site` runs it for the tailnet. It sets the MIME
// types browsers insist on for modules, Wasm and the manifest, and asks for
// revalidation on every request; the service worker keeps the offline copy.
//
// Given a folder of disks (WASMAC_DISKS), it also offers the owner's own
// disk images to the page, which lists them under "On this server" and
// copies one onto the device in a tap: disks/index.json lists the regular
// files directly in the folder, and disks/NAME serves one of them. The
// folder stays outside the site and outside Git.
//
// usage: node scripts/static-server.mjs SITE_DIR
//        (WASMAC_HOST, default 127.0.0.1; WASMAC_PORT, default 9091;
//         WASMAC_DISKS, a folder of disk images, default none)

import { createServer } from 'node:http';
import { readdir, readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript', '.js': 'text/javascript',
  '.css': 'text/css', '.wasm': 'application/wasm', '.png': 'image/png',
  '.webmanifest': 'application/manifest+json', '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
};

// [{name, size}] for the regular files directly in `folder`, following
// links, leaving out hidden files; sorted by name.
async function offered(folder) {
  const found = [];
  for (const name of await readdir(folder)) {
    if (name.startsWith('.')) continue;
    const info = await stat(join(folder, name)).catch(() => null);
    if (info?.isFile()) found.push({ name, size: info.size });
  }
  return found.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

// Answers a request under disks/ from the folder of offered disks. Only a
// name in the current listing is served, so no path can leave the folder.
async function answerDisks(folder, rest, response) {
  const listing = await offered(folder).catch(() => []);  // the folder may go away
  const headers = { 'cache-control': 'no-store' };
  if (rest === 'index.json') {
    response.writeHead(200, { ...headers, 'content-type': 'application/json' });
    response.end(JSON.stringify(listing));
    return;
  }
  if (!listing.some(({ name }) => name === rest)) { response.writeHead(404).end(); return; }
  try {
    const bytes = await readFile(join(folder, rest));
    response.writeHead(200, { ...headers, 'content-type': 'application/octet-stream' });
    response.end(bytes);
  } catch {
    response.writeHead(404).end();
  }
}

// Serves `root`, and the disk images in `disks` if given; resolves to
// {url, close}.
export async function serve(root, { host = '127.0.0.1', port = 0, disks = null } = {}) {
  root = normalize(resolve(root));
  if (disks !== null) {
    disks = resolve(disks);
    if (!(await stat(disks)).isDirectory()) throw new Error(`${disks} is not a folder`);
  }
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
    if (disks !== null && path.startsWith('/disks/')) {
      await answerDisks(disks, path.slice('/disks/'.length), response);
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
  const disks = process.env.WASMAC_DISKS || null;
  const { url } = await serve(site, { host: process.env.WASMAC_HOST ?? '127.0.0.1', port, disks });
  console.log(`serving ${resolve(site)} at ${url}`);
  if (disks) console.log(`offering the disks in ${resolve(disks)} at ${url}disks/`);
}
