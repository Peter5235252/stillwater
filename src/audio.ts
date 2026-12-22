import { AudioProfile, LocationId } from './locations';

export type FootstepSurface =
  | 'grass'
  | 'soil'
  | 'gravel'
  | 'rock'
  | 'snow'
  | 'mud'
  | 'shallowWater'
  | 'wood';

export type MovementMode = 'boat' | 'land' | 'wading' | 'climbing' | 'swimming' | 'underwater';

export interface MovementAudioState {
  active: boolean;
  speed: number;
  maxSpeed: number;
  mode: MovementMode;
  sprinting: boolean;
  stamina: number;
}

/**
 * Procedural Web Audio spatial soundscape engine (zero external audio dependencies).
 * Synthesizes location-authentic stereo beds (alpine pine breeze, misty drips,
 * bayou cicadas & crickets, sawgrass reed rustle), water/hull/outboard physics,
 * open-water slapback echo, and rich multi-species biome wildlife.
 */
export class SoundscapeEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private submersionFilter: BiquadFilterNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private underwaterBedGain: GainNode | null = null;

  // Shared open-water slapback echo bus for distant echoing wildlife
  private echoInput: GainNode | null = null;
  private echoGain: GainNode | null = null;

  // Cached noise buffers
  private pinkBuf: AudioBuffer | null = null;
  private whiteBuf: AudioBuffer | null = null;

  // Continuous ambient bed nodes
  private windLowFilter: BiquadFilterNode | null = null;
  private windLowGain: GainNode | null = null;
  private windHighFilter: BiquadFilterNode | null = null;
  private windHighGain: GainNode | null = null;

  // Water & boat physics nodes
  private lapFilter: BiquadFilterNode | null = null;
  private lapGain: GainNode | null = null;
  private sprayFilter: BiquadFilterNode | null = null;
  private sprayGain: GainNode | null = null;
  private shoreFilter: BiquadFilterNode | null = null;
  private shoreGain: GainNode | null = null;

  // Dynamic weather rain-on-water stereo bed
  private rainLowGain: GainNode | null = null;
  private rainHighGain: GainNode | null = null;

  // First-person body / clothing / water movement layers
  private gearRustleGain: GainNode | null = null;
  private gearRustleFilter: BiquadFilterNode | null = null;
  private gearLowGain: GainNode | null = null;
  private wadeFlowGain: GainNode | null = null;
  private wadeFlowFilter: BiquadFilterNode | null = null;
  private swimFlowGain: GainNode | null = null;
  private swimFlowFilter: BiquadFilterNode | null = null;

  // 4-stroke outboard motor nodes
  private motorOscA: OscillatorNode | null = null;
  private motorOscB: OscillatorNode | null = null;
  private motorChugOsc: OscillatorNode | null = null;
  private motorChugDepth: GainNode | null = null;
  private motorFilter: BiquadFilterNode | null = null;
  private motorGain: GainNode | null = null;
  private exhaustFilter: BiquadFilterNode | null = null;
  private exhaustGain: GainNode | null = null;

  // Insect shimmer layers (cicadas + pulsing high crickets)
  private cicadaFilter: BiquadFilterNode | null = null;
  private cicadaGain: GainNode | null = null;
  private cicadaLfo: OscillatorNode | null = null;
  private cricketFilter: BiquadFilterNode | null = null;
  private cricketGain: GainNode | null = null;
  private cricketGateGain: GainNode | null = null;
  private cricketLfo: OscillatorNode | null = null;

  // Track all looping sources for clean, exception-safe teardown
  private loopingSources: AudioScheduledSourceNode[] = [];

  private muted = false;
  private unlocked = false;
  private disposed = false;

  private profile: AudioProfile;
  private locationId: LocationId;

  // Independent layered event schedulers
  private primaryCallTimer = 2.8;
  private secondaryCallTimer = 1.6;
  private microEventTimer = 1.2;
  private creakTimer = 9.0;

  // Current smoothed shoreline proximity (0 = open water, 1 = close to bank/reeds)
  private smoothedNearShore = 0;
  private rainFactor = 0;
  private fogFactor = 0;
  private externalFishSync = false;
  private submergedFactor = 0;
  private inBoat = true;
  private bubbleTimer = 0.8;
  private movementState: MovementAudioState = {
    active: false,
    speed: 0,
    maxSpeed: 5.9,
    mode: 'boat',
    sprinting: false,
    stamina: 1,
  };
  private exertionBreathTimer = 1.4;

  constructor(initialProfile: AudioProfile, initialLocationId: LocationId = 'alpine-lake') {
    this.profile = initialProfile;
    this.locationId = initialLocationId;
  }

  private createNoiseBuffer(ctx: AudioContext, seconds: number, pink: boolean): AudioBuffer {
    const len = Math.max(1, Math.floor(ctx.sampleRate * seconds));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    if (!pink) {
      for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      return buf;
    }
    // Paul Kellet refined pink noise filter for silky water, wind & canopy realism
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      data[i] = Math.max(-1, Math.min(1, (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.085));
      b6 = white * 0.115926;
    }
    return buf;
  }

  private safeStop(node: AudioScheduledSourceNode | null | undefined, when?: number): void {
    if (!node) return;
    try {
      if (when !== undefined) node.stop(when);
      else node.stop();
    } catch {
      // Ignore InvalidStateError if already stopped or never started
    }
  }

  /**
   * Routes a one-shot sound through distance air-absorption LP filter,
   * stereo panning, and optional send into the water/canopy echo bus.
   */
  private connectSpatial(
    src: AudioNode,
    pan: number,
    distance: number, // 0 = very close, 1 = far across water
    echoAmount: number
  ): void {
    if (!this.ctx || !this.masterGain) return;
    const clampedDist = Math.max(0, Math.min(1, distance));
    const cutoff = 11500 * Math.pow(0.14, clampedDist); // natural HF air absorption

    const airLp = this.ctx.createBiquadFilter();
    airLp.type = 'lowpass';
    airLp.frequency.value = cutoff;
    airLp.Q.value = 0.5;

    let tail: AudioNode = airLp;
    src.connect(airLp);

    if (typeof this.ctx.createStereoPanner === 'function') {
      const panner = this.ctx.createStereoPanner();
      panner.pan.value = Math.max(-0.9, Math.min(0.9, pan));
      airLp.connect(panner);
      tail = panner;
    }

    tail.connect(this.masterGain);

    if (echoAmount > 0.01 && this.echoInput) {
      const send = this.ctx.createGain();
      send.gain.value = echoAmount * (0.45 + clampedDist * 0.55);
      tail.connect(send);
      send.connect(this.echoInput);
    }
  }

  private getBiomeMix(id: LocationId): {
    windLowFreq: number;
    windLowGain: number;
    windHighFreq: number;
    windHighQ: number;
    windHighGain: number;
    cicadaFreq: number;
    cicadaGain: number;
    cricketFreq: number;
    cricketRate: number;
    cricketGain: number;
    echoWet: number;
    shoreBaseGain: number;
  } {
    switch (id) {
      case 'alpine-lake':
        return {
          windLowFreq: 310,
          windLowGain: 0.14,
          windHighFreq: 1950,
          windHighQ: 1.35,
          windHighGain: 0.075,
          cicadaFreq: 4200,
          cicadaGain: 0.0,
          cricketFreq: 5200,
          cricketRate: 18,
          cricketGain: 0.0,
          echoWet: 0.34,
          shoreBaseGain: 0.075,
        };
      case 'misty-cove':
        return {
          windLowFreq: 245,
          windLowGain: 0.095,
          windHighFreq: 1320,
          windHighQ: 1.15,
          windHighGain: 0.045,
          cicadaFreq: 3900,
          cicadaGain: 0.0,
          cricketFreq: 4900,
          cricketRate: 16,
          cricketGain: 0.008,
          echoWet: 0.42,
          shoreBaseGain: 0.038,
        };
      case 'eaglehorn-peak':
        return {
          windLowFreq: 265,
          windLowGain: 0.125,
          windHighFreq: 1920,
          windHighQ: 1.35,
          windHighGain: 0.075,
          cicadaFreq: 4100,
          cicadaGain: 0.0,
          cricketFreq: 5000,
          cricketRate: 16,
          cricketGain: 0.006,
          echoWet: 0.42,
          shoreBaseGain: 0.065,
        };
      case 'sunken-caldera':
        return {
          windLowFreq: 230,
          windLowGain: 0.075,
          windHighFreq: 1180,
          windHighQ: 1.15,
          windHighGain: 0.05,
          cicadaFreq: 4050,
          cicadaGain: 0.02,
          cricketFreq: 5050,
          cricketRate: 18,
          cricketGain: 0.022,
          echoWet: 0.4,
          shoreBaseGain: 0.05,
        };
      case 'redstone-gorge':
        return {
          windLowFreq: 295,
          windLowGain: 0.1,
          windHighFreq: 1650,
          windHighQ: 1.25,
          windHighGain: 0.07,
          cicadaFreq: 4250,
          cicadaGain: 0.065,
          cricketFreq: 5250,
          cricketRate: 19,
          cricketGain: 0.03,
          echoWet: 0.36,
          shoreBaseGain: 0.055,
        };
      case 'frostpeak-basin':
        return {
          windLowFreq: 240,
          windLowGain: 0.13,
          windHighFreq: 2100,
          windHighQ: 1.45,
          windHighGain: 0.085,
          cicadaFreq: 0,
          cicadaGain: 0.0,
          cricketFreq: 0,
          cricketRate: 0,
          cricketGain: 0.0,
          echoWet: 0.46,
          shoreBaseGain: 0.06,
        };
      case 'dolomite-fjord':
        return {
          windLowFreq: 290,
          windLowGain: 0.125,
          windHighFreq: 1780,
          windHighQ: 1.3,
          windHighGain: 0.07,
          cicadaFreq: 4050,
          cicadaGain: 0.0,
          cricketFreq: 5100,
          cricketRate: 15,
          cricketGain: 0.0,
          echoWet: 0.38,
          shoreBaseGain: 0.07,
        };
      case 'dusk-lagoon':
        return {
          windLowFreq: 200,
          windLowGain: 0.06,
          windHighFreq: 980,
          windHighQ: 1.0,
          windHighGain: 0.045,
          cicadaFreq: 4100,
          cicadaGain: 0.055,
          cricketFreq: 5150,
          cricketRate: 24,
          cricketGain: 0.078,
          echoWet: 0.34,
          shoreBaseGain: 0.022,
        };
      case 'cypress-bayou':
        return {
          windLowFreq: 215,
          windLowGain: 0.075,
          windHighFreq: 1020,
          windHighQ: 1.0,
          windHighGain: 0.055,
          cicadaFreq: 4180,
          cicadaGain: 0.078,
          cricketFreq: 5280,
          cricketRate: 21,
          cricketGain: 0.042,
          echoWet: 0.30,
          shoreBaseGain: 0.025,
        };
      case 'reed-slough':
      default:
        return {
          windLowFreq: 270,
          windLowGain: 0.095,
          windHighFreq: 1520,
          windHighQ: 1.55,
          windHighGain: 0.095,
          cicadaFreq: 4320,
          cicadaGain: 0.028,
          cricketFreq: 5420,
          cricketRate: 23,
          cricketGain: 0.056,
          echoWet: 0.24,
          shoreBaseGain: 0.042,
        };
    }
  }

  unlock(): void {
    if (this.disposed) return;
    if (this.unlocked) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
      return;
    }

    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
      this.ctx = ctx;

      // Gentle master dynamics compressor to keep rich overlapping wildlife natural & clip-free
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -14;
      comp.knee.value = 18;
      comp.ratio.value = 3.8;
      comp.attack.value = 0.012;
      comp.release.value = 0.22;
      this.compressor = comp;

      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.78;
      // Smooth submersion low-pass filter muffles above-water world authentically when diving!
      const subFilter = ctx.createBiquadFilter();
      subFilter.type = 'lowpass';
      subFilter.frequency.value = 22000;
      subFilter.Q.value = 0.65;
      master.connect(subFilter);
      subFilter.connect(comp);
      comp.connect(ctx.destination);
      this.masterGain = master;
      this.submersionFilter = subFilter;

      const mix = this.getBiomeMix(this.locationId);

      // Stereo slapback echo send for realistic open-water & forest reflections
      const echoInput = ctx.createGain();
      echoInput.gain.value = 1.0;
      const echoGain = ctx.createGain();
      echoGain.gain.value = mix.echoWet;

      const delayL = ctx.createDelay(1.0);
      delayL.delayTime.value = 0.31;
      const delayR = ctx.createDelay(1.0);
      delayR.delayTime.value = 0.47;

      const lpL = ctx.createBiquadFilter();
      lpL.type = 'lowpass';
      lpL.frequency.value = 1480;
      const lpR = ctx.createBiquadFilter();
      lpR.type = 'lowpass';
      lpR.frequency.value = 1020;

      const fbL = ctx.createGain();
      fbL.gain.value = 0.27;
      const fbR = ctx.createGain();
      fbR.gain.value = 0.22;

      echoInput.connect(delayL).connect(lpL).connect(echoGain);
      lpL.connect(fbL).connect(delayR);
      delayR.connect(lpR).connect(echoGain);
      lpR.connect(fbR).connect(delayL);

      if (typeof ctx.createStereoPanner === 'function') {
        const panL = ctx.createStereoPanner();
        panL.pan.value = -0.55;
        const panR = ctx.createStereoPanner();
        panR.pan.value = 0.55;
        lpL.connect(panL).connect(echoGain);
        lpR.connect(panR).connect(echoGain);
      } else {
        lpL.connect(echoGain);
        lpR.connect(echoGain);
      }
      echoGain.connect(master);
      this.echoInput = echoInput;
      this.echoGain = echoGain;

      // Procedural noise buffers (5s pink + 3.5s white to avoid audible looping)
      this.pinkBuf = this.createNoiseBuffer(ctx, 5.0, true);
      this.whiteBuf = this.createNoiseBuffer(ctx, 3.5, false);

      // 1A. Low valley / canopy wind bed
      const windLowSrc = ctx.createBufferSource();
      windLowSrc.buffer = this.pinkBuf;
      windLowSrc.loop = true;
      const windLowFilter = ctx.createBiquadFilter();
      windLowFilter.type = 'bandpass';
      windLowFilter.frequency.value = mix.windLowFreq;
      windLowFilter.Q.value = 0.72;
      const windLowGain = ctx.createGain();
      windLowGain.gain.value = mix.windLowGain;
      windLowSrc.connect(windLowFilter).connect(windLowGain).connect(master);
      windLowSrc.start(0, Math.random() * 2.5);
      this.loopingSources.push(windLowSrc);
      this.windLowFilter = windLowFilter;
      this.windLowGain = windLowGain;

      // 1B. High foliage / pine needle / sawgrass reed whisper
      const windHighSrc = ctx.createBufferSource();
      windHighSrc.buffer = this.whiteBuf;
      windHighSrc.loop = true;
      const windHighFilter = ctx.createBiquadFilter();
      windHighFilter.type = 'bandpass';
      windHighFilter.frequency.value = mix.windHighFreq;
      windHighFilter.Q.value = mix.windHighQ;
      const windHighGain = ctx.createGain();
      windHighGain.gain.value = mix.windHighGain;
      windHighSrc.connect(windHighFilter).connect(windHighGain).connect(master);
      windHighSrc.start(0, Math.random() * 1.8);
      this.loopingSources.push(windHighSrc);
      this.windHighFilter = windHighFilter;
      this.windHighGain = windHighGain;

      // 2A. Hollow wooden hull water lapping (low-mid pink noise)
      const lapSrc = ctx.createBufferSource();
      lapSrc.buffer = this.pinkBuf;
      lapSrc.loop = true;
      const lapFilter = ctx.createBiquadFilter();
      lapFilter.type = 'bandpass';
      lapFilter.frequency.value = 265;
      lapFilter.Q.value = 0.85;
      const lapGain = ctx.createGain();
      lapGain.gain.value = this.profile.waterLapGain * 0.42;
      lapSrc.connect(lapFilter).connect(lapGain).connect(master);
      lapSrc.start(0, Math.random() * 3.0);
      this.loopingSources.push(lapSrc);
      this.lapFilter = lapFilter;
      this.lapGain = lapGain;

      // 2B. Crisp bow spray & wake wash hiss (scales smoothly with boat speed)
      const spraySrc = ctx.createBufferSource();
      spraySrc.buffer = this.whiteBuf;
      spraySrc.loop = true;
      const sprayFilter = ctx.createBiquadFilter();
      sprayFilter.type = 'bandpass';
      sprayFilter.frequency.value = 1450;
      sprayFilter.Q.value = 0.65;
      const sprayGain = ctx.createGain();
      sprayGain.gain.value = 0.0;
      spraySrc.connect(sprayFilter).connect(sprayGain).connect(master);
      spraySrc.start(0, Math.random() * 1.2);
      this.loopingSources.push(spraySrc);
      this.sprayFilter = sprayFilter;
      this.sprayGain = sprayGain;

      // 2C. Gentle shoreline surf / bank lapping layer
      const shoreSrc = ctx.createBufferSource();
      shoreSrc.buffer = this.pinkBuf;
      shoreSrc.loop = true;
      const shoreFilter = ctx.createBiquadFilter();
      shoreFilter.type = 'lowpass';
      shoreFilter.frequency.value = 540;
      shoreFilter.Q.value = 0.45;
      const shoreGain = ctx.createGain();
      shoreGain.gain.value = mix.shoreBaseGain * 0.3;
      shoreSrc.connect(shoreFilter).connect(shoreGain).connect(master);
      shoreSrc.start(0, Math.random() * 2.0);
      this.loopingSources.push(shoreSrc);
      this.shoreFilter = shoreFilter;
      this.shoreGain = shoreGain;

      // 2D. Procedural dual-band rain patter on open water & wooden hull
      const rainLowSrc = ctx.createBufferSource();
      rainLowSrc.buffer = this.pinkBuf;
      rainLowSrc.loop = true;
      const rainLowFilter = ctx.createBiquadFilter();
      rainLowFilter.type = 'lowpass';
      rainLowFilter.frequency.value = 920;
      const rainLowGain = ctx.createGain();
      rainLowGain.gain.value = 0.0;
      rainLowSrc.connect(rainLowFilter).connect(rainLowGain).connect(master);
      rainLowSrc.start(0, Math.random() * 2.5);
      this.loopingSources.push(rainLowSrc);
      this.rainLowGain = rainLowGain;

      const rainHighSrc = ctx.createBufferSource();
      rainHighSrc.buffer = this.whiteBuf;
      rainHighSrc.loop = true;
      const rainHighFilter = ctx.createBiquadFilter();
      rainHighFilter.type = 'bandpass';
      rainHighFilter.frequency.value = 3400;
      rainHighFilter.Q.value = 0.55;
      const rainHighGain = ctx.createGain();
      rainHighGain.gain.value = 0.0;
      rainHighSrc.connect(rainHighFilter).connect(rainHighGain).connect(master);
      rainHighSrc.start(0, Math.random() * 1.5);
      this.loopingSources.push(rainHighSrc);
      this.rainHighGain = rainHighGain;

      // 2E. Serene deep underwater hydrophone ambient rumble (bypasses above-water muffling!)
      const underSrc = ctx.createBufferSource();
      underSrc.buffer = this.pinkBuf;
      underSrc.loop = true;
      const underLp = ctx.createBiquadFilter();
      underLp.type = 'lowpass';
      underLp.frequency.value = 240;
      underLp.Q.value = 0.9;
      const underGain = ctx.createGain();
      underGain.gain.value = 0.0;
      underSrc.connect(underLp).connect(underGain).connect(comp);
      underSrc.start(0, Math.random() * 2.2);
      this.loopingSources.push(underSrc);
      this.underwaterBedGain = underGain;

      // 3. Authentic quiet 4-stroke outboard motor + cylinder chug + submerged exhaust burble
      const motorOscA = ctx.createOscillator();
      motorOscA.type = 'triangle';
      motorOscA.frequency.value = 42;
      const motorOscB = ctx.createOscillator();
      motorOscB.type = 'sawtooth';
      motorOscB.frequency.value = 83.8;

      const motorFilter = ctx.createBiquadFilter();
      motorFilter.type = 'lowpass';
      motorFilter.frequency.value = 135;
      motorFilter.Q.value = 1.4;

      const motorGain = ctx.createGain();
      motorGain.gain.value = 0.0;

      // Subtle cylinder firing pulse modulation
      const motorChugOsc = ctx.createOscillator();
      motorChugOsc.type = 'sine';
      motorChugOsc.frequency.value = 13.0;
      const motorChugDepth = ctx.createGain();
      motorChugDepth.gain.value = 0.002;
      motorChugOsc.connect(motorChugDepth).connect(motorGain.gain);

      const oscBGain = ctx.createGain();
      oscBGain.gain.value = 0.38;
      motorOscA.connect(motorFilter);
      motorOscB.connect(oscBGain).connect(motorFilter);
      motorFilter.connect(motorGain).connect(master);

      const exhaustSrc = ctx.createBufferSource();
      exhaustSrc.buffer = this.pinkBuf;
      exhaustSrc.loop = true;
      const exhaustFilter = ctx.createBiquadFilter();
      exhaustFilter.type = 'bandpass';
      exhaustFilter.frequency.value = 135;
      exhaustFilter.Q.value = 1.8;
      const exhaustGain = ctx.createGain();
      exhaustGain.gain.value = 0.0;
      exhaustSrc.connect(exhaustFilter).connect(exhaustGain).connect(master);

      motorOscA.start();
      motorOscB.start();
      motorChugOsc.start();
      exhaustSrc.start(0, Math.random() * 2.0);
      this.loopingSources.push(motorOscA, motorOscB, motorChugOsc, exhaustSrc);

      this.motorOscA = motorOscA;
      this.motorOscB = motorOscB;
      this.motorChugOsc = motorChugOsc;
      this.motorChugDepth = motorChugDepth;
      this.motorFilter = motorFilter;
      this.motorGain = motorGain;
      this.exhaustFilter = exhaustFilter;
      this.exhaustGain = exhaustGain;

      // 4A. Humid bayou cicada heat-wave drone
      const cicadaSrc = ctx.createBufferSource();
      cicadaSrc.buffer = this.whiteBuf;
      cicadaSrc.loop = true;
      const cicadaFilter = ctx.createBiquadFilter();
      cicadaFilter.type = 'bandpass';
      cicadaFilter.frequency.value = mix.cicadaFreq;
      cicadaFilter.Q.value = 6.2;
      const cicadaGain = ctx.createGain();
      cicadaGain.gain.value = mix.cicadaGain;

      const cicadaLfo = ctx.createOscillator();
      cicadaLfo.type = 'sine';
      cicadaLfo.frequency.value = 16.5;
      const cicadaModDepth = ctx.createGain();
      cicadaModDepth.gain.value = 0.012;
      cicadaLfo.connect(cicadaModDepth).connect(cicadaGain.gain);

      cicadaSrc.connect(cicadaFilter).connect(cicadaGain).connect(master);
      cicadaSrc.start();
      cicadaLfo.start();
      this.loopingSources.push(cicadaSrc, cicadaLfo);
      this.cicadaFilter = cicadaFilter;
      this.cicadaGain = cicadaGain;
      this.cicadaLfo = cicadaLfo;

      // 4B. Pulsing high marsh/meadow cricket chorus
      const cricketSrc = ctx.createBufferSource();
      cricketSrc.buffer = this.whiteBuf;
      cricketSrc.loop = true;
      const cricketFilter = ctx.createBiquadFilter();
      cricketFilter.type = 'bandpass';
      cricketFilter.frequency.value = mix.cricketFreq;
      cricketFilter.Q.value = 10.5;
      const cricketGateGain = ctx.createGain();
      cricketGateGain.gain.value = 0.5;
      const cricketGain = ctx.createGain();
      cricketGain.gain.value = mix.cricketGain;

      const cricketLfo = ctx.createOscillator();
      cricketLfo.type = 'sine';
      cricketLfo.frequency.value = mix.cricketRate;
      const cricketLfoDepth = ctx.createGain();
      cricketLfoDepth.gain.value = 0.45;
      cricketLfo.connect(cricketLfoDepth).connect(cricketGateGain.gain);

      cricketSrc.connect(cricketFilter).connect(cricketGateGain).connect(cricketGain).connect(master);
      cricketSrc.start(0, Math.random() * 1.4);
      cricketLfo.start();
      this.loopingSources.push(cricketSrc, cricketLfo);
      this.cricketFilter = cricketFilter;
      this.cricketGain = cricketGain;
      this.cricketGateGain = cricketGateGain;
      this.cricketLfo = cricketLfo;

      // 5. First-person movement beds: jacket/gear fabric rustle, wading wash & swimming drag.
      // Kept deliberately quiet and driven per-frame by player speed/mode so movement feels grounded.
      const gearSrc = ctx.createBufferSource();
      gearSrc.buffer = this.whiteBuf;
      gearSrc.loop = true;
      const gearFilter = ctx.createBiquadFilter();
      gearFilter.type = 'bandpass';
      gearFilter.frequency.value = 1750;
      gearFilter.Q.value = 0.62;
      const gearGain = ctx.createGain();
      gearGain.gain.value = 0;
      gearSrc.connect(gearFilter).connect(gearGain).connect(master);
      gearSrc.start(0, Math.random() * 1.3);
      this.loopingSources.push(gearSrc);
      this.gearRustleFilter = gearFilter;
      this.gearRustleGain = gearGain;

      const gearLowSrc = ctx.createBufferSource();
      gearLowSrc.buffer = this.pinkBuf;
      gearLowSrc.loop = true;
      const gearLowFilter = ctx.createBiquadFilter();
      gearLowFilter.type = 'bandpass';
      gearLowFilter.frequency.value = 420;
      gearLowFilter.Q.value = 0.85;
      const gearLowGain = ctx.createGain();
      gearLowGain.gain.value = 0;
      gearLowSrc.connect(gearLowFilter).connect(gearLowGain).connect(master);
      gearLowSrc.start(0, Math.random() * 2.1);
      this.loopingSources.push(gearLowSrc);
      this.gearLowGain = gearLowGain;

      const wadeSrc = ctx.createBufferSource();
      wadeSrc.buffer = this.pinkBuf;
      wadeSrc.loop = true;
      const wadeFilter = ctx.createBiquadFilter();
      wadeFilter.type = 'bandpass';
      wadeFilter.frequency.value = 840;
      wadeFilter.Q.value = 0.68;
      const wadeGain = ctx.createGain();
      wadeGain.gain.value = 0;
      wadeSrc.connect(wadeFilter).connect(wadeGain).connect(master);
      wadeSrc.start(0, Math.random() * 2.6);
      this.loopingSources.push(wadeSrc);
      this.wadeFlowFilter = wadeFilter;
      this.wadeFlowGain = wadeGain;

      const swimSrc = ctx.createBufferSource();
      swimSrc.buffer = this.pinkBuf;
      swimSrc.loop = true;
      const swimFilter = ctx.createBiquadFilter();
      swimFilter.type = 'bandpass';
      swimFilter.frequency.value = 460;
      swimFilter.Q.value = 0.6;
      const swimGain = ctx.createGain();
      swimGain.gain.value = 0;
      swimSrc.connect(swimFilter).connect(swimGain).connect(master);
      swimSrc.start(0, Math.random() * 3.2);
      this.loopingSources.push(swimSrc);
      this.swimFlowFilter = swimFilter;
      this.swimFlowGain = swimGain;

      this.unlocked = true;
    } catch {
      // Gracefully skip audio if blocked by browser policy or device restrictions
    }
  }

  setLocation(id: LocationId, profile: AudioProfile): void {
    this.locationId = id;
    this.profile = profile;
    if (!this.ctx || !this.unlocked) return;

    const now = this.ctx.currentTime;
    const mix = this.getBiomeMix(id);

    this.windLowFilter?.frequency.setTargetAtTime(mix.windLowFreq, now, 0.9);
    this.windLowGain?.gain.setTargetAtTime(mix.windLowGain, now, 0.9);
    this.windHighFilter?.frequency.setTargetAtTime(mix.windHighFreq, now, 0.9);
    this.windHighFilter?.Q.setTargetAtTime(mix.windHighQ, now, 0.9);
    this.windHighGain?.gain.setTargetAtTime(mix.windHighGain, now, 0.9);

    this.cicadaFilter?.frequency.setTargetAtTime(mix.cicadaFreq, now, 0.9);
    this.cicadaGain?.gain.setTargetAtTime(mix.cicadaGain, now, 0.9);
    this.cricketFilter?.frequency.setTargetAtTime(mix.cricketFreq, now, 0.9);
    this.cricketLfo?.frequency.setTargetAtTime(mix.cricketRate, now, 0.5);
    this.cricketGain?.gain.setTargetAtTime(mix.cricketGain, now, 0.9);
    this.echoGain?.gain.setTargetAtTime(mix.echoWet, now, 0.7);

    // Trigger authentic wildlife shortly after entering a new biome
    this.primaryCallTimer = 1.6 + Math.random() * 2.4;
    this.secondaryCallTimer = 1.0 + Math.random() * 2.0;
    this.microEventTimer = 0.8 + Math.random() * 1.4;
  }

  setProfile(profile: AudioProfile): void {
    this.setLocation(this.locationId, profile);
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.78, this.ctx.currentTime, 0.08);
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  // ──────────────────────────────────────────────────────────────────────────
  // Spatial Wildlife & Environmental One-Shot Synthesizers
  // ──────────────────────────────────────────────────────────────────────────

  /** Common Loon haunting echoing wail (fundamental + soft octave harmonic + subtle vibrato) */
  private playLoonWail(extraFar = false): void {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const pan = (Math.random() - 0.5) * 1.5;
    const dist = extraFar ? 0.72 + Math.random() * 0.24 : 0.42 + Math.random() * 0.42;
    const pitchScale = 0.94 + Math.random() * 0.14;
    const amp = (extraFar ? 0.022 : 0.036) * (1 - dist * 0.35);

    const mix = this.ctx.createGain();
    mix.gain.setValueAtTime(0.0001, now);
    mix.gain.exponentialRampToValueAtTime(amp, now + 0.28);
    mix.gain.setValueAtTime(amp * 0.92, now + 1.05);
    mix.gain.exponentialRampToValueAtTime(0.0001, now + 2.35);

    const f1 = this.ctx.createOscillator();
    f1.type = 'sine';
    f1.frequency.setValueAtTime(610 * pitchScale, now);
    f1.frequency.linearRampToValueAtTime(860 * pitchScale, now + 0.48);
    f1.frequency.linearRampToValueAtTime(845 * pitchScale, now + 1.05);
    f1.frequency.exponentialRampToValueAtTime(530 * pitchScale, now + 2.25);

    const f2 = this.ctx.createOscillator();
    f2.type = 'sine';
    const f2Gain = this.ctx.createGain();
    f2Gain.gain.value = 0.2;
    f2.frequency.setValueAtTime(1220 * pitchScale, now);
    f2.frequency.linearRampToValueAtTime(1720 * pitchScale, now + 0.48);
    f2.frequency.exponentialRampToValueAtTime(1060 * pitchScale, now + 2.25);

    // Subtle organic throat vibrato
    const vib = this.ctx.createOscillator();
    vib.type = 'sine';
    vib.frequency.value = 5.4;
    const vibDepth = this.ctx.createGain();
    vibDepth.gain.value = 7.0;
    vib.connect(vibDepth);
    vibDepth.connect(f1.frequency);
    vibDepth.connect(f2.frequency);

    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1850;

    f1.connect(lp);
    f2.connect(f2Gain).connect(lp);
    lp.connect(mix);

    this.connectSpatial(mix, pan, dist, 0.65);

    f1.start(now);
    f2.start(now);
    vib.start(now);
    f1.stop(now + 2.4);
    f2.stop(now + 2.4);
    vib.stop(now + 2.4);
  }

  /** Classic wavering Common Loon tremolo laugh across the lake */
  private playLoonTremolo(): void {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const pan = (Math.random() - 0.5) * 1.6;
    const dist = 0.52 + Math.random() * 0.38;
    const pulses = 6 + Math.floor(Math.random() * 3);
    const out = this.ctx.createGain();
    out.gain.value = 0.03 * (1 - dist * 0.32);

    this.connectSpatial(out, pan, dist, 0.62);

    for (let i = 0; i < pulses; i++) {
      const t = now + i * 0.145;
      const base = 760 + (i % 2 === 0 ? 115 : -25) - i * 18;
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(base * 0.9, t);
      osc.frequency.linearRampToValueAtTime(base * 1.18, t + 0.045);
      osc.frequency.exponentialRampToValueAtTime(base * 0.78, t + 0.125);

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(1.0 - i * 0.06, t + 0.025);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.13);

      const lp = this.ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 1700;

      osc.connect(lp).connect(g).connect(out);
      osc.start(t);
      osc.stop(t + 0.14);
    }
  }

  /** Crisp alpine mountain chickadee "fee-bee" whistle */
  private playChickadee(): void {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const pan = (Math.random() - 0.5) * 1.6;
    const dist = 0.25 + Math.random() * 0.45;
    const out = this.ctx.createGain();
    out.gain.value = 0.022;
    this.connectSpatial(out, pan, dist, 0.28);

    const notes = [
      { t: 0, f0: 3680, f1: 3620, d: 0.26 },
      { t: 0.34, f0: 3250, f1: 3170, d: 0.32 },
    ];
    for (const n of notes) {
      const start = now + n.t;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(n.f0, start);
      osc.frequency.linearRampToValueAtTime(n.f1, start + n.d);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, start);
      g.gain.exponentialRampToValueAtTime(1.0, start + 0.035);
      g.gain.setValueAtTime(0.85, start + n.d * 0.7);
      g.gain.exponentialRampToValueAtTime(0.0001, start + n.d);
      osc.connect(g).connect(out);
      osc.start(start);
      osc.stop(start + n.d + 0.02);
    }
  }

  /** Distant soaring red-tailed hawk cry */
  private playDistantHawk(): void {
    if (!this.ctx || !this.whiteBuf || this.muted) return;
    const now = this.ctx.currentTime;
    const pan = (Math.random() - 0.5) * 1.5;
    const out = this.ctx.createGain();
    out.gain.setValueAtTime(0.0001, now);
    out.gain.exponentialRampToValueAtTime(0.022, now + 0.14);
    out.gain.exponentialRampToValueAtTime(0.0001, now + 1.15);

    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(2850, now);
    osc.frequency.exponentialRampToValueAtTime(1520, now + 1.05);

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(2600, now);
    bp.frequency.exponentialRampToValueAtTime(1550, now + 1.05);
    bp.Q.value = 5.0;

    // Tiny breathy rasp
    const nSrc = this.ctx.createBufferSource();
    nSrc.buffer = this.whiteBuf;
    const nGain = this.ctx.createGain();
    nGain.gain.value = 0.25;

    osc.connect(bp);
    nSrc.connect(nGain).connect(bp);
    bp.connect(out);
    this.connectSpatial(out, pan, 0.72, 0.58);

    osc.start(now);
    nSrc.start(now, Math.random() * 1.5, 1.2);
    osc.stop(now + 1.18);
  }

  /** Ethereal misty-cove Hermit Thrush flute phrase */
  private playHermitThrush(): void {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const pan = (Math.random() - 0.5) * 1.6;
    const dist = 0.35 + Math.random() * 0.45;
    const root = 1480 + Math.random() * 480;
    const out = this.ctx.createGain();
    out.gain.value = 0.024;
    this.connectSpatial(out, pan, dist, 0.65);

    // Sustained clear introductory tone
    const intro = this.ctx.createOscillator();
    intro.type = 'sine';
    intro.frequency.setValueAtTime(root, now);
    const introG = this.ctx.createGain();
    introG.gain.setValueAtTime(0.0001, now);
    introG.gain.exponentialRampToValueAtTime(0.85, now + 0.04);
    introG.gain.exponentialRampToValueAtTime(0.0001, now + 0.38);
    intro.connect(introG).connect(out);
    intro.start(now);
    intro.stop(now + 0.4);

    // Sparkling cascading flute notes
    const intervals = [1.42, 1.25, 1.56, 1.18, 1.35];
    for (let i = 0; i < 4; i++) {
      const t = now + 0.34 + i * 0.115;
      const f = root * intervals[(i + Math.floor(Math.random() * 2)) % intervals.length];
      const o = this.ctx.createOscillator();
      o.type = 'sine';
      o.frequency.setValueAtTime(f * 1.04, t);
      o.frequency.exponentialRampToValueAtTime(f * 0.94, t + 0.105);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.9 - i * 0.12, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.11);
      o.connect(g).connect(out);
      o.start(t);
      o.stop(t + 0.12);
    }
  }

  /** Delicate condensation water droplet plipping onto glassy cove water */
  private playWaterDrip(): void {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const pan = (Math.random() - 0.5) * 1.7;
    const base = 520 + Math.random() * 480;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(base, now);
    osc.frequency.exponentialRampToValueAtTime(base * 2.45, now + 0.075);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(0.032 * (0.65 + Math.random() * 0.55), now + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.088);

    osc.connect(g);
    this.connectSpatial(g, pan, 0.15 + Math.random() * 0.45, 0.25);
    osc.start(now);
    osc.stop(now + 0.095);
  }

  /** Distant dry woodpecker knock series echoing in misty pine cove */
  private playWoodpeckerKnock(): void {
    if (!this.ctx || !this.whiteBuf || this.muted) return;
    const now = this.ctx.currentTime;
    const pan = (Math.random() - 0.5) * 1.6;
    const dist = 0.5 + Math.random() * 0.35;
    const hits = 4 + Math.floor(Math.random() * 3);
    const out = this.ctx.createGain();
    out.gain.value = 0.055;
    this.connectSpatial(out, pan, dist, 0.42);

    for (let i = 0; i < hits; i++) {
      const t = now + i * (0.068 + Math.random() * 0.012);
      const src = this.ctx.createBufferSource();
      src.buffer = this.whiteBuf;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 880 + Math.random() * 240;
      bp.Q.value = 6.5;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.95, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.028);
      src.connect(bp).connect(g).connect(out);
      src.start(t, Math.random() * 1.5, 0.032);
    }
  }

  /** Rich resonant formant-filtered American Bullfrog "jug-o-rum" */
  private playBullfrog(): void {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const pan = (Math.random() - 0.5) * 1.65;
    const dist = 0.28 + Math.random() * 0.52 - this.smoothedNearShore * 0.18;
    const croaks = 2 + (Math.random() > 0.55 ? 1 : 0);
    const pitch = 0.92 + Math.random() * 0.16;

    const out = this.ctx.createGain();
    out.gain.value = 0.085 * (0.85 + this.smoothedNearShore * 0.35);
    this.connectSpatial(out, pan, Math.max(0.12, dist), 0.28);

    for (let k = 0; k < croaks; k++) {
      const t = now + k * (0.56 + Math.random() * 0.08);
      const dur = 0.38 + Math.random() * 0.08;

      const osc1 = this.ctx.createOscillator();
      osc1.type = 'sawtooth';
      osc1.frequency.setValueAtTime((68 - k * 3) * pitch, t);
      osc1.frequency.linearRampToValueAtTime((56 - k * 3) * pitch, t + dur);

      const osc2 = this.ctx.createOscillator();
      osc2.type = 'triangle';
      osc2.frequency.setValueAtTime((136 - k * 5) * pitch, t);
      osc2.frequency.linearRampToValueAtTime((112 - k * 5) * pitch, t + dur);

      // Resonant wooden vocal sac formant filter
      const formant1 = this.ctx.createBiquadFilter();
      formant1.type = 'bandpass';
      formant1.frequency.value = 165 * pitch;
      formant1.Q.value = 4.2;

      const formant2 = this.ctx.createBiquadFilter();
      formant2.type = 'bandpass';
      formant2.frequency.value = 340 * pitch;
      formant2.Q.value = 3.0;

      // Subtle guttural throat flutter
      const flutter = this.ctx.createOscillator();
      flutter.type = 'sine';
      flutter.frequency.value = 28;
      const flutterDepth = this.ctx.createGain();
      flutterDepth.gain.value = 0.28;

      const env = this.ctx.createGain();
      env.gain.setValueAtTime(0.0001, t);
      env.gain.exponentialRampToValueAtTime(0.95, t + 0.075);
      env.gain.setValueAtTime(0.75, t + dur * 0.58);
      env.gain.exponentialRampToValueAtTime(0.0001, t + dur);

      const sum = this.ctx.createGain();
      sum.gain.value = 1.0;

      osc1.connect(formant1).connect(sum);
      osc1.connect(formant2).connect(sum);
      osc2.connect(formant1);
      flutter.connect(flutterDepth).connect(env.gain);
      sum.connect(env).connect(out);

      osc1.start(t);
      osc2.start(t);
      flutter.start(t);
      osc1.stop(t + dur + 0.03);
      osc2.stop(t + dur + 0.03);
      flutter.stop(t + dur + 0.03);
    }
  }

  /** Nasal Green Treefrog "quank-quank-quank" evening chorus */
  private playTreefrog(): void {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const pan = (Math.random() - 0.5) * 1.75;
    const dist = 0.22 + Math.random() * 0.55;
    const count = 2 + Math.floor(Math.random() * 3);
    const out = this.ctx.createGain();
    out.gain.value = 0.026 * (0.85 + this.smoothedNearShore * 0.35);
    this.connectSpatial(out, pan, dist, 0.22);

    for (let i = 0; i < count; i++) {
      const t = now + i * 0.42;
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(890 + Math.random() * 80, t);
      osc.frequency.linearRampToValueAtTime(1040 + Math.random() * 70, t + 0.09);

      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1280;
      bp.Q.value = 4.6;

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(1.0, t + 0.018);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);

      osc.connect(bp).connect(g).connect(out);
      osc.start(t);
      osc.stop(t + 0.16);
    }
  }

  /** Distant cypress-bayou Barred Owl ("who cooks for you, who cooks for you-all?") */
  private playBarredOwl(): void {
    if (!this.ctx || !this.pinkBuf || this.muted) return;
    const now = this.ctx.currentTime;
    const pan = (Math.random() - 0.5) * 1.6;
    const dist = 0.58 + Math.random() * 0.32;
    const out = this.ctx.createGain();
    out.gain.value = 0.045;
    this.connectSpatial(out, pan, dist, 0.58);

    // Cadence: time, duration, baseFreq, drop
    const hoots = [
      { t: 0.0, d: 0.24, f0: 425, f1: 395 },
      { t: 0.34, d: 0.22, f0: 440, f1: 405 },
      { t: 0.66, d: 0.19, f0: 430, f1: 390 },
      { t: 0.94, d: 0.34, f0: 415, f1: 345 },
      { t: 1.62, d: 0.24, f0: 425, f1: 395 },
      { t: 1.96, d: 0.22, f0: 445, f1: 410 },
      { t: 2.28, d: 0.19, f0: 435, f1: 395 },
      { t: 2.56, d: 0.54, f0: 415, f1: 285 },
    ];

    for (const h of hoots) {
      const start = now + h.t;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(h.f0, start);
      osc.frequency.exponentialRampToValueAtTime(h.f1, start + h.d);

      // Subtle owl breathiness
      const n = this.ctx.createBufferSource();
      n.buffer = this.pinkBuf;
      const nBp = this.ctx.createBiquadFilter();
      nBp.type = 'bandpass';
      nBp.frequency.value = h.f0;
      nBp.Q.value = 4.0;
      const nG = this.ctx.createGain();
      nG.gain.value = 0.25;

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, start);
      g.gain.exponentialRampToValueAtTime(0.92, start + 0.045);
      g.gain.exponentialRampToValueAtTime(0.0001, start + h.d);

      osc.connect(g);
      n.connect(nBp).connect(nG).connect(g);
      g.connect(out);

      osc.start(start);
      n.start(start, Math.random() * 2.5, h.d + 0.02);
      osc.stop(start + h.d + 0.03);
    }
  }

  /** Rhythmic 3-pulse sawgrass katydid burst */
  private playKatydidBurst(): void {
    if (!this.ctx || !this.whiteBuf || this.muted) return;
    const now = this.ctx.currentTime;
    const pan = (Math.random() - 0.5) * 1.75;
    const dist = 0.2 + Math.random() * 0.55;
    const out = this.ctx.createGain();
    out.gain.value = 0.028 * (0.75 + this.smoothedNearShore * 0.5);
    this.connectSpatial(out, pan, dist, 0.14);

    for (let i = 0; i < 3; i++) {
      const t = now + i * 0.12;
      const src = this.ctx.createBufferSource();
      src.buffer = this.whiteBuf;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 4450 + i * 160;
      bp.Q.value = 7.0;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.9, t + 0.014);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.088);
      src.connect(bp).connect(g).connect(out);
      src.start(t, Math.random() * 1.5, 0.095);
    }
  }

  /** Unmistakable Red-winged Blackbird "conk-la-ree!" marsh call */
  private playRedWingBlackbird(): void {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const pan = (Math.random() - 0.5) * 1.65;
    const dist = 0.28 + Math.random() * 0.48;
    const out = this.ctx.createGain();
    out.gain.value = 0.028;
    this.connectSpatial(out, pan, dist, 0.34);

    // Two low introductory "conk-la" notes
    const pre = [
      { t: 0, f0: 980, f1: 790, d: 0.12 },
      { t: 0.15, f0: 1210, f1: 1090, d: 0.11 },
    ];
    for (const p of pre) {
      const s = now + p.t;
      const o = this.ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(p.f0, s);
      o.frequency.linearRampToValueAtTime(p.f1, s + p.d);
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = p.f0 * 1.15;
      bp.Q.value = 3.2;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, s);
      g.gain.exponentialRampToValueAtTime(0.65, s + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, s + p.d);
      o.connect(bp).connect(g).connect(out);
      o.start(s);
      o.stop(s + p.d + 0.02);
    }

    // Soaring ringing "-reeee!" trill
    const trillStart = now + 0.29;
    const trillOsc = this.ctx.createOscillator();
    trillOsc.type = 'sawtooth';
    trillOsc.frequency.setValueAtTime(1920, trillStart);
    trillOsc.frequency.exponentialRampToValueAtTime(2680, trillStart + 0.56);

    const trillAm = this.ctx.createOscillator();
    trillAm.type = 'sine';
    trillAm.frequency.value = 38;
    const trillAmDepth = this.ctx.createGain();
    trillAmDepth.gain.value = 0.42;

    const trillBp = this.ctx.createBiquadFilter();
    trillBp.type = 'bandpass';
    trillBp.frequency.setValueAtTime(2050, trillStart);
    trillBp.frequency.exponentialRampToValueAtTime(2720, trillStart + 0.56);
    trillBp.Q.value = 4.0;

    const trillG = this.ctx.createGain();
    trillG.gain.setValueAtTime(0.0001, trillStart);
    trillG.gain.exponentialRampToValueAtTime(0.95, trillStart + 0.08);
    trillG.gain.exponentialRampToValueAtTime(0.0001, trillStart + 0.64);

    trillAm.connect(trillAmDepth).connect(trillG.gain);
    trillOsc.connect(trillBp).connect(trillG).connect(out);

    trillOsc.start(trillStart);
    trillAm.start(trillStart);
    trillOsc.stop(trillStart + 0.66);
    trillAm.stop(trillStart + 0.66);
  }

  /** Bright stereo Spring Peeper whistle in reed marshes */
  private playSpringPeeper(): void {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const pan = (Math.random() - 0.5) * 1.75;
    const dist = 0.25 + Math.random() * 0.5;
    const base = 2900 + Math.random() * 480;

    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(base, now);
    osc.frequency.exponentialRampToValueAtTime(base * 1.14, now + 0.14);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(0.016 * (0.75 + this.smoothedNearShore * 0.45), now + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);

    osc.connect(g);
    this.connectSpatial(g, pan, dist, 0.25);
    osc.start(now);
    osc.stop(now + 0.18);
  }

  /** Subtle distant dabbling duck quack series */
  private playMarshDuck(): void {
    if (!this.ctx || this.muted) return;
    const now = this.ctx.currentTime;
    const pan = (Math.random() - 0.5) * 1.65;
    const count = 3 + Math.floor(Math.random() * 3);
    const out = this.ctx.createGain();
    out.gain.value = 0.032;
    this.connectSpatial(out, pan, 0.55 + Math.random() * 0.3, 0.3);

    for (let i = 0; i < count; i++) {
      const t = now + i * 0.21;
      const o = this.ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(240 - i * 10, t);
      o.frequency.linearRampToValueAtTime(195 - i * 8, t + 0.14);

      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1180, t);
      bp.frequency.exponentialRampToValueAtTime(640, t + 0.14);
      bp.Q.value = 3.2;

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.9 - i * 0.12, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);

      o.connect(bp).connect(g).connect(out);
      o.start(t);
      o.stop(t + 0.18);
    }
  }

  setWeatherFactors(rainFactor: number, fogFactor: number): void {
    this.rainFactor = Math.max(0, Math.min(1, rainFactor));
    this.fogFactor = Math.max(0, Math.min(1, fogFactor));
  }

  setExternalFishSync(enabled: boolean): void {
    this.externalFishSync = enabled;
  }

  /** Spatialized fish rise / splash plop tied directly to 3D rippling fish events */
  playFishRiseAt(pan: number, distanceNorm: number): void {
    this.playSurfacePlop(pan, distanceNorm);
  }

  /** Startled duck quack + splash when bumped by player or boat */
  playDuckStartle(pan: number, distanceNorm: number): void {
    if (!this.ctx || !this.whiteBuf || this.muted) return;
    const now = this.ctx.currentTime;
    const out = this.ctx.createGain();
    out.gain.value = 0.068;
    this.connectSpatial(out, pan, distanceNorm, 0.25);

    for (let i = 0; i < 2; i++) {
      const t = now + i * 0.145;
      const o = this.ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(280 - i * 32, t);
      o.frequency.linearRampToValueAtTime(215 - i * 18, t + 0.11);

      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1320, t);
      bp.frequency.exponentialRampToValueAtTime(680, t + 0.12);
      bp.Q.value = 3.5;

      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.95 - i * 0.18, t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.13);

      o.connect(bp).connect(g).connect(out);
      o.start(t);
      o.stop(t + 0.15);
    }

    const sp = this.ctx.createBufferSource();
    sp.buffer = this.whiteBuf;
    const spBp = this.ctx.createBiquadFilter();
    spBp.type = 'bandpass';
    spBp.frequency.value = 980;
    spBp.Q.value = 1.1;
    const spG = this.ctx.createGain();
    spG.gain.setValueAtTime(0.0001, now);
    spG.gain.exponentialRampToValueAtTime(0.45, now + 0.02);
    spG.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
    sp.connect(spBp).connect(spG).connect(out);
    sp.start(now, Math.random() * 1.5, 0.26);
  }

  /** Subtle hollow mahogany thud when boat bumps a rock, log, or trunk */
  playHullBump(intensity: number): void {
    if (!this.ctx || !this.pinkBuf || this.muted) return;
    const now = this.ctx.currentTime;
    const k = Math.max(0.2, Math.min(1, intensity));
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(118 + k * 24, now);
    osc.frequency.exponentialRampToValueAtTime(52, now + 0.16);
    const og = this.ctx.createGain();
    og.gain.setValueAtTime(0.0001, now);
    og.gain.exponentialRampToValueAtTime(0.095 * k, now + 0.012);
    og.gain.exponentialRampToValueAtTime(0.0001, now + 0.19);
    osc.connect(og).connect(this.masterGain!);
    osc.start(now);
    osc.stop(now + 0.21);
  }

  /** Creates a compact panned output bus for a first-person movement one-shot. */
  private createStepOutput(pan: number): GainNode | null {
    if (!this.ctx || !this.masterGain) return null;
    const out = this.ctx.createGain();
    if (typeof this.ctx.createStereoPanner === 'function') {
      const panner = this.ctx.createStereoPanner();
      panner.pan.value = Math.max(-0.6, Math.min(0.6, pan));
      out.connect(panner).connect(this.masterGain);
    } else {
      out.connect(this.masterGain);
    }
    return out;
  }

  /** Short filtered-noise transient used to sculpt layered surface footsteps. */
  private stepNoise(
    out: GainNode,
    buffer: AudioBuffer,
    start: number,
    type: BiquadFilterType,
    freqA: number,
    freqB: number,
    q: number,
    attack: number,
    decay: number,
    amp: number
  ): void {
    if (!this.ctx) return;
    const t = Math.max(this.ctx.currentTime, start);
    const body = attack + decay;
    const dur = body + 0.035;
    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = type;
    filter.frequency.setValueAtTime(Math.max(20, freqA), t);
    if (Math.abs(freqA - freqB) > 1) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(20, freqB), t + body);
    }
    filter.Q.value = q;
    const gain = this.ctx.createGain();
    const peak = Math.max(0.0002, amp);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(peak, t + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + body);
    src.connect(filter).connect(gain).connect(out);
    const maxOffset = Math.max(0.05, buffer.duration - dur - 0.05);
    src.start(t, Math.random() * maxOffset, dur);
  }

  /** Short pitch-dropping body thud / hollow knock / tonal element for footsteps. */
  private stepTone(
    out: GainNode,
    type: OscillatorType,
    start: number,
    freqA: number,
    freqB: number,
    attack: number,
    decay: number,
    amp: number
  ): void {
    if (!this.ctx) return;
    const t = Math.max(this.ctx.currentTime, start);
    const body = attack + decay;
    const osc = this.ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, freqA), t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqB), t + body);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, amp), t + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + body);
    osc.connect(gain).connect(out);
    osc.start(t);
    osc.stop(t + body + 0.025);
  }

  /**
   * Layered, surface-aware first-person footstep synthesizer.
   * Every surface combines a body-weight thud with its own transient texture:
   * gravel grit scatter, dry leaf/grass brush, granite heel tap, snow compaction & squeak,
   * wet mud squelch, shallow-water slosh with droplets, or hollow timber knock.
   */
  playFootstep(
    surface: FootstepSurface,
    intensity = 0.7,
    sprinting = false,
    side = 0
  ): void {
    if (!this.ctx || !this.pinkBuf || !this.whiteBuf || this.muted) return;
    const out = this.createStepOutput(side * 0.11 + (Math.random() - 0.5) * 0.035);
    if (!out) return;
    const now = this.ctx.currentTime;
    const k = Math.max(0.2, Math.min(1.3, intensity)) * (sprinting ? 1.12 : 1.0);
    const ps = 0.93 + Math.random() * 0.15;
    const w = this.whiteBuf;
    const p = this.pinkBuf;
    const noise = (
      buf: AudioBuffer,
      type: BiquadFilterType,
      freqA: number,
      freqB: number,
      q: number,
      attack: number,
      decay: number,
      amp: number,
      delay = 0
    ) => this.stepNoise(out, buf, now + delay, type, freqA, freqB, q, attack, decay, amp);
    const tone = (
      type: OscillatorType,
      freqA: number,
      freqB: number,
      attack: number,
      decay: number,
      amp: number,
      delay = 0
    ) => this.stepTone(out, type, now + delay, freqA, freqB, attack, decay, amp);

    switch (surface) {
      case 'gravel': {
        tone('triangle', 118 * ps, 52 * ps, 0.006, 0.095, 0.042 * k);
        noise(w, 'bandpass', 1900 * ps, 1250 * ps, 0.95, 0.004, 0.075, 0.075 * k);
        noise(p, 'lowpass', 420, 320, 0.5, 0.01, 0.08, 0.035 * k);
        // Individual pebbles shifting and settling beneath the sole
        const grains = sprinting ? 6 : 4;
        for (let i = 0; i < grains; i++) {
          const delay = 0.012 + Math.random() * 0.075;
          const f = 1750 + Math.random() * 3600;
          noise(w, 'bandpass', f, f * 0.74, 2.8, 0.003, 0.016 + Math.random() * 0.022, 0.03 * k * (1 - i / (grains + 1.5)), delay);
        }
        break;
      }
      case 'soil': {
        tone('triangle', 96 * ps, 45, 0.01, 0.11, 0.038 * k);
        noise(p, 'bandpass', 520 * ps, 300, 0.65, 0.012, 0.12, 0.06 * k);
        noise(w, 'bandpass', 1500, 1100, 1.0, 0.004, 0.03, 0.018 * k);
        noise(w, 'highpass', 2400, 2400, 0.5, 0.015, 0.055, 0.015 * k);
        break;
      }
      case 'grass': {
        tone('triangle', 90 * ps, 45, 0.012, 0.1, 0.026 * k);
        noise(w, 'bandpass', 2450 * ps, 1500, 0.65, 0.018, 0.13, 0.046 * k);
        noise(p, 'lowpass', 500, 360, 0.5, 0.015, 0.11, 0.032 * k);
        // Dry stalks and leaf litter snapping lightly underfoot
        noise(w, 'bandpass', 3100 + Math.random() * 900, 2400, 3.2, 0.002, 0.018, 0.013 * k, 0.02 + Math.random() * 0.03);
        if (Math.random() < 0.65) {
          noise(w, 'bandpass', 3800 + Math.random() * 1100, 2800, 3.6, 0.002, 0.015, 0.011 * k, 0.04 + Math.random() * 0.05);
        }
        break;
      }
      case 'rock': {
        tone('triangle', 138 * ps, 60, 0.004, 0.075, 0.045 * k);
        noise(w, 'bandpass', 2700 * ps, 2300, 2.1, 0.002, 0.026, 0.055 * k);
        noise(w, 'bandpass', 900, 700, 1.2, 0.003, 0.04, 0.03 * k);
        noise(p, 'lowpass', 350, 260, 0.5, 0.006, 0.065, 0.026 * k);
        noise(w, 'bandpass', 4300 + Math.random() * 800, 3300, 1.4, 0.006, 0.04, 0.012 * k, 0.025);
        break;
      }
      case 'snow': {
        tone('triangle', 84 * ps, 42, 0.015, 0.095, 0.022 * k);
        // Compacting powder crunch + crystalline high crunch + faint cold squeak
        noise(w, 'bandpass', 1750 * ps, 1180, 0.9, 0.022, 0.15, 0.06 * k);
        noise(w, 'bandpass', 3300, 2500, 1.4, 0.012, 0.12, 0.022 * k);
        noise(w, 'bandpass', 2450 + Math.random() * 400, 1850, 4.5, 0.03, 0.09, 0.016 * k);
        for (let i = 0; i < 3; i++) {
          noise(w, 'bandpass', 4100 + Math.random() * 1500, 3000, 2.2, 0.003, 0.02, 0.018 * k, 0.012 + Math.random() * 0.055);
        }
        break;
      }
      case 'mud': {
        tone('triangle', 86 * ps, 40, 0.012, 0.12, 0.036 * k);
        noise(p, 'bandpass', 540 * ps, 185, 2.4, 0.024, 0.2, 0.075 * k);
        noise(w, 'bandpass', 1250, 820, 1.1, 0.008, 0.07, 0.018 * k);
        noise(w, 'highpass', 3400, 3400, 0.5, 0.006, 0.04, 0.008 * k);
        break;
      }
      case 'shallowWater': {
        tone('sine', 102 * ps, 55, 0.008, 0.12, 0.045 * k);
        noise(p, 'bandpass', 780 * ps, 360, 0.7, 0.03, 0.32, 0.085 * k);
        noise(w, 'bandpass', 2550, 1300, 0.8, 0.012, 0.13, 0.032 * k);
        noise(w, 'bandpass', 3900, 2800, 1.8, 0.004, 0.045, 0.018 * k, 0.025);
        noise(w, 'bandpass', 4400 + Math.random() * 700, 3200, 2.0, 0.003, 0.035, 0.012 * k, 0.07 + Math.random() * 0.04);
        break;
      }
      case 'wood': {
        tone('sine', 190 * ps, 120, 0.003, 0.13, 0.06 * k);
        tone('triangle', 430 * ps, 300, 0.002, 0.06, 0.018 * k);
        noise(w, 'bandpass', 1300, 1000, 1.5, 0.002, 0.026, 0.028 * k);
        noise(p, 'bandpass', 280, 210, 1.0, 0.004, 0.1, 0.03 * k);
        break;
      }
    }
  }

  /** Soft granite grip scrape and fingertip/boot tap while climbing a steep rock face. */
  playClimbGrip(intensity = 0.6): void {
    if (!this.ctx || !this.pinkBuf || !this.whiteBuf || this.muted) return;
    const out = this.createStepOutput((Math.random() - 0.5) * 0.16);
    if (!out) return;
    const now = this.ctx.currentTime;
    const k = Math.max(0.2, Math.min(1.1, intensity));
    const ps = 0.9 + Math.random() * 0.22;
    this.stepNoise(out, this.whiteBuf, now, 'bandpass', 1350 * ps, 880 * ps, 1.4, 0.045, 0.105, 0.024 * k);
    this.stepNoise(out, this.whiteBuf, now + 0.005, 'bandpass', 3000 * ps, 2400, 2.0, 0.003, 0.028, 0.024 * k);
    this.stepNoise(out, this.pinkBuf, now, 'lowpass', 320, 240, 0.6, 0.01, 0.08, 0.02 * k);
    this.stepTone(out, 'triangle', now, 96 * ps, 55, 0.006, 0.06, 0.016 * k);
    if (Math.random() < 0.45) {
      this.stepNoise(out, this.whiteBuf, now + 0.03 + Math.random() * 0.03, 'bandpass', 4300 + Math.random() * 900, 3300, 3.0, 0.002, 0.018, 0.015 * k);
    }
  }

  /** Heavier impact when landing from a jump: deep body weight, sole slap and a small gear rattle. */
  playLanding(surface: FootstepSurface, intensity = 0.9): void {
    if (!this.ctx || !this.pinkBuf || !this.whiteBuf || this.muted) return;
    const k = Math.max(0.35, Math.min(1.3, intensity));
    this.playFootstep(surface, Math.min(1.25, 0.82 + k * 0.32), false, 0);
    const out = this.createStepOutput((Math.random() - 0.5) * 0.05);
    if (!out) return;
    const now = this.ctx.currentTime;
    const ps = 0.93 + Math.random() * 0.12;
    // Extra weight compressing through knees into the ground
    this.stepTone(out, 'triangle', now, 104 * ps, 43, 0.006, 0.15, 0.05 * k);
    this.stepNoise(out, this.pinkBuf, now, 'lowpass', 270, 210, 0.55, 0.01, 0.135, 0.04 * k);
    // Clothing and carried gear settling a beat after impact
    this.stepNoise(out, this.whiteBuf, now + 0.018, 'bandpass', 1750, 1250, 0.8, 0.012, 0.085, 0.024 * k);
    this.stepNoise(out, this.whiteBuf, now + 0.032, 'bandpass', 3150, 2400, 1.2, 0.005, 0.045, 0.014 * k);
    if (Math.random() < 0.5) {
      this.stepTone(out, 'sine', now + 0.028, 3400 + Math.random() * 700, 2950, 0.002, 0.05, 0.005 * k);
    }
  }

  /** Push-off effort for a jump: fabric snap, boot scuff and extra wash when leaping from shallows. */
  playJump(wading = false): void {
    if (!this.ctx || !this.pinkBuf || !this.whiteBuf || this.muted) return;
    const out = this.createStepOutput((Math.random() - 0.5) * 0.05);
    if (!out) return;
    const now = this.ctx.currentTime;
    this.stepNoise(out, this.whiteBuf, now, 'bandpass', 2050, 1250, 0.65, 0.03, 0.14, 0.032);
    this.stepNoise(out, this.pinkBuf, now, 'bandpass', 520, 340, 0.8, 0.02, 0.12, 0.022);
    this.stepNoise(out, this.whiteBuf, now + 0.008, 'highpass', 3200, 3200, 0.5, 0.005, 0.04, 0.014);
    if (wading) {
      this.stepNoise(out, this.pinkBuf, now + 0.015, 'bandpass', 820, 420, 0.8, 0.025, 0.22, 0.06);
      this.stepNoise(out, this.whiteBuf, now + 0.035, 'bandpass', 2800, 1900, 0.8, 0.006, 0.055, 0.016);
    }
  }

  /** Quiet outdoor breathing while sprinting, climbing or recovering stamina. */
  private playExertedBreath(intensity = 0.6): void {
    if (!this.ctx || !this.whiteBuf || this.muted) return;
    const out = this.createStepOutput(0);
    if (!out) return;
    const now = this.ctx.currentTime;
    const k = Math.max(0.2, Math.min(1.2, intensity));
    this.stepNoise(out, this.whiteBuf, now, 'bandpass', 1450, 1950, 1.25, 0.09, 0.18, 0.017 * k);
    this.stepNoise(out, this.whiteBuf, now + 0.275, 'bandpass', 1120, 680, 0.9, 0.07, 0.27, 0.023 * k);
  }

  /** Updates the first-person movement state that drives fabric, wading, swimming and breath beds. */
  setMovementState(state: MovementAudioState): void {
    this.movementState = { ...state };
  }

  /** Crisp water plunge / jump splash */
  playSplash(intensity = 1.0): void {
    if (!this.ctx || !this.pinkBuf || !this.whiteBuf || this.muted) return;
    const now = this.ctx.currentTime;
    const k = Math.max(0.25, Math.min(1.6, intensity));

    // Low water displacement thump
    const thump = this.ctx.createOscillator();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(175, now);
    thump.frequency.exponentialRampToValueAtTime(68, now + 0.18);
    const tg = this.ctx.createGain();
    tg.gain.setValueAtTime(0.0001, now);
    tg.gain.exponentialRampToValueAtTime(0.085 * k, now + 0.015);
    tg.gain.exponentialRampToValueAtTime(0.0001, now + 0.21);
    thump.connect(tg).connect(this.masterGain!);
    thump.start(now);
    thump.stop(now + 0.23);

    // Wide foaming spray burst
    const sp = this.ctx.createBufferSource();
    sp.buffer = this.whiteBuf;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1350, now);
    bp.frequency.exponentialRampToValueAtTime(520, now + 0.48);
    bp.Q.value = 0.72;
    const sg = this.ctx.createGain();
    sg.gain.setValueAtTime(0.0001, now);
    sg.gain.exponentialRampToValueAtTime(0.11 * k, now + 0.025);
    sg.gain.exponentialRampToValueAtTime(0.0001, now + 0.56);
    sp.connect(bp).connect(sg).connect(this.masterGain!);
    sp.start(now, Math.random() * 1.4, 0.58);
  }

  /** Soft rhythmic surface paddle or muted underwater breaststroke */
  playSwimStroke(underwater: boolean, intensity = 0.8): void {
    if (!this.ctx || !this.pinkBuf || this.muted) return;
    const now = this.ctx.currentTime;
    const k = Math.max(0.2, Math.min(1, intensity));
    const src = this.ctx.createBufferSource();
    src.buffer = this.pinkBuf;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(underwater ? 240 : 620, now);
    bp.frequency.linearRampToValueAtTime(underwater ? 160 : 380, now + 0.38);
    bp.Q.value = 0.9;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime((underwater ? 0.14 : 0.068) * k, now + 0.08);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.44);
    src.connect(bp).connect(g).connect(underwater ? this.compressor! : this.masterGain!);
    src.start(now, Math.random() * 2.0, 0.46);
  }

  /** Delicate rising underwater air bubble pop */
  playBubble(): void {
    if (!this.ctx || !this.compressor || this.muted) return;
    const now = this.ctx.currentTime;
    const f0 = 260 + Math.random() * 220;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(f0, now);
    osc.frequency.exponentialRampToValueAtTime(f0 * 2.1, now + 0.075);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(0.028, now + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);
    osc.connect(g).connect(this.compressor);
    osc.start(now);
    osc.stop(now + 0.1);
  }

  /** Smoothly adjusts aquatic submersion muffling & boat-engine presence */
  setPlayerAcousticState(submergedFactor: number, inBoat: boolean): void {
    this.submergedFactor = Math.max(0, Math.min(1, submergedFactor));
    this.inBoat = inBoat;
  }

  /** Soft fish rise / turtle surface plop */
  private playSurfacePlop(customPan?: number, customDist?: number): void {
    if (!this.ctx || !this.whiteBuf || this.muted) return;
    const now = this.ctx.currentTime;
    const pan = customPan !== undefined ? Math.max(-1, Math.min(1, customPan)) : (Math.random() - 0.5) * 1.7;
    const dist = customDist !== undefined ? Math.max(0.1, Math.min(1, customDist)) : 0.25 + Math.random() * 0.45;
    const out = this.ctx.createGain();
    out.gain.value = 0.056;
    this.connectSpatial(out, pan, dist, 0.2);

    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(210 + Math.random() * 50, now);
    osc.frequency.exponentialRampToValueAtTime(490 + Math.random() * 90, now + 0.085);
    const og = this.ctx.createGain();
    og.gain.setValueAtTime(0.0001, now);
    og.gain.exponentialRampToValueAtTime(0.9, now + 0.01);
    og.gain.exponentialRampToValueAtTime(0.0001, now + 0.1);
    osc.connect(og).connect(out);
    osc.start(now);
    osc.stop(now + 0.11);

    const sp = this.ctx.createBufferSource();
    sp.buffer = this.whiteBuf;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1150;
    bp.Q.value = 1.4;
    const sg = this.ctx.createGain();
    sg.gain.setValueAtTime(0.0001, now);
    sg.gain.exponentialRampToValueAtTime(0.35, now + 0.02);
    sg.gain.exponentialRampToValueAtTime(0.0001, now + 0.19);
    sp.connect(bp).connect(sg).connect(out);
    sp.start(now, Math.random() * 1.5, 0.21);
  }

  /** Rare subtle wooden hull creak while drifting gently */
  private playHullCreak(): void {
    if (!this.ctx || !this.pinkBuf || this.muted) return;
    const now = this.ctx.currentTime;
    const src = this.ctx.createBufferSource();
    src.buffer = this.pinkBuf;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(340, now);
    bp.frequency.linearRampToValueAtTime(420, now + 0.18);
    bp.frequency.linearRampToValueAtTime(310, now + 0.36);
    bp.Q.value = 14.0;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(0.028, now + 0.06);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.38);
    src.connect(bp).connect(g);
    this.connectSpatial(g, (Math.random() - 0.5) * 0.4, 0.08, 0.0);
    src.start(now, Math.random() * 2.0, 0.42);
  }

  // ──────────────────────────────────────────────────────────────────────────
  // Per-Frame Update
  // ──────────────────────────────────────────────────────────────────────────

  update(
    dt: number,
    elapsedTime: number,
    speed: number,
    throttle: number,
    nearShore = 0
  ): void {
    if (!this.ctx || !this.unlocked || this.muted || this.disposed) return;
    if (this.ctx.state !== 'running') return;

    const now = this.ctx.currentTime;
    const absSpeed = Math.abs(speed);
    const absThrottle = Math.abs(throttle);

    // Smooth shoreline proximity for seamless acoustic transitions near banks/reeds
    const targetShore = Math.max(0, Math.min(1, nearShore));
    this.smoothedNearShore += (targetShore - this.smoothedNearShore) * Math.min(1, dt * 1.4);
    const mix = this.getBiomeMix(this.locationId);

    // Layered organic wind gusts
    const gustSlow = Math.sin(elapsedTime * 0.21) * 0.5 + Math.sin(elapsedTime * 0.47 + 1.1) * 0.3;
    const gustFast = Math.sin(elapsedTime * 0.92 + 0.4) * 0.5 + 0.5;
    this.windLowFilter?.frequency.setTargetAtTime(mix.windLowFreq * (0.86 + gustSlow * 0.24), now, 0.35);
    this.windLowGain?.gain.setTargetAtTime(mix.windLowGain * (0.82 + gustSlow * 0.28), now, 0.35);

    const reedBoost = this.locationId === 'reed-slough' ? 1.0 + this.smoothedNearShore * 0.65 : 1.0;
    const windRainBoost = 1.0 + this.rainFactor * 0.45 - this.fogFactor * 0.18;
    this.windHighFilter?.frequency.setTargetAtTime(mix.windHighFreq * (0.88 + gustFast * 0.22), now, 0.28);
    this.windHighGain?.gain.setTargetAtTime(mix.windHighGain * (0.78 + gustFast * 0.34) * reedBoost * windRainBoost, now, 0.28);

    // Smooth warm rain-on-water bed scaling naturally with weather transition
    this.rainLowGain?.gain.setTargetAtTime(this.rainFactor * 0.21, now, 0.35);
    this.rainHighGain?.gain.setTargetAtTime(this.rainFactor * 0.064, now, 0.35);

    // Water lapping against hull (irregular multi-harmonic wave rhythm)
    const waveRhythm =
      Math.max(0, Math.sin(elapsedTime * 1.18) * 0.6 + Math.sin(elapsedTime * 2.07 + 1.4) * 0.4);
    const lapTarget = this.profile.waterLapGain * (0.24 + waveRhythm * 0.34) + Math.min(0.11, absSpeed * 0.015);
    this.lapGain?.gain.setTargetAtTime(lapTarget, now, 0.14);
    this.lapFilter?.frequency.setTargetAtTime(220 + waveRhythm * 120 + absSpeed * 32, now, 0.16);

    // Crisp bow spray & wake wash scaling naturally with boat velocity
    const speedNorm = Math.min(1, absSpeed / 9.5);
    const sprayTarget = speedNorm > 0.03 ? (speedNorm * speedNorm * 0.22 + speedNorm * 0.06) : 0.0;
    this.sprayGain?.gain.setTargetAtTime(sprayTarget, now, 0.14);
    this.sprayFilter?.frequency.setTargetAtTime(950 + speedNorm * 1650 + waveRhythm * 180, now, 0.16);

    // Shoreline surf gently rises when drifting near banks, rocks, or reeds
    const shoreWave = Math.sin(elapsedTime * 0.78 + 0.6) * 0.5 + 0.5;
    const shoreTarget = mix.shoreBaseGain * (0.28 + this.smoothedNearShore * 0.92) * (0.65 + shoreWave * 0.55);
    this.shoreGain?.gain.setTargetAtTime(shoreTarget, now, 0.28);
    this.shoreFilter?.frequency.setTargetAtTime(380 + this.smoothedNearShore * 440 + shoreWave * 160, now, 0.3);

    // Humid cicadas & pulsing crickets swell organically & rise near shoreline foliage
    const insectSwell = 0.85 + Math.sin(elapsedTime * 0.33) * 0.18;
    const insectShoreBoost = 1.0 + this.smoothedNearShore * 0.55;
    this.cicadaGain?.gain.setTargetAtTime(mix.cicadaGain * insectSwell * insectShoreBoost, now, 0.45);
    this.cricketGain?.gain.setTargetAtTime(mix.cricketGain * (0.8 + Math.sin(elapsedTime * 0.52 + 2.0) * 0.22) * insectShoreBoost, now, 0.4);

    // First-person movement layers: jacket/gear rustle, wading wash and swimming drag rise with real pace.
    const ms = this.movementState;
    const moving = ms.active && !this.inBoat;
    const spdN = Math.min(1.4, Math.abs(ms.speed) / Math.max(1.0, ms.maxSpeed));
    const walking = moving && (ms.mode === 'land' || ms.mode === 'wading') && Math.abs(ms.speed) > 0.22;
    const climbing = moving && ms.mode === 'climbing' && Math.abs(ms.speed) > 0.12;
    const wading = moving && ms.mode === 'wading' && Math.abs(ms.speed) > 0.15;
    const swimming = moving && (ms.mode === 'swimming' || ms.mode === 'underwater') && Math.abs(ms.speed) > 0.2;
    const gaitRate = ms.mode === 'land' || ms.mode === 'wading' ? (ms.sprinting ? 11.5 : 7.5) : 4.2;
    const gaitPulse = 0.78 + 0.22 * Math.sin(elapsedTime * gaitRate);
    const rustle = walking
      ? (ms.sprinting ? 0.07 : 0.032) * Math.min(1, spdN * 1.25) * gaitPulse * (wading ? 0.55 : 1)
      : climbing
        ? 0.036 * Math.min(1, spdN * 2.4) * (0.75 + 0.25 * Math.sin(elapsedTime * 5.4))
        : 0;
    this.gearRustleGain?.gain.setTargetAtTime(rustle, now, 0.1);
    this.gearRustleFilter?.frequency.setTargetAtTime(ms.sprinting ? 2350 : 1650, now, 0.18);
    this.gearLowGain?.gain.setTargetAtTime(
      walking ? 0.02 * Math.min(1, spdN * 1.2) * gaitPulse : climbing ? 0.018 * Math.min(1, spdN * 2) : 0,
      now,
      0.1
    );
    const wadeWave = 0.72 + 0.28 * Math.sin(elapsedTime * 4.6 + 0.4);
    this.wadeFlowGain?.gain.setTargetAtTime(
      wading ? 0.07 * Math.min(1, Math.abs(ms.speed) / 2.2) * wadeWave : 0,
      now,
      0.12
    );
    this.wadeFlowFilter?.frequency.setTargetAtTime(760 + Math.min(1, Math.abs(ms.speed) / 3) * 360, now, 0.2);
    const swimWave = 0.65 + 0.35 * Math.sin(elapsedTime * 3.1);
    this.swimFlowGain?.gain.setTargetAtTime(
      swimming ? 0.055 * Math.min(1, Math.abs(ms.speed) / 2.6) * swimWave : 0,
      now,
      0.15
    );
    this.swimFlowFilter?.frequency.setTargetAtTime(swimming && ms.mode === 'underwater' ? 300 : 480, now, 0.2);

    // Quiet outdoor breathing when sprinting hard, climbing, or winded (muffled/silent while submerged)
    if (moving && this.submergedFactor < 0.25 && ms.mode !== 'underwater') {
      const exerting = (ms.sprinting && ms.speed > 2.4) || climbing || ms.stamina < 0.42;
      if (exerting) {
        this.exertionBreathTimer -= dt;
        if (this.exertionBreathTimer <= 0) {
          const winded = ms.stamina < 0.28;
          this.exertionBreathTimer = winded ? 1.15 + Math.random() * 0.45 : 1.8 + Math.random() * 0.7;
          this.playExertedBreath(winded ? 1.0 : 0.62);
        }
      } else {
        this.exertionBreathTimer = Math.max(this.exertionBreathTimer, 0.9);
      }
    }

    // Authentic 4-stroke outboard motor (quiet serene idle in boat, silenced when exploring outside!)
    const boatAudible = this.inBoat ? 1.0 : 0.0;
    const rpm = 40 + absThrottle * 66 + absSpeed * 5.8;
    this.motorOscA?.frequency.setTargetAtTime(rpm, now, 0.1);
    this.motorOscB?.frequency.setTargetAtTime(rpm * 1.996, now, 0.1);
    this.motorChugOsc?.frequency.setTargetAtTime(11 + absThrottle * 24, now, 0.12);
    this.motorChugDepth?.gain.setTargetAtTime(absThrottle > 0.04 ? 0.012 * boatAudible : 0.002 * boatAudible, now, 0.14);
    this.motorFilter?.frequency.setTargetAtTime(115 + absThrottle * 255, now, 0.14);
    this.motorGain?.gain.setTargetAtTime((absThrottle > 0.04 ? 0.028 + absThrottle * 0.05 : 0.0045) * boatAudible, now, 0.25);

    this.exhaustFilter?.frequency.setTargetAtTime(110 + absThrottle * 150 + absSpeed * 12, now, 0.16);
    this.exhaustGain?.gain.setTargetAtTime((absThrottle > 0.04 ? 0.021 + absThrottle * 0.038 : 0.0035) * boatAudible, now, 0.25);

    // Smooth underwater muffling LP filter + serene deep hydrophone bed
    const targetCutoff = 22000 * Math.pow(0.022, this.submergedFactor);
    this.submersionFilter?.frequency.setTargetAtTime(targetCutoff, now, 0.09);
    this.underwaterBedGain?.gain.setTargetAtTime(this.submergedFactor * 0.24, now, 0.18);
    if (this.submergedFactor > 0.55) {
      this.bubbleTimer -= dt;
      if (this.bubbleTimer <= 0) {
        this.bubbleTimer = 0.75 + Math.random() * 1.45;
        this.playBubble();
      }
    }

    // Primary biome wildlife scheduler (loons, owls, bullfrogs, blackbirds)
    this.primaryCallTimer -= dt;
    if (this.primaryCallTimer <= 0) {
      const [minI, maxI] = this.profile.birdIntervalSec;
      this.primaryCallTimer = minI * 0.8 + Math.random() * (maxI - minI);
      const r = Math.random();
      switch (this.locationId) {
        case 'alpine-lake':
          if (r < 0.55) this.playLoonWail(false);
          else if (r < 0.85) this.playLoonTremolo();
          else this.playDistantHawk();
          break;
        case 'misty-cove':
          if (r < 0.45) this.playLoonWail(true);
          else if (r < 0.8) this.playHermitThrush();
          else this.playWoodpeckerKnock();
          break;
        case 'eaglehorn-peak':
          if (r < 0.4) this.playDistantHawk();
          else if (r < 0.72) this.playLoonWail(true);
          else this.playWoodpeckerKnock();
          break;
        case 'sunken-caldera':
          if (r < 0.48) this.playLoonWail(false);
          else if (r < 0.78) this.playDistantHawk();
          else this.playHermitThrush();
          break;
        case 'redstone-gorge':
          if (r < 0.42) this.playDistantHawk();
          else if (r < 0.74) this.playRedWingBlackbird();
          else this.playHermitThrush();
          break;
        case 'frostpeak-basin':
          if (r < 0.44) this.playLoonWail(true);
          else if (r < 0.76) this.playDistantHawk();
          else this.playWoodpeckerKnock();
          break;
        case 'dolomite-fjord':
          if (r < 0.48) this.playLoonWail(false);
          else if (r < 0.78) this.playHermitThrush();
          else this.playDistantHawk();
          break;
        case 'dusk-lagoon':
          if (r < 0.46) this.playBarredOwl();
          else if (r < 0.74) this.playBullfrog();
          else this.playTreefrog();
          break;
        case 'cypress-bayou':
          if (r < 0.52) this.playBullfrog();
          else if (r < 0.8) this.playBarredOwl();
          else this.playTreefrog();
          break;
        case 'reed-slough':
        default:
          if (r < 0.48) this.playRedWingBlackbird();
          else if (r < 0.78) this.playMarshDuck();
          else this.playTreefrog();
          break;
      }
    }

    // Secondary shorter biome wildlife scheduler (chickadees, thrushes, treefrogs, katydids)
    this.secondaryCallTimer -= dt;
    if (this.secondaryCallTimer <= 0) {
      this.secondaryCallTimer = 3.2 + Math.random() * 5.8;
      const r = Math.random();
      switch (this.locationId) {
        case 'alpine-lake':
          this.playChickadee();
          break;
        case 'misty-cove':
          if (r < 0.6) this.playHermitThrush();
          else this.playWoodpeckerKnock();
          break;
        case 'eaglehorn-peak':
          if (r < 0.58) this.playChickadee();
          else this.playDistantHawk();
          break;
        case 'sunken-caldera':
          if (r < 0.5) this.playChickadee();
          else this.playHermitThrush();
          break;
        case 'redstone-gorge':
          if (r < 0.55) this.playChickadee();
          else this.playKatydidBurst();
          break;
        case 'frostpeak-basin':
          if (r < 0.62) this.playChickadee();
          else this.playWoodpeckerKnock();
          break;
        case 'dolomite-fjord':
          if (r < 0.6) this.playChickadee();
          else this.playHermitThrush();
          break;
        case 'dusk-lagoon':
          if (r < 0.6) this.playTreefrog();
          else this.playKatydidBurst();
          break;
        case 'cypress-bayou':
          if (r < 0.55) this.playTreefrog();
          else this.playKatydidBurst();
          break;
        case 'reed-slough':
        default:
          if (r < 0.52) this.playKatydidBurst();
          else this.playSpringPeeper();
          break;
      }
    }

    // Micro environmental accents (condensation drips, peepers; fish plops synced to 3D wildlife when enabled)
    this.microEventTimer -= dt;
    if (this.microEventTimer <= 0) {
      this.microEventTimer = this.locationId === 'misty-cove'
        ? 1.4 + Math.random() * 3.1
        : 3.6 + Math.random() * 6.5;
      if (this.locationId === 'misty-cove') {
        this.playWaterDrip();
      } else if (this.locationId === 'cypress-bayou' || this.locationId === 'reed-slough' || this.locationId === 'dusk-lagoon') {
        if (!this.externalFishSync && Math.random() < 0.52) this.playSurfacePlop();
        else if (this.locationId === 'reed-slough') this.playSpringPeeper();
      } else if (!this.externalFishSync && Math.random() < 0.35) {
        this.playSurfacePlop();
      }
    }

    // Rare subtle wooden hull creak when gliding slowly over swells
    this.creakTimer -= dt;
    if (this.creakTimer <= 0) {
      this.creakTimer = 11.0 + Math.random() * 14.0;
      if (absSpeed < 3.0) {
        this.playHullCreak();
      }
    }
  }

  dispose(): void {
    this.disposed = true;
    for (const src of this.loopingSources) {
      this.safeStop(src);
    }
    this.loopingSources = [];
    this.motorOscA = null;
    this.motorOscB = null;
    this.motorChugOsc = null;
    this.cicadaLfo = null;
    this.cricketLfo = null;
    this.echoInput = null;
    this.echoGain = null;
    this.compressor = null;
    if (this.ctx) {
      try {
        void this.ctx.close();
      } catch {
        // Ignore teardown close errors
      }
      this.ctx = null;
    }
  }
}
