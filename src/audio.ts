// Synthesized WebAudio SFX. No samples (music lives in music.ts). All voices are short and
// self-disposing; a voice cap stops a burst of events from piling up nodes.

import { FX } from './config';

export class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private voices = 0;
  muted = false;

  /** The shared AudioContext once unlock() ran in a user gesture, else null. */
  get context(): AudioContext | null {
    return this.ctx;
  }

  /** Must be called from a user gesture (key press) at least once. */
  unlock(): void {
    if (!this.ctx) {
      const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      try {
        this.ctx = new AC();
      } catch {
        return;
      }
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : FX.audio.master;
      this.master.connect(this.ctx.destination);
      const len = Math.floor(this.ctx.sampleRate * 0.8);
      this.noise = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noise.getChannelData(0);
      let s = 12345;
      for (let i = 0; i < len; i++) {
        s = (Math.imul(s, 1664525) + 1013904223) | 0;
        d[i] = (s >>> 8) / 8388608 - 1;
      }
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }

  setMuted(m: boolean): void {
    this.muted = m;
    if (this.master && this.ctx) this.master.gain.setTargetAtTime(m ? 0 : FX.audio.master, this.ctx.currentTime, 0.01);
  }

  private ready(): boolean {
    return !!this.ctx && !!this.master && this.ctx.state === 'running' && !this.muted && this.voices < FX.audio.maxVoices;
  }

  private tone(type: OscillatorType, f0: number, f1: number, dur: number, vol: number, delay = 0): void {
    if (!this.ready()) return;
    const ctx = this.ctx!;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master!);
    this.voices++;
    o.onended = () => {
      this.voices--;
    };
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private burst(dur: number, vol: number, f0: number, f1: number, delay = 0): void {
    if (!this.ready() || !this.noise) return;
    const ctx = this.ctx!;
    const t = ctx.currentTime + delay;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(f0, t);
    lp.frequency.exponentialRampToValueAtTime(Math.max(40, f1), t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(lp).connect(g).connect(this.master!);
    this.voices++;
    src.onended = () => {
      this.voices--;
    };
    src.start(t, Math.random() * 0.2);
    src.stop(t + dur + 0.02);
  }

  shoot(): void {
    this.tone('square', 980, 260, 0.08, 0.1);
  }
  enemyShoot(): void {
    this.tone('sawtooth', 340, 150, 0.09, 0.05);
  }
  explode(size: number): void {
    this.burst(0.28 + 0.2 * size, 0.55 * Math.min(1, 0.5 + size), 2600, 140);
    this.tone('triangle', 130, 38, 0.3, 0.2 * size);
  }
  bridgeHit(): void {
    this.burst(0.18, 0.4, 3200, 300);
    this.tone('square', 420, 120, 0.12, 0.1);
  }
  bridgeDown(): void {
    this.burst(0.7, 0.7, 2200, 90);
    this.tone('triangle', 180, 30, 0.6, 0.35);
    this.tone('square', 660, 990, 0.12, 0.08, 0.12);
    this.tone('square', 990, 1320, 0.16, 0.08, 0.24);
  }
  crash(): void {
    this.burst(1.0, 0.85, 3000, 60);
    this.tone('sawtooth', 220, 28, 0.9, 0.3);
  }
  refuel(step: number): void {
    this.tone('square', 520 + (step % 8) * 38, 560 + (step % 8) * 38, 0.045, 0.05);
  }
  lowFuel(): void {
    this.tone('square', 880, 880, 0.09, 0.07);
  }
  nearMiss(): void {
    this.tone('sine', 1500, 2400, 0.07, 0.07);
  }
  section(): void {
    this.tone('square', 523, 523, 0.08, 0.07);
    this.tone('square', 784, 784, 0.1, 0.07, 0.08);
  }
  select(): void {
    this.tone('square', 660, 880, 0.07, 0.07);
  }
}
