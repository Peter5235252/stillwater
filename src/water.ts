import * as THREE from 'three/webgpu';
import {
  Fn,
  vec2,
  vec3,
  vec4,
  float,
  uniform,
  texture,
  positionLocal,
  positionWorld,
  cameraPosition,
  screenUV,
  normalize,
  dot,
  max,
  min,
  pow,
  exp,
  mix,
  smoothstep,
  clamp,
  abs,
  sin,
  cos,
  fract,
  floor,
  reflect,
  reflector,
  time,
} from 'three/tsl';
import { LocationConfig, WaveComponent } from './locations';
import { AtmosphereUniforms, buildCloudShadowSampler, buildVolumetricFogApplier } from './atmosphere';

const GRAVITY = 9.81;

// Exact shared deterministic CPU Gerstner wave height + normal query (buoyancy matches GPU vertices!)
export function sampleWaveHeight(
  x: number,
  z: number,
  t: number,
  waves: WaveComponent[]
): number {
  let h = 0;
  for (let i = 0; i < waves.length; i++) {
    const w = waves[i];
    const k = (Math.PI * 2) / w.wavelength;
    const omega = Math.sqrt(GRAVITY * k) * w.speed;
    const phase = k * (w.dirX * x + w.dirZ * z) - omega * t;
    h += w.amplitude * Math.sin(phase);
  }
  return h;
}

export function sampleWaveNormal(
  x: number,
  z: number,
  t: number,
  waves: WaveComponent[],
  out: THREE.Vector3
): THREE.Vector3 {
  let dHdx = 0;
  let dHdz = 0;
  for (let i = 0; i < waves.length; i++) {
    const w = waves[i];
    const k = (Math.PI * 2) / w.wavelength;
    const omega = Math.sqrt(GRAVITY * k) * w.speed;
    const phase = k * (w.dirX * x + w.dirZ * z) - omega * t;
    const c = Math.cos(phase) * w.amplitude * k;
    dHdx += w.dirX * c;
    dHdz += w.dirZ * c;
  }
  return out.set(-dHdx, 1, -dHdz).normalize();
}

// Fast TSL 2D value noise + domain-warped FBM capillary ripples (zero visible tiling!)
const hash2 = Fn(([p]: [any]) => {
  return fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453123));
});

const vnoise = Fn(([p]: [any]) => {
  const pv = vec2(p);
  const i = floor(pv);
  const f = fract(pv);
  const u = f.mul(f).mul(float(3.0).sub(f.mul(2.0)));
  return mix(
    mix(hash2(i), hash2(i.add(vec2(1.0, 0.0))), u.x),
    mix(hash2(i.add(vec2(0.0, 1.0))), hash2(i.add(vec2(1.0, 1.0))), u.x),
    u.y
  );
});

const capillaryFbm = Fn(([p]: [any]) => {
  const q = vec2(p).toVar();
  const s = float(0.0).toVar();
  s.addAssign(vnoise(q).mul(0.5));
  q.assign(vec2(q.x.mul(1.73).sub(q.y.mul(1.02)), q.x.mul(1.02).add(q.y.mul(1.73))).add(vec2(3.1, 7.4)));
  s.addAssign(vnoise(q).mul(0.28));
  q.assign(vec2(q.x.mul(1.81).add(q.y.mul(0.95)), q.x.mul(-0.95).add(q.y.mul(1.81))).add(vec2(5.7, 1.9)));
  s.addAssign(vnoise(q).mul(0.16));
  return s;
});

// Subtle cellular raindrop ring height for photographic rain-on-water ripples (High/Ultra)
const rainRippleField = Fn(([wpXZ, t]: [any, any]) => {
  const cell = floor(wpXZ.mul(1.35));
  const f = fract(wpXZ.mul(1.35)).sub(0.5);
  const seed = hash2(cell);
  const phase = fract(t.mul(0.92).add(seed));
  const center = vec2(hash2(cell.add(vec2(17.3, 4.1))).sub(0.5), hash2(cell.add(vec2(5.7, 23.9))).sub(0.5)).mul(0.45);
  const d = f.sub(center).length();
  const radius = phase.mul(0.42);
  const ring = sin(d.sub(radius).mul(42.0)).mul(smoothstep(float(0.14), float(0.0), abs(d.sub(radius))));
  const fade = float(1.0).sub(phase).mul(float(1.0).sub(phase));
  return ring.mul(fade);
});

/**
 * Dynamic world-space scrolling boat wake simulator (Kelvin V-wake, bow wave crest,
 * prop-wash turbulence & soft dissipating foam trail).
 */
class WakeSimulator {
  readonly size = 256;
  readonly worldSpan = 64; // 64m × 64m active trailing window following the boat
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  readonly texture: THREE.CanvasTexture;
  readonly center = new THREE.Vector2(0, 0);
  private trailTimer = 0;
  private scratch: HTMLCanvasElement;
  private scratchCtx: CanvasRenderingContext2D;
  private prevX = 0;
  private prevZ = 0;
  private initialized = false;

  constructor(maxAnisotropy: number) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = this.size;
    this.canvas.height = this.size;
    this.ctx = this.canvas.getContext('2d', { willReadFrequently: true })!;
    this.ctx.fillStyle = 'rgb(128,0,0)'; // R=waveHeight(neutral 0.5), G=foam(0), B=ripple(0)
    this.ctx.fillRect(0, 0, this.size, this.size);

    this.scratch = document.createElement('canvas');
    this.scratch.width = this.size;
    this.scratch.height = this.size;
    this.scratchCtx = this.scratch.getContext('2d', { willReadFrequently: true })!;

    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.NoColorSpace;
    this.texture.flipY = false;
    this.texture.wrapS = THREE.ClampToEdgeWrapping;
    this.texture.wrapT = THREE.ClampToEdgeWrapping;
    this.texture.minFilter = THREE.LinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
    this.texture.anisotropy = Math.min(4, maxAnisotropy);
    this.texture.generateMipmaps = false;
    this.texture.needsUpdate = true;
  }

  reset(x: number, z: number) {
    this.center.set(x, z);
    this.prevX = x;
    this.prevZ = z;
    this.initialized = true;
    this.ctx.fillStyle = 'rgb(128,0,0)';
    this.ctx.fillRect(0, 0, this.size, this.size);
    this.texture.needsUpdate = true;
  }

  update(
    dt: number,
    boatX: number,
    boatZ: number,
    heading: number,
    speed: number,
    throttle: number
  ) {
    if (!this.initialized) {
      this.reset(boatX, boatZ);
      return;
    }

    const pxPerMeter = this.size / this.worldSpan;
    const dxMeters = boatX - this.center.x;
    const dzMeters = boatZ - this.center.y;
    const shiftX = Math.round(dxMeters * pxPerMeter);
    const shiftY = Math.round(dzMeters * pxPerMeter);

    // Shift existing wake buffer smoothly so it stays locked in world coordinates
    if (Math.abs(shiftX) >= 1 || Math.abs(shiftY) >= 1) {
      this.scratchCtx.fillStyle = 'rgb(128,0,0)';
      this.scratchCtx.fillRect(0, 0, this.size, this.size);
      this.scratchCtx.drawImage(this.canvas, -shiftX, -shiftY);
      this.ctx.clearRect(0, 0, this.size, this.size);
      this.ctx.drawImage(this.scratch, 0, 0);
      this.center.x += shiftX / pxPerMeter;
      this.center.y += shiftY / pxPerMeter;
    }

    // Gentle exponential decay toward neutral height (R=128) and zero foam (G=0)
    const decayAlpha = Math.min(0.18, dt * 0.42);
    this.ctx.fillStyle = `rgba(128,0,0,${decayAlpha.toFixed(3)})`;
    this.ctx.fillRect(0, 0, this.size, this.size);

    const forwardX = -Math.sin(heading);
    const forwardZ = -Math.cos(heading);
    const rightX = Math.cos(heading);
    const rightZ = -Math.sin(heading);

    const toPx = (wx: number, wz: number): [number, number] => [
      (wx - this.center.x) * pxPerMeter + this.size * 0.5,
      (wz - this.center.y) * pxPerMeter + this.size * 0.5,
    ];

    const absSpeed = Math.abs(speed);
    this.trailTimer += dt;

    // 1. Displaced bow wave & gentle hull ring even at low speed
    if (absSpeed > 0.25 || Math.abs(throttle) > 0.05) {
      const bowX = boatX + forwardX * 2.15;
      const bowZ = boatZ + forwardZ * 2.15;
      const [bx, by] = toPx(bowX, bowZ);
      const bowStrength = Math.min(1, absSpeed / 6.5);

      const bowGrad = this.ctx.createRadialGradient(bx, by, 0, bx, by, 10 + bowStrength * 9);
      bowGrad.addColorStop(0, `rgba(255,${Math.round(bowStrength * 220)},255,${(0.32 + bowStrength * 0.45).toFixed(2)})`);
      bowGrad.addColorStop(0.55, `rgba(210,${Math.round(bowStrength * 110)},180,${(0.15 + bowStrength * 0.25).toFixed(2)})`);
      bowGrad.addColorStop(1, 'rgba(128,0,0,0)');
      this.ctx.fillStyle = bowGrad;
      this.ctx.beginPath();
      this.ctx.arc(bx, by, 10 + bowStrength * 9, 0, Math.PI * 2);
      this.ctx.fill();

      // Kelvin V-wake divergent arms emitted from hull shoulders
      if (absSpeed > 0.7) {
        const wakeInt = Math.min(1, (absSpeed - 0.5) / 6.0);
        for (const side of [-1, 1]) {
          const armX = boatX - forwardX * 0.9 + rightX * side * (1.15 + wakeInt * 0.55);
          const armZ = boatZ - forwardZ * 0.9 + rightZ * side * (1.15 + wakeInt * 0.55);
          const [ax, ay] = toPx(armX, armZ);
          const r = 6 + wakeInt * 8;
          const ag = this.ctx.createRadialGradient(ax, ay, 0, ax, ay, r);
          ag.addColorStop(0, `rgba(245,${Math.round(wakeInt * 195)},240,${(0.24 + wakeInt * 0.36).toFixed(2)})`);
          ag.addColorStop(0.6, `rgba(70,${Math.round(wakeInt * 70)},140,${(0.1 + wakeInt * 0.14).toFixed(2)})`);
          ag.addColorStop(1, 'rgba(128,0,0,0)');
          this.ctx.fillStyle = ag;
          this.ctx.beginPath();
          this.ctx.arc(ax, ay, r, 0, Math.PI * 2);
          this.ctx.fill();
        }
      }

      // Prop wash churning foam trail directly behind stern
      const sternX = boatX - forwardX * 2.45;
      const sternZ = boatZ - forwardZ * 2.45;
      const [sx, sy] = toPx(sternX, sternZ);
      const washInt = Math.min(1, Math.max(Math.abs(throttle) * 0.7, absSpeed / 5.5));
      const wr = 5 + washInt * 8;
      const wg = this.ctx.createRadialGradient(sx, sy, 0, sx, sy, wr);
      wg.addColorStop(0, `rgba(180,${Math.round(washInt * 245)},255,${(0.22 + washInt * 0.42).toFixed(2)})`);
      wg.addColorStop(0.65, `rgba(145,${Math.round(washInt * 130)},150,${(0.12 + washInt * 0.22).toFixed(2)})`);
      wg.addColorStop(1, 'rgba(128,0,0,0)');
      this.ctx.fillStyle = wg;
      this.ctx.beginPath();
      this.ctx.arc(sx, sy, wr, 0, Math.PI * 2);
      this.ctx.fill();

      // Secondary widening wake crest ring every ~0.18s for realistic rippling propagation
      if (this.trailTimer > 0.18 && absSpeed > 0.9) {
        this.trailTimer = 0;
        const distMoved = Math.hypot(boatX - this.prevX, boatZ - this.prevZ);
        if (distMoved > 0.25) {
          this.prevX = boatX;
          this.prevZ = boatZ;
          const midX = boatX - forwardX * 3.1;
          const midZ = boatZ - forwardZ * 3.1;
          const [mx, my] = toPx(midX, midZ);
          const ringR = 11 + Math.min(1, absSpeed / 7) * 9;
          this.ctx.strokeStyle = `rgba(218,${Math.round(115 * Math.min(1, absSpeed / 6))},210,0.34)`;
          this.ctx.lineWidth = 3.2;
          this.ctx.beginPath();
          this.ctx.arc(mx, my, ringR, 0, Math.PI * 2);
          this.ctx.stroke();
        }
      }
    } else if (this.trailTimer > 0.5) {
      // Very faint ambient bobbing ripple around the parked boat (low alpha so it never accumulates into a bright ring)
      this.trailTimer = 0;
      const [bx, by] = toPx(boatX, boatZ);
      this.ctx.strokeStyle = 'rgba(135,0,10,0.018)';
      this.ctx.lineWidth = 2.4;
      this.ctx.beginPath();
      this.ctx.arc(bx, by, 13, 0, Math.PI * 2);
      this.ctx.stroke();
    }

    this.texture.needsUpdate = true;
  }

  stampSwimmer(x: number, z: number, speed: number, dt: number) {
    if (!this.initialized) return;
    const pxPerMeter = this.size / this.worldSpan;
    const sx = (x - this.center.x) * pxPerMeter + this.size * 0.5;
    const sy = (z - this.center.y) * pxPerMeter + this.size * 0.5;
    if (sx < 6 || sx > this.size - 6 || sy < 6 || sy > this.size - 6) return;
    const move = Math.min(1, speed / 3.2);
    const alpha = Math.min(0.45, dt * (2.6 + move * 4.5));
    const r = 4.5 + move * 6.5;
    const g = this.ctx.createRadialGradient(sx, sy, 0, sx, sy, r);
    g.addColorStop(0, `rgba(235,${Math.round(110 * move)},230,${alpha.toFixed(2)})`);
    g.addColorStop(0.55, `rgba(175,${Math.round(45 * move)},175,${(alpha * 0.5).toFixed(2)})`);
    g.addColorStop(1, 'rgba(128,0,0,0)');
    this.ctx.fillStyle = g;
    this.ctx.beginPath();
    this.ctx.arc(sx, sy, r, 0, Math.PI * 2);
    this.ctx.fill();
    this.texture.needsUpdate = true;
  }

  dispose() {
    this.texture.dispose();
  }
}

export interface WaterSystem {
  mesh: THREE.Mesh;
  reflectionNode: ReturnType<typeof reflector>;
  update: (
    dt: number,
    elapsedTime: number,
    boatX: number,
    boatZ: number,
    heading: number,
    speed: number,
    throttle: number,
    sunDir: THREE.Vector3,
    sunTint: THREE.Color
  ) => void;
  setQuality: (high: boolean) => void;
  applySettings: (reflectionEnabled: boolean, reflectionScale: number, causticsEnabled: boolean) => void;
  setWeatherFactors: (rainFactor: number, fogFactor: number) => void;
  setUnderwaterMode: (submergedFactor: number) => void;
  stampSwimmer: (x: number, z: number, speed: number, dt: number) => void;
  resetWake: (x: number, z: number) => void;
  dispose: () => void;
}

export function createWaterSystem(
  loc: LocationConfig,
  heightmapTexture: THREE.DataTexture,
  heightMin: number,
  heightMax: number,
  sunDirInit: THREE.Vector3,
  maxAnisotropy: number,
  isHighQuality: boolean,
  atmo: AtmosphereUniforms
): WaterSystem {
  const wp = loc.water;
  const worldSize = loc.worldSize;
  const wakeSim = new WakeSimulator(maxAnisotropy);
  wakeSim.reset(loc.spawnX, loc.spawnZ);

  // Planar reflection pass (native full-resolution crisp reflections of sky, clouds, ridges, trees, reeds & boat!)
  const reflection = reflector({
    resolutionScale: isHighQuality ? 1.0 : 0.85,
    bounces: false,
    generateMipmaps: true,
  });

  // Shared uniforms
  const uTime = uniform(0);
  const uSunDir = uniform(sunDirInit.clone());
  const uSunTint = uniform(new THREE.Color(loc.sky.sunTint));
  const uShallow = uniform(new THREE.Color(wp.shallowColor));
  const uDeep = uniform(new THREE.Color(wp.deepColor));
  const uScatter = uniform(new THREE.Color(wp.scatterColor));
  const uFoamCol = uniform(new THREE.Color(wp.foamColor));
  const uAbsorption = uniform(new THREE.Vector3(wp.absorption[0], wp.absorption[1], wp.absorption[2]));
  const uReflStrength = uniform(wp.reflectionStrength);
  const uReflDistort = uniform(wp.reflectionDistortion);
  const uRippleScale = uniform(wp.rippleScale);
  const uRippleStrength = uniform(wp.rippleStrength);
  const uRippleSpeed = uniform(wp.rippleSpeed);
  const uShoreFoamWidth = uniform(wp.shoreFoamWidth);
  const uHeightMin = uniform(heightMin);
  const uHeightRange = uniform(Math.max(0.01, heightMax - heightMin));
  const uInvWorldSize = uniform(1 / worldSize);
  const uWakeCenter = uniform(new THREE.Vector2(loc.spawnX, loc.spawnZ));
  const uInvWakeSpan = uniform(1 / wakeSim.worldSpan);
  const uRoughness = uniform(wp.roughness);
  const uBoatPos = uniform(new THREE.Vector2(loc.spawnX, loc.spawnZ));
  const uBoatFwd = uniform(new THREE.Vector2(-Math.sin(loc.spawnHeading), -Math.cos(loc.spawnHeading)));
  const uReflEnabled = uniform(1.0);
  const uCausticsEnabled = uniform(1.0);
  const uHorizonRefl = uniform(new THREE.Color(loc.sky.horizonColor));
  const uZenithRefl = uniform(new THREE.Color(loc.sky.zenithColor));
  const uWeatherRain = uniform(0.0);
  const uWeatherFog = uniform(0.0);
  const uCamSubmerged = uniform(0.0);

  // Gate the internal mirrored camera render pass cleanly when reflections are turned off or underwater
  let reflectionActive = true;
  let camSubmergedNow = 0;
  const reflBase = reflection.reflector as unknown as {
    resolutionScale: number;
    updateBefore?: (frame: unknown) => boolean | void;
  };
  const origUpdateBefore = reflBase.updateBefore?.bind(reflBase);
  if (origUpdateBefore) {
    reflBase.updateBefore = (frame: unknown) => {
      if (!reflectionActive || camSubmergedNow > 0.72) return false;
      return origUpdateBefore(frame);
    };
  }

  const applyVolumetricFog = buildVolumetricFogApplier(atmo);
  const sampleCloudShadow = buildCloudShadowSampler(atmo);

  // Pack the exact 4 Gerstner waves into uniforms so GPU matches CPU buoyancy to sub-centimeter precision!
  const waveParams = wp.waves.map((w) => {
    const k = (Math.PI * 2) / w.wavelength;
    const omega = Math.sqrt(GRAVITY * k) * w.speed;
    return {
      dirK: uniform(new THREE.Vector4(w.dirX, w.dirZ, k, omega)),
      ampSteep: uniform(new THREE.Vector2(w.amplitude, w.steepness)),
    };
  });

  const evaluateGerstnerHeight = Fn(([xz, t]: [any, any]) => {
    const disp = vec3(0.0, 0.0, 0.0).toVar();
    for (let i = 0; i < waveParams.length; i++) {
      const dk = waveParams[i].dirK;
      const as = waveParams[i].ampSteep;
      const phase = dk.z.mul(dk.x.mul(xz.x).add(dk.y.mul(xz.y))).sub(dk.w.mul(t));
      const c = cos(phase);
      const s = sin(phase);
      disp.x.addAssign(dk.x.mul(as.y.mul(as.x).mul(c)));
      disp.y.addAssign(as.x.mul(s));
      disp.z.addAssign(dk.y.mul(as.y.mul(as.x).mul(c)));
    }
    return disp;
  });

  const evaluateGerstnerNormal = Fn(([xz, t]: [any, any]) => {
    const dHx = float(0.0).toVar();
    const dHz = float(0.0).toVar();
    for (let i = 0; i < waveParams.length; i++) {
      const dk = waveParams[i].dirK;
      const as = waveParams[i].ampSteep;
      const phase = dk.z.mul(dk.x.mul(xz.x).add(dk.y.mul(xz.y))).sub(dk.w.mul(t));
      const c = cos(phase).mul(as.x).mul(dk.z);
      dHx.addAssign(dk.x.mul(c));
      dHz.addAssign(dk.y.mul(c));
    }
    return normalize(vec3(dHx.negate(), float(1.0), dHz.negate()));
  });

  const segs = isHighQuality ? 320 : 192;
  const geo = new THREE.PlaneGeometry(worldSize, worldSize, segs, segs);
  geo.rotateX(-Math.PI / 2);

  const sampleBedDepth = Fn(([wpXZ]: [any]) => {
    const huv = wpXZ.mul(uInvWorldSize).add(0.5).clamp(0.001, 0.999);
    const enc = texture(heightmapTexture, huv);
    const normH = enc.r.add(enc.g.div(256.0));
    const bedH = uHeightMin.add(normH.mul(uHeightRange));
    return float(0.0).sub(bedH);
  });

  const sampleWake = Fn(([wpXZ]: [any]) => {
    const wuv = wpXZ.sub(uWakeCenter).mul(uInvWakeSpan).add(0.5);
    const inside = smoothstep(float(0.0), float(0.06), wuv.x)
      .mul(smoothstep(float(1.0), float(0.94), wuv.x))
      .mul(smoothstep(float(0.0), float(0.06), wuv.y))
      .mul(smoothstep(float(1.0), float(0.94), wuv.y));
    const s = texture(wakeSim.texture, wuv.clamp(0.002, 0.998));
    return vec4(s.r.sub(0.5).mul(2.0).mul(inside), s.g.mul(inside), s.b.mul(inside), inside);
  });

  // Moving organic wind-gust slick factor (calm mirror patches alternating with breezy rippled zones!)
  const sampleWindGust = Fn(([wpXZ, t]: [any, any]) => {
    const g = capillaryFbm(wpXZ.mul(0.028).add(vec2(t.mul(0.032), t.mul(-0.02))));
    return smoothstep(float(0.28), float(0.76), g);
  });

  const computeWaveNormal = Fn(([wpXZ, t, viewDist]: [any, any, any]) => {
    const baseN = evaluateGerstnerNormal(wpXZ, t).toVar();
    const distFade = float(1.0).sub(smoothstep(float(42.0), float(210.0), viewDist));
    const windGust = sampleWindGust(wpXZ, t);

    const scale = uRippleScale.mul(0.54);
    const spd = uRippleSpeed.mul(0.32);

    const p1 = wpXZ.mul(scale).add(vec2(t.mul(spd), t.mul(spd.mul(0.62))));
    const p2 = wpXZ.mul(scale.mul(1.88)).add(vec2(t.mul(spd.mul(-0.74)), t.mul(spd.mul(0.88))));
    // Fine 3rd & 4th rotated capillary wavelet octaves for razor-sharp photographic sun sparkle needles
    const p3 = wpXZ.mul(scale.mul(3.45)).add(vec2(t.mul(spd.mul(1.18)), t.mul(spd.mul(-1.05))));
    const p4 = wpXZ.mul(scale.mul(6.85)).add(vec2(t.mul(spd.mul(-1.62)), t.mul(spd.mul(1.44))));
    const p5 = wpXZ.mul(scale.mul(11.8)).add(vec2(t.mul(spd.mul(2.08)), t.mul(spd.mul(-1.92))));

    const e = float(0.068);
    const fineFade = float(1.0).sub(smoothstep(float(18.0), float(88.0), viewDist));
    const ultraFineFade = float(1.0).sub(smoothstep(float(10.0), float(46.0), viewDist)).mul(atmo.realismFactor);
    const microFade = float(1.0).sub(smoothstep(float(5.0), float(26.0), viewDist)).mul(atmo.realismFactor);
    const h0 = capillaryFbm(p1).mul(0.46)
      .add(capillaryFbm(p2).mul(0.3))
      .add(vnoise(p3).mul(0.16).mul(fineFade))
      .add(vnoise(p4).mul(0.095).mul(ultraFineFade))
      .add(vnoise(p5).mul(0.055).mul(microFade));
    const hx = capillaryFbm(p1.add(vec2(e, 0.0))).mul(0.46)
      .add(capillaryFbm(p2.add(vec2(e, 0.0))).mul(0.3))
      .add(vnoise(p3.add(vec2(e, 0.0))).mul(0.16).mul(fineFade))
      .add(vnoise(p4.add(vec2(e, 0.0))).mul(0.095).mul(ultraFineFade))
      .add(vnoise(p5.add(vec2(e, 0.0))).mul(0.055).mul(microFade));
    const hz = capillaryFbm(p1.add(vec2(0.0, e))).mul(0.46)
      .add(capillaryFbm(p2.add(vec2(0.0, e))).mul(0.3))
      .add(vnoise(p3.add(vec2(0.0, e))).mul(0.16).mul(fineFade))
      .add(vnoise(p4.add(vec2(0.0, e))).mul(0.095).mul(ultraFineFade))
      .add(vnoise(p5.add(vec2(0.0, e))).mul(0.055).mul(microFade));

    // Wind slicks keep smooth mirror pockets next to breezy bands; gentle rain adds soft uniform micro-chop
    const gustMod = mix(mix(float(0.32), float(1.24), windGust), float(1.18), uWeatherRain.mul(0.8));
    const str = uRippleStrength.mul(0.46).mul(gustMod).mul(float(1.0).add(uWeatherRain.mul(0.34))).mul(float(0.36).add(distFade.mul(0.64)));
    baseN.x.addAssign(h0.sub(hx).div(e).mul(str));
    baseN.z.addAssign(h0.sub(hz).div(e).mul(str));

    // Procedural concentric raindrop impact ripples across lake mirror during Rain mood (High/Ultra)
    const rainFade = float(1.0).sub(smoothstep(float(8.0), float(42.0), viewDist)).mul(uWeatherRain).mul(atmo.realismFactor);
    const re = float(0.04);
    const rr0 = rainRippleField(wpXZ, t);
    const rrX = rainRippleField(wpXZ.add(vec2(re, 0.0)), t);
    const rrZ = rainRippleField(wpXZ.add(vec2(0.0, re)), t);
    baseN.x.addAssign(rr0.sub(rrX).mul(3.4).mul(rainFade));
    baseN.z.addAssign(rr0.sub(rrZ).mul(3.4).mul(rainFade));

    // Boat wake crest gradient
    const we = float(0.38);
    const wL = sampleWake(wpXZ.sub(vec2(we, 0.0))).x;
    const wR = sampleWake(wpXZ.add(vec2(we, 0.0))).x;
    const wD = sampleWake(wpXZ.sub(vec2(0.0, we))).x;
    const wU = sampleWake(wpXZ.add(vec2(0.0, we))).x;
    baseN.x.addAssign(wL.sub(wR).mul(0.68));
    baseN.z.addAssign(wD.sub(wU).mul(0.68));

    return normalize(baseN);
  });

  const mat = new THREE.MeshBasicNodeMaterial();
  mat.transparent = true;
  mat.depthWrite = false;
  mat.side = THREE.DoubleSide;
  mat.fog = false; // Replaced by exact TSL volumetric height fog + Mie sun in-scattering below!

  mat.positionNode = Fn(() => {
    const wp = positionLocal;
    const depth = sampleBedDepth(wp.xz);
    const swellFade = smoothstep(float(0.05), float(1.4), depth);
    const disp = evaluateGerstnerHeight(wp.xz, uTime).mul(swellFade);
    const wake = sampleWake(wp.xz);
    return vec3(wp.x.add(disp.x), wp.y.add(disp.y).add(wake.x.mul(0.125).mul(swellFade)), wp.z.add(disp.z));
  })();

  reflection.target.rotation.x = -Math.PI / 2;
  reflection.target.position.set(0, 0, 0);

  const reflViewDist = cameraPosition.sub(positionWorld).length();
  const waveNormForRefl = computeWaveNormal(positionWorld.xz, uTime, reflViewDist);
  // Keep distant mountain reflections razor-sharp while preserving crisp capillary wobble close to the boat
  const reflDistAtten = float(1.0).div(max(float(1.0), reflViewDist.mul(0.048)));
  const reflWindSlick = sampleWindGust(positionWorld.xz, uTime);
  const reflDistortScale = uReflDistort.mul(reflDistAtten).mul(mix(float(0.68), float(1.18), reflWindSlick)).mul(mix(float(1.0), float(1.65), uWeatherRain));
  const reflUV = screenUV
    .flipX()
    .add(waveNormForRefl.xz.mul(reflDistortScale.mul(2.15)))
    .clamp(0.002, 0.998);
  reflection.uvNode = reflUV;

  mat.colorNode = Fn(() => {
    const wp = positionWorld;
    const toCam = cameraPosition.sub(wp);
    const viewDist = toCam.length();
    const V = toCam.div(max(viewDist, float(0.001)));

    const N = computeWaveNormal(wp.xz, uTime, viewDist);
    const NdotV = clamp(dot(N, V), float(0.001), float(1.0));
    const windGust = sampleWindGust(wp.xz, uTime);

    const depth = max(sampleBedDepth(wp.xz), float(0.0));
    const opticalDepth = depth.div(max(NdotV, float(0.28)));

    // True per-channel Beer-Lambert RGB light absorption (reds attenuate first, turquoise lingers in shallows)
    const beerTrans = exp(uAbsorption.negate().mul(opticalDepth).mul(0.58));
    const waterBody = mix(uDeep.rgb, uShallow.rgb, clamp(beerTrans, vec3(0.0), vec3(1.0))).toVar();
    // Gently cool & calm water albedo under overcast rain or misty fog
    const weatherShade = mix(vec3(1.0), vec3(0.76, 0.82, 0.86), clamp(uWeatherRain.mul(0.85).add(uWeatherFog.mul(0.28)), float(0.0), float(1.0)));
    waterBody.mulAssign(weatherShade);

    const cloudTrans = sampleCloudShadow(wp);
    const sunDirectVis = clamp(float(1.0).sub(uWeatherRain.mul(0.88)).sub(uWeatherFog.mul(0.42)), float(0.08), float(1.0)).mul(cloudTrans);

    // Rich subsurface forward scattering lighting translucent wave crests toward the sun
    const sunAlignBack = pow(clamp(dot(V.negate(), uSunDir), float(0.0001), float(1.0)), float(4.2));
    const waveHeightEst = clamp(wp.y.mul(9.5).add(0.38), float(0.0), float(1.0));
    const crestScatter = sunAlignBack.mul(waveHeightEst).mul(mix(float(0.35), float(0.92), clamp(float(1.0).sub(uSunDir.y.mul(1.8)), float(0.0), float(1.0))));
    waterBody.addAssign(uScatter.rgb.mul(uSunTint.rgb).mul(crestScatter.mul(0.72).mul(sunDirectVis)));

    // Subtle volumetric in-scatter makes sunlit deep water feel like a translucent body, not flat paint
    const depthScatter = clamp(float(1.0).sub(exp(opticalDepth.mul(-0.42))), float(0.0), float(1.0));
    waterBody.addAssign(uScatter.rgb.mul(depthScatter).mul(0.11).mul(mix(float(0.55), float(1.0), sunDirectVis)));

    // Delicate sunlit shallow-bed caustic webs refracted slightly by wave normal (High/Ultra filament lensing!)
    const shallowMask = smoothstep(float(0.04), float(0.28), depth).mul(float(1.0).sub(smoothstep(float(0.55), float(2.05), depth)));
    const caustUV = wp.xz.add(N.xz.mul(0.26).mul(atmo.realismFactor));
    const causticA = capillaryFbm(caustUV.mul(1.35).add(vec2(uTime.mul(0.18), uTime.mul(0.12))));
    const causticB = capillaryFbm(caustUV.mul(1.92).sub(vec2(uTime.mul(0.14), uTime.mul(-0.16))));
    const causticFilament = float(1.0).sub(abs(causticA.sub(causticB)).mul(2.4)).clamp(float(0.0), float(1.0));
    const causticNet = mix(
      pow(clamp(causticA.mul(causticB).mul(2.8), float(0.0001), float(1.0)), float(3.2)),
      pow(max(causticFilament, float(0.0001)), float(4.6)).mul(0.85).add(pow(clamp(causticA.mul(causticB).mul(2.8), float(0.0001), float(1.0)), float(3.2)).mul(0.55)),
      atmo.realismFactor
    );
    const sunCausticVis = smoothstep(float(0.05), float(0.25), uSunDir.y).mul(sunDirectVis);
    waterBody.addAssign(uSunTint.rgb.mul(uScatter.rgb.add(vec3(0.22))).mul(causticNet.mul(shallowMask).mul(sunCausticVis).mul(0.36).mul(uCausticsEnabled)));

    // Subtle calm-slick vs breezy-chop albedo darkening + cloud-shadow modulation like real outdoor photography
    waterBody.mulAssign(mix(float(0.88), float(1.05), windGust).mul(mix(float(0.74), float(1.0), cloudTrans)));

    // Physically grounded planar reflection with distance/grazing/roughness-driven mip blur
    const reflBlur = clamp(
      viewDist.mul(0.00105)
        .add(float(1.0).sub(NdotV).mul(0.16))
        .add(windGust.mul(0.055))
        .mul(mix(float(0.18), float(1.0), clamp(uRoughness.mul(7.0), float(0.0), float(1.0)))),
      float(0.0),
      float(0.62)
    );
    const reflCenter = (reflection as unknown as { blur: (v: unknown) => { rgb: unknown } }).blur(reflBlur).rgb;
    const reflEdgeCrisp = mix(float(1.0), float(1.12), clamp(float(1.0).sub(NdotV), float(0.0), float(1.0)));
    const analyticSkyRefl = mix(uHorizonRefl.rgb, uZenithRefl.rgb, clamp(NdotV.mul(1.15), float(0.0), float(1.0)));
    const reflColor = mix(analyticSkyRefl, (reflCenter as any).mul(reflEdgeCrisp), uReflEnabled);

    const f0 = float(0.02);
    const fresnel = f0.add(float(1.0).sub(f0).mul(pow(max(float(1.0).sub(NdotV), float(0.0001)), float(5.0))));
    // Wind slicks reflect like polished glass while rippled gusts & rain diffuse naturally
    const effectiveRefl = clamp(fresnel.mul(uReflStrength).mul(mix(float(1.24), float(0.92), windGust)).add(0.045), float(0.025), float(0.985));

    const col = mix(waterBody, reflColor, effectiveRefl).toVar();

    // Subtle shoreline ambient occlusion where shallow water meets banks, rocks & timber
    const shoreAO = mix(float(0.82), float(1.0), smoothstep(float(0.0), float(0.45), depth));
    col.mulAssign(mix(float(1.0), shoreAO, atmo.realismFactor));

    // Physically grounded boat hull contact AO / soft water shadow right beneath the runabout
    const relBoat = wp.xz.sub(uBoatPos);
    const along = dot(relBoat, uBoatFwd);
    const across = relBoat.x.mul(uBoatFwd.y.negate()).add(relBoat.y.mul(uBoatFwd.x));
    const hullEllip = along.div(2.85).mul(along.div(2.85)).add(across.div(1.28).mul(across.div(1.28)));
    const hullShadow = float(1.0).sub(smoothstep(float(0.32), float(1.42), hullEllip));
    col.mulAssign(mix(float(1.0), float(0.46), hullShadow.mul(0.84)));

    // Photographic triple-lobe sun specular path (softens naturally under overcast rain, fog & cloud shadows)
    const H = normalize(uSunDir.add(V));
    const NdotH = max(dot(N, H), float(0.0001));
    const specSparkle = pow(NdotH, mix(float(1280.0), float(340.0), uRoughness.mul(5.0))).mul(8.6);
    const specCore = pow(NdotH, mix(float(320.0), float(120.0), uRoughness.mul(4.0))).mul(1.95);
    const specSheen = pow(NdotH, float(28.0)).mul(0.22);
    const specBroadPath = pow(NdotH, float(90.0)).mul(0.3).mul(mix(float(0.62), float(1.25), windGust));
    // Time-varying micro-glitter: individual facet glints twinkle as capillary wavelets tilt in and out of the sun path
    const twinkleA = vnoise(vec2(wp.x.mul(7.5).add(uTime.mul(2.4)), wp.z.mul(7.5).sub(uTime.mul(1.7))));
    const twinkleB = vnoise(vec2(wp.x.mul(19.0).sub(uTime.mul(3.1)), wp.z.mul(19.0).add(uTime.mul(2.3))));
    const twinkle = clamp(twinkleA.mul(0.62).add(twinkleB.mul(0.38)).mul(1.9).sub(0.35), float(0.0), float(1.7));
    const microGlitter = pow(NdotH, float(2600.0))
      .mul(18.0)
      .mul(twinkle)
      .mul(atmo.realismFactor)
      .mul(mix(float(0.3), float(1.2), windGust));
    const sunVis = smoothstep(float(0.02), float(0.14), uSunDir.y).mul(sunDirectVis);
    const coreColor = mix(uSunTint.rgb, vec3(1.0, 0.99, 0.96), float(0.5));
    const sheenColor = uSunTint.rgb.mul(vec3(1.06, 0.97, 0.88));
    col.addAssign(
      coreColor.mul(specSparkle.mul(mix(float(0.66), float(1.44), windGust)).add(specCore).add(microGlitter))
        .add(sheenColor.mul(specSheen.add(specBroadPath)))
        .mul(sunVis)
        .mul(effectiveRefl.add(0.22))
    );

    // Interactive boat wake foam + delicate dual-scale organic breaking shore contact lace
    const wake = sampleWake(wp.xz);
    const foamNoise = capillaryFbm(wp.xz.mul(1.95).add(vec2(uTime.mul(0.13), uTime.mul(-0.08))));
    const foamFine = vnoise(wp.xz.mul(5.4).sub(vec2(uTime.mul(0.1), uTime.mul(0.09))));
    const wakeFoam = smoothstep(
      float(0.16),
      float(0.74),
      wake.y.mul(0.74).add(foamNoise.mul(0.34)).add(foamFine.mul(0.13))
    ).mul(wake.y.mul(1.42));

    const shoreBand = float(1.0).sub(smoothstep(float(0.0), uShoreFoamWidth.mul(1.12), depth));
    const shoreWave = sin(depth.mul(13.0).sub(uTime.mul(1.65))).mul(0.5).add(0.5);
    const shoreWave2 = sin(depth.mul(27.0).add(uTime.mul(2.15))).mul(0.5).add(0.5);
    const laceMask = smoothstep(float(0.42), float(0.84), foamNoise.mul(0.64).add(foamFine.mul(0.34)).add(shoreWave.mul(0.18)).add(shoreWave2.mul(0.08)));
    const shoreFoam = shoreBand
      .mul(laceMask)
      .mul(smoothstep(float(0.0), float(0.045), depth))
      .mul(0.44);

    const totalFoam = clamp(wakeFoam.add(shoreFoam), float(0.0), float(0.9));
    const foamLit = uFoamCol.rgb.mul(float(0.78).add(max(dot(N, uSunDir), float(0.0)).mul(0.34).mul(sunDirectVis)));
    col.assign(mix(col, foamLit, totalFoam));

    // Apply exact analytic volumetric height fog + Mie sun in-scattering (above water)
    const aboveWaterColor = applyVolumetricFog(col);

    // Physical Snell's Window + Total Internal Reflection when viewing water surface from BELOW!
    const downDir = V.negate(); // points from camera to surface
    const upCos = clamp(dot(downDir, N), float(0.0), float(1.0));
    const snellWindow = smoothstep(float(0.58), float(0.76), upCos);
    const snellRing = smoothstep(float(0.46), float(0.62), upCos).mul(float(1.0).sub(smoothstep(float(0.62), float(0.78), upCos)));
    const underSunGlow = pow(clamp(dot(downDir, uSunDir), float(0.0001), float(1.0)), float(12.0)).mul(2.4);
    const skyThroughSurface = mix(uHorizonRefl.rgb, uZenithRefl.rgb, clamp(upCos, float(0.0), float(1.0)))
      .mul(1.18)
      .add(uSunTint.rgb.mul(underSunGlow));
    const rippleShimmer = causticNet.mul(0.52).add(0.48);
    const tirColor = mix(uDeep.rgb, uShallow.rgb, float(0.32)).mul(rippleShimmer.mul(0.85));
    const undersideCol = mix(tirColor, skyThroughSurface.mul(float(0.86).add(causticNet.mul(0.4))), snellWindow)
      .add(uSunTint.rgb.mul(snellRing.mul(0.28)))
      .add(uFoamCol.rgb.mul(totalFoam.mul(0.45)));
    const underFogT = float(1.0).sub(exp(viewDist.negate().mul(0.068)));
    const underFinal = mix(undersideCol, uDeep.rgb.mul(0.92).add(uShallow.rgb.mul(0.24)), clamp(underFogT, float(0.0), float(0.96)));

    return mix(aboveWaterColor, underFinal, uCamSubmerged);
  })();

  mat.opacityNode = Fn(() => {
    const wp = positionWorld;
    const toCam = cameraPosition.sub(wp);
    const V = toCam.div(max(toCam.length(), float(0.001)));
    const depth = max(sampleBedDepth(wp.xz), float(0.0));
    const opticalDepth = depth.div(max(V.y, float(0.28)));
    const avgExtinct = uAbsorption.x.add(uAbsorption.y).add(uAbsorption.z).div(3.0);
    const bodyOpacity = float(1.0).sub(exp(avgExtinct.negate().mul(opticalDepth).mul(1.22)));
    const edgeFeather = smoothstep(float(0.0), float(0.16), depth);
    const wake = sampleWake(wp.xz);
    const fresnelAlpha = pow(max(float(1.0).sub(clamp(V.y, float(0.0), float(1.0))), float(0.0001)), float(4.0)).mul(0.58);
    const aboveAlpha = clamp(max(bodyOpacity, fresnelAlpha).add(wake.y.mul(0.65)).mul(edgeFeather), float(0.0), float(0.99));
    return mix(aboveAlpha, float(0.92), uCamSubmerged);
  })();

  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = 'water_surface';
  mesh.add(reflection.target);
  mesh.renderOrder = 2;

  return {
    mesh,
    reflectionNode: reflection,
    update: (dt, elapsedTime, boatX, boatZ, heading, speed, throttle, sunDir, sunTint) => {
      uTime.value = elapsedTime;
      uSunDir.value.copy(sunDir);
      uSunTint.value.copy(sunTint);
      uBoatPos.value.set(boatX, boatZ);
      uBoatFwd.value.set(-Math.sin(heading), -Math.cos(heading));
      wakeSim.update(dt, boatX, boatZ, heading, speed, throttle);
      uWakeCenter.value.copy(wakeSim.center);
    },
    setQuality: (high: boolean) => {
      reflection.reflector.resolutionScale = high ? 1.0 : 0.6;
    },
    applySettings: (reflectionEnabled: boolean, reflectionScale: number, causticsEnabled: boolean) => {
      reflectionActive = reflectionEnabled;
      uReflEnabled.value = reflectionEnabled ? 1.0 : 0.0;
      uCausticsEnabled.value = causticsEnabled ? 1.0 : 0.0;
      if (reflectionEnabled) {
        const clamped = Math.max(0.2, Math.min(1.25, reflectionScale));
        reflection.reflector.resolutionScale = clamped;
      }
    },
    setWeatherFactors: (rainFactor: number, fogFactor: number) => {
      uWeatherRain.value = Math.max(0, Math.min(1, rainFactor));
      uWeatherFog.value = Math.max(0, Math.min(1, fogFactor));
    },
    setUnderwaterMode: (submergedFactor: number) => {
      camSubmergedNow = Math.max(0, Math.min(1, submergedFactor));
      uCamSubmerged.value = camSubmergedNow;
    },
    stampSwimmer: (x: number, z: number, speed: number, dt: number) => {
      wakeSim.stampSwimmer(x, z, speed, dt);
      uWakeCenter.value.copy(wakeSim.center);
    },
    resetWake: (x: number, z: number) => {
      wakeSim.reset(x, z);
      uWakeCenter.value.set(x, z);
    },
    dispose: () => {
      geo.dispose();
      mat.dispose();
      wakeSim.dispose();
      reflection.dispose();
    },
  };
}
