// Plays the emulator's sound: 8-bit unsigned mono buffers at the Mac's
// 22 kHz rate, as Executor's mixer makes them, scheduled back to back on a
// Web Audio clock.
//
// Browsers start audio only after a user gesture, and iPhone Safari only
// inside one, so unlock() must run in a touch or click handler.

// Schedule each buffer at least this far ahead of the audio clock, so a late
// one does not click; this is most of the added latency.
const LEAD = 0.04;
// Drop buffers that would start further ahead than this: the emulator ran
// ahead of the audio clock, and lag would otherwise keep growing.
const MAX_AHEAD = 0.25;

export class MacAudio {
  constructor() {
    this.context = null;
    this.next = 0;
    this.played = 0;
    this.dropped = 0;
  }

  // Creates and resumes the audio context; call from a user gesture.
  unlock() {
    if (!this.context) {
      const Context = globalThis.AudioContext ?? globalThis.webkitAudioContext;
      if (!Context) return;
      this.context = new Context({ latencyHint: 'interactive' });
    }
    if (this.context.state !== 'running') this.context.resume();
    // iPhone Safari unlocks output when something plays inside the gesture.
    const blip = this.context.createBuffer(1, 1, this.context.sampleRate);
    const source = this.context.createBufferSource();
    source.buffer = blip;
    source.connect(this.context.destination);
    source.start();
  }

  get running() {
    return this.context?.state === 'running';
  }

  // Silences output while the Mac is paused, and brings it back.
  pause() { if (this.context?.state === 'running') this.context.suspend(); }
  resume() { if (this.context && this.context.state !== 'running') this.context.resume(); }

  // One buffer from the emulator: `samples` is a view of Wasm memory, valid
  // only during this call.
  play(samples, rate) {
    const context = this.context;
    if (!context || context.state !== 'running') return;

    let silent = true;
    for (let i = 0; i < samples.length; i++) {
      if (samples[i] !== 0x80) { silent = false; break; }
    }
    const now = context.currentTime;
    // Silence is not scheduled; the next sound starts fresh.
    if (silent) {
      if (this.next < now) this.next = 0;
      return;
    }
    if (this.next < now + LEAD / 2) this.next = now + LEAD;
    if (this.next > now + MAX_AHEAD) { this.dropped++; return; }

    const buffer = context.createBuffer(1, samples.length, rate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < samples.length; i++) data[i] = (samples[i] - 128) / 128;
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    source.start(this.next);
    this.next += samples.length / rate;
    this.played++;
  }
}
