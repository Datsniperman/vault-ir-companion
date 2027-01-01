import type { DryLoopId } from '../types';

/**
 * Web Audio ConvolverNode auditioner with OfflineAudioContext-synthesized dry test loops
 * (Vocal, Snare, Guitar) plus optional local .wav override and equal-power Wet/Dry mix.
 */
export class IrAuditioner {
  private ctx: AudioContext | null = null;
  private convolver: ConvolverNode | null = null;
  private dryGain: GainNode | null = null;
  private wetGain: GainNode | null = null;
  private masterGain: GainNode | null = null;
  private source: AudioBufferSourceNode | null = null;

  private irBuffer: AudioBuffer | null = null;
  private loops = new Map<DryLoopId, AudioBuffer>();
  private wetMix = 0.35;
  private playing = false;

  private ensureContext(): AudioContext {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();
      this.dryGain = this.ctx.createGain();
      this.wetGain = this.ctx.createGain();
      this.masterGain = this.ctx.createGain();
      this.convolver = this.ctx.createConvolver();
      this.convolver.normalize = false; // preserve our calibrated -0.3 dBFS capture level

      this.dryGain.connect(this.masterGain);
      this.convolver.connect(this.wetGain);
      this.wetGain.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);
      this.masterGain.gain.value = 0.85;
      this.applyMix();
    }
    return this.ctx;
  }

  private applyMix(): void {
    if (!this.dryGain || !this.wetGain || !this.ctx) return;
    const t = this.ctx.currentTime;
    // Equal-power crossfade keeps perceived loudness consistent across the slider
    const dry = Math.cos(this.wetMix * Math.PI * 0.5);
    const wet = Math.sin(this.wetMix * Math.PI * 0.5);
    this.dryGain.gain.setTargetAtTime(dry, t, 0.015);
    this.wetGain.gain.setTargetAtTime(wet, t, 0.015);
  }

  setWetMix(mix: number): void {
    this.wetMix = Math.max(0, Math.min(1, mix));
    this.applyMix();
  }

  async loadIrFromBytes(wavBytes: ArrayBuffer): Promise<void> {
    const ctx = this.ensureContext();
    const cloned = wavBytes.slice(0);
    const decoded = await ctx.decodeAudioData(cloned);
    this.irBuffer = decoded;
    if (this.convolver) {
      this.convolver.buffer = decoded;
    }
  }

  async loadCustomDryLoop(wavBytes: ArrayBuffer): Promise<void> {
    const ctx = this.ensureContext();
    const cloned = wavBytes.slice(0);
    const decoded = await ctx.decodeAudioData(cloned);
    this.loops.set('custom', decoded);
  }

  hasCustomLoop(): boolean {
    return this.loops.has('custom');
  }

  hasIr(): boolean {
    return this.irBuffer !== null;
  }

  private async getLoopBuffer(id: DryLoopId): Promise<AudioBuffer> {
    const cached = this.loops.get(id);
    if (cached) return cached;

    if (id === 'custom') {
      throw new Error('No custom dry WAV loop loaded yet.');
    }

    const buf =
      id === 'snare'
        ? await this.synthSnareLoop()
        : id === 'guitar'
          ? await this.synthGuitarLoop()
          : await this.synthVocalLoop();
    this.loops.set(id, buf);
    return buf;
  }

  async play(loopId: DryLoopId, loop = true): Promise<void> {
    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    this.stop();

    const dryBuffer = await this.getLoopBuffer(loopId);
    const src = ctx.createBufferSource();
    src.buffer = dryBuffer;
    src.loop = loop;

    src.connect(this.dryGain!);
    if (this.convolver && this.irBuffer) {
      src.connect(this.convolver);
    }

    src.onended = () => {
      if (this.source === src) {
        this.source = null;
        this.playing = false;
      }
    };

    src.start(0);
    this.source = src;
    this.playing = true;
  }

  stop(): void {
    if (this.source) {
      try {
        this.source.stop();
      } catch {
        // Ignore already-stopped nodes
      }
      this.source.disconnect();
      this.source = null;
    }
    this.playing = false;
  }

  isPlaying(): boolean {
    return this.playing;
  }

  dispose(): void {
    this.stop();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }

  /** Dry snare hits with crisp transient + woody body for testing reverb density & pre-delay */
  private async synthSnareLoop(): Promise<AudioBuffer> {
    const sr = 48000;
    const duration = 2.4;
    const offline = new OfflineAudioContext(1, Math.floor(sr * duration), sr);
    const hitTimes = [0.05, 1.25];

    const noiseBuffer = offline.createBuffer(1, Math.floor(sr * 0.22), sr);
    const data = noiseBuffer.getChannelData(0);
    let seed = 1337;
    for (let i = 0; i < data.length; i++) {
      seed = (seed * 16807) % 2147483647;
      data[i] = (seed / 1073741823.5) - 1;
    }

    for (const t of hitTimes) {
      // Body tone
      const osc = offline.createOscillator();
      const bodyGain = offline.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(215, t);
      osc.frequency.exponentialRampToValueAtTime(145, t + 0.08);
      bodyGain.gain.setValueAtTime(0.0001, t);
      bodyGain.gain.linearRampToValueAtTime(0.6, t + 0.002);
      bodyGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
      osc.connect(bodyGain).connect(offline.destination);
      osc.start(t);
      osc.stop(t + 0.18);

      // Snare wires burst
      const noise = offline.createBufferSource();
      noise.buffer = noiseBuffer;
      const hp = offline.createBiquadFilter();
      hp.type = 'bandpass';
      hp.frequency.value = 3100;
      hp.Q.value = 0.7;
      const nGain = offline.createGain();
      nGain.gain.setValueAtTime(0.0001, t);
      nGain.gain.linearRampToValueAtTime(0.65, t + 0.0015);
      nGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.19);
      noise.connect(hp).connect(nGain).connect(offline.destination);
      noise.start(t);
      noise.stop(t + 0.21);
    }

    return offline.startRendering();
  }

  /** Dry vocal-like formant phrase for auditioning plates, halls, and vocal chambers */
  private async synthVocalLoop(): Promise<AudioBuffer> {
    const sr = 48000;
    const duration = 3.2;
    const offline = new OfflineAudioContext(1, Math.floor(sr * duration), sr);
    const notes = [
      { t: 0.05, d: 0.42, f: 293.66, f1: 680, f2: 1180 }, // "ah"
      { t: 0.56, d: 0.36, f: 349.23, f1: 480, f2: 1850 }, // "eh"
      { t: 1.05, d: 0.55, f: 392.00, f1: 440, f2: 960 },  // "oh"
      { t: 1.78, d: 0.48, f: 329.63, f1: 620, f2: 1320 }, // "ah"
    ];

    for (const n of notes) {
      const osc = offline.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(n.f, n.t);
      osc.frequency.linearRampToValueAtTime(n.f * 1.008, n.t + n.d);

      const vib = offline.createOscillator();
      const vibGain = offline.createGain();
      vib.frequency.value = 5.4;
      vibGain.gain.value = 2.6;
      vib.connect(vibGain).connect(osc.frequency);
      vib.start(n.t);
      vib.stop(n.t + n.d + 0.05);

      const formant1 = offline.createBiquadFilter();
      formant1.type = 'bandpass';
      formant1.frequency.value = n.f1;
      formant1.Q.value = 5.0;

      const formant2 = offline.createBiquadFilter();
      formant2.type = 'bandpass';
      formant2.frequency.value = n.f2;
      formant2.Q.value = 7.0;

      const env = offline.createGain();
      env.gain.setValueAtTime(0.0001, n.t);
      env.gain.linearRampToValueAtTime(0.45, n.t + 0.045);
      env.gain.setValueAtTime(0.4, n.t + n.d - 0.08);
      env.gain.exponentialRampToValueAtTime(0.0001, n.t + n.d);

      osc.connect(formant1).connect(env);
      osc.connect(formant2).connect(env);
      env.connect(offline.destination);
      osc.start(n.t);
      osc.stop(n.t + n.d + 0.04);
    }

    return offline.startRendering();
  }

  /** Dry plucked acoustic-style guitar arpeggio for spring/room/ambient tails */
  private async synthGuitarLoop(): Promise<AudioBuffer> {
    const sr = 48000;
    const duration = 3.0;
    const offline = new OfflineAudioContext(1, Math.floor(sr * duration), sr);
    const plucks = [
      { t: 0.05, f: 196.0 },
      { t: 0.35, f: 246.94 },
      { t: 0.65, f: 293.66 },
      { t: 0.95, f: 392.0 },
      { t: 1.35, f: 329.63 },
      { t: 1.65, f: 293.66 },
      { t: 1.95, f: 246.94 },
    ];

    for (const p of plucks) {
      const osc = offline.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = p.f;

      const overtone = offline.createOscillator();
      overtone.type = 'sawtooth';
      overtone.frequency.value = p.f * 2;

      const lp = offline.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(4200, p.t);
      lp.frequency.exponentialRampToValueAtTime(750, p.t + 0.45);

      const env = offline.createGain();
      env.gain.setValueAtTime(0.0001, p.t);
      env.gain.linearRampToValueAtTime(0.32, p.t + 0.006);
      env.gain.exponentialRampToValueAtTime(0.0001, p.t + 0.65);

      osc.connect(lp);
      overtone.connect(lp);
      lp.connect(env).connect(offline.destination);
      osc.start(p.t);
      overtone.start(p.t);
      osc.stop(p.t + 0.7);
      overtone.stop(p.t + 0.7);
    }

    return offline.startRendering();
  }
}
