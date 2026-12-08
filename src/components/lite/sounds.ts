/**
 * #470, the battle's sounds, made here with Web Audio (no files): a gun's boom, an autocannon's burst, a machine
 * gun's cracks, a missile's whoosh, a howitzer's thump, and explosions, bigger for a blast or a unit destroyed.
 * Quieter the farther from the camera; at most a few a moment (16× would be a din). The browser lets a page make a
 * sound only after a click on it: they start then.
 */

export type FireSound = "cannon" | "autocannon" | "machinegun" | "missile" | "howitzer";

export interface BattleSounds {
  fire(sound: FireSound, distance: number): void;
  /** `size`: 0 a small hit … 1 a unit destroyed or a heavy shell */
  explode(size: number, distance: number): void;
  setEnabled(enabled: boolean): void;
  dispose(): void;
}

/** at most this many sounds per BURST_MS */
const MAX_IN_BURST = 5;
const BURST_MS = 120;

export function createBattleSounds(): BattleSounds {
  let enabled = true;
  let audio: AudioContext | null = null;
  let master: GainNode | null = null;
  let noise: AudioBuffer | null = null;
  let burstAt = 0;
  let inBurst = 0;

  /** the audio, made on the first click (the browser's rule), and resumed if it was suspended */
  const wake = () => {
    if (!enabled) return;
    if (!audio) {
      const Context = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Context) return;
      audio = new Context();
      master = audio.createGain();
      master.gain.value = 0.5;
      master.connect(audio.destination);
      noise = audio.createBuffer(1, audio.sampleRate, audio.sampleRate);
      const samples = noise.getChannelData(0);
      for (let i = 0; i < samples.length; i += 1) samples[i] = Math.random() * 2 - 1;
    }
    if (audio.state === "suspended") void audio.resume();
  };
  window.addEventListener("pointerdown", wake);
  window.addEventListener("keydown", wake);

  /** whether a sound may play now (and counts it) */
  const room = () => {
    if (!enabled || !audio || !master || audio.state !== "running") return false;
    const now = performance.now();
    if (now - burstAt > BURST_MS) {
      burstAt = now;
      inBurst = 0;
    }
    if (inBurst >= MAX_IN_BURST) return false;
    inBurst += 1;
    return true;
  };

  /** quieter with the distance (scene metres from the camera) */
  const loudness = (distance: number) => 1 / (1 + distance / 900);

  /** a burst of noise through a filter, its envelope `decay` seconds, at `when` */
  function hiss(type: BiquadFilterType, from: number, to: number, decay: number, gain: number, when = 0, attack = 0.004) {
    const context = audio!;
    const t = context.currentTime + when;
    const source = context.createBufferSource();
    source.buffer = noise;
    source.loop = true;
    const filter = context.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(from, t);
    filter.frequency.exponentialRampToValueAtTime(Math.max(20, to), t + decay);
    const envelope = context.createGain();
    envelope.gain.setValueAtTime(0.0001, t);
    envelope.gain.exponentialRampToValueAtTime(gain, t + attack);
    envelope.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
    source.connect(filter).connect(envelope).connect(master!);
    source.start(t, Math.random() * 0.5);
    source.stop(t + attack + decay + 0.05);
  }

  /** a low thump: a sine falling in pitch */
  function thump(from: number, to: number, decay: number, gain: number, when = 0) {
    const context = audio!;
    const t = context.currentTime + when;
    const tone = context.createOscillator();
    tone.type = "sine";
    tone.frequency.setValueAtTime(from, t);
    tone.frequency.exponentialRampToValueAtTime(to, t + decay);
    const envelope = context.createGain();
    envelope.gain.setValueAtTime(gain, t);
    envelope.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    tone.connect(envelope).connect(master!);
    tone.start(t);
    tone.stop(t + decay + 0.05);
  }

  return {
    fire(sound, distance) {
      if (!room()) return;
      const g = loudness(distance);
      switch (sound) {
        case "cannon":
          hiss("lowpass", 2400, 120, 0.45, 0.9 * g);
          thump(110, 38, 0.35, 0.8 * g);
          break;
        case "howitzer":
          hiss("lowpass", 1200, 60, 0.9, 0.9 * g);
          thump(70, 28, 0.7, 1 * g);
          break;
        case "autocannon":
          for (let k = 0; k < 3; k += 1) {
            hiss("lowpass", 3000, 300, 0.09, 0.5 * g, k * 0.11);
            thump(160, 70, 0.08, 0.35 * g, k * 0.11);
          }
          break;
        case "machinegun":
          for (let k = 0; k < 5; k += 1) hiss("highpass", 1800, 900, 0.035, 0.35 * g, k * 0.07);
          break;
        case "missile":
          hiss("bandpass", 500, 2600, 0.9, 0.45 * g, 0, 0.12);
          hiss("lowpass", 1500, 200, 0.2, 0.4 * g);
          break;
      }
    },
    explode(size, distance) {
      if (!room()) return;
      const g = loudness(distance);
      const s = Math.max(0, Math.min(1, size));
      hiss("lowpass", 900 + 1600 * (1 - s), 80, 0.5 + 1.1 * s, (0.45 + 0.55 * s) * g);
      thump(60 + 30 * (1 - s), 25, 0.4 + 0.8 * s, (0.5 + 0.6 * s) * g);
      // debris after a big one
      if (s > 0.6) hiss("highpass", 2500, 1200, 0.4, 0.15 * g, 0.25);
    },
    setEnabled(next) {
      if (next === enabled) return;
      enabled = next;
      if (next) wake();
      else if (audio && audio.state === "running") void audio.suspend();
    },
    dispose() {
      window.removeEventListener("pointerdown", wake);
      window.removeEventListener("keydown", wake);
      void audio?.close();
      audio = null;
    },
  };
}
