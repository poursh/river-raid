// Synthesized chiptune music. Web Audio only, no samples. A look-ahead
// scheduler (driven from the scene's per-frame update) creates short
// self-disposing oscillator voices a few 16th notes ahead of the clock.
// Music has its own gain node, so SFX mute and music mute are independent.

import { FX } from './config';
import { musicLevel, type Settings } from './settings';
import type { Sfx } from './audio';

export type MusicMode = 'off' | 'title' | 'play' | 'paused';

interface Track {
  bpm: number;
  /** Lead plays every Nth 16th step (1 = melody as written). */
  leadEvery: number;
  leadWave: OscillatorType;
  leadVol: number;
  arpVol: number;
  bassVol: number;
  drums: boolean;
}

export const TRACKS: Record<'title' | 'play', Track> = {
  title: { bpm: 104, leadEvery: 4, leadWave: 'triangle', leadVol: 0.2, arpVol: 0.05, bassVol: 0.16, drums: false },
  play: { bpm: 144, leadEvery: 1, leadWave: 'square', leadVol: 0.09, arpVol: 0.04, bassVol: 0.17, drums: true },
};

// A minor loop, four bars of sixteen 16th steps: Am F C G.
const BASS_ROOTS = [33, 29, 36, 31];
const CHORDS: readonly (readonly number[])[] = [
  [0, 3, 7],
  [0, 4, 7],
  [0, 4, 7],
  [0, 4, 7],
];
const ARP_ORDER = [0, 1, 2, 1];
// MIDI note per 16th step, 0 = rest.
const LEAD = [
  69, 0, 72, 0, 76, 0, 72, 0, 74, 0, 72, 0, 69, 0, 0, 0,
  77, 0, 76, 0, 72, 0, 69, 0, 72, 0, 76, 0, 77, 0, 0, 0,
  79, 0, 76, 0, 72, 0, 76, 0, 79, 0, 81, 0, 79, 0, 76, 0,
  74, 0, 79, 0, 83, 0, 79, 0, 74, 0, 71, 0, 74, 0, 0, 0,
];
export const LOOP_STEPS = LEAD.length;

export interface StepNote {
  kind: 'lead' | 'arp' | 'bass' | 'kick' | 'hat';
  midi: number;
}

export function midiToHz(m: number): number {
  return 440 * Math.pow(2, (m - 69) / 12);
}

/** Pure: which notes start on loop step `step` of the given track. */
export function notesAt(track: Track, step: number): StepNote[] {
  const s = ((step % LOOP_STEPS) + LOOP_STEPS) % LOOP_STEPS;
  const bar = s >> 4;
  const inBar = s & 15;
  const out: StepNote[] = [];
  const lead = LEAD[s];
  if (lead && s % track.leadEvery === 0) out.push({ kind: 'lead', midi: lead });
  if (inBar % 2 === 0 || track.drums) {
    const chord = CHORDS[bar];
    const tone = chord[ARP_ORDER[(inBar >> 1) % 4] % chord.length];
    out.push({ kind: 'arp', midi: BASS_ROOTS[bar] + 24 + tone });
  }
  if (inBar % 4 === 0 || (track.drums && inBar % 4 === 2)) out.push({ kind: 'bass', midi: BASS_ROOTS[bar] });
  if (track.drums) {
    if (inBar % 4 === 0) out.push({ kind: 'kick', midi: 0 });
    if (inBar % 2 === 1) out.push({ kind: 'hat', midi: 0 });
  }
  return out;
}

export class Music {
  private ctx: AudioContext | null = null;
  private out: GainNode | null = null;
  private mode: MusicMode = 'off';
  private track: Track = TRACKS.title;
  private step = 0;
  private nextTime = 0;
  private voices = 0;
  private noise: AudioBuffer | null = null;

  constructor(private sfx: Sfx) {}

  setMode(m: MusicMode): void {
    if (m === this.mode) return;
    const prev = this.mode;
    this.mode = m;
    if (m === 'title' || m === 'play') {
      if (prev !== 'paused' || (m === 'play') !== (this.track === TRACKS.play)) {
        this.track = m === 'play' ? TRACKS.play : TRACKS.title;
        if (prev !== 'paused') this.step = 0;
      }
      this.nextTime = 0;
    } else if (m === 'off') {
      this.step = 0;
    }
  }

  /** Call every frame with current settings. Cheap when idle. */
  update(settings: Settings): void {
    const ctx = this.sfx.context;
    if (!ctx) return; // no user gesture yet: stay silent
    if (this.ctx !== ctx) this.attach(ctx);
    const audible = this.mode === 'title' || this.mode === 'play';
    const level = audible ? musicLevel(settings, FX.audio.music) : 0;
    this.out!.gain.setTargetAtTime(level, ctx.currentTime, this.mode === 'paused' ? 0.02 : 0.05);
    if (!audible || ctx.state !== 'running') return;
    const stepDur = 60 / this.track.bpm / 4;
    const now = ctx.currentTime;
    if (this.nextTime < now) this.nextTime = now + 0.05;
    const quiet = level <= 0;
    while (this.nextTime < now + FX.audio.musicLookahead) {
      if (!quiet) this.play(notesAt(this.track, this.step), this.nextTime, stepDur);
      this.step = (this.step + 1) % LOOP_STEPS;
      this.nextTime += stepDur;
    }
  }

  private attach(ctx: AudioContext): void {
    this.ctx = ctx;
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.out.connect(ctx.destination);
    const len = Math.floor(ctx.sampleRate * 0.1);
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    let s = 987;
    for (let i = 0; i < len; i++) {
      s = (Math.imul(s, 1664525) + 1013904223) | 0;
      d[i] = (s >>> 8) / 8388608 - 1;
    }
  }

  private play(notes: StepNote[], t: number, stepDur: number): void {
    for (const n of notes) {
      switch (n.kind) {
        case 'lead':
          this.osc(this.track.leadWave, midiToHz(n.midi), t, stepDur * 1.8, this.track.leadVol);
          break;
        case 'arp':
          this.osc('square', midiToHz(n.midi), t, stepDur * 0.9, this.track.arpVol);
          break;
        case 'bass':
          this.osc('triangle', midiToHz(n.midi), t, stepDur * 1.9, this.track.bassVol);
          break;
        case 'kick':
          this.osc('sine', 120, t, 0.11, 0.3, 40);
          break;
        case 'hat':
          this.hat(t);
          break;
      }
    }
  }

  private osc(type: OscillatorType, f0: number, t: number, dur: number, vol: number, f1 = f0): void {
    if (this.voices >= FX.audio.musicMaxVoices) return;
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.out!);
    this.voices++;
    o.onended = () => {
      this.voices--;
    };
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private hat(t: number): void {
    if (this.voices >= FX.audio.musicMaxVoices || !this.noise) return;
    const ctx = this.ctx!;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 6000;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.05, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.04);
    src.connect(hp).connect(g).connect(this.out!);
    this.voices++;
    src.onended = () => {
      this.voices--;
    };
    src.start(t);
    src.stop(t + 0.05);
  }
}
