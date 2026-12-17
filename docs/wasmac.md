# Wasmac: playing a Macintosh disk in the browser

Wasmac runs Executor in a web page. The player imports their own Macintosh
disk image; it is stored in the browser on that device and never uploaded.
The site itself contains no Apple software and no game.

## Build

```
nix build .#site          # the static site: page, runtime, icons, service worker
nix build .#test-disk     # two redistributable test disks
./test                    # every check, including the page in headless Chromium
```

For quick iteration on the runtime, `scripts/browser-dev-build` builds it
incrementally under `.local/wasm/`, and
`node scripts/package-site.mjs OUT .local/wasm/build web` packages a site
from that build.

## Play

1. Open the site (it must be served over HTTPS, or from `localhost`, for the
   offline copy to install).
2. "Add a disk" and choose a raw HFS or MFS image (`.dsk`, `.img`,
   `.image`), such as an 800K floppy image of exactly 819,200 bytes, or a
   DiskCopy 4.2 image. The page stores the raw volume: it removes a DiskCopy
   header and tag data, which Executor cannot mount around. It also looks
   inside zip and StuffIt (`.sit`, classic or StuffIt 5, bare or in
   MacBinary) archives, and archives within them, and adds every disk it
   finds; a disk named like one already on the device gets a new name, so
   the games saved on that one survive. StuffIt archives are read by
   `unpack.wasm`, built from `unpack/` over the
   [stuffit](https://github.com/benletchford/stuffit-rs) crate (MIT or
   Apache-2.0); the site ships the licenses of the crates it is built from
   as `unpack-licenses.txt`. Its `licenses.txt` holds those of the runtime:
   Executor and its submodules, Boost and Emscripten's libraries. cxmon is
   GPL 2 or later, so the runtime is distributed under the GPL; the Pages
   workflow writes the exact source commit to `source.txt`, and the site
   build refuses a site without these notices.

   Many games are archived as their own files, with no disk image. Then the
   page makes a disk of them, as an installed game sits: a hard disk named
   "Macintosh HD" with the game's folder on it (their one folder, or one
   named after the archive), shown on the shelf by the folder's name. The
   volume is not named after the game, because a game that refuses to run
   from its original floppy recognizes the floppy by its name (Hellcats Over
   the Pacific does). Executor's own disk maker (`src/file/hostdisk.cpp`, which
   `executor-tool mkdisk` also uses) runs in a runtime of its own, with each
   file's resource fork and Finder information taken from the archive (a
   StuffIt entry's own, or a Mac zip's `__MACOSX/._Name` companions).
3. Tap the disk's floppy. The application on the disk starts; sound starts
   with that tap. When the disk holds several (a game beside its updater,
   say), the page asks which to run and remembers the one picked; the
   floppy's options change it. The page reads the programs from the disk's
   catalog itself (`web/volume.mjs`) and tells Executor which to run with
   `--app Folder:Application`; without that option Executor runs the first
   one it finds, searching the root folder first, then each folder in
   catalog order.

Each disk on the shelf is drawn as a floppy with a typed label; "Add a disk"
is the blank one, and disks a server offers wait in their sleeves under "On
this server". A floppy's options choose its colors, the 68K Mac's (black and
white, 16 colors, 256 colors or thousands), and its screen size (512 x 342,
as the first Macintoshes had, 640 x 480, 800 x 600 or 1024 x 768). Before
you choose, Wasmac looks for color resources in the selected application.
If it finds them it starts at 640 x 480 with 256 colors. Otherwise it starts
at 512 x 342 in black and white. A screen you choose applies to every program
on that disk. The options also export the disk, with the
games saved on it, and remove it from the device. A disk no larger than a
floppy (1440K), which may be a player's image of an original floppy, can
also be installed on a hard disk, for a game that refuses to run from its
floppy: Executor makes a "Macintosh HD" with everything on the floppy in a
folder named like it, as its owner would have installed it
(`wasmac_install_disk`, from `src/file/hostdisk.cpp`, leaving out the
floppy's own Finder desktop files). The installed disk joins the shelf as
"Name (installed)" on the floppy's screen, and the floppy stays. The address can still ask
for any screen, as `?screen=800x600&depth=8` does (sizes from 512 x 342 to
1600 x 1200; depths 1, 2, 4, 8 and 16 bits). There is no PowerPC: Executor
runs a fat program's 68K code and refuses a PowerPC-only one.

While a game plays, the button in the corner turns the screen over: the
game stops (its sound too) and the back shows the settings and a way back to
your disks; Resume turns it back and the game goes on. The game also stops
while the page is in the background. Shift-Return, or the button under the
corner one, switches full screen on and off. Settings, also in the library's
settings button, are kept per device.

On a phone or tablet (a touch screen is its main pointer):

- Touch: Trackpad (drag to move the pointer from where it is, tap to click
  where you tap) or Direct (the pointer is under your finger, the button
  down while you touch). Trackpad suits games like Shufflepuck, whose paddle
  follows the pointer across the whole screen; Direct suits menus and
  dragging.
- Key pad: on-screen keys in a column of their own at the left, for games
  played from the keyboard: Q W E / A S D / Z X C, as Dark Castle uses.
  Several fingers work at once, on the pad and on the screen.

In a desktop browser the mouse is the Mac's: a click into the screen
captures it (the Mac's own cursor is drawn there, the browser's hidden) and
Esc gives it back; that Esc does not reach the game, the next one does.
The Mac's Command key is a setting, because no one key suits every host: a
Mac's browser keeps Command for itself, Windows and Linux browsers keep
Control-W, Control-T and Control-N, and Linux desktops often keep the Super
(Windows) key. It starts as Control on a Mac or iPad, the Windows key on
Windows and Alt on Linux; the other two keys are Option, then Control. In
full screen, Chrome and Edge let the page have even the keys the browser
keeps (Keyboard Lock). The Mac makes its own key repeats, and keys held when
the page loses the keyboard are let go.

Games save onto their own disks, which stay in the browser (IndexedDB) and
are written back when the page is hidden or closed, and some into the Mac's
Preferences folder (settings, high scores), which the page keeps there too
and puts back before each game. "Export a backup" in the settings saves all
of it, every disk, the Preferences folder and the page's settings, as one
zip (`wasmac-backup.json` inside marks it); adding that zip like a disk
restores it, replacing disks of the same names after asking.

On an iPhone, "Add to Home Screen" from Safari's share menu installs it; it
then opens full screen and works offline.

## Checking a game by eye

```
CHROMIUM=$(nix build nixpkgs#chromium --print-out-paths)/bin/chromium \
  node scripts/chromium-play.mjs SITE DISK OUT_DIR 40
```

plays the disk for 40 seconds with the mouse sweeping the screen and writes a
frame every 5 seconds to `OUT_DIR`; `WASMAC_QUERY=screen=640x480&depth=8`
plays it on a color screen. Keep players' disks and such output under
the ignored `.local/`.

## Making a disk

```
executor-tool mkdisk game.dsk "Volume Name" path/to/Application
```

copies host files and folders (with everything in them) into a new HFS
image, with the files' resource forks and Finder information;
`executor-tool ls IMAGE` lists what is on it, folders included. Executor reads a host file's resource fork and Finder information
from an AppleDouble (`%Name` or `._Name`) or MacBinary form beside it.

See `docs/subsystems/browser-host.md` for how the browser front end works.

## Serving it to a phone

An iPhone installs the site and keeps it offline only from an HTTPS origin.
On a Linux machine on a tailnet,

```
scripts/serve-on-tailnet          # build and serve; prints the URL
scripts/serve-on-tailnet --stop   # take it down
```

builds the site, runs it as a systemd user service on 127.0.0.1:9091, and
has Tailscale serve the same port over HTTPS with the machine's tailnet
certificate. Open the printed `https://<machine>.<tailnet>.ts.net:9091` on
the phone. It refuses the ports Funnel can open to the Internet, and it only
changes or removes a Tailscale entry it recorded as its own.
`checks.serve-tailnet` tests this against fake daemons.

### Your own disks on the server

To get a disk onto a phone that does not have the file, put your own disk
images in `.local/disks/` (ignored by Git) before running
`scripts/serve-on-tailnet`. The page lists them under "On this server", and a
tap copies one onto the device, where it stays like any imported disk. The
folder is only served to devices on your tailnet. It is never part of the
site build, and it shows nothing offline. Disks already on the device are not
listed. To offer a different folder, pass it after the site:
`nix run .#serve-tailnet -- SITE FOLDER`.

## Publishing to GitHub Pages

`.github/workflows/pages.yml` builds `.#site` with Nix from each commit
pushed to master and deploys it to GitHub Pages; a newer push cancels an
older build. The site build itself fails if the site holds anything a player
brings: a file the page would accept as a disk, or one named like a disk
image, archive or ROM (`scripts/check-public-site.mjs`). `checks.workflows`
lints the workflow with actionlint, so a broken deploy fails in `./test`.

A fork runs no workflows until its owner enables them once in the
repository's Actions tab, and Pages must be set to deploy from GitHub
Actions (Settings, Pages, Source).
