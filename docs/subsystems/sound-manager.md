# Sound Manager

> **AI-generated.** This document was produced with the assistance of an AI language model and may contain inaccuracies.

## Purpose

The Sound Manager implements the classic Mac OS audio API: `SndNewChannel`, `SndPlay`,
`SndDoCommand`, `SndDoImmediate`, and the supporting sound format parsers. It drives a
platform-specific `SoundDriver` that feeds PCM audio to the host audio system.
An optional "fake" driver silently discards audio when no host sound device is
available.

## Key Concepts

**`SndChannel`**: the in-guest-memory structure representing one sound channel. Each
channel has a command queue (`queue[]`, length `qLength`), head and tail indices
(`qHead`, `qTail`), a callback proc pointer, and a set of modifier links for
sound-synthesis hardware simulation.

**Command queue model**: applications enqueue `SndCommand` records (command word +
two parameters). The synthesiser thread dequeues and executes commands. Queue-full
(`qfull_p`) and queue-empty (`qempty_p`) are tested before enqueue and dequeue
respectively. A zero-length queue is treated as empty to avoid division-by-zero.

**Synthesisers** (`snth5.cpp`): sound synthesiser unit 5 (sampled sound). Converts
Mac `SndListHandle` (sampled sound resources) into PCM samples for the driver.

**`SoundDriver`**: the abstract C++ interface to the host audio backend:
- `sound_init()` / `sound_shutdown()`: lifecycle.
- `HungerStart()` → `HungerInfo`: the driver fills in the time window and buffer
  pointer for which it needs samples. `HungerFinish()` signals that the buffer has
  been consumed.
- `sound_go()` / `sound_stop()`: start/stop the audio stream.
- `sound_clear_pending()`: discard buffered audio.

**`HungerInfo`**: the buffer request from the driver to the synthesiser:
- `t2`, `t3`: the time range (in samples) for which data is requested.
- `buf`: host pointer to the output buffer (or null if the samples should be computed
  but not stored).
- `bufsize`, `rate`: buffer byte count and sample rate.

**Fake driver** (`soundfake.cpp`): implements `SoundDriver` with no-ops. Used when the
host has no audio or when the user disables sound via `-nosound`. `sound_silent()`
returns `true` in this case.

**Linux driver** (`src/config/sound/linux/`): ALSA-based PCM output using the
hunger/finish model.

**`sound_disabled_p`**: global bool; set via the `-nosound` command-line flag. When
true, `SndNewChannel` and all playback traps return without doing anything.

## Source Files

| Path | Description |
|------|-------------|
| `src/sound/sound.cpp` | `SndNewChannel`, `SndPlay`, `SndDoCommand`, queue management |
| `src/sound/sounddriver.h` | `SoundDriver` abstract interface, `HungerInfo` |
| `src/sound/sounddriver.cpp` | `SoundDriver` vtable and `sound_driver` global |
| `src/sound/soundfake.cpp` | Silent no-op driver |
| `src/sound/snth5.cpp` | Sampled sound synthesiser (unit 5) |
| `src/sound/soundIMVI.cpp` | Sound Manager IM VI additions |
| `src/sound/legacydriver.cpp` | The old Sound Driver's free-form writes (refNum -4) |
| `src/sound/hardwarebuffer.cpp` | The Macintosh Plus sound buffer at `SoundBase` |
| `src/sound/voice.cpp` | A channel's instrument: `soundCmd`, `freqCmd`, `rateCmd` |
| `src/sound/soundopts.h` | `snd_time` typedef, sample rate types |
| `src/config/sound/linux/` | ALSA back-end |

## Important Data Structures

- **`SndChannel`** (Mac ABI, guest): `queue[]` of `SndCommand`; `qHead`, `qTail`,
  `qLength`; `userInfo` for application data; `callBack` proc pointer.
- **`SndCommand`** (Mac ABI, guest): `cmd` (command code), `param1`, `param2`.
- **`HungerInfo`** (host): `{t2, t3, buf, bufsize, rate}`.
- **`SoundDriver`** (abstract C++ class): one instance at `sound_driver`.

## Key Functions / Traps

| Symbol | Trap | Description |
|--------|------|-------------|
| `C_SndNewChannel(chanp, synth, init, proc)` | `_SndNewChannel` | Allocate a sound channel |
| `C_SndDisposeChannel(chan, quiet)` | `_SndDisposeChannel` | Release a channel |
| `C_SndDoCommand(chan, cmd, noWait)` | `_SndDoCommand` | Enqueue one sound command |
| `C_SndDoImmediate(chan, cmd)` | `_SndDoImmediate` | Execute a command immediately |
| `C_SndPlay(chan, sndHandle, async)` | `_SndPlay` | Play a `SndListHandle` |
| `qfull_p(chan)` / `qempty_p(chan)` | — | Queue state predicates |

## Design Notes / Gotchas

- **Queue overflow**: `SndDoCommand` with `noWait = false` should block until there is
  space in the channel queue. Executor's implementation may not fully honor the
  blocking semantics; applications that fill the queue rapidly may lose commands.
- **Zero-length queue guard**: `qempty_p` explicitly checks for `qLength <= 0` to
  avoid a modulo by zero in the dequeue path. This defensive check was added after a
  real compatibility problem with TetrisMax.
- **Callback proc**: the `callBack` field in `SndChannel` is a guest function pointer
  that may be called at interrupt time on real hardware. Executor calls it
  synchronously from the synthesiser rather than at interrupt level.
- **`sound_disabled_p`**: checked early in every Sound Manager trap. When true the
  function returns immediately with `noErr` rather than attempting any audio operation.

## The old Sound Driver (`.Sound`, refNum -4)

Programs written for the Macintosh 128K, 512K and Plus drive the Sound
Driver directly: `PBWrite` to refNum -4 with a synthesizer record, and
`PBKillIO` to stop. `src/sound/legacydriver.cpp` implements the free-form
synthesizer (`ffMode`), which is what such programs used for sampled sound;
`PBWrite` and `PBKillIO` route refNum -4 to it.

- A free-form record is `mode` (0), `count` (Fixed) and 8-bit unsigned
  samples; `ioReqCount` covers the 6-byte header plus the samples. Samples
  play at `count` × 22254.54 Hz.
- Writes queue in order and play one after another without a gap, after the
  Sound Manager's channels, in `sound_callback`. Successive writes continue
  the same resampler position.
- An asynchronous write returns at once with `ioResult` 1 and completes when
  its last sample has played: `ioResult` 0, `ioActCount` = `ioReqCount`, then
  its completion routine (A0 = parameter block, D0 = result). A synchronous
  write waits for that by waiting for interrupts.
- `PBKillIO` stops the playing write and runs its completion routine with
  `abortErr`; pending writes are dropped with `ioResult` `abortErr` and no
  completion. This follows Inside Macintosh II's description of `StopSound`
  (the completion routine of the current request runs; pending ones are
  canceled); it is an inference, not checked against a ROM.
- Square-wave (`swMode`) and four-tone (`ftMode`) records complete at once,
  silently, with a warning.
- With sound off (`ROMlib_PretendSound == soundoff`) or no working driver,
  writes complete at once.
- Writes issued from a completion routine (inside the mixer) join the queue
  without restarting the mixer; the same pass continues with them.

Tests: `tests/sound_legacy.cpp` drives the mixer entry point directly.

Shufflepuck Café 1.0 writes free-form records at `count` 0.5 (11127 Hz), about
59 KB each, asynchronously.

## The Macintosh Plus sound buffer (`SoundBase`)

The Macintosh 128K, 512K and Plus play a 370-sample buffer, one sample per
scanline, from the even bytes of the 740 at `SoundBase`: a frame's worth
each tick, 22254.54 Hz. Some programs fill it themselves from a VBL task
instead of using the Sound Driver; Crystal Quest 2.2c writes samples 26 to
369 and then 0 to 25 each tick. `src/sound/hardwarebuffer.cpp` plays it:

- Each tick, after the VBL tasks (`ROMlib_tick_tasks`), the 370 samples are
  taken from sample 26 on and around, and queued unless they are all
  silence (0x80). At most four frames wait; older ones are dropped.
- The mixer plays queued frames one after another, after the Sound
  Manager's channels and the Sound Driver's writes, with sound on only.
- Sample 26 is where Crystal Quest expects the machine's read pointer when
  VBL tasks run; it is an inference from that program, not from hardware
  documentation.

Tests: `tests/sound_hardware_buffer.cpp`.

## Double buffers and pretend mode

`SndPlayDoubleBuffer` plays through the mixer (`do_current_db`) with sound
on. A sample rate of 0 plays at 22254.54 Hz: EV Override passes 0 for "the
output's rate" when the Sound Manager is older than 3.1. In pretend mode
(native front ends without an audio driver) nothing plays: a Time Manager
task times the buffers and calls the program's `doubleBack` routine.
Pretend mode gives a program a channel record when it asks for one, and
disposing of the channel stops the timing of its double buffer before the
program frees the buffers.

Tests: `tests/sound_doublebuffer.cpp`.

## Instruments (`soundCmd`, `freqCmd`, `rateCmd`)

A channel can play a sampled sound as an instrument (`src/sound/voice.cpp`):

- `soundCmd` (param2: a standard `SoundHeader`) installs the sound as the
  channel's voice, silent. Compressed and extended headers are not
  supported yet: the voice is cleared with a warning.
- `freqCmd` (param2: a MIDI note in the low three bytes; the high byte is
  an amplitude, ignored) starts the voice from its first sample, or changes
  its pitch if it is already playing. The sound's `baseFrequency` (60,
  middle C, when 0) plays it at its own `sampleRate`; each semitone scales
  that by the twelfth root of 2.
- The voice plays from the start to `loopEnd`, then repeats from
  `loopStart` to `loopEnd`, until `quietCmd`. A sound without a loop
  (`loopEnd` ≤ `loopStart + 1`) plays once.
- `rateCmd` (param2: Fixed) sets the playing rate to that multiple of
  22254.54 Hz and keeps the voice's place.
- A playing voice makes `SndChannelStatus` report the channel busy.

The voice mixes after a channel's queued commands, when the channel has no
command or double buffer in progress. A-10 Attack! 1.5 plays its engines
this way: `soundCmd`, `freqCmd` 60, then `rateCmd` from 0.064 to 1.125 as
they spool up.

Tests: `tests/sound_voice.cpp`.
