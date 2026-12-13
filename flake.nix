{
  description = "Executor 2000 - classic mac emulator";

  inputs = {
    # The emulator's own dependencies (syn68k, cxmon, lmdb,
    # multiversal, ...) are git submodules.  Without this, the git fetcher
    # copies only the superproject's tracked files and the build fails with
    # "The git submodule 'syn68k' is not available".
    self.submodules = true;

    nixpkgs.url = "github:NixOS/nixpkgs/nixos-25.11";
  };

  outputs = inputs@{ flake-parts, ... }:
    flake-parts.lib.mkFlake { inherit inputs; } {
      systems =
        [ "x86_64-linux" "aarch64-linux" "x86_64-darwin" "aarch64-darwin" ];
      perSystem = { config, self', inputs', pkgs, system, ... }:
      let
        # What the builds read: the CMake tree, its sources and resources,
        # and the submodules.  Docs, the plan, the browser
        # shell and its tests are left out, so editing them does not rebuild
        # the emulator.
        emulatorFiles = pkgs.lib.fileset.unions [
          ./CMakeLists.txt ./cmake ./src ./res ./icon
          # CPack reads these at configure time.
          ./README.md ./COPYING
          ./syn68k ./cxmon ./lmdb ./lmdbxx ./cmrc ./multiversal
        ];
        buildSource = pkgs.lib.fileset.toSource {
          root = ./.;
          fileset = pkgs.lib.fileset.unions [
            emulatorFiles ./tools
            # The native tests, without the page's Node tests.
            (pkgs.lib.fileset.difference ./tests (pkgs.lib.fileset.unions [
              ./tests/browser
              (pkgs.lib.fileset.fileFilter (file: pkgs.lib.hasSuffix ".check.mjs" file.name) ./tests)
            ]))
          ];
        };
        # The browser build adds neither tools nor the native tests, so
        # changing them does not rebuild the runtime.
        browserSource = pkgs.lib.fileset.toSource {
          root = ./.;
          fileset = emulatorFiles;
        };

        # 64-bit Windows cross build with MinGW-w64, using UCRT rather than
        # the legacy MSVCRT runtime (matches MSYS2 and Windows 10+).
        winPkgs = pkgs.pkgsCross.ucrt64;

        # nixpkgs' MinGW Boost build fails on Boost.Stacktrace's
        # `from_exception` backend, which includes the POSIX-only <dlfcn.h>.
        # Executor only needs filesystem and program_options, so skip it.
        winBoost = winPkgs.boost.override {
          extraB2Args = [ "--without-stacktrace" ];
        };

        # nixpkgs' SDL2 is sdl2-compat, which dlopens SDL3.dll at runtime.
        # Match the override used by the sdl2-compat package itself so this
        # resolves to the exact same derivation.
        winSdl3 = winPkgs.sdl3.override { traySupport = false; };

        # nixpkgs' Qt 6 does not support a MinGW host as-is: qtbase pulls in
        # libglvnd (POSIX-only), and its system HarfBuzz/libjpeg dependencies
        # cannot be cross-compiled here (Harfbuzz drags in glib, which needs a
        # target Python and libsysprof-capture).  Executor only needs QtBase's
        # Gui module, and Qt can use its bundled HarfBuzz/libjpeg, so drop
        # those plus the Linux-only feature flags.
        winQtBase = winPkgs.qt6.qtbase.overrideAttrs (old: {
          propagatedBuildInputs = builtins.filter
            (x: !(builtins.elem (x.pname or "")
              [ "libglvnd" "harfbuzz" "libjpeg-turbo"
                "libxml2" "libxslt" ]))
            (old.propagatedBuildInputs or [ ]);
          cmakeFlags = (old.cmakeFlags or [ ]) ++ [
            "-DQT_FEATURE_libproxy=OFF"
            "-DQT_FEATURE_sctp=OFF"
            "-DQT_FEATURE_system_harfbuzz=OFF"
            "-DQT_FEATURE_system_jpeg=OFF"
          ];
        });

        # syn68k ships its own instruction generator (`syngen`) as part of
        # the build and runs it to produce C sources.  In a cross build that
        # executable is a Windows binary, so tell CMake to run it through
        # Wine (CMAKE_CROSSCOMPILING_EMULATOR does this for custom commands
        # that reference an executable target).
        mkWindowsPackage = { frontEnd, buildInputs ? [ ], extraCmakeFlags ? [ ],
                             runtimeFiles ? [ ] }:
          winPkgs.stdenv.mkDerivation {
            pname = "executor2000-windows-${frontEnd}";
            version = "0.1.0";
            src = buildSource;
            nativeBuildInputs = with pkgs; [
              cmake
              ninja
              bison
              perl
              ruby
              wine64
            ];
            buildInputs = [ winBoost ] ++ buildInputs;
            hardeningDisable = [ "all" ];
            # The Qt setup hook wants an explicit choice; its wrapper is an
            # ELF-script mechanism and cannot wrap a Windows executable.
            dontWrapQtApps = true;
            cmakeFlags = [
              "-DFRONT_ENDS=${frontEnd}"
              "-DCMAKE_BUILD_TYPE=Release"
              # Link the MinGW runtime statically: the generator programs run
              # under Wine during the build, and the resulting executor.exe
              # should not need libstdc++/libgcc/libwinpthread DLLs either.
              "-DCMAKE_EXE_LINKER_FLAGS=-static"
              "-DCMAKE_CROSSCOMPILING_EMULATOR=${pkgs.wine64}/bin/wine64"
            ] ++ extraCmakeFlags;

            # Wine runs the cross-compiled generator programs (`syngen` and
            # the others) during the build.  It needs a writable prefix,
            # which the sandbox's HOME (/homeless-shelter) cannot provide, and
            # the prefix must be created once up front: ninja starts several
            # generator processes in parallel and concurrent first runs race.
            preBuild = ''
              export HOME="$NIX_BUILD_TOP"
              export XDG_CACHE_HOME="$NIX_BUILD_TOP/.cache"
              export XDG_RUNTIME_DIR="$NIX_BUILD_TOP/xdg-runtime"
              mkdir -p "$XDG_CACHE_HOME" "$XDG_RUNTIME_DIR"
              chmod 700 "$XDG_RUNTIME_DIR"
              export WINEPREFIX="$NIX_BUILD_TOP/wineprefix"
              export WINEDEBUG=err+all
              export WINEDLLOVERRIDES="mscoree,mshtml="
              wineboot -u
            '';

            # Build just the emulator.  The native test suite's
            # gtest_discover_tests() step wants to run the freshly built test
            # binary at build time, which does not work for a cross build.
            ninjaFlags = [ "executor-${frontEnd}" ];

            installPhase = ''
              runHook preInstall
              mkdir -p $out/bin
              cp executor.exe $out/bin/
              ${pkgs.lib.concatMapStrings
                ({ src, dest ? "bin" }: ''
                  mkdir -p "$out/${dest}"
                  cp ${src} "$out/${dest}/"
                '')
                runtimeFiles}
              runHook postInstall
            '';
          };
        # --- Browser (Emscripten) build -------------------------------------
        # Everything comes from the pinned nixpkgs: Emscripten, its LLVM,
        # Node and Python, and the Boost source.  Nothing is fetched while
        # building.

        # Emscripten in the sandbox: a writable cache seeded from the
        # package's prebuilt one, and the pinned Python for the compiler
        # scripts that CMake's toolchain file calls directly.
        emscriptenSetup = ''
          export HOME="$NIX_BUILD_TOP/home"
          mkdir -p "$HOME"
          export EM_CACHE="$NIX_BUILD_TOP/emcache"
          cp -r ${pkgs.emscripten}/share/emscripten/cache "$EM_CACHE"
          chmod -R u+w "$EM_CACHE"
          export PYTHON=${pkgs.python3}/bin/python3
        '';

        browserTools = with pkgs; [
          emscripten python3 nodejs cmake ninja bison perl ruby
        ];

        # Boost.Filesystem and Boost.ProgramOptions as static Wasm libraries,
        # built with Boost's own b2 (its Emscripten toolset), which handles
        # the release tarball's layout.  Executor uses the same exception
        # model (-fexceptions).
        boostWasm = pkgs.stdenv.mkDerivation {
          pname = "boost-wasm";
          inherit (pkgs.boost) version src;
          nativeBuildInputs = [ pkgs.emscripten pkgs.python3 pkgs.which ];
          dontConfigure = true;
          buildPhase = ''
            runHook preBuild
            ${emscriptenSetup}
            patchShebangs bootstrap.sh tools/build/src/engine
            sh ./bootstrap.sh --with-toolset=gcc
            ./b2 -j"$NIX_BUILD_CORES" toolset=emscripten \
              address-model=32 link=static \
              threading=single variant=release exception-handling=on-js \
              --with-filesystem --with-program_options \
              --prefix="$out" install
            runHook postBuild
          '';
          dontInstall = true;
        };

        # Executor for the browser: the single-threaded browser front end,
        # as an ES module factory (executor.mjs) and its executor.wasm.  The
        # syn68k submodule is Wasmac's fork, which knows the wasm target and
        # has the host poll hook.
        browserRuntime = pkgs.stdenv.mkDerivation {
          pname = "wasmac-browser-runtime";
          version = "0.1.0";
          src = browserSource;
          nativeBuildInputs = browserTools;
          dontUseCmakeConfigure = true;
          configurePhase = ''
            runHook preConfigure
            ${emscriptenSetup}
            emcmake cmake -S . -B build -G Ninja -DCMAKE_BUILD_TYPE=Release \
              -DFRONT_ENDS=browser \
              -DBoost_DIR=${boostWasm}/lib/cmake/Boost-${pkgs.boost.version} \
              -DCMAKE_FIND_ROOT_PATH=${boostWasm}
            runHook postConfigure
          '';
          buildPhase = ''
            runHook preBuild
            ninja -C build -j"$NIX_BUILD_CORES" executor-browser
            runHook postBuild
          '';
          installPhase = ''
            runHook preInstall
            mkdir -p "$out"
            cp build/executor.mjs build/executor.wasm "$out/"
            runHook postInstall
          '';
        };
        # The StuffIt reader the page loads (unpack/, a thin interface over
        # the stuffit crate, MIT OR Apache-2.0), as WebAssembly, with the
        # licenses of every crate it is built from; the crates are pinned by
        # unpack/Cargo.lock.
        unpackCargoDeps = pkgs.rustPlatform.importCargoLock { lockFile = ./unpack/Cargo.lock; };
        unpackWasm = pkgs.stdenv.mkDerivation {
          name = "wasmac-unpack";
          src = ./unpack;
          cargoDeps = unpackCargoDeps;
          nativeBuildInputs = with pkgs; [ rustPlatform.cargoSetupHook cargo rustc lld ];
          buildPhase = ''
            runHook preBuild
            cargo build --release --offline --target wasm32-unknown-unknown --lib
            runHook postBuild
          '';
          installPhase = ''
            mkdir -p "$out"
            cp target/wasm32-unknown-unknown/release/wasmac_unpack.wasm "$out/unpack.wasm"
            for crate in ${unpackCargoDeps}/*/; do
              printf '==== %s (%s)\n\n' "$(basename "$crate")" \
                "$(sed -n 's/^license = //p' "$crate/Cargo.toml" | head -1)"
              for license in "$crate"LICENSE* "$crate"COPYING* "$crate"UNLICENSE*; do
                if [ -f "$license" ]; then cat "$license"; printf '\n'; fi
              done
            done > "$out/unpack-licenses.txt"
          '';
        };
        # make-sit, from the same crate: builds StuffIt archives of the
        # tests' own data.
        makeSit = pkgs.rustPlatform.buildRustPackage {
          pname = "wasmac-make-sit";
          version = "0.1.0";
          src = ./unpack;
          cargoLock.lockFile = ./unpack/Cargo.lock;
          cargoBuildFlags = [ "--bin" "make-sit" ];
          doCheck = false;
        };

        # The licenses of what the runtime (executor.wasm) is built from, for
        # the site: Executor and its submodules, Boost, and Emscripten's C and
        # C++ libraries. The browser build leaves out cxmon, the GPL debugger
        # (EXECUTOR_DEBUGGER), so none of them is copyleft.
        runtimeLicenses = pkgs.runCommand "wasmac-runtime-licenses" { } ''
          mkdir -p "$out"
          em=${pkgs.emscripten}/share/emscripten
          {
            cat ${./docs/runtime-licenses-preamble.txt}
            section() { printf '\n==== %s\n\n' "$1"; cat "$2"; }
            section "Executor 2000 (Abacus Research & Development; Wolfgang Thaller)" ${./COPYING}
            section "syn68k, the 68k recompiler" ${./syn68k/COPYING}
            section "multiversal, the generated trap interfaces" ${./multiversal/COPYING}
            section "CMakeRC, the compiled-in resources" ${./cmrc/LICENSE.txt}
            section "LMDB" ${./lmdb/libraries/liblmdb/LICENSE}
            section "lmdbxx" ${./lmdbxx/UNLICENSE}
            printf '\n==== Boost %s\n\n' ${pkgs.boost.version}
            tar -xOf ${pkgs.boost.src} --wildcards '*/LICENSE_1_0.txt'
            section "Emscripten" "$em/LICENSE"
            section "musl, Emscripten's C library" "$em/system/lib/libc/musl/COPYRIGHT"
            section "libc++, Emscripten's C++ library" "$em/system/lib/libcxx/LICENSE.TXT"
          } > "$out/licenses.txt"
        '';

        # The page: web/ with the runtime, the StuffIt reader, icons
        # (scripts/icons.mjs) and the service worker's list of files
        # (scripts/package-site.mjs).  It is published on the
        # web, so the build fails if it holds any player data: a file the
        # page would take as a disk, or one named like a disk, archive or
        # ROM (scripts/check-public-site.mjs).
        site = let
          packager = pkgs.lib.fileset.toSource {
            root = ./scripts;
            fileset = pkgs.lib.fileset.unions [ ./scripts/package-site.mjs ./scripts/icons.mjs ];
          };
        in pkgs.runCommand "wasmac-site" { nativeBuildInputs = [ pkgs.nodejs ]; } ''
          node ${packager}/package-site.mjs "$out" ${browserRuntime} ${./web} ${unpackWasm} ${runtimeLicenses}
          node ${./scripts/check-public-site.mjs} "$out"
        '';

        # Redistributable disks for tests, made with executor-tool mkdisk:
        # Executor's own 68k Browser application (MIT), and Wasmac Tone, a
        # tiny application written by scripts/make-tone-app.mjs that plays a
        # tone through the old Sound Driver.
        testDisk = pkgs.runCommand "wasmac-test-disk" { nativeBuildInputs = [ pkgs.nodejs ]; } ''
          export HOME="$TMPDIR/home"
          mkdir -p "$HOME" "$out"
          # Executor unpacks its System Folder, Browser included, on start.
          ${self'.packages.headless}/bin/executor-tool volumes > /dev/null
          ${self'.packages.headless}/bin/executor-tool mkdisk \
            "$out/wasmac-test.dsk" "Wasmac Test" \
            "$HOME/.executor/System Folder/Browser"
          node ${./scripts/make-tone-app.mjs} tone
          ${self'.packages.headless}/bin/executor-tool mkdisk \
            "$out/wasmac-tone.dsk" "Wasmac Tone" "$PWD/tone/Wasmac Tone"
          # A disk whose first application, as Executor searches (root
          # first), is not the game: Installer (the Browser, renamed) at
          # the root, the tone application in Game, and an Editor (the
          # Browser again) in Game:Data:Extra. The page asks which to run.
          browser="$HOME/.executor/System Folder"
          mkdir -p apps/Game/Data/Extra
          cp "$browser/Browser" apps/Installer
          cp "$browser/%Browser" apps/%Installer
          cp "tone/Wasmac Tone" "tone/%Wasmac Tone" apps/Game/
          echo level > apps/Game/Data/Level
          cp "$browser/Browser" apps/Game/Data/Extra/Editor
          cp "$browser/%Browser" apps/Game/Data/Extra/%Editor
          ${self'.packages.headless}/bin/executor-tool mkdisk \
            "$out/wasmac-apps.dsk" "Wasmac Apps" "$PWD/apps/Installer" "$PWD/apps/Game"
          # The tone application's files, not a disk, in a StuffIt archive
          # (method 13), as games are often found; the page makes a disk of
          # them. make-sit takes its resource fork and Finder information
          # from the AppleDouble companion beside it.
          ${makeSit}/bin/make-sit "$out/wasmac-tone-app.sit" "$PWD/tone/Wasmac Tone"
        '';
        # The browser tests and the static server they share with the
        # tailnet service.
        browserTestSource = pkgs.lib.fileset.toSource {
          root = ./.;
          fileset = pkgs.lib.fileset.unions [
            ./tests/browser ./scripts/static-server.mjs
            # The desktop test makes a backup with the page's own module.
            ./web/backup.mjs ./web/archive.mjs ./web/appledouble.mjs ./web/library.mjs
          ];
        };

        # Serves a built site (WASMAC_HOST, WASMAC_PORT).
        serveSite = pkgs.writeShellApplication {
          name = "wasmac-serve-site";
          runtimeInputs = [ pkgs.nodejs ];
          text = ''exec node ${./scripts/static-server.mjs} "$@"'';
        };

        # Publishes a built site to this machine's tailnet over HTTPS, so a
        # phone on the tailnet can install it; see scripts/serve-tailnet.bash.
        serveTailnet = pkgs.writeShellApplication {
          name = "wasmac-serve-tailnet";
          runtimeInputs = [ pkgs.curl pkgs.jq ];
          text = "server=${serveSite}/bin/wasmac-serve-site\n"
            + builtins.readFile ./scripts/serve-tailnet.bash;
        };
      in {
        packages = {
          boost-wasm = boostWasm;
          serve-site = serveSite;
          unpack = unpackWasm;
          make-sit = makeSit;
          serve-tailnet = serveTailnet;
          browser-runtime = browserRuntime;
          inherit site;
          test-disk = testDisk;

          default = pkgs.stdenv.mkDerivation {
            name = "executor2000";
            nativeBuildInputs = with pkgs; [
              cmake
              bison
              perl
              ruby
              pkg-config
              qt6.wrapQtAppsHook
              ninja
            ];
            buildInputs =
              let
                patchedWaylandPP = pkgs.waylandpp.overrideAttrs (oldAttrs: {
                  postPatch = ''
                    # update wayland.xml and xdg-shell.xml to the versions used by the wayland and wayland-protocols packages
                    tar --wildcards -O -xf ${pkgs.buildPackages.wayland.src} 'wayland*/protocol/wayland.xml' > protocols/wayland.xml
                    cp -r ${pkgs.wayland-protocols}/share/wayland-protocols/stable/xdg-shell/*.xml  protocols/extra/
                  '';
                });
              in
              with pkgs;
              [ qt6.qtbase boost readline SDL2 libpng ]
              ++ lib.optionals stdenv.isLinux [ SDL wayland patchedWaylandPP ];
            src = buildSource;
            hardeningDisable = [ "all" ];
            cmakeFlags = [ "-DRUN_FIXUP_BUNDLE=NO" "-DNO_STATIC_BOOST=YES" ];
          };
          headless = pkgs.stdenv.mkDerivation {
            name = "executor2000";
            nativeBuildInputs = with pkgs; [ cmake bison perl ruby pkg-config ninja ];
            buildInputs = with pkgs;
              [ boost readline libpng ];
            src = buildSource;
            cmakeFlags = [ "-DFRONT_ENDS=headless" "-DNO_STATIC_BOOST=YES" ];
            hardeningDisable = [ "all" ];
          };
        }
        # The Wine-based cross build only works on an x86_64 Linux host.
        // pkgs.lib.optionalAttrs (system == "x86_64-linux") {
          windows-headless = mkWindowsPackage {
            frontEnd = "headless";
          };
          windows-sdl2 = mkWindowsPackage {
            frontEnd = "sdl2";
            buildInputs = [ winPkgs.SDL2 ];
            runtimeFiles = [ { src = "${winSdl3.out}/bin/SDL3.dll"; } ];
          };
            windows-qt6 = mkWindowsPackage {
              frontEnd = "qt";
              buildInputs = [ winQtBase ];
              extraCmakeFlags = [
                # moc/rcc/uic etc. must run on the build machine.
                "-DQT_HOST_PATH=${pkgs.qt6.qtbase}"
              ];
              runtimeFiles = [
                # Qt modules used by the front end.
                { src = "${winQtBase}/bin/Qt6Core.dll"; }
                { src = "${winQtBase}/bin/Qt6Gui.dll"; }
                # Their non-system dependencies.
                { src = "${winQtBase}/bin/libmcfgthread-2.dll"; }
                { src = "${winQtBase}/bin/libstdc++-6.dll"; }
                { src = "${winQtBase}/bin/libgcc_s_seh-1.dll"; }
                { src = "${winQtBase}/bin/libzstd.dll"; }
                { src = "${winQtBase}/bin/libb2-1.dll"; }
                { src = "${winQtBase}/bin/libpcre2-16-0.dll"; }
                { src = "${winQtBase}/bin/zlib1.dll"; }
                { src = "${winQtBase}/bin/libdouble-conversion.dll"; }
                { src = "${winQtBase}/bin/libpng16-16.dll"; }
                # Qt appends "platforms" to the application directory (which it
                # adds to its library paths), so these belong in <exe dir>/platforms.
                # qoffscreen/qminimal let the build be smoke-tested without a
                # display.
                { src = "${winQtBase}/lib/qt-6/plugins/platforms/qwindows.dll";
                  dest = "bin/platforms"; }
                { src = "${winQtBase}/lib/qt-6/plugins/platforms/qoffscreen.dll";
                  dest = "bin/platforms"; }
                { src = "${winQtBase}/lib/qt-6/plugins/platforms/qminimal.dll";
                  dest = "bin/platforms"; }
              ];
            };
            windows = self'.packages.windows-qt6;
        };

        # `./test` builds every check.  The sandbox gives the tests a private
        # HOME, so they cannot write into the user's ~/.executor.
        checks = {
          # The inherited native suite.  Tests labeled xfail are known
          # upstream failures, excluded as upstream CI excludes them.
          native-tests = self'.packages.headless.overrideAttrs (old: {
            name = "executor2000-native-tests";
            doCheck = true;
            checkPhase = ''
              runHook preCheck
              export HOME="$NIX_BUILD_TOP/home"
              mkdir -p "$HOME"
              ctest -LE xfail --output-on-failure -j"$NIX_BUILD_CORES"
              runHook postCheck
            '';
          });

          # The page in headless Chromium, end to end: check the server
          # gives every file of the site a type, add the test disk the
          # server offers, and the tone disk it offers in a StuffIt archive,
          # make a disk of the tone application's files from a StuffIt
          # archive the server offers (and later play it and hear it; then a
          # disk of three programs asks which to run, runs the one picked
          # and remembers it),
          # play the test disk, click a menu, press Command-N and the key
          # pad's keys, turn the screen over and back (paused, then
          # running), switch the running Mac to 256 colors from Executor's
          # Emulation Settings (the screen keeps drawing), list the stored
          # disk while the server has yet to
          # say what it offers, play it again offline (with
          # nothing offered), import the tone disk as a DiskCopy 4.2 image
          # inside a zip, play it and hear it, then play the test disk on a
          # 640 x 480 color screen chosen by the address; and list another
          # device's disks without reading them, from an index the page
          # keeps with them, catching up a library from before the index
          # and disks an older page saved or removed.  The output keeps
          # the screenshots.
          browser-page = pkgs.runCommand "wasmac-browser-page" {
            nativeBuildInputs = [ pkgs.nodejs ];
            CHROMIUM = pkgs.lib.getExe pkgs.chromium;
            FONTCONFIG_FILE = pkgs.makeFontsConf { fontDirectories = [ pkgs.dejavu_fonts ]; };
          } ''
            export HOME="$TMPDIR/home"
            mkdir -p "$HOME"
            status=0
            node ${browserTestSource}/tests/browser/page.mjs ${site} ${testDisk}/wasmac-test.dsk \
              ${testDisk}/wasmac-tone.dsk ${testDisk}/wasmac-tone-app.sit ${testDisk}/wasmac-apps.dsk \
              "$out" > result.txt || status=$?
            cat result.txt
            [ "$status" = 0 ] || exit "$status"
            cp result.txt "$out/"
          '';

          # The page as a desktop browser has it (a mouse, no touch screen):
          # the Command key setting, a 16-bit 640 x 480 screen with the Mac's
          # cursor drawn, mouse capture and Esc, the Windows key as Command,
          # Shift-Return full screen, the Preferences folder kept across a
          # reload, and a backup exported and restored.
          browser-desktop = pkgs.runCommand "wasmac-browser-desktop" {
            nativeBuildInputs = [ pkgs.nodejs ];
            CHROMIUM = pkgs.lib.getExe pkgs.chromium;
            FONTCONFIG_FILE = pkgs.makeFontsConf { fontDirectories = [ pkgs.dejavu_fonts ]; };
          } ''
            export HOME="$TMPDIR/home"
            mkdir -p "$HOME"
            status=0
            node ${browserTestSource}/tests/browser/desktop.mjs ${site} ${testDisk}/wasmac-test.dsk \
              "$out" > result.txt || status=$?
            cat result.txt
            [ "$status" = 0 ] || exit "$status"
            cp result.txt "$out/"
          '';

          # The page's modules and the static server, under Node: the
          # pointer modes (web/pointer.mjs), which files are disks and the
          # volume each yields (web/library.mjs), the disks found inside
          # archives (web/archive.mjs), the public site's check for player
          # data, and the server's types, doubled slashes and refusals; the
          # AppleDouble companions the page writes and reads
          # (web/appledouble.mjs), and the names of disks made of files
          # (web/diskbuild.mjs); the applications on a disk, read from its
          # catalog (web/volume.mjs), checked against disks mkdisk made; the
          # request to keep the site's storage (web/persistence.mjs); the
          # icons, and the page and manifest that name them
          # (scripts/icons.mjs).
          page-units = let
            src = pkgs.lib.fileset.toSource {
              root = ./.;
              fileset = pkgs.lib.fileset.unions [
                ./tests/static-server.check.mjs ./scripts/static-server.mjs
                ./tests/pointer.check.mjs ./web/pointer.mjs
                ./tests/library.check.mjs ./web/library.mjs
                ./tests/check-public-site.check.mjs ./scripts/check-public-site.mjs
                ./tests/archive.check.mjs ./web/archive.mjs
                ./tests/keyboard.check.mjs ./web/keyboard.mjs
                ./tests/prefs.check.mjs ./web/prefs.mjs
                ./tests/appledouble.check.mjs ./web/appledouble.mjs
                ./tests/diskbuild.check.mjs ./web/diskbuild.mjs
                ./tests/volume.check.mjs ./web/volume.mjs
                ./tests/keys.check.mjs ./web/keys.mjs
                ./tests/cursor.check.mjs ./web/cursor.mjs
                ./tests/backup.check.mjs ./web/backup.mjs
                ./tests/keypad.check.mjs ./web/keypad.mjs
                ./tests/persistence.check.mjs ./web/persistence.mjs
                ./tests/icons.check.mjs ./scripts/icons.mjs ./web/index.html ./web/app.webmanifest
              ];
            };
          in pkgs.runCommand "wasmac-page-units" {
            nativeBuildInputs = [ pkgs.nodejs ];
            TEST_DISK = "${testDisk}/wasmac-test.dsk";
            APPS_DISK = "${testDisk}/wasmac-apps.dsk";
          } ''
            export HOME="$TMPDIR/home"
            mkdir -p "$HOME"
            node --test ${src}/tests/static-server.check.mjs ${src}/tests/pointer.check.mjs \
              ${src}/tests/library.check.mjs ${src}/tests/check-public-site.check.mjs \
              ${src}/tests/archive.check.mjs ${src}/tests/keyboard.check.mjs \
              ${src}/tests/prefs.check.mjs ${src}/tests/appledouble.check.mjs \
              ${src}/tests/diskbuild.check.mjs ${src}/tests/volume.check.mjs \
              ${src}/tests/keys.check.mjs ${src}/tests/cursor.check.mjs ${src}/tests/backup.check.mjs \
              ${src}/tests/keypad.check.mjs ${src}/tests/persistence.check.mjs \
              ${src}/tests/icons.check.mjs
            touch "$out"
          '';

          # The GitHub Pages workflow, linted (actionlint, with shellcheck on
          # its run steps), so a broken deploy fails here and not on GitHub.
          workflows = pkgs.runCommand "wasmac-workflows-check" {
            nativeBuildInputs = [ pkgs.actionlint pkgs.shellcheck ];
          } ''
            actionlint ${./.github/workflows/pages.yml}
            touch "$out"
          '';

          # executor-tool mkdisk copies host folders with everything in them,
          # and executor-tool ls lists an image's folders: the same tree,
          # names and fork sizes on the disk as on the host.
          mkdisk-folders = pkgs.runCommand "wasmac-mkdisk-folders" { } ''
            export HOME="$TMPDIR/home"
            mkdir -p "$HOME" game/Data/Levels
            printf 'hello' > game/Readme
            printf 'level one' > game/Data/Levels/One
            tool=${self'.packages.headless}/bin/executor-tool
            "$tool" volumes > /dev/null
            "$tool" mkdisk disk.dsk Folders "$PWD/game" > made.txt
            # Less the Desktop file Executor writes on any volume it mounts.
            "$tool" ls disk.dsk | grep -v '^f .* Desktop$' > listed.txt
            printf '%s\n' 'd            game' 'd            game:Data' \
              'd            game:Data:Levels' 'f        9        0 game:Data:Levels:One' \
              'f        5        0 game:Readme' > expected.txt
            diff -u expected.txt listed.txt
            mkdir -p "$out"
            cp made.txt listed.txt "$out/"
          '';

          # StuffIt archives through the real unpack.wasm: method 13 and
          # stored, inside a zip, wrapped in MacBinary, and cut off, built by
          # make-sit from synthetic volumes (tests/sit.check.mjs).
          stuffit = let
            src = pkgs.lib.fileset.toSource {
              root = ./.;
              fileset = pkgs.lib.fileset.unions [
                ./tests/sit.check.mjs ./web/archive.mjs ./web/library.mjs ./web/appledouble.mjs
              ];
            };
          in pkgs.runCommand "wasmac-stuffit-check" { nativeBuildInputs = [ pkgs.nodejs ]; } ''
            export HOME="$TMPDIR/home"
            mkdir -p "$HOME"
            UNPACK_WASM=${unpackWasm}/unpack.wasm MAKE_SIT=${makeSit}/bin/make-sit \
              node --test ${src}/tests/sit.check.mjs
            touch "$out"
          '';

          # The tailnet script against fake tailscale, systemctl and
          # systemd-run commands; the real daemons are never touched.
          serve-tailnet = pkgs.runCommand "wasmac-serve-tailnet-check" {
            nativeBuildInputs = [ pkgs.nodejs ];
          } ''
            export HOME="$TMPDIR/home"
            mkdir -p "$HOME"
            SERVE_TAILNET=${serveTailnet}/bin/wasmac-serve-tailnet \
              node --test ${./tests/serve-tailnet.check.mjs}
            touch "$out"
          '';

          # The browser runtime under Node: Executor boots its own 68k
          # Browser application (no Apple ROM or System file) through the
          # real browser front end and draws a screen.  The output keeps a
          # screenshot as evidence.
          browser-smoke = pkgs.runCommand "wasmac-browser-smoke"
            { nativeBuildInputs = [ pkgs.nodejs ]; } ''
            mkdir -p "$out"
            node ${./tests/browser/smoke.mjs} ${browserRuntime} 120 \
              "$out/browser-app.png" | tee "$out/result.txt"
          '';
        };

        devShells.browser = pkgs.mkShell {
          packages = browserTools;
          PYTHON = "${pkgs.python3}/bin/python3";
        };

        devShells.default = pkgs.mkShell {
          inputsFrom = [ self'.packages.default ];
          packages = [ pkgs.tracy ];
          TRACY_SOURCE_DIR = "${pkgs.tracy.src}";
          hardeningDisable = [ "all" ];
        };
      };
    };
}
