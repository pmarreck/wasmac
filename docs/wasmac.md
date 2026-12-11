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
2. "Add a disk image…" and choose a raw HFS or MFS image (`.dsk`, `.img`,
   `.image`) or a DiskCopy 4.2 image.
3. Tap "Play". The first application on the disk starts. Sound starts with
   that tap.

The page keeps whatever the game writes to its disk, such as saved games and
high scores, when the page is hidden or closed.

On an iPhone, "Add to Home Screen" from Safari's share menu installs it; it
then opens full screen and works offline.

## Checking a game by eye

```
CHROMIUM=$(nix build nixpkgs#chromium --print-out-paths)/bin/chromium \
  node scripts/chromium-play.mjs SITE DISK OUT_DIR 40
```

plays the disk for 40 seconds with the mouse sweeping the screen and writes a
frame every 5 seconds to `OUT_DIR`. Keep players' disks and such output under
the ignored `.local/`.

## Making a disk

```
executor-tool mkdisk game.dsk "Volume Name" path/to/Application
```

copies host files into a new HFS image with their resource forks and Finder
information. Executor reads a host file's resource fork and Finder information
from an AppleDouble (`%Name` or `._Name`) or MacBinary form beside it.

See `docs/subsystems/browser-host.md` for how the browser front end works.
