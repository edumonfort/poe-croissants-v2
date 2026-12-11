/**
 * Procedural Web Audio API + optional haptics engine for
 * "Turno de Mañana: La Barra Dorada".
 *
 * - Zero external audio assets (100% Web Audio API synthesis).
 * - Safe mobile startup via `unlock()` after first user gesture.
 * - Bounded polyphony pool (`MAX_VOICES = 7` SFX voices + dedicated ambience bus)
 *   to keep mobile CPU/DSP load predictable and avoid clipping.
 * - Master dynamics compressor + smooth mute ramping.
 */

export type TapSurface = 'wood' | 'ceramic' | 'metal';
export type CrunchVariation = 0 | 1 | 2;

interface WindowWithWebkitAudio extends Window {
  webkitAudioContext?: typeof AudioContext;
}

interface ActiveVoice {
  id: number;
  priority: number;
  startedAt: number;
  endsAt: number;
  stop: () => void;
}

interface AmbienceGraph {
  bedSource: AudioBufferSourceNode;
  bedLfo: OscillatorNode;
  bedLfoGain: GainNode;
  busGain: GainNode;
  clinkTimerId: number | null;
  nodes: AudioNode[];
}

const MAX_VOICES = 7;
const AMBIENCE_TARGET_GAIN = 0.062; // ~ -24 dBFS perceived level after filtering

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private pinkNoiseBuffer: AudioBuffer | null = null;
  private whiteNoiseBuffer: AudioBuffer | null = null;

  private unlocked = false;
  private muted = false;
  private ambienceWanted = false;
  private ambience: AmbienceGraph | null = null;

  private nextVoiceId = 1;
  private activeVoices: ActiveVoice[] = [];
  private activeTimeouts: Set<number> = new Set();

  /**
   * Unlocks/initializes the Web Audio context on the first user gesture.
   * Safe to call repeatedly from pointer/touch/key handlers.
   */
  public unlock(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;

    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {
        // Browser may still block resume if called outside an active gesture
      });
    }

    if (!this.unlocked) {
      this.unlocked = true;
      // Trigger a silent 1-sample buffer to prime iOS Safari / mobile WebKit hardware
      try {
        const buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.connect(ctx.destination);
        src.start(0);
        src.onended = () => {
          src.disconnect();
        };
      } catch {
        // Ignore if context is not yet ready
      }
    }

    if (this.ambienceWanted && !this.ambience) {
      this.startAmbience();
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 1, now, 0.025);
    }
    if (this.ambience && this.ctx) {
      const now = this.ctx.currentTime;
      this.ambience.busGain.gain.cancelScheduledValues(now);
      this.ambience.busGain.gain.setTargetAtTime(
        muted ? 0 : AMBIENCE_TARGET_GAIN,
        now,
        0.06,
      );
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  /**
   * Triggers optional haptic feedback when supported and not muted.
   */
  public vibrate(pattern: number | number[]): void {
    if (this.muted) return;
    if (
      typeof navigator !== 'undefined' &&
      'vibrate' in navigator &&
      typeof navigator.vibrate === 'function'
    ) {
      try {
        navigator.vibrate(pattern);
      } catch {
        // Ignore platform restrictions
      }
    }
  }

  /**
   * Starts subtle morning cafe/bakery ambience (~ -24 dBFS):
   * warm filtered pink noise + occasional distant porcelain clinks.
   */
  public startAmbience(): void {
    this.ambienceWanted = true;
    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || this.ambience) return;

    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const pink = this.getPinkNoiseBuffer(ctx);
    const now = ctx.currentTime;

    const busGain = ctx.createGain();
    busGain.gain.setValueAtTime(0.0001, now);
    busGain.gain.linearRampToValueAtTime(
      this.muted ? 0.0001 : AMBIENCE_TARGET_GAIN,
      now + 0.9,
    );
    busGain.connect(this.masterGain);

    const bedSource = ctx.createBufferSource();
    bedSource.buffer = pink;
    bedSource.loop = true;

    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(95, now);
    hp.Q.setValueAtTime(0.6, now);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(420, now);
    lp.Q.setValueAtTime(0.7, now);

    // Subtle slow air movement so the room tone stays organic
    const bedLfo = ctx.createOscillator();
    bedLfo.type = 'sine';
    bedLfo.frequency.setValueAtTime(0.11, now);

    const bedLfoGain = ctx.createGain();
    bedLfoGain.gain.setValueAtTime(75, now);
    bedLfo.connect(bedLfoGain);
    bedLfoGain.connect(lp.frequency);

    bedSource.connect(hp);
    hp.connect(lp);
    lp.connect(busGain);

    bedSource.start(now);
    bedLfo.start(now);

    const graph: AmbienceGraph = {
      bedSource,
      bedLfo,
      bedLfoGain,
      busGain,
      clinkTimerId: null,
      nodes: [bedSource, hp, lp, bedLfo, bedLfoGain, busGain],
    };

    this.ambience = graph;
    this.scheduleNextAmbientClink(graph);
  }

  public stopAmbience(): void {
    this.ambienceWanted = false;
    const graph = this.ambience;
    if (!graph) return;
    this.ambience = null;

    if (graph.clinkTimerId !== null && typeof window !== 'undefined') {
      window.clearTimeout(graph.clinkTimerId);
      this.activeTimeouts.delete(graph.clinkTimerId);
      graph.clinkTimerId = null;
    }

    const ctx = this.ctx;
    if (!ctx) {
      this.cleanupNodes(graph.nodes);
      return;
    }

    const now = ctx.currentTime;
    try {
      graph.busGain.gain.cancelScheduledValues(now);
      graph.busGain.gain.setValueAtTime(graph.busGain.gain.value, now);
      graph.busGain.gain.linearRampToValueAtTime(0.0001, now + 0.35);
      graph.bedSource.stop(now + 0.38);
      graph.bedLfo.stop(now + 0.38);
    } catch {
      // Ignore already stopped nodes
    }

    this.scheduleTimeout(() => {
      this.cleanupNodes(graph.nodes);
    }, 420);
  }

  /**
   * Warm surface tap in 520-880 Hz range.
   */
  public playTap(surface: TapSurface = 'wood'): void {
    const prep = this.prepareVoice(0.12, 1);
    if (!prep) return;
    const { ctx, destination, registerNodes, registerStop } = prep;
    const now = ctx.currentTime;
    const jitter = 0.97 + Math.random() * 0.06;

    const osc = ctx.createOscillator();
    const oscGain = ctx.createGain();
    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = this.getWhiteNoiseBuffer(ctx);
    const noiseFilter = ctx.createBiquadFilter();
    const noiseGain = ctx.createGain();

    noiseFilter.type = 'bandpass';

    if (surface === 'wood') {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(560 * jitter, now);
      osc.frequency.exponentialRampToValueAtTime(390 * jitter, now + 0.045);
      oscGain.gain.setValueAtTime(0.001, now);
      oscGain.gain.linearRampToValueAtTime(0.24, now + 0.003);
      oscGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);

      noiseFilter.frequency.setValueAtTime(980, now);
      noiseFilter.Q.setValueAtTime(1.8, now);
      noiseGain.gain.setValueAtTime(0.11, now);
      noiseGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.016);
    } else if (surface === 'ceramic') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(750 * jitter, now);
      osc.frequency.exponentialRampToValueAtTime(720 * jitter, now + 0.07);
      oscGain.gain.setValueAtTime(0.001, now);
      oscGain.gain.linearRampToValueAtTime(0.2, now + 0.002);
      oscGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.085);

      noiseFilter.frequency.setValueAtTime(2200, now);
      noiseFilter.Q.setValueAtTime(2.6, now);
      noiseGain.gain.setValueAtTime(0.09, now);
      noiseGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.01);
    } else {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(860 * jitter, now);
      osc.frequency.exponentialRampToValueAtTime(810 * jitter, now + 0.08);
      oscGain.gain.setValueAtTime(0.001, now);
      oscGain.gain.linearRampToValueAtTime(0.18, now + 0.002);
      oscGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.095);

      noiseFilter.frequency.setValueAtTime(3100, now);
      noiseFilter.Q.setValueAtTime(3.2, now);
      noiseGain.gain.setValueAtTime(0.12, now);
      noiseGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.012);
    }

    osc.connect(oscGain);
    oscGain.connect(destination);
    noiseSrc.connect(noiseFilter);
    noiseFilter.connect(noiseGain);
    noiseGain.connect(destination);

    osc.start(now);
    osc.stop(now + 0.11);
    noiseSrc.start(now);
    noiseSrc.stop(now + 0.025);

    registerNodes([osc, oscGain, noiseSrc, noiseFilter, noiseGain]);
    registerStop(() => {
      this.safeStop(osc);
      this.safeStop(noiseSrc);
    });
  }

  /**
   * Clean metallic click of stainless steel pastry tongs.
   */
  public playTongsClick(): void {
    const prep = this.prepareVoice(0.09, 2);
    if (!prep) return;
    const { ctx, destination, registerNodes, registerStop } = prep;
    const now = ctx.currentTime;

    const partials = [1880, 3140, 4480];
    const oscs: OscillatorNode[] = [];
    const nodes: AudioNode[] = [];

    partials.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = idx === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq * (0.985 + Math.random() * 0.03), now);

      const amp = idx === 0 ? 0.16 : idx === 1 ? 0.11 : 0.06;
      // Subtle spring micro-bounce 22 ms after main snap
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(amp, now + 0.0015);
      gain.gain.exponentialRampToValueAtTime(0.002, now + 0.02);
      gain.gain.linearRampToValueAtTime(amp * 0.45, now + 0.024);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);

      osc.connect(gain);
      gain.connect(destination);
      osc.start(now);
      osc.stop(now + 0.075);

      oscs.push(osc);
      nodes.push(osc, gain);
    });

    const snapSrc = ctx.createBufferSource();
    snapSrc.buffer = this.getWhiteNoiseBuffer(ctx);
    const snapHp = ctx.createBiquadFilter();
    snapHp.type = 'highpass';
    snapHp.frequency.setValueAtTime(2800, now);
    const snapGain = ctx.createGain();
    snapGain.gain.setValueAtTime(0.14, now);
    snapGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.014);

    snapSrc.connect(snapHp);
    snapHp.connect(snapGain);
    snapGain.connect(destination);
    snapSrc.start(now);
    snapSrc.stop(now + 0.02);

    nodes.push(snapSrc, snapHp, snapGain);
    registerNodes(nodes);
    registerStop(() => {
      oscs.forEach((o) => this.safeStop(o));
      this.safeStop(snapSrc);
    });
  }

  /**
   * Soft rotary detent click when turning °C / min dial.
   */
  public playDialTick(): void {
    const prep = this.prepareVoice(0.04, 1);
    if (!prep) return;
    const { ctx, destination, registerNodes, registerStop } = prep;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1180, now);
    osc.frequency.exponentialRampToValueAtTime(610, now + 0.016);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.15, now + 0.0015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.022);

    const clickSrc = ctx.createBufferSource();
    clickSrc.buffer = this.getWhiteNoiseBuffer(ctx);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(2500, now);
    bp.Q.setValueAtTime(2.5, now);
    const clickGain = ctx.createGain();
    clickGain.gain.setValueAtTime(0.07, now);
    clickGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.008);

    osc.connect(gain);
    gain.connect(destination);
    clickSrc.connect(bp);
    bp.connect(clickGain);
    clickGain.connect(destination);

    osc.start(now);
    osc.stop(now + 0.03);
    clickSrc.start(now);
    clickSrc.stop(now + 0.012);

    registerNodes([osc, gain, clickSrc, bp, clickGain]);
    registerStop(() => {
      this.safeStop(osc);
      this.safeStop(clickSrc);
    });
  }

  /**
   * Filtered sanitizer atomizer spray hiss (2.2-4.5 kHz, ~160 ms).
   */
  public playSpray(): void {
    const prep = this.prepareVoice(0.19, 2);
    if (!prep) return;
    const { ctx, destination, registerNodes, registerStop } = prep;
    const now = ctx.currentTime;

    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = this.getWhiteNoiseBuffer(ctx);

    const bpMain = ctx.createBiquadFilter();
    bpMain.type = 'bandpass';
    bpMain.frequency.setValueAtTime(3750, now);
    bpMain.frequency.exponentialRampToValueAtTime(2550, now + 0.16);
    bpMain.Q.setValueAtTime(1.4, now);

    const bpAir = ctx.createBiquadFilter();
    bpAir.type = 'bandpass';
    bpAir.frequency.setValueAtTime(4350, now);
    bpAir.Q.setValueAtTime(2.1, now);

    const sprayGain = ctx.createGain();
    sprayGain.gain.setValueAtTime(0.0001, now);
    sprayGain.gain.linearRampToValueAtTime(0.28, now + 0.008);
    sprayGain.gain.setValueAtTime(0.25, now + 0.045);
    sprayGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.165);

    // Subtle mechanical trigger nozzle click
    const nozzleOsc = ctx.createOscillator();
    const nozzleGain = ctx.createGain();
    nozzleOsc.type = 'triangle';
    nozzleOsc.frequency.setValueAtTime(1550, now);
    nozzleOsc.frequency.exponentialRampToValueAtTime(720, now + 0.014);
    nozzleGain.gain.setValueAtTime(0.08, now);
    nozzleGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.016);

    noiseSrc.connect(bpMain);
    noiseSrc.connect(bpAir);
    bpMain.connect(sprayGain);
    bpAir.connect(sprayGain);
    sprayGain.connect(destination);

    nozzleOsc.connect(nozzleGain);
    nozzleGain.connect(destination);

    noiseSrc.start(now, Math.random() * 0.4);
    noiseSrc.stop(now + 0.175);
    nozzleOsc.start(now);
    nozzleOsc.stop(now + 0.02);

    registerNodes([
      noiseSrc,
      bpMain,
      bpAir,
      sprayGain,
      nozzleOsc,
      nozzleGain,
    ]);
    registerStop(() => {
      this.safeStop(noiseSrc);
      this.safeStop(nozzleOsc);
    });
  }

  /**
   * Clinical sink water stream (~260 ms filtered), safe to invoke periodically
   * during circular handwashing gestures.
   */
  public playWaterWash(): void {
    const prep = this.prepareVoice(0.28, 1);
    if (!prep) return;
    const { ctx, destination, registerNodes, registerStop } = prep;
    const now = ctx.currentTime;
    const pitchFactor = 0.9 + Math.random() * 0.2;

    const pinkSrc = ctx.createBufferSource();
    pinkSrc.buffer = this.getPinkNoiseBuffer(ctx);

    const whiteSrc = ctx.createBufferSource();
    whiteSrc.buffer = this.getWhiteNoiseBuffer(ctx);

    const bodyFilter = ctx.createBiquadFilter();
    bodyFilter.type = 'bandpass';
    bodyFilter.frequency.setValueAtTime(1050 * pitchFactor, now);
    bodyFilter.Q.setValueAtTime(0.85, now);

    const splashFilter = ctx.createBiquadFilter();
    splashFilter.type = 'bandpass';
    splashFilter.frequency.setValueAtTime(2150 * pitchFactor, now);
    splashFilter.Q.setValueAtTime(1.5, now);

    // Subtle bubbly modulation for water droplet texture
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(16 + Math.random() * 5, now);
    const lfoGain = ctx.createGain();
    lfoGain.gain.setValueAtTime(280, now);
    lfo.connect(lfoGain);
    lfoGain.connect(bodyFilter.frequency);
    lfoGain.connect(splashFilter.frequency);

    const washGain = ctx.createGain();
    washGain.gain.setValueAtTime(0.0001, now);
    washGain.gain.linearRampToValueAtTime(0.18, now + 0.038);
    washGain.gain.setValueAtTime(0.17, now + 0.17);
    washGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.265);

    pinkSrc.connect(bodyFilter);
    whiteSrc.connect(splashFilter);
    bodyFilter.connect(washGain);
    splashFilter.connect(washGain);
    washGain.connect(destination);

    pinkSrc.start(now, Math.random() * 1.5);
    pinkSrc.stop(now + 0.275);
    whiteSrc.start(now, Math.random() * 0.5);
    whiteSrc.stop(now + 0.275);
    lfo.start(now);
    lfo.stop(now + 0.275);

    registerNodes([
      pinkSrc,
      whiteSrc,
      bodyFilter,
      splashFilter,
      lfo,
      lfoGain,
      washGain,
    ]);
    registerStop(() => {
      this.safeStop(pinkSrc);
      this.safeStop(whiteSrc);
      this.safeStop(lfo);
    });
  }

  /**
   * Warm metallic oven / cooling rack ready chime.
   */
  public playOvenDing(): void {
    const prep = this.prepareVoice(0.85, 3);
    if (!prep) return;
    const { ctx, destination, registerNodes, registerStop } = prep;
    const now = ctx.currentTime;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(5200, now);
    lp.connect(destination);

    const partials: Array<{ freq: number; amp: number; decay: number }> = [
      { freq: 880, amp: 0.24, decay: 0.78 },
      { freq: 1320, amp: 0.08, decay: 0.52 },
      { freq: 1760, amp: 0.12, decay: 0.62 },
      { freq: 2637, amp: 0.06, decay: 0.36 },
    ];

    const oscs: OscillatorNode[] = [];
    const nodes: AudioNode[] = [lp];

    for (const p of partials) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(p.freq, now);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(p.amp, now + 0.003);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + p.decay);

      osc.connect(gain);
      gain.connect(lp);
      osc.start(now);
      osc.stop(now + p.decay + 0.02);

      oscs.push(osc);
      nodes.push(osc, gain);
    }

    registerNodes(nodes);
    registerStop(() => {
      oscs.forEach((o) => this.safeStop(o));
    });
  }

  /**
   * Alert pulse for Min 3 / 15 min / NOM-251 interruption.
   */
  public playAlertPulse(urgent = false): void {
    const duration = urgent ? 0.34 : 0.24;
    const prep = this.prepareVoice(duration, urgent ? 4 : 3);
    if (!prep) return;
    const { ctx, destination, registerNodes, registerStop } = prep;
    const now = ctx.currentTime;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(urgent ? 3800 : 2600, now);
    lp.connect(destination);

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = urgent ? 'triangle' : 'sine';

    if (urgent) {
      osc.frequency.setValueAtTime(880, now);
      osc.frequency.setValueAtTime(1046.5, now + 0.09);
      osc.frequency.setValueAtTime(880, now + 0.18);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.24, now + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.02, now + 0.08);
      gain.gain.linearRampToValueAtTime(0.26, now + 0.096);
      gain.gain.exponentialRampToValueAtTime(0.02, now + 0.17);
      gain.gain.linearRampToValueAtTime(0.24, now + 0.186);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.31);
    } else {
      osc.frequency.setValueAtTime(587.33, now);
      osc.frequency.setValueAtTime(783.99, now + 0.09);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.2, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.025, now + 0.082);
      gain.gain.linearRampToValueAtTime(0.22, now + 0.098);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
    }

    osc.connect(gain);
    gain.connect(lp);
    osc.start(now);
    osc.stop(now + duration);

    registerNodes([osc, gain, lp]);
    registerStop(() => {
      this.safeStop(osc);
    });
  }

  /**
   * Dry laminated puff pastry crunch (~180 ms) with 3 distinct variations.
   * Built from multiple overlapping bandpass micro-bursts (1.8-6 kHz)
   * plus crisp high-crust shatter and warm lower-mid body flake.
   */
  public playCrunch(variation: CrunchVariation = 0): void {
    const prep = this.prepareVoice(0.22, 4);
    if (!prep) return;
    const { ctx, destination, registerNodes, registerStop } = prep;
    const now = ctx.currentTime;

    const white = this.getWhiteNoiseBuffer(ctx);
    const sources: AudioBufferSourceNode[] = [];
    const nodes: AudioNode[] = [];

    // Variation presets: [offsetSec, durationSec, centerHz, q, gain]
    const burstProfiles: ReadonlyArray<
      ReadonlyArray<readonly [number, number, number, number, number]>
    > = [
      // Variation 0: sharp caramelized crust bite -> cascading flaky tail
      [
        [0.0, 0.026, 2900, 2.2, 0.34],
        [0.014, 0.022, 4800, 2.8, 0.28],
        [0.031, 0.024, 2150, 1.9, 0.3],
        [0.052, 0.02, 5400, 3.2, 0.24],
        [0.072, 0.025, 3400, 2.5, 0.26],
        [0.096, 0.022, 2450, 2.1, 0.2],
        [0.121, 0.024, 4200, 2.9, 0.16],
        [0.148, 0.028, 3100, 2.3, 0.1],
      ],
      // Variation 1: dense double-cluster mid-laminar crunch
      [
        [0.0, 0.022, 2400, 2.0, 0.31],
        [0.018, 0.024, 3950, 2.6, 0.29],
        [0.042, 0.02, 5650, 3.4, 0.25],
        [0.068, 0.026, 1950, 1.8, 0.32],
        [0.084, 0.024, 3300, 2.4, 0.28],
        [0.104, 0.022, 4950, 3.0, 0.23],
        [0.132, 0.024, 2700, 2.2, 0.15],
        [0.156, 0.022, 4100, 2.7, 0.09],
      ],
      // Variation 2: airy, high-crust shatter with crisp snap
      [
        [0.0, 0.02, 4300, 2.5, 0.33],
        [0.012, 0.024, 2600, 2.1, 0.29],
        [0.029, 0.019, 5800, 3.6, 0.26],
        [0.048, 0.025, 3550, 2.4, 0.27],
        [0.075, 0.021, 2100, 2.0, 0.23],
        [0.098, 0.023, 5100, 3.1, 0.2],
        [0.126, 0.022, 3250, 2.4, 0.14],
        [0.152, 0.025, 4450, 2.8, 0.09],
      ],
    ];

    const profile = burstProfiles[variation] ?? burstProfiles[0];

    for (const [offset, dur, centerHz, q, amp] of profile) {
      const start = now + offset;
      const src = ctx.createBufferSource();
      src.buffer = white;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      const jitter = 0.94 + Math.random() * 0.12;
      bp.frequency.setValueAtTime(
        Math.min(6000, Math.max(1800, centerHz * jitter)),
        start,
      );
      bp.Q.setValueAtTime(q, start);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(amp, start + 0.002);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);

      src.connect(bp);
      bp.connect(gain);
      gain.connect(destination);

      src.start(start, Math.random() * 0.6);
      src.stop(start + dur + 0.005);

      sources.push(src);
      nodes.push(src, bp, gain);
    }

    // Subtle flaky dough body underneath (900-1400 Hz) so it never sounds thin
    const bodySrc = ctx.createBufferSource();
    bodySrc.buffer = white;
    const bodyBp = ctx.createBiquadFilter();
    bodyBp.type = 'bandpass';
    bodyBp.frequency.setValueAtTime(1080, now);
    bodyBp.Q.setValueAtTime(1.1, now);
    const bodyGain = ctx.createGain();
    bodyGain.gain.setValueAtTime(0.0001, now);
    bodyGain.gain.linearRampToValueAtTime(0.14, now + 0.012);
    bodyGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.17);

    bodySrc.connect(bodyBp);
    bodyBp.connect(bodyGain);
    bodyGain.connect(destination);
    bodySrc.start(now, Math.random() * 0.5);
    bodySrc.stop(now + 0.18);

    sources.push(bodySrc);
    nodes.push(bodySrc, bodyBp, bodyGain);

    registerNodes(nodes);
    registerStop(() => {
      sources.forEach((s) => this.safeStop(s));
    });
  }

  /**
   * Rhythmic serrated bread knife slicing through crispy crust (~320 ms).
   */
  public playSawCut(): void {
    const prep = this.prepareVoice(0.35, 3);
    if (!prep) return;
    const { ctx, destination, registerNodes, registerStop } = prep;
    const now = ctx.currentTime;

    const white = this.getWhiteNoiseBuffer(ctx);
    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = white;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(2850, now);
    bp.frequency.linearRampToValueAtTime(2100, now + 0.14);
    bp.frequency.linearRampToValueAtTime(3050, now + 0.22);
    bp.frequency.linearRampToValueAtTime(2200, now + 0.32);
    bp.Q.setValueAtTime(2.0, now);

    // Serrated teeth micro-modulation (~42 Hz)
    const teethLfo = ctx.createOscillator();
    teethLfo.type = 'sawtooth';
    teethLfo.frequency.setValueAtTime(42, now);
    const teethDepth = ctx.createGain();
    teethDepth.gain.setValueAtTime(0.08, now);

    const cutGain = ctx.createGain();
    // Three rhythmic saw strokes: forward -> back -> clean finish
    cutGain.gain.setValueAtTime(0.0001, now);
    cutGain.gain.linearRampToValueAtTime(0.24, now + 0.025);
    cutGain.gain.exponentialRampToValueAtTime(0.06, now + 0.105);
    cutGain.gain.linearRampToValueAtTime(0.22, now + 0.135);
    cutGain.gain.exponentialRampToValueAtTime(0.05, now + 0.215);
    cutGain.gain.linearRampToValueAtTime(0.2, now + 0.245);
    cutGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.325);

    teethLfo.connect(teethDepth);
    teethDepth.connect(cutGain.gain);

    noiseSrc.connect(bp);
    bp.connect(cutGain);
    cutGain.connect(destination);

    // Light wood-board resonance when knife finishes the slice
    const boardOsc = ctx.createOscillator();
    const boardGain = ctx.createGain();
    boardOsc.type = 'triangle';
    boardOsc.frequency.setValueAtTime(360, now + 0.28);
    boardOsc.frequency.exponentialRampToValueAtTime(240, now + 0.33);
    boardGain.gain.setValueAtTime(0.0001, now + 0.28);
    boardGain.gain.linearRampToValueAtTime(0.09, now + 0.285);
    boardGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.335);

    boardOsc.connect(boardGain);
    boardGain.connect(destination);

    noiseSrc.start(now, Math.random() * 0.4);
    noiseSrc.stop(now + 0.335);
    teethLfo.start(now);
    teethLfo.stop(now + 0.335);
    boardOsc.start(now + 0.28);
    boardOsc.stop(now + 0.34);

    registerNodes([
      noiseSrc,
      bp,
      teethLfo,
      teethDepth,
      cutGain,
      boardOsc,
      boardGain,
    ]);
    registerStop(() => {
      this.safeStop(noiseSrc);
      this.safeStop(teethLfo);
      this.safeStop(boardOsc);
    });
  }

  /**
   * Digital LCD thermometer probe beep:
   * - `ok = true` (>= 65 °C): crisp double green high chirp
   * - `ok = false` (< 65 °C): low cautionary tone
   */
  public playProbeBeep(ok: boolean): void {
    const duration = ok ? 0.22 : 0.24;
    const prep = this.prepareVoice(duration, 3);
    if (!prep) return;
    const { ctx, destination, registerNodes, registerStop } = prep;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    const gain = ctx.createGain();

    if (ok) {
      osc.type = 'sine';
      lp.frequency.setValueAtTime(4800, now);
      osc.frequency.setValueAtTime(2050, now);
      osc.frequency.setValueAtTime(2480, now + 0.08);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.18, now + 0.003);
      gain.gain.setValueAtTime(0.18, now + 0.052);
      gain.gain.exponentialRampToValueAtTime(0.0005, now + 0.064);
      gain.gain.linearRampToValueAtTime(0.2, now + 0.083);
      gain.gain.setValueAtTime(0.2, now + 0.165);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.195);
    } else {
      osc.type = 'triangle';
      lp.frequency.setValueAtTime(1200, now);
      osc.frequency.setValueAtTime(420, now);
      osc.frequency.linearRampToValueAtTime(340, now + 0.2);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.22, now + 0.006);
      gain.gain.setValueAtTime(0.2, now + 0.14);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.21);
    }

    osc.connect(lp);
    lp.connect(gain);
    gain.connect(destination);

    osc.start(now);
    osc.stop(now + duration);

    registerNodes([osc, lp, gain]);
    registerStop(() => {
      this.safeStop(osc);
    });
  }

  /**
   * Dull, rubbery, descending disappointing sound for microwave failure.
   */
  public playMicrowaveSoggy(): void {
    const prep = this.prepareVoice(0.45, 4);
    if (!prep) return;
    const { ctx, destination, registerNodes, registerStop } = prep;
    const now = ctx.currentTime;

    const oscA = ctx.createOscillator();
    const oscB = ctx.createOscillator();
    oscA.type = 'sawtooth';
    oscB.type = 'triangle';

    oscA.frequency.setValueAtTime(235, now);
    oscA.frequency.exponentialRampToValueAtTime(92, now + 0.4);
    oscB.frequency.setValueAtTime(243, now);
    oscB.frequency.exponentialRampToValueAtTime(86, now + 0.4);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(640, now);
    lp.frequency.exponentialRampToValueAtTime(160, now + 0.4);
    lp.Q.setValueAtTime(3.6, now);

    // Rubbery wobble
    const wobble = ctx.createOscillator();
    wobble.type = 'sine';
    wobble.frequency.setValueAtTime(14, now);
    const wobbleGain = ctx.createGain();
    wobbleGain.gain.setValueAtTime(85, now);
    wobble.connect(wobbleGain);
    wobbleGain.connect(lp.frequency);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.25, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.42);

    // Dull soggy thud
    const thudSrc = ctx.createBufferSource();
    thudSrc.buffer = this.getPinkNoiseBuffer(ctx);
    const thudLp = ctx.createBiquadFilter();
    thudLp.type = 'lowpass';
    thudLp.frequency.setValueAtTime(260, now);
    const thudGain = ctx.createGain();
    thudGain.gain.setValueAtTime(0.18, now);
    thudGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);

    oscA.connect(lp);
    oscB.connect(lp);
    lp.connect(gain);
    gain.connect(destination);

    thudSrc.connect(thudLp);
    thudLp.connect(thudGain);
    thudGain.connect(destination);

    oscA.start(now);
    oscA.stop(now + 0.43);
    oscB.start(now);
    oscB.stop(now + 0.43);
    wobble.start(now);
    wobble.stop(now + 0.43);
    thudSrc.start(now);
    thudSrc.stop(now + 0.16);

    registerNodes([
      oscA,
      oscB,
      lp,
      wobble,
      wobbleGain,
      gain,
      thudSrc,
      thudLp,
      thudGain,
    ]);
    registerStop(() => {
      this.safeStop(oscA);
      this.safeStop(oscB);
      this.safeStop(wobble);
      this.safeStop(thudSrc);
    });
  }

  /**
   * Clean warm ascending chord (NOM-251 compliance / perfect order).
   */
  public playSuccess(): void {
    const prep = this.prepareVoice(0.6, 4);
    if (!prep) return;
    const { ctx, destination, registerNodes, registerStop } = prep;
    const now = ctx.currentTime;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(4200, now);
    lp.connect(destination);

    // Warm Cmaj9 arpeggio: C5, E5, G5, D6
    const notes = [523.25, 659.25, 783.99, 1174.66];
    const oscs: OscillatorNode[] = [];
    const nodes: AudioNode[] = [lp];

    notes.forEach((freq, idx) => {
      const start = now + idx * 0.045;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = idx < 2 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq, start);

      const amp = idx === 3 ? 0.14 : 0.16;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(amp, start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.44);

      osc.connect(gain);
      gain.connect(lp);

      osc.start(start);
      osc.stop(start + 0.46);

      oscs.push(osc);
      nodes.push(osc, gain);
    });

    registerNodes(nodes);
    registerStop(() => {
      oscs.forEach((o) => this.safeStop(o));
    });
  }

  /**
   * Clear descending warning/error tone (bare hand / lock / critical error).
   */
  public playError(critical = false): void {
    const duration = critical ? 0.42 : 0.28;
    const prep = this.prepareVoice(duration, critical ? 5 : 4);
    if (!prep) return;
    const { ctx, destination, registerNodes, registerStop } = prep;
    const now = ctx.currentTime;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(critical ? 1250 : 1550, now);
    lp.connect(destination);

    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const gain = ctx.createGain();

    if (critical) {
      osc1.type = 'sawtooth';
      osc2.type = 'triangle';
      osc1.frequency.setValueAtTime(311.13, now);
      osc1.frequency.setValueAtTime(220.0, now + 0.14);
      osc2.frequency.setValueAtTime(329.63, now);
      osc2.frequency.setValueAtTime(185.0, now + 0.14);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.22, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.04, now + 0.13);
      gain.gain.linearRampToValueAtTime(0.24, now + 0.148);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.39);
    } else {
      osc1.type = 'triangle';
      osc2.type = 'sine';
      osc1.frequency.setValueAtTime(392.0, now);
      osc1.frequency.setValueAtTime(293.66, now + 0.095);
      osc2.frequency.setValueAtTime(392.0, now);
      osc2.frequency.setValueAtTime(293.66, now + 0.095);

      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.18, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.03, now + 0.088);
      gain.gain.linearRampToValueAtTime(0.19, now + 0.103);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.25);
    }

    osc1.connect(lp);
    osc2.connect(lp);
    lp.connect(gain);
    gain.connect(destination);

    osc1.start(now);
    osc1.stop(now + duration);
    osc2.start(now);
    osc2.stop(now + duration);

    registerNodes([osc1, osc2, lp, gain]);
    registerStop(() => {
      this.safeStop(osc1);
      this.safeStop(osc2);
    });
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) return this.ctx;
    if (typeof window === 'undefined') return null;

    const win = window as WindowWithWebkitAudio;
    const AudioCtxCtor = window.AudioContext ?? win.webkitAudioContext;
    if (!AudioCtxCtor) return null;

    const ctx = new AudioCtxCtor();
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.setValueAtTime(-14, ctx.currentTime);
    compressor.knee.setValueAtTime(16, ctx.currentTime);
    compressor.ratio.setValueAtTime(4, ctx.currentTime);
    compressor.attack.setValueAtTime(0.003, ctx.currentTime);
    compressor.release.setValueAtTime(0.15, ctx.currentTime);

    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(this.muted ? 0 : 1, ctx.currentTime);

    masterGain.connect(compressor);
    compressor.connect(ctx.destination);

    this.ctx = ctx;
    this.masterGain = masterGain;
    return ctx;
  }

  /**
   * Allocates a polyphony slot in the VoicePool (`MAX_VOICES = 7`).
   * Purges expired voices and steals the oldest lower/equal-priority voice if full.
   */
  private prepareVoice(
    durationSec: number,
    priority: number,
  ): {
    ctx: AudioContext;
    destination: AudioNode;
    registerNodes: (nodes: AudioNode[]) => void;
    registerStop: (fn: () => void) => void;
  } | null {
    if (this.muted) return null;
    const ctx = this.ctx;
    const masterGain = this.masterGain;
    if (!ctx || !masterGain) return null;

    if (!this.unlocked && ctx.state !== 'running') {
      return null;
    }

    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const now = ctx.currentTime;
    this.pruneExpiredVoices(now);

    if (this.activeVoices.length >= MAX_VOICES) {
      let victimIndex = -1;
      for (let i = 0; i < this.activeVoices.length; i += 1) {
        const candidate = this.activeVoices[i];
        if (candidate.priority <= priority) {
          if (
            victimIndex === -1 ||
            candidate.priority < this.activeVoices[victimIndex].priority ||
            candidate.startedAt < this.activeVoices[victimIndex].startedAt
          ) {
            victimIndex = i;
          }
        }
      }

      if (victimIndex === -1) {
        // Pool is full of higher-priority active voices
        return null;
      }

      const [victim] = this.activeVoices.splice(victimIndex, 1);
      victim.stop();
    }

    const voiceId = this.nextVoiceId++;
    const voiceBus = ctx.createGain();
    voiceBus.gain.setValueAtTime(1, now);
    voiceBus.connect(masterGain);

    let trackedNodes: AudioNode[] = [voiceBus];
    let stopCallback: (() => void) | null = null;
    let released = false;

    const releaseVoice = (): void => {
      if (released) return;
      released = true;

      const idx = this.activeVoices.findIndex((v) => v.id === voiceId);
      if (idx !== -1) {
        this.activeVoices.splice(idx, 1);
      }

      if (stopCallback) {
        try {
          stopCallback();
        } catch {
          // Ignore stop errors
        }
      }
      this.cleanupNodes(trackedNodes);
    };

    const voice: ActiveVoice = {
      id: voiceId,
      priority,
      startedAt: now,
      endsAt: now + durationSec,
      stop: releaseVoice,
    };
    this.activeVoices.push(voice);

    this.scheduleTimeout(releaseVoice, Math.ceil((durationSec + 0.04) * 1000));

    return {
      ctx,
      destination: voiceBus,
      registerNodes: (nodes: AudioNode[]) => {
        trackedNodes = [voiceBus, ...nodes];
      },
      registerStop: (fn: () => void) => {
        stopCallback = fn;
      },
    };
  }

  private pruneExpiredVoices(now: number): void {
    for (let i = this.activeVoices.length - 1; i >= 0; i -= 1) {
      if (this.activeVoices[i].endsAt <= now) {
        const [expired] = this.activeVoices.splice(i, 1);
        expired.stop();
      }
    }
  }

  private scheduleNextAmbientClink(graph: AmbienceGraph): void {
    if (typeof window === 'undefined' || this.ambience !== graph) return;

    const delayMs = 2800 + Math.floor(Math.random() * 3200);
    const id = window.setTimeout(() => {
      this.activeTimeouts.delete(id);
      if (this.ambience !== graph) return;

      this.playDistantCafeClink(graph);
      this.scheduleNextAmbientClink(graph);
    }, delayMs);

    this.activeTimeouts.add(id);
    graph.clinkTimerId = id;
  }

  private playDistantCafeClink(graph: AmbienceGraph): void {
    const ctx = this.ctx;
    if (!ctx || this.muted || ctx.state !== 'running') return;

    const now = ctx.currentTime;
    const baseFreq = 1480 + Math.random() * 440;

    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    osc1.type = 'sine';
    osc2.type = 'sine';
    osc1.frequency.setValueAtTime(baseFreq, now);
    osc2.frequency.setValueAtTime(baseFreq * 1.79, now);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(2100, now);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.14, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);

    osc1.connect(lp);
    osc2.connect(lp);
    lp.connect(gain);
    gain.connect(graph.busGain);

    osc1.start(now);
    osc1.stop(now + 0.12);
    osc2.start(now);
    osc2.stop(now + 0.12);

    this.scheduleTimeout(() => {
      this.cleanupNodes([osc1, osc2, lp, gain]);
    }, 150);
  }

  private getWhiteNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (this.whiteNoiseBuffer && this.whiteNoiseBuffer.sampleRate === ctx.sampleRate) {
      return this.whiteNoiseBuffer;
    }

    const length = Math.floor(ctx.sampleRate * 1.5);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) {
      data[i] = Math.random() * 2 - 1;
    }

    this.whiteNoiseBuffer = buffer;
    return buffer;
  }

  private getPinkNoiseBuffer(ctx: AudioContext): AudioBuffer {
    if (this.pinkNoiseBuffer && this.pinkNoiseBuffer.sampleRate === ctx.sampleRate) {
      return this.pinkNoiseBuffer;
    }

    const length = Math.floor(ctx.sampleRate * 3.5);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);

    // Paul Kellet's refined pink noise generator
    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let b3 = 0;
    let b4 = 0;
    let b5 = 0;
    let b6 = 0;

    for (let i = 0; i < length; i += 1) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.969 * b2 + white * 0.153852;
      b3 = 0.8665 * b3 + white * 0.3104856;
      b4 = 0.55 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.016898;
      data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.11;
      b6 = white * 0.115926;
    }

    // Crossfade loop boundary (~40 ms) to prevent clicks on seamless looping
    const fadeSamples = Math.min(Math.floor(ctx.sampleRate * 0.04), Math.floor(length / 4));
    for (let i = 0; i < fadeSamples; i += 1) {
      const t = i / fadeSamples;
      const tailIdx = length - fadeSamples + i;
      const blended = data[tailIdx] * (1 - t) + data[i] * t;
      data[tailIdx] = blended;
    }

    this.pinkNoiseBuffer = buffer;
    return buffer;
  }

  private safeStop(node: AudioScheduledSourceNode): void {
    try {
      node.stop();
    } catch {
      // Ignore if node was never started or already stopped
    }
  }

  private cleanupNodes(nodes: AudioNode[]): void {
    for (const node of nodes) {
      try {
        node.disconnect();
      } catch {
        // Ignore already disconnected nodes
      }
    }
  }

  private scheduleTimeout(fn: () => void, ms: number): void {
    if (typeof window === 'undefined') return;
    const id = window.setTimeout(() => {
      this.activeTimeouts.delete(id);
      fn();
    }, ms);
    this.activeTimeouts.add(id);
  }
}

export const audioEngine = new AudioEngine();
