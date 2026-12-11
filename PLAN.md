# PLAN

Kickoff constraints: docs/plan_context/kickoff.md. Evidence notes live in docs/ai/.

## Current milestone

- [ ] Qualify the upstream Executor native build and a pinned browser Wasm target through Nix. Prove the runtime can launch a redistributable 68k fixture without Apple ROM or System files. (tags: #wasm #nix #executor, id: 01a2631d03fa79858b0e035349a27e73)
	- [x] Reproduce the native baseline through Nix and run the inherited CTest suite from `./test` in the sandbox. (done: 2026-12-10T22:54:00-05:00, id: 01a2633cd74f721da59503471d7e752d)
	- [ ] Build Boost (filesystem, program_options) for Emscripten from the pinned nixpkgs Boost source, offline. (tags: #nix #wasm, id: 01a2633cd75074268844552bf8357a1c)
	- [ ] Add an independent single-threaded browser front end: polled timer with a syn68k host-poll hook, ASYNCIFY yields, RGBA framebuffer and input exports; leave out the control socket. (tags: #wasm #executor, context: docs/plan_context/classic-mac-patch-scope.md, id: 01a2633cd751713c9d98ac87cd131c6b)
	- [ ] Build the browser runtime as a pinned Nix package and add a Node smoke check that launches Executor's own Browser app (MIT) headless in Wasm. (tags: #wasm #nix #test, id: 01a2633cd75272f49d8e55ba258fcdad)
	- [ ] Decide whether submodule changes (syn68k, PowerCore) stay an in-repo patch series applied by Nix or move to pmarreck forks of those repositories. (tags: #decision, blocker: Peter, id: 01a2633cd75371579b1d8ab8a9b3490d)
- [ ] Identify the supplied Macintosh disk versions and verify launch with intact resources. Measure input, frame pacing and audio before claiming the exact Mac game is playable. (tags: #compatibility #68k #safari, id: 01a2631d0435794aa941e8ceaf9a4904)
	- [x] Identify the three supplied disks. Answer: v1.0 (6/21/88, key-disk check present but bypassed), 14C prerelease with cheat menu (6/12/88), and a 14C-derived "nude hack". v1.0 is the primary target. (context: docs/ai/2026-12-10-shufflepuck-disk-identification.md, done: 2026-12-10T22:45:00-05:00, id: 01a2633cd7537cfea119829af84c0d69)
	- [x] Fix the native crash in v1.0: syn68k kept translations of freed heap code, so code later written to the same address never ran. (context: docs/ai/2026-12-10-stale-translations-in-freed-blocks.md, done: 2026-12-10T22:50:00-05:00, id: 01a2633cd7547c25b50c75405cda0fc4)
	- [ ] Look up a per-creator `.ecf` under the correct creator name, keeping the byte-swapped legacy name as a fallback on little-endian hosts. (tags: #executor #bug, id: 01a2633cd75579f6908913c2eeb7987f)
	- [ ] Play v1.0 natively with a window front end: title, menus, a full single-player match, sound through the old Sound Driver. Record what works. (tags: #compatibility #68k, id: 01a2633cd7567a5097cc11389bbac6da)
- [ ] Package the static Wasmac PWA with local import, iPhone touch controls, install and offline replay. Verify the actual iPhone Safari milestone and report any remaining device limits. (tags: #iphone #pwa #offline, id: 01a2631d04747e49bc97efac7bf1d982)
