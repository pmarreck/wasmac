// Disks made in the browser, by Executor in a fresh runtime
// (src/file/hostdisk.cpp):
// - of the files in an archive (web/archive.mjs's findContents): the files
//   go into the runtime's file system, each with its Finder information and
//   resource fork beside it as an AppleDouble companion ("._Name"), and
//   Executor's own mkdisk (wasmac_make_disk) makes an HFS image of them;
// - of a floppy's image, installed as its owner would install it
//   (wasmac_install_disk): a hard disk with the floppy's files in a folder.

import { appleDouble } from './appledouble.mjs';

// The one folder all of `files` sit in, or null.
function topFolder(files) {
  const tops = new Set(files.map((file) => (file.path.includes('/') ? file.path.split('/')[0] : null)));
  return tops.size === 1 && !tops.has(null) ? [...tops][0] : null;
}

// The volume of every disk made of files: a hard disk's name, with the game
// in a folder on it, as an installed game sits. Not the game's own name: a
// game that refuses to run from its original floppy knows the floppy by its
// volume name, and the files' one folder is usually named like it
// (Hellcats Over the Pacific's is).
export const VOLUME_NAME = 'Macintosh HD';

// The name for the disk made of `files` from the archive `archiveName`, as
// the shelf shows it and the folder that holds them: the files' one top
// folder, or else the archive's name, within the 31 characters an HFS file
// name may have and without the colon it reserves.
export function diskNameFor(archiveName, files) {
  const name = topFolder(files) ?? archiveName.replace(/(\.(sit|sea|zip|bin|hqx|cpt))+$/i, '');
  return name.replace(/:/g, '-').slice(0, 31).trim() || 'Untitled';
}

// A file system name for a Mac name: no NUL, and never an AppleDouble
// companion's prefix.
const hostName = (name) => name.replace(/\0/g, '').replace(/^(\._|%)/, '_') || '_';

// Runs the runtime's `entry` (wasmac_make_disk or wasmac_install_disk),
// which makes /made.dsk, named VOLUME_NAME, of what `prepare(FS)` puts in
// the runtime's file system at the path it returns; the image, an
// ArrayBuffer. `failure` begins the error when it cannot.
async function makeInRuntime(createExecutor, entry, prepare, failure) {
  const errors = [];
  const Module = await createExecutor({ print: () => {}, printErr: (line) => errors.push(line) });
  const source = prepare(Module.FS);
  const status = await Module.ccall(entry, 'number', ['string', 'string', 'string'],
                                    ['/made.dsk', VOLUME_NAME, source], { async: true });
  if (status !== 0) {
    const reason = errors.filter((line) => line.startsWith(entry)).join(' ');
    throw new Error(`${failure} ${reason}`.trim());
  }
  const image = Module.FS.readFile('/made.dsk');
  return image.buffer.slice(image.byteOffset, image.byteOffset + image.byteLength);
}

// The image (an ArrayBuffer) of a disk (VOLUME_NAME) that holds `files` in
// one folder: their own top folder, or one named `name`. `createExecutor`
// is the runtime's module factory (executor.mjs).
export async function buildDisk({ createExecutor, name, files }) {
  if (files.length === 0) throw new Error('There are no files to make a disk of.');
  return makeInRuntime(createExecutor, 'wasmac_make_disk', (FS) => putFiles(FS, name, files),
                       'Wasmac could not make a disk of these files.');
}

// Puts `files` in the runtime's file system in one folder, as buildDisk
// describes; that folder's path.
function putFiles(FS, name, files) {
  const top = topFolder(files);
  const folder = `/import/${hostName(top ?? name)}`;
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
  return folder;
}

// The largest floppy disk a Mac reads: 1440K.
export const FLOPPY_BYTES = 1474560;

// Whether the page offers to install the disk whose raw volume is `volume`,
// named `volumeName`, on a hard disk: one no larger than a floppy, so
// perhaps a player's image of an original floppy, and not one the page
// made (those are hard disks already).
export function installable(volume, volumeName) {
  return volume.byteLength <= FLOPPY_BYTES && volumeName !== VOLUME_NAME;
}

// The image (an ArrayBuffer) of a hard disk (VOLUME_NAME) with the floppy
// whose raw volume is `floppy` installed on it: everything on the floppy in
// a folder named like the floppy's volume. A game that refuses to run from
// its original floppy, as Hellcats Over the Pacific does, runs from there.
export async function installDisk({ createExecutor, floppy }) {
  return makeInRuntime(createExecutor, 'wasmac_install_disk', (FS) => {
    FS.writeFile('/floppy.dsk', new Uint8Array(floppy));
    return '/floppy.dsk';
  }, 'Wasmac could not install this disk.');
}

// The name for the installed copy of the disk the shelf labels `label`.
export const installedName = (label) => `${label} (installed).dsk`;
