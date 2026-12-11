# Wasmac kickoff constraints

Recorded from the orchestrator's kickoff handoff (2026-12-10). INTENT.md states
the purpose; this file keeps the working constraints that PLAN items depend on.

## Target

- The version that matters is the original Macintosh Shufflepuck Café.
- First milestone: reproduce the native baseline, then show one smooth
  single-player match using an actual supplied Mac version in the browser.
  iPhone Safari is the device to qualify.
- Wasmac is an Executor compatibility host for the existing executable, with an
  original PWA shell. Multiplayer is a possible later decision; the original
  Mac binary was single-player.

## Repository and build

- Public fork of autc04/executor, retaining `master`. Local baseline: 9b40476b.
- Upstream already ships `flake.nix`/`flake.lock`. Reuse the native packaging
  and extend it for the browser. Inspect native outputs, submodule source
  visibility and headless checks before changing them.
- The Nix build pins the SDK, upstream inputs and submodules, and realizes
  without network during compilation.
- One complete `./test` covers new and relevant inherited behavior.

## Prior art: statico/classic-mac

- Evidence for Executor's browser path (Emscripten + ASYNCIFY) and for the
  prerelease Shufflepuck build "14C".
- Its build script pins autc04/executor at
  3e8e02a564f579850d22faa0b79e731f76c17c4e (an ancestor of our baseline) and
  patches syn68k, PowerCore and multiversal.
- The repository carries **no license** (GitHub reports none, and no LICENSE
  file exists), so none of its code may be copied. Study the patch scope only;
  write an independent, generic host implementation. Use only the emulator code
  as a build reference. See `docs/plan_context/classic-mac-patch-scope.md`.

## Guest data rules

- The supplied archive lives in the Git-ignored local fixture directory
  (`.local/fixtures/`). Keep data and resource forks intact.
- No executable, game art, sound, Apple ROM, System image, extracted asset or
  bundled game data goes into Git, CI artifacts, a public runtime package or a
  public site.
- The PWA imports player-supplied data locally and keeps it on the device.
- Committed tests use a redistributable 68k fixture.

## Browser shell

- Reuse the Air Hockey project's patterns for static delivery, offline
  caching, canvas, touch mapping and audio unlock where they fit.
- Validate the real browser path: app launch, input, audio, offline relaunch.
- Record real iPhone Safari results separately from simulated browser runs.

## Reporting

- Return the first native/Wasm result and any exact blocker to the
  orchestrator's inbox. Keep work and evidence in this project.
