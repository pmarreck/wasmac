// Disks made in the browser from the files in an archive (web/archive.mjs's
// findContents): the files go into a fresh runtime's file system, each with
// its Finder information and resource fork beside it as an AppleDouble
// companion ("._Name"), and Executor's own mkdisk (wasmac_make_disk, from
// src/file/hostdisk.cpp) makes an HFS image of them.

import { appleDouble } from './appledouble.mjs';

// The one folder all of `files` sit in, or null.
function topFolder(files) {
  const tops = new Set(files.map((file) => (file.path.includes('/') ? file.path.split('/')[0] : null)));
  return tops.size === 1 && !tops.has(null) ? [...tops][0] : null;
}

// The name for the disk made of `files` from the archive `archiveName`: the
// files' one top folder, or else the archive's name, within the 27
// characters an HFS volume name may have and without the colon it reserves.
export function volumeNameFor(archiveName, files) {
  const name = topFolder(files) ?? archiveName.replace(/(\.(sit|sea|zip|bin|hqx|cpt))+$/i, '');
  return name.replace(/:/g, '-').slice(0, 27).trim() || 'Untitled';
}

// A file system name for a Mac name: no NUL, and never an AppleDouble
// companion's prefix.
const hostName = (name) => name.replace(/\0/g, '').replace(/^(\._|%)/, '_') || '_';

// The image (an ArrayBuffer) of a disk named `volumeName` that holds `files`
// in one folder: their own top folder, or one named after the volume.
// `createExecutor` is the runtime's module factory (executor.mjs).
export async function buildDisk({ createExecutor, volumeName, files }) {
  if (files.length === 0) throw new Error('There are no files to make a disk of.');
  const errors = [];
  const Module = await createExecutor({ print: () => {}, printErr: (line) => errors.push(line) });
  const { FS } = Module;
  const top = topFolder(files);
  const folder = `/import/${hostName(top ?? volumeName)}`;
  for (const file of files) {
    const parts = file.path.split('/').filter(Boolean).map(hostName);
    if (top) parts.shift();
    const dir = [folder, ...parts.slice(0, -1)].join('/');
    const base = parts.at(-1);
    FS.mkdirTree(dir);
    FS.writeFile(`${dir}/${base}`, new Uint8Array(file.data));
    if (file.resource.length || file.type.some(Boolean) || file.creator.some(Boolean))
      FS.writeFile(`${dir}/._${base}`, new Uint8Array(appleDouble(file)));
  }
  const status = await Module.ccall('wasmac_make_disk', 'number', ['string', 'string', 'string'],
                                    ['/made.dsk', volumeName, folder], { async: true });
  if (status !== 0) {
    const reason = errors.filter((line) => line.startsWith('wasmac_make_disk')).join(' ');
    throw new Error(`Wasmac could not make a disk of these files. ${reason}`.trim());
  }
  const image = FS.readFile('/made.dsk');
  return image.buffer.slice(image.byteOffset, image.byteOffset + image.byteLength);
}
