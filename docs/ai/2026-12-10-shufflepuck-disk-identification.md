# Shufflepuck Café: identifying the supplied disks

The player-supplied archive is not in Git (it lives in the ignored local
fixture directory). This note records only identification facts.

## Archive

`shufflepuck_cafe_dsks.sit`, StuffIt, SHA-256
`6bbd7a382110e96c294c74f7434b1855aa5b3923907cff999a69dcd36af24c46`.
It holds three DiskDup+ images (type `DDim`, creator `DDp+`), each a raw
819,200-byte 800K HFS volume (signature `BD` at offset 1024). `unar`
extracts them; Executor mounts them directly.

| Image | SHA-256 | Volume | Application (data / resource fork bytes) |
|---|---|---|---|
| `Shufflepuck Cafe v1.0.dsk` | `e9db5047…58b3bd` | Shufflepuck Café v1.0 | Shufflepuck Café v1.0 (24,310 / 644,810) |
| `Shufflepuck Cafe (cheats).dsk` | `ac7146a4…08c81a` | Shufflepuck Café (cheats) | Shufflepuck Café (cheats) (23,848 / 640,085) |
| `Shufflepuck Cafe (nude).dsk` | `99b9955c…6f45` | Shufflepuck Café (nude) | Shufflepuck Café (nude hack) (23,848 / 640,053) |

Full hashes: v1.0
`e9db50475bbf4710fc8ee443fe0f4f585b1287446345d37c5445ace5c358b3bd`, cheats
`ac7146a46ea4534a6fe0d39632d8b425b90c66e0df19d23a4e16550ce408c81a`, nude
`99b9955c64174d263a4039c318793e9380679a24b1844d32353f5ad3aeca6f45`.

All applications are type `APPL`, creator `PUCK`, 68k only, with no `vers`
resource. The owner resource `PUCK` 0 names the build:

- v1.0: `shufflepuck / version 1.0 / 6/21/88`
- cheats: `shufflepuck (cheat) / version 14C / 6/12/88`
- nude hack: same text as 14C; it is a modified 14C.

## Differences between v1.0 and 14C

- v1.0 has an extra `CODE` 4 (1,322 bytes) and `DLOG`/`DITL` 2001 ("Please
  insert the original disk: ^0", Cancel). `CODE` 4 is a key-disk check: it
  reads volume information, compares the volume name, issues a raw `Read` and
  a disk-driver `Status` call, and can unmount and eject the disk. It patches
  `GetResource`, `ExitToShell` and `Launch` through `SetTrapAddress`.
- In this copy the routine's entry jumps straight back into the program
  through the jump table before any disk access, consistent with the source
  page's statement that the protection was removed.
- 14C has an extra `MENU` 24 ("ani debug"), the cheat menu, and no `CODE` 4.
- `SIZE` -1/0 in both: flags 0 (not 32-bit clean), preferred and minimum
  384 KB.

statico/classic-mac hosts the 14C build (it matches the cheats disk byte for
byte). Wasmac targets v1.0, the release.

## Running under Executor

- With no per-application configuration, Executor's "not 32 bit clean"
  warning blocks a headless run. A configuration file with
  `Options = {NoWarn32};` avoids it. Executor looks for the per-creator file
  under a byte-swapped name on little-endian hosts (`4b435550.ecf` for
  `PUCK`); see PLAN.
- 14C ran headless from the start once the warning was suppressed.
- v1.0 crashed natively until the fix in
  `2026-12-10-stale-translations-in-freed-blocks.md`; it now runs headless
  through its title sequence, event loop and Sound Driver writes.
