import { EQ_BANDS, type EqGains } from "./eq-presets";
import type { CrossfeedMode, NormalizeMode, ReverbRoom } from "./types";

export function canAttachWebAudioForUrl(url: string): boolean {
  if (!url) return false;
  if (url.startsWith("/") || url.startsWith("blob:") || url.startsWith("data:")) return true;
  if (typeof window !== "undefined") {
    try {
      const parsed = new URL(url, window.location.origin);
      if (parsed.origin === window.location.origin) return true;
      if (parsed.hostname.endsWith("audius.co") || parsed.hostname.endsWith("audius.org")) return true;
      if (parsed.hostname.endsWith("workers.dev")) return true;
    } catch {
      return false;
    }
  }
  return false;
}

export function applyLogVolumeCurve(linear0to100: number, useLogCurve: boolean): number {
  const clamped = Math.min(1, Math.max(0, linear0to100 / 100));
  if (!useLogCurve) return clamped;
  return clamped <= 0 ? 0 : Math.pow(clamped, 2.2);
}

class AudioDspEngine {
  private ctx: AudioContext | null = null;
  private source: MediaElementAudioSourceNode | null = null;
  private attachedEl: HTMLAudioElement | null = null;
  private eqFilters: BiquadFilterNode[] = [];
  private limiter: DynamicsCompressorNode | null = null;
  private dryGain: GainNode | null = null;
  private wetGain: GainNode | null = null;
  private convolver: ConvolverNode | null = null;
  private panner: StereoPannerNode | null = null;
  private crossfeedDelayL: DelayNode | null = null;
  private crossfeedDelayR: DelayNode | null = null;
  private crossfeedGain: GainNode | null = null;
  private splitter: ChannelSplitterNode | null = null;
  private merger: ChannelMergerNode | null = null;
  private monoNode: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private freqBuf: Uint8Array<ArrayBuffer> | null = null;
  private currentRoom: ReverbRoom | null = null;
  private failed = false;

  attach(el: HTMLAudioElement): boolean {
    if (this.failed || typeof window === "undefined") return false;
    if (this.attachedEl === el && this.ctx) {
      if (this.ctx.state === "suspended") {
        void this.ctx.resume().catch(() => undefined);
      }
      return true;
    }
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return false;

    try {
      const ctx = new Ctor();
      const source = ctx.createMediaElementSource(el);
      const eqFilters = EQ_BANDS.map((freq) => {
        const filter = ctx.createBiquadFilter();
        filter.type = "peaking";
        filter.frequency.value = freq;
        filter.Q.value = 1.4;
        filter.gain.value = 0;
        return filter;
      });

      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -1;
      limiter.knee.value = 6;
      limiter.ratio.value = 12;
      limiter.attack.value = 0.003;
      limiter.release.value = 0.15;

      const dryGain = ctx.createGain();
      dryGain.gain.value = 1;
      const wetGain = ctx.createGain();
      wetGain.gain.value = 0;
      const convolver = ctx.createConvolver();

      const panner = ctx.createStereoPanner();
      panner.pan.value = 0;

      const splitter = ctx.createChannelSplitter(2);
      const merger = ctx.createChannelMerger(2);
      const crossfeedDelayL = ctx.createDelay(0.05);
      const crossfeedDelayR = ctx.createDelay(0.05);
      crossfeedDelayL.delayTime.value = 0.0003;
      crossfeedDelayR.delayTime.value = 0.0003;
      const crossfeedGain = ctx.createGain();
      crossfeedGain.gain.value = 0;
      const monoNode = ctx.createGain();
      monoNode.channelCountMode = "explicit";
      monoNode.channelCount = 2;

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.78;

      // Chain: source -> EQ bands -> dry/wet reverb -> splitter/crossfeed -> panner -> limiter -> analyser -> destination
      let head: AudioNode = source;
      for (const f of eqFilters) {
        head.connect(f);
        head = f;
      }

      head.connect(dryGain);
      head.connect(convolver);
      convolver.connect(wetGain);

      const postReverb = ctx.createGain();
      dryGain.connect(postReverb);
      wetGain.connect(postReverb);

      postReverb.connect(splitter);
      splitter.connect(merger, 0, 0);
      splitter.connect(merger, 1, 1);
      splitter.connect(crossfeedDelayL, 0);
      splitter.connect(crossfeedDelayR, 1);
      crossfeedDelayL.connect(crossfeedGain);
      crossfeedDelayR.connect(crossfeedGain);
      crossfeedGain.connect(merger, 0, 1);
      crossfeedGain.connect(merger, 0, 0);

      merger.connect(monoNode);
      monoNode.connect(panner);
      panner.connect(limiter);
      limiter.connect(analyser);
      analyser.connect(ctx.destination);

      this.ctx = ctx;
      this.source = source;
      this.attachedEl = el;
      this.eqFilters = eqFilters;
      this.limiter = limiter;
      this.dryGain = dryGain;
      this.wetGain = wetGain;
      this.convolver = convolver;
      this.panner = panner;
      this.crossfeedDelayL = crossfeedDelayL;
      this.crossfeedDelayR = crossfeedDelayR;
      this.crossfeedGain = crossfeedGain;
      this.splitter = splitter;
      this.merger = merger;
      this.monoNode = monoNode;
      this.analyser = analyser;
      this.freqBuf = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
      this.buildImpulse("medium");
      if (ctx.state === "suspended") {
        void ctx.resume().catch(() => undefined);
      }
      return true;
    } catch {
      this.failed = true;
      return false;
    }
  }

  private buildImpulse(room: ReverbRoom) {
    if (!this.ctx || !this.convolver || this.currentRoom === room) return;
    this.currentRoom = room;
    const duration = room === "small" ? 0.5 : room === "medium" ? 1.2 : room === "large" ? 2.1 : 3.2;
    const decay = room === "small" ? 2.8 : room === "medium" ? 2.2 : room === "large" ? 1.8 : 1.5;
    const rate = this.ctx.sampleRate;
    const length = Math.max(1, Math.floor(rate * duration));
    const buffer = this.ctx.createBuffer(2, length, rate);
    for (let ch = 0; ch < 2; ch += 1) {
      const data = buffer.getChannelData(ch);
      for (let i = 0; i < length; i += 1) {
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, decay);
      }
    }
    this.convolver.buffer = buffer;
  }

  applySettings(opts: {
    eqOn: boolean;
    eqGains: EqGains;
    eqNoClip: boolean;
    reverb: number;
    reverbRoom: ReverbRoom;
    normalize: NormalizeMode;
    crossfeed: CrossfeedMode;
    mono: boolean;
    balance: number;
  }) {
    if (!this.ctx || !this.source) return;
    if (this.ctx.state === "suspended") {
      void this.ctx.resume().catch(() => undefined);
    }

    for (let i = 0; i < this.eqFilters.length; i += 1) {
      const filter = this.eqFilters[i]!;
      filter.gain.value = opts.eqOn ? Math.max(-12, Math.min(12, opts.eqGains[i] ?? 0)) : 0;
    }

    if (this.limiter) {
      if (opts.normalize === "quiet") {
        this.limiter.threshold.value = -16;
        this.limiter.ratio.value = 6;
      } else if (opts.normalize === "normal") {
        this.limiter.threshold.value = -8;
        this.limiter.ratio.value = 4;
      } else {
        this.limiter.threshold.value = opts.eqNoClip ? -1 : 0;
        this.limiter.ratio.value = opts.eqNoClip ? 12 : 1;
      }
    }

    this.buildImpulse(opts.reverbRoom);
    const wet = Math.max(0, Math.min(0.65, opts.reverb / 140));
    if (this.dryGain && this.wetGain) {
      this.dryGain.gain.value = 1 - wet * 0.35;
      this.wetGain.gain.value = wet;
    }

    if (this.crossfeedGain) {
      this.crossfeedGain.gain.value =
        opts.crossfeed === "light" ? 0.14 : opts.crossfeed === "medium" ? 0.28 : opts.crossfeed === "strong" ? 0.42 : 0;
    }

    if (this.monoNode) {
      this.monoNode.channelCount = opts.mono ? 1 : 2;
    }

    if (this.panner) {
      this.panner.pan.value = Math.max(-1, Math.min(1, opts.balance));
    }

    // Keep linter happy on intermediate refs
    void this.crossfeedDelayL;
    void this.crossfeedDelayR;
    void this.splitter;
    void this.merger;
  }

  readVisualizer(playing: boolean): { energy: number; bars: number[] } {
    if (!playing) {
      return { energy: 0, bars: new Array(28).fill(0.08) };
    }
    if (this.analyser && this.freqBuf) {
      this.analyser.getByteFrequencyData(this.freqBuf);
      const count = 28;
      const bars: number[] = [];
      let sum = 0;
      for (let i = 0; i < count; i += 1) {
        const val = (this.freqBuf[i] ?? 0) / 255;
        bars.push(Math.max(0.08, val));
        sum += val;
      }
      const avg = sum / count;
      if (avg > 0.02) {
        return { energy: Math.min(1, avg * 1.45), bars };
      }
    }
    // Gentle deterministic fallback wave for streams playing without CORS analyser
    const t = Date.now() / 180;
    const bars = Array.from({ length: 28 }, (_, i) => {
      const wave = 0.28 + 0.25 * Math.sin(t + i * 0.55) + 0.18 * Math.cos(t * 0.7 - i * 0.3);
      return Math.max(0.1, Math.min(0.92, wave));
    });
    return { energy: 0.35 + 0.2 * Math.sin(t * 0.8), bars };
  }
}

export const audioDsp = new AudioDspEngine();
