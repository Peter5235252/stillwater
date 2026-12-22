import * as THREE from 'three/webgpu';
import { mulberry32 } from './locations';

// ---------------------------------------------------------------------------
// Tileable Periodic Noise Helpers (zero visible UV seams!)
// ---------------------------------------------------------------------------

function hashPeriodic(ix: number, iy: number, period: number, seed: number): number {
  const px = ((ix % period) + period) % period;
  const py = ((iy % period) + period) % period;
  let h = Math.imul(px, 374761393) + Math.imul(py, 668265263) + Math.imul(seed, 1442695041);
  h = (h ^ (h >>> 13)) | 0;
  h = Math.imul(h, 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function periodicNoise(u: number, v: number, period: number, seed: number): number {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  let fx = x - ix;
  let fy = y - iy;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  const a = hashPeriodic(ix, iy, period, seed);
  const b = hashPeriodic(ix + 1, iy, period, seed);
  const c = hashPeriodic(ix, iy + 1, period, seed);
  const d = hashPeriodic(ix + 1, iy + 1, period, seed);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

function periodicFbm(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let p = basePeriod;
  for (let i = 0; i < octaves; i++) {
    sum += periodicNoise(u, v, p, seed + i * 79) * amp;
    norm += amp;
    amp *= 0.5;
    p *= 2;
  }
  return sum / norm;
}

function periodicRidged(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let p = basePeriod;
  for (let i = 0; i < octaves; i++) {
    const n = 1 - Math.abs(periodicNoise(u, v, p, seed + i * 107) * 2 - 1);
    sum += n * n * amp;
    norm += amp;
    amp *= 0.5;
    p *= 2;
  }
  return sum / norm;
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}

function makeNormalFromHeight(height: Float32Array, size: number, strength: number): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  const idx = (x: number, y: number) => (((y + size) % size) * size + ((x + size) % size));
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const hL = height[idx(x - 1, y)];
      const hR = height[idx(x + 1, y)];
      const hD = height[idx(x, y - 1)];
      const hU = height[idx(x, y + 1)];
      const dx = (hL - hR) * strength;
      const dy = (hD - hU) * strength;
      const dz = 1.0;
      const inv = 1 / Math.hypot(dx, dy, dz);
      const o = (y * size + x) * 4;
      out[o] = clampByte((dx * inv * 0.5 + 0.5) * 255);
      out[o + 1] = clampByte((dy * inv * 0.5 + 0.5) * 255);
      out[o + 2] = clampByte((dz * inv * 0.5 + 0.5) * 255);
      out[o + 3] = 255;
    }
  }
  return out;
}

function configureTexture(
  tex: THREE.Texture,
  isColor: boolean,
  anisotropy: number,
  wrap: THREE.Wrapping = THREE.RepeatWrapping
): THREE.Texture {
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = wrap;
  tex.wrapT = wrap;
  tex.anisotropy = Math.min(16, anisotropy);
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

export interface PBRTextureSet {
  map: THREE.DataTexture;
  normalMap: THREE.DataTexture;
  roughnessMap: THREE.DataTexture;
  dispose: () => void;
}

function createPBRSet(
  size: number,
  albedoData: Uint8Array,
  heightData: Float32Array,
  roughData: Uint8Array,
  normalStrength: number,
  anisotropy: number
): PBRTextureSet {
  const normalData = makeNormalFromHeight(heightData, size, normalStrength);

  const map = new THREE.DataTexture(albedoData, size, size, THREE.RGBAFormat);
  const normalMap = new THREE.DataTexture(normalData, size, size, THREE.RGBAFormat);
  const roughnessMap = new THREE.DataTexture(roughData, size, size, THREE.RGBAFormat);

  configureTexture(map, true, anisotropy);
  configureTexture(normalMap, false, anisotropy);
  configureTexture(roughnessMap, false, anisotropy);

  return {
    map,
    normalMap,
    roughnessMap,
    dispose: () => {
      map.dispose();
      normalMap.dispose();
      roughnessMap.dispose();
    },
  };
}

// ---------------------------------------------------------------------------
// High-Resolution Procedural PBR Material Textures
// ---------------------------------------------------------------------------

export function generateRockPBR(size: number, seed: number, anisotropy: number): PBRTextureSet {
  const albedo = new Uint8Array(size * size * 4);
  const height = new Float32Array(size * size);
  const rough = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      // Domain-warped stratified granite/limestone fractures
      const wx = u + (periodicFbm(u, v, 4, 3, seed + 5) - 0.5) * 0.14;
      const wy = v + (periodicFbm(u, v, 4, 3, seed + 19) - 0.5) * 0.12;
      const strata = Math.sin((wy * 9 + periodicFbm(wx, wy, 4, 3, seed + 31) * 2.2) * Math.PI * 2) * 0.5 + 0.5;
      const cracks = periodicRidged(wx, wy, 6, 4, seed + 53);
      const grain = periodicFbm(u, v, 16, 4, seed + 91);
      const fine = periodicNoise(u, v, 64, seed + 137);
      const lichen = Math.max(0, periodicFbm(u, v, 8, 3, seed + 173) - 0.62) * 2.6;

      const h = strata * 0.25 + cracks * 0.45 + grain * 0.2 + fine * 0.1;
      const idx = y * size + x;
      height[idx] = h;

      // Cracks darken into natural ambient occlusion crevices
      const ao = 0.58 + 0.42 * Math.min(1, cracks * 1.15 + 0.1);
      let r = (130 + (grain - 0.5) * 34 + (strata - 0.5) * 22 + (fine - 0.5) * 18) * ao;
      let g = (132 + (grain - 0.5) * 32 + (strata - 0.5) * 20 + (fine - 0.5) * 16) * ao;
      let b = (128 + (grain - 0.5) * 28 + (strata - 0.5) * 18 + (fine - 0.5) * 18) * ao;

      // Subtle cool olive-gray alpine lichen patches
      if (lichen > 0) {
        const l = Math.min(0.45, lichen);
        r = r * (1 - l) + 108 * l;
        g = g * (1 - l) + 118 * l;
        b = b * (1 - l) + 92 * l;
      }

      const o = idx * 4;
      albedo[o] = clampByte(r);
      albedo[o + 1] = clampByte(g);
      albedo[o + 2] = clampByte(b);
      albedo[o + 3] = 255;

      const rv = clampByte((0.76 + (1 - cracks) * 0.18 + (fine - 0.5) * 0.12) * 255);
      rough[o] = rv;
      rough[o + 1] = rv;
      rough[o + 2] = rv;
      rough[o + 3] = 255;
    }
  }

  return createPBRSet(size, albedo, height, rough, 7.5, anisotropy);
}

export function generateSoilPBR(size: number, seed: number, isSwamp: boolean, anisotropy: number): PBRTextureSet {
  const albedo = new Uint8Array(size * size * 4);
  const height = new Float32Array(size * size);
  const rough = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const macro = periodicFbm(u, v, 4, 4, seed + 7);
      const med = periodicFbm(u, v, 12, 3, seed + 43);
      const pebbles = periodicRidged(u, v, 18, 3, seed + 89);
      const micro = periodicNoise(u, v, 64, seed + 127);

      const h = macro * 0.35 + med * 0.25 + pebbles * 0.25 + micro * 0.15;
      const idx = y * size + x;
      height[idx] = h;

      let r: number, g: number, b: number;
      if (isSwamp) {
        // Rich dark humus, peat, twigs & damp olive moss
        r = 68 + (macro - 0.5) * 28 + (med - 0.5) * 22 + (micro - 0.5) * 14;
        g = 62 + (macro - 0.5) * 26 + (med - 0.5) * 24 + (micro - 0.5) * 12;
        b = 40 + (macro - 0.5) * 16 + (med - 0.5) * 14 + (micro - 0.5) * 10;
      } else {
        // Alpine gravel, pine needle duff & mossy grit
        r = 108 + (macro - 0.5) * 32 + (pebbles - 0.5) * 38 + (micro - 0.5) * 18;
        g = 102 + (macro - 0.5) * 30 + (pebbles - 0.5) * 34 + (micro - 0.5) * 18;
        b = 84 + (macro - 0.5) * 24 + (pebbles - 0.5) * 28 + (micro - 0.5) * 16;
      }

      const o = idx * 4;
      albedo[o] = clampByte(r);
      albedo[o + 1] = clampByte(g);
      albedo[o + 2] = clampByte(b);
      albedo[o + 3] = 255;

      const rv = clampByte(((isSwamp ? 0.68 : 0.86) + (1 - pebbles) * 0.14) * 255);
      rough[o] = rv;
      rough[o + 1] = rv;
      rough[o + 2] = rv;
      rough[o + 3] = 255;
    }
  }

  return createPBRSet(size, albedo, height, rough, 5.2, anisotropy);
}

export function generateBarkPBR(
  size: number,
  kind: 'conifer' | 'birch' | 'cypress' | 'willow',
  seed: number,
  anisotropy: number
): PBRTextureSet {
  const albedo = new Uint8Array(size * size * 4);
  const height = new Float32Array(size * size);
  const rough = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const o = idx * 4;

      if (kind === 'birch') {
        // Creamy papery white bark with dark horizontal lenticels & fissured base knots
        const paper = periodicFbm(u * 1.0, v * 2.0, 6, 4, seed + 13);
        const streak = periodicFbm(u * 1.0, v * 8.0, 12, 3, seed + 47);
        const lenticel = Math.max(0, 1 - Math.abs(streak - 0.5) * 16) * (periodicNoise(u, v * 4, 8, seed + 99) > 0.35 ? 1 : 0);
        const knot = Math.max(0, periodicFbm(u * 2, v * 2, 4, 3, seed + 151) - 0.68) * 3.0;
        const dark = Math.min(1, lenticel * 0.88 + knot * 0.9);

        height[idx] = 0.72 - dark * 0.45 + (paper - 0.5) * 0.12;
        albedo[o] = clampByte((216 + (paper - 0.5) * 24) * (1 - dark) + 46 * dark);
        albedo[o + 1] = clampByte((210 + (paper - 0.5) * 22) * (1 - dark) + 42 * dark);
        albedo[o + 2] = clampByte((196 + (paper - 0.5) * 24) * (1 - dark) + 38 * dark);
        albedo[o + 3] = 255;

        const rv = clampByte((0.72 + dark * 0.22) * 255);
        rough[o] = rv;
        rough[o + 1] = rv;
        rough[o + 2] = rv;
        rough[o + 3] = 255;
      } else {
        // Furrowed fibrous vertical bark (scaled per species)
        const warp = (periodicFbm(u, v, 4, 3, seed + 17) - 0.5) * (kind === 'cypress' ? 0.05 : 0.09);
        const furrowFreq = kind === 'cypress' ? 22 : kind === 'willow' ? 16 : 12;
        const ridge = periodicRidged(u + warp, v * 0.35, furrowFreq, 4, seed + 41);
        const plate = periodicFbm(u + warp * 0.5, v * 0.7, 8, 3, seed + 83);
        const fine = periodicNoise(u, v, 64, seed + 131);
        const mossPatch = kind === 'cypress' || kind === 'willow'
          ? Math.max(0, periodicFbm(u, v, 6, 3, seed + 211) - 0.62) * 2.2
          : 0;

        const h = ridge * 0.65 + plate * 0.25 + fine * 0.1;
        height[idx] = h;
        const ao = 0.48 + 0.52 * ridge;

        let baseR: number, baseG: number, baseB: number;
        if (kind === 'cypress') {
          baseR = 112; baseG = 98; baseB = 82;
        } else if (kind === 'willow') {
          baseR = 88; baseG = 78; baseB = 64;
        } else {
          baseR = 96; baseG = 72; baseB = 54;
        }

        let r = (baseR + (plate - 0.5) * 28 + (fine - 0.5) * 14) * ao;
        let g = (baseG + (plate - 0.5) * 24 + (fine - 0.5) * 12) * ao;
        let b = (baseB + (plate - 0.5) * 18 + (fine - 0.5) * 12) * ao;

        if (mossPatch > 0) {
          const m = Math.min(0.55, mossPatch);
          r = r * (1 - m) + 74 * m;
          g = g * (1 - m) + 92 * m;
          b = b * (1 - m) + 46 * m;
        }

        albedo[o] = clampByte(r);
        albedo[o + 1] = clampByte(g);
        albedo[o + 2] = clampByte(b);
        albedo[o + 3] = 255;

        const rv = clampByte((0.8 + (1 - ridge) * 0.16) * 255);
        rough[o] = rv;
        rough[o + 1] = rv;
        rough[o + 2] = rv;
        rough[o + 3] = 255;
      }
    }
  }

  return createPBRSet(size, albedo, height, rough, kind === 'birch' ? 3.2 : 8.5, anisotropy);
}

export function generateWoodPlankPBR(
  size: number,
  kind: 'mahogany' | 'teak',
  seed: number,
  anisotropy: number
): PBRTextureSet {
  const albedo = new Uint8Array(size * size * 4);
  const height = new Float32Array(size * size);
  const rough = new Uint8Array(size * size * 4);

  const plankCount = kind === 'mahogany' ? 10 : 12;

  for (let y = 0; y < size; y++) {
    const v = y / size;
    const plankF = v * plankCount;
    const plankIdx = Math.floor(plankF);
    const localV = plankF - plankIdx;
    // Caulking seam between strips
    const seamDist = Math.min(localV, 1 - localV);
    const isSeam = seamDist < 0.038;
    const plankTone = (hashPeriodic(plankIdx, 3, 64, seed) - 0.5) * 0.22;

    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const o = idx * 4;

      const grainWarp = periodicFbm(u + plankIdx * 0.37, v * 0.5, 4, 3, seed + plankIdx * 17) * 0.14;
      const ring = Math.sin(((u * 1.4 + grainWarp) * 14 + localV * 3.8) * Math.PI * 2) * 0.5 + 0.5;
      const fineFiber = periodicNoise(u * 2, v * 16, 24, seed + 83);
      const streak = periodicFbm(u, v * 4, 8, 3, seed + 131);

      if (isSeam) {
        height[idx] = 0.05;
        albedo[o] = kind === 'mahogany' ? 28 : 26;
        albedo[o + 1] = kind === 'mahogany' ? 16 : 22;
        albedo[o + 2] = kind === 'mahogany' ? 12 : 18;
        albedo[o + 3] = 255;
        const rv = 215;
        rough[o] = rv;
        rough[o + 1] = rv;
        rough[o + 2] = rv;
        rough[o + 3] = 255;
      } else {
        const edgeRound = Math.min(1, seamDist / 0.12);
        height[idx] = 0.7 + edgeRound * 0.18 + ring * 0.08 + fineFiber * 0.04;
        const gVal = ring * 0.55 + streak * 0.3 + fineFiber * 0.15;

        if (kind === 'mahogany') {
          // Deep luminous varnished mahogany / cedar red-amber
          const m = 0.8 + gVal * 0.36 + plankTone;
          albedo[o] = clampByte(118 * m);
          albedo[o + 1] = clampByte(49 * m);
          albedo[o + 2] = clampByte(26 * m);
        } else {
          // Warm honeyed weathered teak deck
          const m = 0.82 + gVal * 0.3 + plankTone;
          albedo[o] = clampByte(142 * m);
          albedo[o + 1] = clampByte(106 * m);
          albedo[o + 2] = clampByte(68 * m);
        }
        albedo[o + 3] = 255;

        const rv = kind === 'mahogany'
          ? clampByte((0.16 + (1 - gVal) * 0.11) * 255)
          : clampByte((0.46 + (1 - gVal) * 0.24) * 255);
        rough[o] = rv;
        rough[o + 1] = rv;
        rough[o + 2] = rv;
        rough[o + 3] = 255;
      }
    }
  }

  return createPBRSet(size, albedo, height, rough, kind === 'mahogany' ? 2.2 : 3.2, anisotropy);
}

export function generateLeatherPBR(size: number, seed: number, anisotropy: number): PBRTextureSet {
  const albedo = new Uint8Array(size * size * 4);
  const height = new Float32Array(size * size);
  const rough = new Uint8Array(size * size * 4);

  for (let y = 0; y < size; y++) {
    const v = y / size;
    for (let x = 0; x < size; x++) {
      const u = x / size;
      const idx = y * size + x;
      const o = idx * 4;
      const grain = periodicRidged(u, v, 32, 3, seed + 19);
      const crease = periodicFbm(u, v, 6, 3, seed + 61);
      // Subtle stitched cushion tuck grid
      const tu = Math.abs(((u * 3) % 1) - 0.5) * 2;
      const seam = Math.pow(Math.max(0, 1 - tu), 8) * -0.15;

      height[idx] = 0.65 + grain * 0.22 + crease * 0.12 + seam;
      const ao = 0.8 + grain * 0.2 + seam * 1.1;
      albedo[o] = clampByte((92 + (crease - 0.5) * 18) * ao);
      albedo[o + 1] = clampByte((56 + (crease - 0.5) * 14) * ao);
      albedo[o + 2] = clampByte((36 + (crease - 0.5) * 10) * ao);
      albedo[o + 3] = 255;

      const rv = clampByte((0.48 + (1 - grain) * 0.18) * 255);
      rough[o] = rv;
      rough[o + 1] = rv;
      rough[o + 2] = rv;
      rough[o + 3] = 255;
    }
  }
  return createPBRSet(size, albedo, height, rough, 2.8, anisotropy);
}

// ---------------------------------------------------------------------------
// High-Detail Alpha-Tested Botanical Foliage Cards (Zero blobs/spheres/cones!)
// ---------------------------------------------------------------------------

function makeCanvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  // Force a software 2D backing store so canvas pixels stay readable for WebGPU texture upload
  // (GPU-accelerated 2D canvases can read back blank under Vulkan/ANGLE on some drivers).
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.clearRect(0, 0, size, size);
  return [c, ctx];
}

function finalizeCard(canvas: HTMLCanvasElement, anisotropy: number): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  configureTexture(tex, true, anisotropy, THREE.ClampToEdgeWrapping);
  return tex;
}

/**
 * Derives a tangent-space normal map from an alpha-tested botanical card.
 * Uses alpha-weighted luminance as a height field so needles, leaves and
 * blades catch directional light with fine micro-relief instead of reading
 * as flat decals.
 */
export function generateCardNormalTexture(
  cardCanvas: HTMLCanvasElement,
  anisotropy: number,
  strength = 2.1
): THREE.CanvasTexture {
  const size = Math.min(512, cardCanvas.width);
  const work = document.createElement('canvas');
  work.width = size;
  work.height = size;
  const ctx = work.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(cardCanvas, 0, 0, size, size);
  const src = ctx.getImageData(0, 0, size, size).data;

  const height = new Float32Array(size * size);
  for (let i = 0; i < size * size; i++) {
    const o = i * 4;
    const a = src[o + 3] / 255;
    const lum = (src[o] * 0.2126 + src[o + 1] * 0.7152 + src[o + 2] * 0.0722) / 255;
    // Fade height out where the card is transparent so edges stay smooth
    height[i] = a * (0.55 + lum * 0.45);
  }

  const out = new Uint8Array(size * size * 4);
  const h = (x: number, y: number) => height[Math.max(0, Math.min(size - 1, y)) * size + Math.max(0, Math.min(size - 1, x))];
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (h(x + 1, y) - h(x - 1, y)) * strength;
      const dy = (h(x, y + 1) - h(x, y - 1)) * strength;
      let nx = -dx;
      let ny = -dy;
      let nz = 1.0;
      const inv = 1 / Math.hypot(nx, ny, nz);
      nx *= inv;
      ny *= inv;
      nz *= inv;
      const o = (y * size + x) * 4;
      out[o] = Math.round((nx * 0.5 + 0.5) * 255);
      out[o + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      out[o + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      out[o + 3] = 255;
    }
  }

  // Flip Y when drawing the DataTexture-style buffer into a canvas-backed texture
  const outCanvas = document.createElement('canvas');
  outCanvas.width = size;
  outCanvas.height = size;
  const outCtx = outCanvas.getContext('2d', { willReadFrequently: true })!;
  const img = outCtx.createImageData(size, size);
  img.data.set(out);
  outCtx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(outCanvas);
  configureTexture(tex, false, anisotropy, THREE.ClampToEdgeWrapping);
  return tex;
}

/**
 * Conifer spray (spruce / pine) — layered woody twig with hundreds of crisp radiating needles
 */
export function generateConiferCard(kind: 'spruce' | 'pine', anisotropy: number): THREE.CanvasTexture {
  const S = 1024;
  const k = S / 512;
  const [c, ctx] = makeCanvas(S);
  const rand = mulberry32(kind === 'spruce' ? 3011 : 4027);

  // Subtle dark woody central stem + forked sub-twigs
  const drawBranch = (x0: number, y0: number, angle: number, len: number, width: number, depth: number) => {
    const x1 = x0 + Math.cos(angle) * len;
    const y1 = y0 + Math.sin(angle) * len;

    ctx.strokeStyle = depth === 0 ? '#4d3a28' : '#58442f';
    ctx.lineWidth = width * k;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();

    // Paint dense crisp needles along the twig
    const needleSteps = Math.floor(len * (kind === 'spruce' ? 0.28 : 0.22));
    for (let i = 0; i < needleSteps; i++) {
      const t = i / Math.max(1, needleSteps - 1);
      const bx = x0 + (x1 - x0) * t;
      const by = y0 + (y1 - y0) * t;
      const count = kind === 'spruce' ? 2 : 3;
      for (let side = -1; side <= 1; side += 2) {
        for (let k = 0; k < count; k++) {
          const nAng = angle + side * (0.42 + rand() * 0.65) + (rand() - 0.5) * 0.16;
          const nLen = (kind === 'spruce' ? 18 + rand() * 22 : 30 + rand() * 34) * k * (1.0 - t * 0.25);
          const tipX = bx + Math.cos(nAng) * nLen;
          const tipY = by + Math.sin(nAng) * nLen;

          const shade = 0.72 + t * 0.36 + rand() * 0.22;
          const r = clampByte((kind === 'spruce' ? 38 : 48) * shade + rand() * 10);
          const g = clampByte((kind === 'spruce' ? 76 : 86) * shade + rand() * 16);
          const b = clampByte((kind === 'spruce' ? 42 : 44) * shade + rand() * 8);

          ctx.strokeStyle = `rgb(${r},${g},${b})`;
          ctx.lineWidth = (kind === 'spruce' ? 3.2 + rand() * 1.4 : 2.6 + rand() * 1.2) * k;
          ctx.beginPath();
          ctx.moveTo(bx, by);
          ctx.lineTo(tipX, tipY);
          ctx.stroke();
        }
      }
    }

    if (depth < 2) {
      const forks = depth === 0 ? (kind === 'spruce' ? 7 : 6) : 3;
      for (let f = 0; f < forks; f++) {
        const ft = 0.16 + (f / forks) * 0.72 + (rand() - 0.5) * 0.06;
        const side = f % 2 === 0 ? -1 : 1;
        const fx = x0 + (x1 - x0) * ft;
        const fy = y0 + (y1 - y0) * ft;
        const fAng = angle + side * (0.58 + rand() * 0.42);
        const fLen = len * (depth === 0 ? 0.52 * (1.15 - ft * 0.55) : 0.48) * (0.85 + rand() * 0.3);
        drawBranch(fx, fy, fAng, fLen, width * 0.55, depth + 1);
      }
    }
  };

  drawBranch(S * 0.5, S * 0.94, -Math.PI / 2, S * 0.78, 8, 0);
  // Subtle left/right basal sprigs for fuller natural coverage
  drawBranch(S * 0.5, S * 0.88, -Math.PI / 2 - 0.65, S * 0.42, 5, 1);
  drawBranch(S * 0.5, S * 0.88, -Math.PI / 2 + 0.65, S * 0.42, 5, 1);

  return finalizeCard(c, anisotropy);
}

/**
 * Bald cypress feathery pinnate branchlets (soft lime-olive to russet-sage)
 */
export function generateCypressCard(anisotropy: number): THREE.CanvasTexture {
  const S = 1024;
  const k = S / 512;
  const [c, ctx] = makeCanvas(S);
  const rand = mulberry32(6131);

  const drawFeather = (x0: number, y0: number, angle: number, len: number) => {
    const x1 = x0 + Math.cos(angle) * len;
    const y1 = y0 + Math.sin(angle) * len;
    ctx.strokeStyle = '#5a4d36';
    ctx.lineWidth = 2.1 * k;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();

    const pairs = Math.floor(len / (4.1 * k));
    for (let i = 1; i < pairs; i++) {
      const t = i / pairs;
      const px = x0 + (x1 - x0) * t;
      const py = y0 + (y1 - y0) * t;
      const profile = Math.sin(t * Math.PI);
      const lLen = (12 + profile * 21) * k * (0.85 + rand() * 0.3);
      for (let side = -1; side <= 1; side += 2) {
        const ang = angle + side * (1.08 + (rand() - 0.5) * 0.28);
        const shade = 0.74 + t * 0.28 + rand() * 0.24;
        const r = clampByte(94 * shade + rand() * 16);
        const g = clampByte(118 * shade + rand() * 18);
        const b = clampByte(54 * shade + rand() * 10);
        ctx.strokeStyle = `rgb(${r},${g},${b})`;
        ctx.lineWidth = (2.15 + rand() * 0.95) * k;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px + Math.cos(ang) * lLen, py + Math.sin(ang) * lLen);
        ctx.stroke();
      }
    }
  };

  for (let i = 0; i < 11; i++) {
    const a = -Math.PI / 2 + (i / 10 - 0.5) * 1.65 + (rand() - 0.5) * 0.14;
    const len = (175 + rand() * 135) * k * (1 - Math.abs(i - 5) * 0.065);
    drawFeather(S * 0.5 + (rand() - 0.5) * 34 * k, S * 0.91 - rand() * 52 * k, a, len);
  }
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (rand() - 0.5) * 2.05;
    drawFeather(S * 0.5 + (rand() - 0.5) * 120 * k, S * 0.66 + (rand() - 0.5) * 95 * k, a, (118 + rand() * 98) * k);
  }

  return finalizeCard(c, anisotropy);
}

/**
 * Birch serrated ovate leaf twig cluster
 */
export function generateBirchCard(anisotropy: number): THREE.CanvasTexture {
  const S = 1024;
  const k = S / 512;
  const [c, ctx] = makeCanvas(S);
  const rand = mulberry32(7211);

  ctx.strokeStyle = '#534334';
  ctx.lineWidth = 4 * k;
  ctx.beginPath();
  ctx.moveTo(S * 0.5, S * 0.95);
  ctx.quadraticCurveTo(S * 0.48, S * 0.55, S * 0.52, S * 0.14);
  ctx.stroke();

  const leafCount = 112;
  for (let i = 0; i < leafCount; i++) {
    const a = rand() * Math.PI * 2;
    const rad = Math.pow(rand(), 0.62) * S * 0.37;
    const lx = S * 0.5 + Math.cos(a) * rad;
    const ly = S * 0.48 + Math.sin(a) * rad * 1.06;
    const lAng = a + (rand() - 0.5) * 0.9;
    const lw = (16 + rand() * 16) * k;
    const lh = (26 + rand() * 26) * k;

    const shade = 0.72 + (1 - ly / S) * 0.32 + rand() * 0.24;
    const autumnTouch = rand() > 0.84 ? 1 : 0;
    const r = clampByte((autumnTouch ? 176 : 92) * shade);
    const g = clampByte((autumnTouch ? 156 : 122) * shade);
    const b = clampByte((autumnTouch ? 58 : 54) * shade);

    ctx.save();
    ctx.translate(lx, ly);
    ctx.rotate(lAng);
    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.beginPath();
    ctx.moveTo(0, -lh * 0.5);
    ctx.bezierCurveTo(lw * 0.75, -lh * 0.18, lw * 0.6, lh * 0.45, 0, lh * 0.52);
    ctx.bezierCurveTo(-lw * 0.6, lh * 0.45, -lw * 0.75, -lh * 0.18, 0, -lh * 0.5);
    ctx.fill();
    // Midrib vein
    ctx.strokeStyle = `rgba(180,200,110,0.28)`;
    ctx.lineWidth = 1.1 * k;
    ctx.beginPath();
    ctx.moveTo(0, -lh * 0.42);
    ctx.lineTo(0, lh * 0.46);
    ctx.stroke();
    ctx.restore();
  }

  return finalizeCard(c, anisotropy);
}

/**
 * Weeping willow drooping curtains of narrow lance-shaped leaves
 */
export function generateWillowCard(anisotropy: number): THREE.CanvasTexture {
  const S = 1024;
  const k = S / 512;
  const [c, ctx] = makeCanvas(S);
  const rand = mulberry32(8317);

  const strands = 24;
  for (let s = 0; s < strands; s++) {
    const sx = S * (0.06 + (s / (strands - 1)) * 0.88) + (rand() - 0.5) * 14 * k;
    const len = S * (0.56 + rand() * 0.42);
    const sway = (rand() - 0.5) * 34 * k;

    ctx.strokeStyle = '#6c743c';
    ctx.lineWidth = 1.65 * k;
    ctx.beginPath();
    ctx.moveTo(sx, 0);
    ctx.quadraticCurveTo(sx + sway * 0.5, len * 0.5, sx + sway, len);
    ctx.stroke();

    const leaves = Math.floor(len / (10.5 * k));
    for (let i = 0; i < leaves; i++) {
      const t = i / leaves;
      const lx = sx + sway * t * t;
      const ly = t * len;
      const side = i % 2 === 0 ? -1 : 1;
      const lAng = Math.PI / 2 + side * (0.28 + rand() * 0.42);
      const ll = (24 + rand() * 22) * k;
      const lw = (3.1 + rand() * 2.0) * k;
      const shade = 0.7 + (1 - t) * 0.34 + rand() * 0.22;
      const r = clampByte(106 * shade + rand() * 10);
      const g = clampByte(130 * shade + rand() * 12);
      const b = clampByte(58 * shade + rand() * 8);

      ctx.save();
      ctx.translate(lx, ly);
      ctx.rotate(lAng - Math.PI / 2);
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.quadraticCurveTo(lw * 1.4, ll * 0.42, 0, ll);
      ctx.quadraticCurveTo(-lw * 1.4, ll * 0.42, 0, 0);
      ctx.fill();
      ctx.strokeStyle = `rgba(170,192,102,0.28)`;
      ctx.lineWidth = 0.8 * k;
      ctx.beginPath();
      ctx.moveTo(0, ll * 0.08);
      ctx.lineTo(0, ll * 0.88);
      ctx.stroke();
      ctx.restore();
    }
  }

  return finalizeCard(c, anisotropy);
}

/**
 * Draped hanging Spanish moss curtain (feathery silver-sage Tillandsia strands)
 */
export function generateSpanishMossCard(anisotropy: number): THREE.CanvasTexture {
  const S = 1024;
  const k = S / 512;
  const [c, ctx] = makeCanvas(S);
  const rand = mulberry32(9413);

  const strands = 34;
  for (let s = 0; s < strands; s++) {
    const startX = S * (0.09 + (s / (strands - 1)) * 0.82) + (rand() - 0.5) * 16 * k;
    const distCenter = Math.abs(startX / S - 0.5) * 2;
    const maxLen = S * (0.95 - distCenter * 0.34) * (0.62 + rand() * 0.44);
    let x = startX;
    let y = 0;
    const segs = Math.floor(maxLen / (8.2 * k));
    for (let i = 0; i < segs; i++) {
      const t = i / segs;
      const nx = x + Math.sin(i * 0.82 + s * 1.9) * 3.8 * k + (rand() - 0.5) * 2.5 * k;
      const ny = y + 8.4 * k;
      const alpha = Math.max(0.14, (1 - Math.pow(t, 2.7)) * (0.72 + rand() * 0.28));
      const shade = 0.78 + rand() * 0.28 - t * 0.14;
      const r = clampByte(142 * shade);
      const g = clampByte(148 * shade);
      const b = clampByte(118 * shade);
      ctx.strokeStyle = `rgba(${r},${g},${b},${alpha.toFixed(2)})`;
      ctx.lineWidth = (3.8 + rand() * 2.6) * k * (1 - t * 0.55);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(nx, ny);
      ctx.stroke();

      // Curly side scale-leaves characteristic of Tillandsia usneoides
      if (rand() > 0.24) {
        const side = rand() > 0.5 ? 1 : -1;
        ctx.lineWidth = 1.65 * k * (1 - t * 0.38);
        ctx.beginPath();
        ctx.moveTo(nx, ny);
        const cx = nx + side * (5 + rand() * 9) * k;
        const cy = ny + (2 + rand() * 6) * k;
        ctx.quadraticCurveTo(cx, cy, cx + side * 3 * k, cy - 2 * k + rand() * 5 * k);
        ctx.stroke();
      }
      x = nx;
      y = ny;
    }
  }

  return finalizeCard(c, anisotropy);
}

/**
 * Photographic lens dirt & dust transmission map (greyscale-ish with warm/cool smudges,
 * fine dust specks and faint cleaning scratches). Used to scatter bloom & flare on the lens.
 */
export function generateLensDirtTexture(): THREE.CanvasTexture {
  const S = 1024;
  const [c, ctx] = makeCanvas(S);
  const rand = mulberry32(12039);
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, S, S);

  // Large soft out-of-focus smudges / fingerprint oils
  for (let i = 0; i < 30; i++) {
    const x = rand() * S;
    const y = rand() * S;
    const r = (45 + rand() * 190) * (S / 1024);
    const a = 0.05 + rand() * 0.2;
    const tint = rand() > 0.5 ? '255,244,226' : '210,228,255';
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(${tint},${a.toFixed(3)})`);
    g.addColorStop(0.5, `rgba(${tint},${(a * 0.42).toFixed(3)})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(
      x,
      y,
      r * (0.65 + rand() * 0.85),
      r * (0.32 + rand() * 0.55),
      rand() * Math.PI,
      0,
      Math.PI * 2
    );
    ctx.fill();
  }

  // Fine dust particles
  for (let i = 0; i < 650; i++) {
    const x = rand() * S;
    const y = rand() * S;
    const r = (0.5 + rand() * 2.6) * (S / 1024);
    const a = 0.08 + rand() * 0.42;
    ctx.fillStyle = `rgba(255,246,230,${a.toFixed(3)})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Faint curved cleaning scratches
  for (let i = 0; i < 20; i++) {
    const x = rand() * S;
    const y = rand() * S;
    const len = 90 + rand() * 420;
    const ang = (rand() - 0.5) * 1.1 + (rand() > 0.5 ? 0 : Math.PI / 2);
    ctx.strokeStyle = `rgba(255,250,240,${(0.04 + rand() * 0.1).toFixed(3)})`;
    ctx.lineWidth = (0.6 + rand() * 1.3) * (S / 1024);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(
      x + Math.cos(ang) * len * 0.5 + (rand() - 0.5) * 46,
      y + Math.sin(ang) * len * 0.5 + (rand() - 0.5) * 46,
      x + Math.cos(ang) * len,
      y + Math.sin(ang) * len
    );
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Meadow grass tuft card — dense arching blades with occasional dry straw tips & seed heads
 */
export function generateGrassCard(anisotropy: number): THREE.CanvasTexture {
  const S = 512;
  const [c, ctx] = makeCanvas(S);
  const rand = mulberry32(6612);

  const blades = 150;
  for (let i = 0; i < blades; i++) {
    const baseX = S * (0.08 + rand() * 0.84);
    const baseY = S * (0.98 - rand() * 0.06);
    const len = S * (0.3 + rand() * 0.58);
    const lean = (rand() - 0.5) * S * 0.34 + (baseX - S * 0.5) * 0.28;
    const tipX = baseX + lean;
    const tipY = baseY - len;
    const dry = rand() > 0.8;
    const shade = 0.68 + rand() * 0.46;
    const r = clampByte((dry ? 140 : 66) * shade + rand() * 12);
    const g = clampByte((dry ? 132 : 96) * shade + rand() * 16);
    const b = clampByte((dry ? 62 : 40) * shade + rand() * 8);
    const w = (2.2 + rand() * 3.4) * (S / 512);

    ctx.strokeStyle = `rgb(${r},${g},${b})`;
    ctx.lineWidth = w;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(baseX, baseY);
    ctx.quadraticCurveTo(baseX + lean * 0.22, baseY - len * 0.58, tipX, tipY);
    ctx.stroke();

    // faint sunlit midrib highlight
    if (rand() > 0.55) {
      ctx.strokeStyle = `rgba(205,220,140,0.22)`;
      ctx.lineWidth = w * 0.42;
      ctx.beginPath();
      ctx.moveTo(baseX, baseY - len * 0.12);
      ctx.quadraticCurveTo(baseX + lean * 0.22, baseY - len * 0.58, tipX, tipY);
      ctx.stroke();
    }

    // delicate seed heads on tallest stalks
    if (rand() > 0.86) {
      ctx.strokeStyle = `rgba(196,172,108,0.85)`;
      ctx.lineWidth = w * 0.85;
      ctx.beginPath();
      ctx.moveTo(tipX, tipY);
      ctx.lineTo(tipX + (rand() - 0.5) * 14, tipY - 16 - rand() * 20);
      ctx.stroke();
    }
  }

  return finalizeCard(c, anisotropy);
}

/**
 * Cattail reed cluster card (tall slender arched blades + velvety brown cylindrical heads)
 */
export function generateCattailCard(anisotropy: number): THREE.CanvasTexture {
  const S = 512;
  const [c, ctx] = makeCanvas(S);
  const rand = mulberry32(4411);

  // Tapered arching marsh blades
  for (let i = 0; i < 18; i++) {
    const bx = S * 0.5 + (rand() - 0.5) * 145;
    const h = S * (0.62 + rand() * 0.35);
    const lean = (bx - S * 0.5) * 0.9 + (rand() - 0.5) * 65;
    const w = 10 + rand() * 8;
    const dry = rand() > 0.72;
    const shade = 0.72 + rand() * 0.32;
    const r = clampByte((dry ? 148 : 88) * shade);
    const g = clampByte((dry ? 124 : 112) * shade);
    const b = clampByte((dry ? 62 : 52) * shade);

    ctx.fillStyle = `rgb(${r},${g},${b})`;
    ctx.beginPath();
    ctx.moveTo(bx - w * 0.5, S);
    ctx.quadraticCurveTo(bx + lean * 0.32 - w * 0.3, S - h * 0.55, bx + lean, S - h);
    ctx.quadraticCurveTo(bx + lean * 0.32 + w * 0.3, S - h * 0.55, bx + w * 0.5, S);
    ctx.closePath();
    ctx.fill();
  }

  // 3 classic velvety dark brown cattail flower spikes (Typha)
  for (let k = 0; k < 3; k++) {
    const bx = S * (0.32 + k * 0.18) + (rand() - 0.5) * 24;
    const topY = S * (0.12 + rand() * 0.12);
    const lean = (rand() - 0.5) * 32;
    // Stalk
    ctx.strokeStyle = '#6f7e3c';
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(bx, S);
    ctx.quadraticCurveTo(bx + lean * 0.5, S * 0.55, bx + lean, topY);
    ctx.stroke();

    // Dark velvety seed head
    ctx.strokeStyle = '#4a2b17';
    ctx.lineWidth = 19;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(bx + lean * 0.88, topY + 26);
    ctx.lineTo(bx + lean * 0.96, topY + 112);
    ctx.stroke();

    // Subtle sunlit edge highlight along seed head
    ctx.strokeStyle = 'rgba(138,88,46,0.55)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(bx + lean * 0.88 - 5, topY + 30);
    ctx.lineTo(bx + lean * 0.96 - 5, topY + 108);
    ctx.stroke();
  }

  return finalizeCard(c, anisotropy);
}

/**
 * Notched lily pad with radial veins, waxy rim blush & organic surface speckle
 */
export function generateLilyPadCard(anisotropy: number): THREE.CanvasTexture {
  const S = 1024;
  const k = S / 512;
  const [c, ctx] = makeCanvas(S);
  const cx = S * 0.5;
  const cy = S * 0.5;
  const R = S * 0.46;
  const rand = mulberry32(5521);

  // Full disc background painted with radial veins so sculpted 3D notched pad geometry maps 1:1 with zero edge clipping!
  const grad = ctx.createRadialGradient(cx, cy, 4 * k, cx, cy, R);
  grad.addColorStop(0, '#6c8744');
  grad.addColorStop(0.55, '#415f2d');
  grad.addColorStop(0.88, '#364924');
  grad.addColorStop(1, '#5d422d');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, S, S);

  // Radiating primary & forked secondary branching veins
  for (let v = 0; v < 26; v++) {
    const a = (v / 26) * Math.PI * 2;
    const midX = cx + Math.cos(a + 0.03) * R * 0.5;
    const midY = cy + Math.sin(a + 0.03) * R * 0.5;
    const endX = cx + Math.cos(a) * R * 0.99;
    const endY = cy + Math.sin(a) * R * 0.99;
    ctx.strokeStyle = 'rgba(148,176,102,0.38)';
    ctx.lineWidth = 2.4 * k;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.quadraticCurveTo(midX, midY, endX, endY);
    ctx.stroke();

    // Forked outer vein branches
    for (const side of [-1, 1]) {
      const fa = a + side * 0.16;
      ctx.strokeStyle = 'rgba(136,164,90,0.24)';
      ctx.lineWidth = 1.25 * k;
      ctx.beginPath();
      ctx.moveTo(midX, midY);
      ctx.lineTo(cx + Math.cos(fa) * R * 0.92, cy + Math.sin(fa) * R * 0.92);
      ctx.stroke();
    }
  }

  // Subtle organic algae/mineral flecks & warm bronze edge blotches
  for (let f = 0; f < 360; f++) {
    const a = rand() * Math.PI * 2;
    const rr = Math.pow(rand(), 0.72) * R * 0.96;
    ctx.fillStyle =
      rand() > 0.58
        ? 'rgba(96,68,36,0.22)'
        : rand() > 0.25
        ? 'rgba(154,184,108,0.16)'
        : 'rgba(60,44,24,0.18)';
    ctx.beginPath();
    ctx.arc(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, (1.8 + rand() * 5.8) * k, 0, Math.PI * 2);
    ctx.fill();
  }

  return finalizeCard(c, anisotropy);
}

/**
 * Mottled duckweed / pond algae floating patch texture
 */
export function generateDuckweedCard(anisotropy: number): THREE.CanvasTexture {
  const S = 512;
  const [c, ctx] = makeCanvas(S);
  const rand = mulberry32(6619);

  for (let i = 0; i < 650; i++) {
    const a = rand() * Math.PI * 2;
    const r = Math.pow(rand(), 0.72) * S * 0.42;
    const x = S * 0.5 + Math.cos(a) * r + (rand() - 0.5) * 18;
    const y = S * 0.5 + Math.sin(a) * r + (rand() - 0.5) * 18;
    const pr = 3 + rand() * 7;
    const gShade = 0.75 + rand() * 0.35;
    ctx.fillStyle = `rgba(${clampByte(92 * gShade)},${clampByte(124 * gShade)},${clampByte(48 * gShade)},${(0.65 + rand() * 0.32).toFixed(2)})`;
    ctx.beginPath();
    ctx.ellipse(x, y, pr, pr * (0.72 + rand() * 0.45), rand() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }

  return finalizeCard(c, anisotropy);
}

/**
 * Soft radial cloud / mist / pollen puff texture
 */
export function generateSoftPuffTexture(anisotropy: number): THREE.CanvasTexture {
  const S = 256;
  const [c, ctx] = makeCanvas(S);
  const g = ctx.createRadialGradient(S * 0.5, S * 0.5, 0, S * 0.5, S * 0.5, S * 0.5);
  g.addColorStop(0, 'rgba(255,255,255,0.92)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.48)');
  g.addColorStop(0.7, 'rgba(255,255,255,0.12)');
  g.addColorStop(1, 'rgba(255,255,255,0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, S, S);
  return finalizeCard(c, anisotropy);
}

// ---------------------------------------------------------------------------
// Shared Texture Cache (allocated once at startup, cleanly disposed on unmount)
// ---------------------------------------------------------------------------

export interface TextureLibrary {
  rock: PBRTextureSet;
  soilLake: PBRTextureSet;
  soilSwamp: PBRTextureSet;
  barkConifer: PBRTextureSet;
  barkBirch: PBRTextureSet;
  barkCypress: PBRTextureSet;
  barkWillow: PBRTextureSet;
  mahogany: PBRTextureSet;
  teak: PBRTextureSet;
  leather: PBRTextureSet;
  cardSpruce: THREE.CanvasTexture;
  cardPine: THREE.CanvasTexture;
  cardCypress: THREE.CanvasTexture;
  cardBirch: THREE.CanvasTexture;
  cardWillow: THREE.CanvasTexture;
  cardSpanishMoss: THREE.CanvasTexture;
  cardCattail: THREE.CanvasTexture;
  cardGrass: THREE.CanvasTexture;
  cardLilyPad: THREE.CanvasTexture;
  cardDuckweed: THREE.CanvasTexture;
  cardSpruceNormal: THREE.CanvasTexture;
  cardPineNormal: THREE.CanvasTexture;
  cardCypressNormal: THREE.CanvasTexture;
  cardBirchNormal: THREE.CanvasTexture;
  cardWillowNormal: THREE.CanvasTexture;
  cardSpanishMossNormal: THREE.CanvasTexture;
  cardCattailNormal: THREE.CanvasTexture;
  cardGrassNormal: THREE.CanvasTexture;
  softPuff: THREE.CanvasTexture;
  lensDirt: THREE.CanvasTexture;
  dispose: () => void;
}

export function buildTextureLibrary(maxAnisotropy: number): TextureLibrary {
  const pbrSize = 512; // Fast startup (<200ms) while rich multi-octave detail looks razor-sharp with triplanar + anisotropy
  const heroSize = 1024;
  const rock = generateRockPBR(heroSize, 101, maxAnisotropy);
  const soilLake = generateSoilPBR(pbrSize, 202, false, maxAnisotropy);
  const soilSwamp = generateSoilPBR(pbrSize, 303, true, maxAnisotropy);
  const barkConifer = generateBarkPBR(pbrSize, 'conifer', 404, maxAnisotropy);
  const barkBirch = generateBarkPBR(pbrSize, 'birch', 505, maxAnisotropy);
  const barkCypress = generateBarkPBR(heroSize, 'cypress', 606, maxAnisotropy);
  const barkWillow = generateBarkPBR(heroSize, 'willow', 707, maxAnisotropy);
  const mahogany = generateWoodPlankPBR(heroSize, 'mahogany', 808, maxAnisotropy);
  const teak = generateWoodPlankPBR(pbrSize, 'teak', 909, maxAnisotropy);
  const leather = generateLeatherPBR(pbrSize, 1010, maxAnisotropy);

  const cardSpruce = generateConiferCard('spruce', maxAnisotropy);
  const cardPine = generateConiferCard('pine', maxAnisotropy);
  const cardCypress = generateCypressCard(maxAnisotropy);
  const cardBirch = generateBirchCard(maxAnisotropy);
  const cardWillow = generateWillowCard(maxAnisotropy);
  const cardSpanishMoss = generateSpanishMossCard(maxAnisotropy);
  const cardCattail = generateCattailCard(maxAnisotropy);
  const cardGrass = generateGrassCard(maxAnisotropy);
  const cardLilyPad = generateLilyPadCard(maxAnisotropy);
  const cardDuckweed = generateDuckweedCard(maxAnisotropy);
  // Tangent-space micro-relief derived from each botanical card's silhouette/luminance
  const cardSpruceNormal = generateCardNormalTexture(cardSpruce.image as HTMLCanvasElement, maxAnisotropy, 2.3);
  const cardPineNormal = generateCardNormalTexture(cardPine.image as HTMLCanvasElement, maxAnisotropy, 2.1);
  const cardCypressNormal = generateCardNormalTexture(cardCypress.image as HTMLCanvasElement, maxAnisotropy, 1.9);
  const cardBirchNormal = generateCardNormalTexture(cardBirch.image as HTMLCanvasElement, maxAnisotropy, 2.0);
  const cardWillowNormal = generateCardNormalTexture(cardWillow.image as HTMLCanvasElement, maxAnisotropy, 1.8);
  const cardSpanishMossNormal = generateCardNormalTexture(cardSpanishMoss.image as HTMLCanvasElement, maxAnisotropy, 1.7);
  const cardCattailNormal = generateCardNormalTexture(cardCattail.image as HTMLCanvasElement, maxAnisotropy, 1.8);
  const cardGrassNormal = generateCardNormalTexture(cardGrass.image as HTMLCanvasElement, maxAnisotropy, 1.9);
  const softPuff = generateSoftPuffTexture(maxAnisotropy);
  const lensDirt = generateLensDirtTexture();

  return {
    rock,
    soilLake,
    soilSwamp,
    barkConifer,
    barkBirch,
    barkCypress,
    barkWillow,
    mahogany,
    teak,
    leather,
    cardSpruce,
    cardPine,
    cardCypress,
    cardBirch,
    cardWillow,
    cardSpanishMoss,
    cardCattail,
    cardGrass,
    cardLilyPad,
    cardDuckweed,
    cardSpruceNormal,
    cardPineNormal,
    cardCypressNormal,
    cardBirchNormal,
    cardWillowNormal,
    cardSpanishMossNormal,
    cardCattailNormal,
    cardGrassNormal,
    softPuff,
    lensDirt,
    dispose: () => {
      rock.dispose();
      soilLake.dispose();
      soilSwamp.dispose();
      barkConifer.dispose();
      barkBirch.dispose();
      barkCypress.dispose();
      barkWillow.dispose();
      mahogany.dispose();
      teak.dispose();
      leather.dispose();
      cardSpruce.dispose();
      cardPine.dispose();
      cardCypress.dispose();
      cardBirch.dispose();
      cardWillow.dispose();
      cardSpanishMoss.dispose();
      cardCattail.dispose();
      cardGrass.dispose();
      cardLilyPad.dispose();
      cardDuckweed.dispose();
      cardSpruceNormal.dispose();
      cardPineNormal.dispose();
      cardCypressNormal.dispose();
      cardBirchNormal.dispose();
      cardWillowNormal.dispose();
      cardSpanishMossNormal.dispose();
      cardCattailNormal.dispose();
      cardGrassNormal.dispose();
      softPuff.dispose();
      lensDirt.dispose();
    },
  };
}
