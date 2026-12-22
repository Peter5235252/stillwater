import * as THREE from 'three/webgpu';
import {
  Fn,
  vec2,
  vec3,
  vec4,
  float,
  uniform,
  texture,
  positionWorld,
  normalWorld,
  normalize,
  mix,
  smoothstep,
  clamp,
  pow,
  abs,
  max,
  sin,
  cos,
  dot,
  time,
  cameraPosition,
  cameraViewMatrix,
} from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { LocationConfig, TerrainSampler, fbm2D, mulberry32 } from './locations';
import { TextureLibrary } from './textures';
import { AtmosphereUniforms, buildCloudShadowSampler } from './atmosphere';
import {
  SceneCullingManager,
  computeCombinedLocalBounds,
  createBoxMatchedLogLod1,
  createBoxMatchedRockLod1,
  createBoxMatchedRockLod2,
} from './culling';

export interface TerrainSystem {
  group: THREE.Group;
  terrainMesh: THREE.Mesh;
  heightmapTexture: THREE.DataTexture;
  heightMin: number;
  heightMax: number;
  worldSize: number;
  rockObstacles: Array<{ x: number; z: number; radius: number; topY?: number; kind?: 'rock' | 'tree' | 'log' | 'knee' }>;
  updateSun: (sunDir: THREE.Vector3) => void;
  dispose: () => void;
}

/**
 * Generates a high-precision baked heightfield texture (normalized to [heightMin, heightMax])
 * so water optics, depth absorption, shoreline foam, and caustics run natively on WebGPU.
 */
function bakeHeightmapTexture(
  loc: LocationConfig,
  sampler: TerrainSampler,
  res = 256
): { texture: THREE.DataTexture; minH: number; maxH: number } {
  const raw = new Float32Array(res * res);
  let minH = Infinity;
  let maxH = -Infinity;
  const half = loc.worldSize * 0.5;

  for (let y = 0; y < res; y++) {
    const vz = (y / (res - 1)) * loc.worldSize - half;
    for (let x = 0; x < res; x++) {
      const vx = (x / (res - 1)) * loc.worldSize - half;
      const h = sampler.heightAt(vx, vz);
      raw[y * res + x] = h;
      if (h < minH) minH = h;
      if (h > maxH) maxH = h;
    }
  }

  // Pack 16-bit precision across R (high byte) + G (low byte) for artifact-free shallow gradients!
  const range = Math.max(0.01, maxH - minH);
  const data = new Uint8Array(res * res * 4);
  for (let i = 0; i < res * res; i++) {
    const n = clamp01((raw[i] - minH) / range);
    const v16 = Math.round(n * 65535);
    const hi = (v16 >> 8) & 0xff;
    const lo = v16 & 0xff;
    const o = i * 4;
    data[o] = hi;
    data[o + 1] = lo;
    data[o + 2] = 0;
    data[o + 3] = 255;
  }

  const tex = new THREE.DataTexture(data, res, res, THREE.RGBAFormat);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;

  return { texture: tex, minH, maxH };
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function normalizeGeo(raw: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = raw.index ? raw.toNonIndexed() : raw.clone();
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  if (!g.getAttribute('uv')) {
    const cnt = g.getAttribute('position').count;
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(cnt * 2), 2));
  }
  for (const key of Object.keys(g.attributes)) {
    if (key !== 'position' && key !== 'normal' && key !== 'uv') {
      g.deleteAttribute(key);
    }
  }
  return g;
}

function mergeParts(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const norm = geos.map((g) => normalizeGeo(g));
  const merged = mergeGeometries(norm, false);
  norm.forEach((g) => g.dispose());
  if (!merged) throw new Error('Failed to merge terrain prop geometry');
  return merged;
}

/**
 * Builds a high-poly multi-octave displaced smooth boulder geometry with crisp bedding ridges.
 */
function buildBoulderGeometry(seed: number): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(1, 44, 32);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const n1 = fbm2D(x * 1.45 + seed, z * 1.45 + y * 1.12, seed, 4);
    const n2 = fbm2D(x * 3.2 - y * 1.6, z * 3.2 + seed * 0.5, seed + 41, 3);
    const ridge = 1 - Math.abs(fbm2D(x * 2.35 + y * 0.85, z * 2.35 - seed * 0.3, seed + 97, 3) * 2 - 1);
    const strata = Math.sin(y * 8.2 + n1 * 2.8) * 0.038;
    const scale = 0.82 + n1 * 0.28 + n2 * 0.1 + ridge * 0.08 + strata;
    const ySquash = y < 0 ? 0.54 : 0.72;
    pos.setXYZ(i, x * scale * 1.16, y * scale * ySquash, z * scale * 0.96);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a sculpted irregular worn river cobble geometry (never a plain sphere).
 */
function buildCobbleGeometry(seed: number): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(0.18, 20, 14);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const n = fbm2D(x * 8.5 + seed, z * 8.5 + y * 6.0, seed, 3);
    const s = 0.86 + n * 0.24;
    pos.setXYZ(i, x * s * 1.28, y * s * (y < 0 ? 0.36 : 0.48), z * s * 0.94);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a high-detail fallen cypress log with flared root end, broken branch stubs, and mossy crest caps.
 */
function buildFallenLogParts(seed: number): { woodGeo: THREE.BufferGeometry; mossGeo: THREE.BufferGeometry } {
  const rand = mulberry32(seed);
  const woodParts: THREE.BufferGeometry[] = [];
  const mossParts: THREE.BufferGeometry[] = [];
  const pts: THREE.Vector3[] = [];
  const len = 4.9 + rand() * 2.6;
  for (let i = 0; i <= 9; i++) {
    const t = i / 9;
    pts.push(
      new THREE.Vector3(
        (t - 0.5) * len,
        Math.sin(t * Math.PI) * 0.2 + (rand() - 0.5) * 0.12,
        Math.sin(t * Math.PI * 1.45 + seed) * 0.32
      )
    );
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  const trunk = new THREE.TubeGeometry(curve, 36, 0.26, 20, false);
  const pos = trunk.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const t = clamp01(x / len + 0.5);
    const taper = 1.32 * (1 - t * 0.58) + Math.pow(Math.max(0, 1 - t * 4), 2.0) * 0.3;
    const p = curve.getPointAt(t);
    const dy = pos.getY(i) - p.y;
    const dz = pos.getZ(i) - p.z;
    const ang = Math.atan2(dy, dz);
    const flute = Math.sin(ang * 6 + t * 4.5 + seed) * 0.055 + Math.cos(ang * 9 - t * 2.0) * 0.025;
    const n = fbm2D(x * 1.9, pos.getZ(i) * 5.2, seed + 17, 3) * 0.075;
    pos.setY(i, p.y + dy * (taper + n + flute));
    pos.setZ(i, p.z + dz * (taper + n + flute));
  }
  trunk.computeVertexNormals();
  woodParts.push(trunk);

  // 3 broken jagged branch stubs sprouting along the fallen trunk
  for (let b = 0; b < 3; b++) {
    const bt = 0.25 + b * 0.24 + (rand() - 0.5) * 0.08;
    const base = curve.getPointAt(bt);
    const bLen = 0.65 + rand() * 0.72;
    const side = b % 2 === 0 ? 1 : -1;
    const bCurve = new THREE.CatmullRomCurve3([
      base.clone(),
      base.clone().add(new THREE.Vector3((rand() - 0.3) * 0.25, 0.26 + rand() * 0.22, side * bLen * 0.5)),
      base.clone().add(new THREE.Vector3((rand() - 0.2) * 0.45, 0.48 + rand() * 0.35, side * bLen)),
    ]);
    const stub = new THREE.TubeGeometry(bCurve, 10, 0.075 - b * 0.012, 10, false);
    const sp = stub.attributes.position as THREE.BufferAttribute;
    for (let k = 0; k < sp.count; k++) {
      const dist = Math.hypot(sp.getX(k) - base.x, sp.getY(k) - base.y, sp.getZ(k) - base.z);
      const tf = clamp01(dist / Math.max(0.1, bLen));
      const p = bCurve.getPointAt(tf);
      const sh = 1.0 - tf * 0.62;
      sp.setXYZ(k, p.x + (sp.getX(k) - p.x) * sh, p.y + (sp.getY(k) - p.y) * sh, p.z + (sp.getZ(k) - p.z) * sh);
    }
    stub.computeVertexNormals();
    woodParts.push(stub);
  }

  // Sculpted plush moss cushions clinging irregularly along the damp upper ridge of the log
  for (let m = 0; m < 9; m++) {
    const mt = 0.1 + m * 0.095 + (rand() - 0.5) * 0.035;
    const mp = curve.getPointAt(mt);
    const cushion = new THREE.SphereGeometry(0.19 + rand() * 0.1, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.56);
    cushion.scale(1.15 + rand() * 0.5, 0.34 + rand() * 0.18, 0.82 + rand() * 0.24);
    cushion.translate(mp.x, mp.y + 0.17 + (1 - mt) * 0.06, mp.z + (rand() - 0.5) * 0.09);
    cushion.computeVertexNormals();
    mossParts.push(cushion);
  }

  return { woodGeo: mergeParts(woodParts), mossGeo: mergeParts(mossParts) };
}

/**
 * Builds a gnarled upturned submerged root snag arching out of black swamp water.
 */
function buildRootSnagGeo(seed: number): THREE.BufferGeometry {
  const rand = mulberry32(seed);
  const parts: THREE.BufferGeometry[] = [];
  const mainCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-1.8, -0.55, 0),
    new THREE.Vector3(-0.6, 0.15, 0.18),
    new THREE.Vector3(0.45, 0.55, -0.1),
    new THREE.Vector3(1.25, 1.05, 0.15),
  ]);
  const main = new THREE.TubeGeometry(mainCurve, 24, 0.22, 14, false);
  const mp = main.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < mp.count; i++) {
    const t = clamp01((mp.getX(i) + 1.8) / 3.05);
    const c = mainCurve.getPointAt(t);
    const sc = 1.25 * (1 - t * 0.65);
    mp.setXYZ(i, c.x + (mp.getX(i) - c.x) * sc, c.y + (mp.getY(i) - c.y) * sc, c.z + (mp.getZ(i) - c.z) * sc);
  }
  main.computeVertexNormals();
  parts.push(main);

  // 4 twisted root claws plunging downward & reaching upward from the snag crown
  for (let r = 0; r < 4; r++) {
    const ang = (r / 4) * Math.PI * 2 + rand() * 0.5;
    const base = mainCurve.getPointAt(0.28 + (r % 2) * 0.24);
    const tip = new THREE.Vector3(
      base.x + Math.cos(ang) * (1.05 + rand() * 0.55),
      r < 2 ? -0.65 : 0.72 + rand() * 0.55,
      base.z + Math.sin(ang) * (1.0 + rand() * 0.55)
    );
    const rc = new THREE.CatmullRomCurve3([base, base.clone().lerp(tip, 0.5).add(new THREE.Vector3(0, 0.22, 0)), tip]);
    parts.push(new THREE.TubeGeometry(rc, 12, 0.08 + rand() * 0.03, 9, false));
  }
  return mergeParts(parts);
}

/**
 * Builds an ancient decaying fluted hollow-center cypress stump (for bayou & slough banks!).
 */
function buildCypressStumpGeo(seed: number): THREE.BufferGeometry {
  const rand = mulberry32(seed);
  const segR = 26;
  const segH = 12;
  const H = 1.45 + rand() * 0.7;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let hi = 0; hi <= segH; hi++) {
    const t = hi / segH;
    for (let ri = 0; ri <= segR; ri++) {
      const u = ri / segR;
      const theta = u * Math.PI * 2;
      const flare = Math.pow(Math.max(0, 1 - t * 1.45), 2.0) * 0.62;
      const flute = 1 + 0.28 * Math.pow(Math.max(0, 1 - t * 1.2), 1.3) * (0.5 + 0.5 * Math.sin(theta * 7 + Math.sin(theta * 3) * 0.5));
      const r = (0.54 + flare) * flute;
      // Jagged splintered diagonal break along top rim!
      const jag = t > 0.85 ? (Math.sin(theta * 5 + seed) * 0.14 + Math.cos(theta * 9) * 0.08 + Math.sin(theta) * 0.2) * ((t - 0.85) / 0.15) : 0;
      positions.push(Math.cos(theta) * r, -0.45 + t * H + jag, Math.sin(theta) * r);
      uvs.push(u * 2.0, t * 2.0);
    }
  }
  const stride = segR + 1;
  for (let hi = 0; hi < segH; hi++) {
    for (let ri = 0; ri < segR; ri++) {
      const a = hi * stride + ri;
      const b = (hi + 1) * stride + ri;
      const c = (hi + 1) * stride + ri + 1;
      const d = hi * stride + ri + 1;
      indices.push(a, b, d, b, c, d);
    }
  }
  // Slightly sunken weathered cap inside the broken rim
  const centerIdx = positions.length / 3;
  positions.push(0, -0.45 + H * 0.78, 0);
  uvs.push(0.5, 0.5);
  const topRing = segH * stride;
  for (let ri = 0; ri < segR; ri++) {
    indices.push(topRing + ri, centerIdx, topRing + ri + 1);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

// Procedural animated underwater caustic pattern in TSL
const causticPattern = Fn(([wp, t]: [any, any]) => {
  const p1 = wp.mul(0.55).add(vec2(t.mul(0.28), t.mul(0.19)));
  const p2 = wp.mul(0.83).add(vec2(t.mul(-0.22), t.mul(0.31)));
  const a = sin(p1.x.mul(3.1).add(cos(p1.y.mul(2.7).add(t.mul(0.7)))));
  const b = sin(p2.y.mul(3.6).add(cos(p2.x.mul(2.9).sub(t.mul(0.85)))));
  const c = abs(a.add(b)).mul(0.5);
  return pow(clamp(float(1.0).sub(c), float(0.0001), float(1.0)), float(4.2));
});

export function createTerrainSystem(
  loc: LocationConfig,
  sampler: TerrainSampler,
  textures: TextureLibrary,
  sunDirInit: THREE.Vector3,
  atmo: AtmosphereUniforms,
  culling?: SceneCullingManager,
  trailClearings?: Array<{ x: number; z: number; radius: number }>
): TerrainSystem {
  const group = new THREE.Group();
  group.name = 'terrain_system';
  const disposables: Array<{ dispose: () => void }> = [];
  const clearings = trailClearings ?? [];
  const inClearing = (x: number, z: number, pad = 0): boolean => {
    for (let i = 0; i < clearings.length; i++) {
      const c = clearings[i];
      const dx = x - c.x;
      const dz = z - c.z;
      const r = c.radius + pad;
      if (dx * dx + dz * dz < r * r) return true;
    }
    return false;
  };

  const { texture: heightmapTexture, minH, maxH } = bakeHeightmapTexture(loc, sampler, 512);
  disposables.push(heightmapTexture);

  // Build continuous heightfield terrain mesh
  const geo = new THREE.PlaneGeometry(loc.worldSize, loc.worldSize, loc.terrainSegments, loc.terrainSegments);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    pos.setY(i, sampler.heightAt(x, z));
  }
  geo.computeVertexNormals();
  disposables.push(geo);

  const pal = loc.terrain;
  const soilSet = loc.biome === 'swamp' ? textures.soilSwamp : textures.soilLake;
  const rockSet = textures.rock;

  const uBedLow = uniform(new THREE.Color(pal.bedLow));
  const uBedHigh = uniform(new THREE.Color(pal.bedHigh));
  const uWetShore = uniform(new THREE.Color(pal.wetShore));
  const uSoil = uniform(new THREE.Color(pal.soil));
  const uMoss = uniform(new THREE.Color(pal.moss));
  const uRock = uniform(new THREE.Color(pal.rock));
  const uScree = uniform(new THREE.Color(pal.scree));
  const uSnow = uniform(new THREE.Color(pal.snow));
  const uSnowElev = uniform(pal.snowElevation);
  const uTriScale = uniform(pal.triplanarScale);
  const uRockStart = uniform(pal.rockSlopeStart);
  const uRockEnd = uniform(pal.rockSlopeEnd);
  const uWetBand = uniform(pal.wetBandHeight);
  const uCausticStrength = uniform(loc.water.causticStrength);
  const uSunDir = uniform(sunDirInit.clone());
  const uSunTint = uniform(new THREE.Color(loc.sky.sunTint));
  const uWaterScatter = uniform(new THREE.Color(loc.water.shallowColor));
  const uLitterTint = uniform(
    new THREE.Color(loc.biome === 'swamp' ? '#5d4a2b' : loc.id === 'redstone-gorge' ? '#8e5e32' : '#7d5a30')
  );

  // Explicit triplanar rock sampler (WGSL TSL with zero UV stretching on steep cliffs)
  const triplanarRock = Fn(([wp, wn, scale]: [any, any, any]) => {
    const blend = pow(max(abs(wn), vec3(0.0001)), vec3(4.0));
    const bw = blend.div(max(blend.x.add(blend.y).add(blend.z), float(0.0001)));
    const cx = texture(rockSet.map, wp.zy.mul(scale)).rgb;
    const cy = texture(rockSet.map, wp.xz.mul(scale)).rgb;
    const cz = texture(rockSet.map, wp.xy.mul(scale)).rgb;
    return cx.mul(bw.x).add(cy.mul(bw.y)).add(cz.mul(bw.z));
  });

  const triplanarSoil = Fn(([wp, wn, scale]: [any, any, any]) => {
    const blend = pow(max(abs(wn), vec3(0.0001)), vec3(3.0));
    const bw = blend.div(max(blend.x.add(blend.y).add(blend.z), float(0.0001)));
    const cx = texture(soilSet.map, wp.zy.mul(scale)).rgb;
    const cy = texture(soilSet.map, wp.xz.mul(scale)).rgb;
    const cz = texture(soilSet.map, wp.xy.mul(scale)).rgb;
    return cx.mul(bw.x).add(cy.mul(bw.y)).add(cz.mul(bw.z));
  });

  // World-space triplanar normal perturbation (zero UV tangents, zero stretching on vertical granite cliffs!)
  const sampleCloudShadow = buildCloudShadowSampler(atmo);

  const triplanarNormalOffset = Fn(([nMap, wp, wn, scale]: [any, any, any, any]) => {
    const blend = pow(max(abs(wn), vec3(0.0001)), vec3(4.0));
    const bw = blend.div(max(blend.x.add(blend.y).add(blend.z), float(0.0001)));
    const nx = texture(nMap, wp.zy.mul(scale)).rgb.mul(2.0).sub(1.0);
    const ny = texture(nMap, wp.xz.mul(scale)).rgb.mul(2.0).sub(1.0);
    const nz = texture(nMap, wp.xy.mul(scale)).rgb.mul(2.0).sub(1.0);
    return vec3(float(0.0), nx.y, nx.x).mul(bw.x)
      .add(vec3(ny.x, float(0.0), ny.y).mul(bw.y))
      .add(vec3(nz.x, nz.y, float(0.0)).mul(bw.z));
  });

  const triplanarRough = Fn(([rMap, wp, wn, scale]: [any, any, any, any]) => {
    const blend = pow(max(abs(wn), vec3(0.0001)), vec3(3.0));
    const bw = blend.div(max(blend.x.add(blend.y).add(blend.z), float(0.0001)));
    const rx = texture(rMap, wp.zy.mul(scale)).r;
    const ry = texture(rMap, wp.xz.mul(scale)).r;
    const rz = texture(rMap, wp.xy.mul(scale)).r;
    return rx.mul(bw.x).add(ry.mul(bw.y)).add(rz.mul(bw.z));
  });

  // World-space macro variation breaks up any repeating texture tiling at all viewing distances!
  const macroVar = Fn(([xz]: [any]) => {
    const a = sin(xz.x.mul(0.043).add(cos(xz.y.mul(0.037)))).mul(0.5).add(0.5);
    const b = sin(xz.y.mul(0.071).sub(cos(xz.x.mul(0.059)))).mul(0.5).add(0.5);
    return a.mul(0.58).add(b.mul(0.42));
  });

  const terrainMat = new THREE.MeshStandardNodeMaterial();
  terrainMat.metalness = 0.0;
  terrainMat.fog = true;

  // Bind subtle directional Mie aerial-perspective + valley cove mist scatter into terrain lighting
  terrainMat.emissiveNode = Fn(() => {
    const viewVec = positionWorld.sub(cameraPosition);
    const dist = viewVec.length();
    const viewDir = viewVec.div(max(dist, float(0.001)));
    const cosTheta = max(dot(viewDir, atmo.sunDir), float(0.0001));
    const lowMist = pow(clamp(float(1.0).sub(max(positionWorld.y, float(0.0)).div(26.0)), float(0.0001), float(1.0)), float(2.2));
    const distFade = clamp(dist.sub(24.0).div(115.0), float(0.0), float(1.0));
    const mie = pow(cosTheta, atmo.scatterPower).mul(atmo.scatterStrength);
    const aerial = atmo.fogColor.rgb.mul(lowMist.mul(distFade).mul(0.22)).add(
      atmo.sunTint.rgb.mul(mie.mul(distFade).mul(0.32))
    );
    return aerial;
  })();

  terrainMat.colorNode = Fn(() => {
    const wp = positionWorld;
    const wn = normalWorld;
    const h = wp.y;
    const slope = float(1.0).sub(clamp(wn.y, float(0.0), float(1.0)));

    const mNoise = macroVar(wp.xz);
    const soilDetail = triplanarSoil(wp, wn, float(0.16));
    // Near-field fine grit/needle-dust octave keeps the ground crisp at boot level instead of blurred 1 cm texels
    const soilFine = triplanarSoil(wp, wn, float(0.66));
    const soilNear = soilDetail.mul(0.56).add(soilFine.mul(0.44));
    const rockDetail = triplanarRock(wp, wn, uTriScale);
    const rockFine = triplanarRock(wp, wn, uTriScale.mul(3.1));
    const rockTex = rockDetail.mul(0.64).add(rockFine.mul(0.36));

    // Procedural cavity/crevice ambient occlusion derived from rock & soil micro-luminance
    const rockLum = dot(rockTex, vec3(0.33, 0.34, 0.33));
    const cavityAO = clamp(pow(max(rockLum.mul(1.28), float(0.0001)), float(1.35)), float(0.46), float(1.12));

    // Submerged bed gradient modulated by soil/pebble micro-texture & crevice AO
    const bedT = smoothstep(float(-6.5), float(-0.08), h);
    const bedCol = mix(uBedLow.rgb, uBedHigh.rgb, bedT).mul(soilDetail.mul(1.38).add(0.26)).toVar();

    // Dual-layer chromatic underwater caustics shimmering across submerged pebbles & sandbars
    const cloudTrans = sampleCloudShadow(wp);
    const cDepthMask = smoothstep(float(-5.4), float(-0.32), h).mul(smoothstep(float(0.06), float(-0.18), h));
    const cR = causticPattern(wp.xz.add(vec2(0.08, 0.0)), time);
    const cG = causticPattern(wp.xz, time);
    const cB = causticPattern(wp.xz.sub(vec2(0.08, 0.04)), time);
    const causticRGB = vec3(cR, cG, cB).mul(cDepthMask).mul(uCausticStrength).mul(cloudTrans);
    const sunAlign = max(dot(wn, uSunDir), float(0.15));
    bedCol.addAssign(uSunTint.rgb.mul(uWaterScatter.rgb).mul(causticRGB.mul(sunAlign).mul(2.35)));

    // Above-water land layers: soil/pine-needle base → moss pockets → rocky scree → steep cliff granite → alpine snow
    const mossBlend = smoothstep(float(0.32), float(0.74), mNoise).mul(float(1.0).sub(smoothstep(float(0.22), float(0.48), slope)));
    // Triplanar soil maps are sRGB-decoded micro-detail; normalize around unity so uSoil drives the true albedo
    const soilDetailGain = soilNear.mul(3.45).add(0.46);
    const groundCol = mix(uSoil.rgb, uMoss.rgb, mossBlend.mul(0.85)).mul(soilDetailGain).toVar();

    // High-elevation talus / scree transition
    const screeMask = smoothstep(uSnowElev.sub(11.0), uSnowElev.sub(1.0), h).mul(smoothstep(float(0.16), float(0.38), slope));
    groundCol.assign(mix(groundCol, uScree.rgb.mul(rockTex.mul(1.32).add(0.26)).mul(cavityAO), screeMask.mul(0.76)));

    // Steep slope triplanar rock cliff blending with crisp crevice AO + stratified geological banding!
    const rockMask = smoothstep(uRockStart, uRockEnd, slope.add(mNoise.sub(0.5).mul(0.09)));
    const strataWave = sin(wp.y.mul(1.85).add(mNoise.mul(3.6))).mul(0.5).add(0.5);
    const strataFine = sin(wp.y.mul(6.4).sub(wp.x.mul(0.14)).add(mNoise.mul(2.1))).mul(0.5).add(0.5);
    const strataTint = mix(vec3(0.84, 0.81, 0.78), vec3(1.12, 1.07, 1.01), strataWave.mul(0.62).add(strataFine.mul(0.38)));
    const lichenMask = smoothstep(float(0.64), float(0.88), mNoise).mul(float(1.0).sub(smoothstep(float(16.0), float(26.0), h)));
    const cliffBase = uRock.rgb.mul(rockTex.mul(1.56).add(0.2)).mul(cavityAO).mul(strataTint);
    const cliffCol = mix(cliffBase, cliffBase.mul(vec3(0.76, 0.86, 0.64)), lichenMask.mul(0.32));
    groundCol.assign(mix(groundCol, cliffCol, rockMask));

    // Warm dappled leaf-litter & pine-needle duff patches on gentle forest soil (matches the 3D litter underfoot)
    const litterA = sin(wp.x.mul(0.83).add(sin(wp.z.mul(0.61)))).mul(sin(wp.z.mul(1.07).sub(wp.x.mul(0.37)))).mul(0.5).add(0.5);
    const litterB = sin(wp.x.mul(2.9).sub(wp.z.mul(1.7))).mul(sin(wp.z.mul(3.3).add(wp.x.mul(1.1)))).mul(0.5).add(0.5);
    const litterNoise = litterA.mul(0.68).add(litterB.mul(0.32));
    const litterLand = smoothstep(float(-0.02), float(0.22), h);
    const litterMask = smoothstep(float(0.58), float(0.86), litterNoise)
      .mul(float(1.0).sub(rockMask))
      .mul(litterLand)
      .mul(atmo.realismFactor);
    const duffCol = groundCol
      .mul(vec3(1.34, 1.02, 0.7))
      .add(uLitterTint.rgb.mul(soilFine.mul(1.15).add(0.045)));
    groundCol.assign(mix(groundCol, duffCol, litterMask.mul(0.62)));

    // Snow pockets collecting on flatter upper ridges & north-facing crevices (Alpine Mirror Lake)
    const snowElevMask = smoothstep(uSnowElev.sub(2.8), uSnowElev.add(5.0), h.add(mNoise.sub(0.5).mul(7.0)));
    const snowSlopeMask = float(1.0).sub(smoothstep(float(0.36), float(0.62), slope));
    const snowMask = snowElevMask.mul(snowSlopeMask);
    // Cool crisp alpine shadow tone blended into snow crevices
    const snowCol = mix(uSnow.rgb.mul(vec3(0.84, 0.9, 0.98)), uSnow.rgb, clamp(dot(wn, uSunDir).mul(0.65).add(0.35), float(0.0), float(1.0)));
    groundCol.assign(mix(groundCol, snowCol, snowMask.mul(0.94)));

    // Combine submerged bed & dry ground across waterline
    const landMask = smoothstep(float(-0.08), float(0.16), h);
    const col = mix(bedCol, groundCol, landMask).toVar();

    // Animated capillary wet shoreline band right where gentle water laps rock & gravel
    const waveLap = sin(time.mul(1.6).add(wp.x.mul(0.42)).sub(wp.z.mul(0.31))).mul(0.055);
    const wetMask = float(1.0).sub(smoothstep(float(-0.08), uWetBand.mul(1.15).add(waveLap), h)).mul(smoothstep(float(-1.4), float(-0.04), h));
    col.assign(mix(col, col.mul(uWetShore.rgb.mul(1.38).add(0.22)), wetMask.mul(0.84)));

    // Soft contact ambient darkening in low valley hollows beneath surrounding hills
    const valleyAO = clamp(h.mul(0.04).add(0.88), float(0.76), float(1.0));
    col.mulAssign(valleyAO);

    // Macro organic light/shadow dapple + real-time drifting cloud shadows on High/Ultra
    col.mulAssign(float(0.86).add(mNoise.mul(0.28)).mul(cloudTrans));

    // Close-range micro speckle (gravel, sand grain & needle litter) breaks up smooth texture magnification
    const microFade = float(1.0).sub(smoothstep(float(10.0), float(42.0), cameraPosition.sub(wp).length()));
    const speck = sin(wp.x.mul(37.1).add(wp.y.mul(11.3))).mul(sin(wp.z.mul(41.7).sub(wp.x.mul(9.1))));
    col.mulAssign(float(1.0).add(speck.mul(0.06).mul(microFade).mul(atmo.realismFactor)).add(float(0.025).mul(microFade).mul(atmo.realismFactor)));
    return col;
  })();

  // Spatially varying micro-roughness: wet glossy shoreline vs gritty rock/soil/moss/snow
  terrainMat.roughnessNode = Fn(() => {
    const wp = positionWorld;
    const wn = normalWorld;
    const h = wp.y;
    const slope = float(1.0).sub(clamp(wn.y, float(0.0), float(1.0)));
    const rockMask = smoothstep(uRockStart, uRockEnd, slope);
    const rockR = triplanarRough(rockSet.roughnessMap, wp, wn, uTriScale.mul(1.2));
    const soilR = triplanarRough(soilSet.roughnessMap, wp, wn, float(0.18));
    const texRough = mix(soilR, rockR, rockMask);
    const waveLap = sin(time.mul(1.6).add(wp.x.mul(0.42)).sub(wp.z.mul(0.31))).mul(0.055);
    const wet = float(1.0).sub(smoothstep(float(-0.05), uWetBand.mul(1.05).add(waveLap), h));
    const dryRough = mix(float(0.86), clamp(texRough.mul(0.95).add(0.14), float(0.54), float(0.96)), atmo.realismFactor);
    const wetRough = float(0.14);
    return mix(dryRough, wetRough, wet.mul(0.88));
  })();

  // Physical triplanar normal micro-relief so steep granite cliffs and gravel banks catch razor-crisp grazing sunlight!
  terrainMat.normalNode = Fn(() => {
    const wp = positionWorld;
    const wn = normalWorld;
    const dist = cameraPosition.sub(wp).length();
    const distFade = float(1.0).sub(smoothstep(float(45.0), float(210.0), dist));
    const slope = float(1.0).sub(clamp(wn.y, float(0.0), float(1.0)));
    const rockMask = smoothstep(uRockStart, uRockEnd, slope);
    const nRock = triplanarNormalOffset(rockSet.normalMap, wp, wn, uTriScale.mul(1.45));
    const nRockFine = triplanarNormalOffset(rockSet.normalMap, wp, wn, uTriScale.mul(3.8));
    const nSoil = triplanarNormalOffset(soilSet.normalMap, wp, wn, float(0.24));
    const nSoilFine = triplanarNormalOffset(soilSet.normalMap, wp, wn, float(0.82));
    const detail = mix(
      nSoil.mul(0.52).add(nSoilFine.mul(0.3)),
      nRock.mul(0.7).add(nRockFine.mul(0.38)),
      rockMask
    );
    // Extra fine procedural grain relief near the camera (grit, wet sand & pebbles)
    const microFade = float(1.0).sub(smoothstep(float(8.0), float(34.0), dist));
    const microN = vec3(
      sin(wp.x.mul(17.3).add(wp.y.mul(7.1))).mul(cos(wp.z.mul(13.7))),
      float(0.0),
      cos(wp.z.mul(19.1).sub(wp.x.mul(5.7))).mul(sin(wp.y.mul(11.3).add(wp.x.mul(3.3))))
    );
    const perturbedW = normalize(
      wn
        .add(detail.mul(atmo.realismFactor).mul(distFade).mul(0.9))
        .add(microN.mul(0.07).mul(microFade).mul(atmo.realismFactor))
    );
    return normalize(cameraViewMatrix.mul(vec4(perturbedW, float(0.0))).xyz);
  })();

  const terrainMesh = new THREE.Mesh(geo, terrainMat);
  terrainMesh.name = 'terrain_mesh';
  terrainMesh.receiveShadow = true;
  group.add(terrainMesh);
  disposables.push(terrainMat);

  // ---------------------------------------------------------------------------
  // Instanced Multi-Octave Displaced Boulders (4 high-poly archetypes!)
  // ---------------------------------------------------------------------------
  const boulderGeos = [
    buildBoulderGeometry(loc.seed + 11),
    buildBoulderGeometry(loc.seed + 37),
    buildBoulderGeometry(loc.seed + 83),
    buildBoulderGeometry(loc.seed + 129),
  ];
  boulderGeos.forEach((g) => disposables.push(g));

  const boulderMat = new THREE.MeshStandardNodeMaterial();
  boulderMat.metalness = 0.02;
  boulderMat.colorNode = Fn(() => {
    const wp = positionWorld;
    const wn = normalWorld;
    const tex = triplanarRock(wp, wn, float(0.45));
    const texFine = triplanarRock(wp, wn, float(1.35));
    const detail = tex.mul(0.68).add(texFine.mul(0.32));
    const base = mix(uRock.rgb.mul(0.85), uMoss.rgb, smoothstep(float(0.62), float(0.92), wn.y).mul(0.55));
    const col = base.mul(detail.mul(1.45).add(0.25)).mul(sampleCloudShadow(wp)).toVar();
    const wet = float(1.0).sub(smoothstep(float(0.0), float(0.46), wp.y));
    col.mulAssign(mix(float(1.0), float(0.42), wet));
    return col;
  })();
  boulderMat.roughnessNode = Fn(() => {
    const wp = positionWorld;
    const wn = normalWorld;
    const rTex = triplanarRough(rockSet.roughnessMap, wp, wn, float(0.55));
    const wet = float(1.0).sub(smoothstep(float(-0.05), float(0.46), wp.y));
    const dryR = mix(float(0.82), clamp(rTex.mul(0.95).add(0.12), float(0.48), float(0.95)), atmo.realismFactor);
    return mix(dryR, float(0.14), wet);
  })();
  boulderMat.normalNode = Fn(() => {
    const wp = positionWorld;
    const wn = normalWorld;
    const nOff = triplanarNormalOffset(rockSet.normalMap, wp, wn, float(0.62));
    const nFine = triplanarNormalOffset(rockSet.normalMap, wp, wn, float(1.85));
    const perturbedW = normalize(wn.add(nOff.mul(0.75).add(nFine.mul(0.35)).mul(atmo.realismFactor)));
    return normalize(cameraViewMatrix.mul(vec4(perturbedW, float(0.0))).xyz);
  })();
  disposables.push(boulderMat);

  const rockObstacles: Array<{ x: number; z: number; radius: number; topY?: number; kind?: 'rock' | 'tree' | 'log' | 'knee' }> = [];
  const rand = mulberry32(loc.seed + 505);
  const perGeo = Math.ceil(loc.vegetation.boulderCount / boulderGeos.length);
  const dummy = new THREE.Object3D();
  const tint = new THREE.Color();

  const boulderBuckets: THREE.Matrix4[][] = [[], [], [], []];
  const boulderColors: THREE.Color[][] = [[], [], [], []];

  let placed = 0;
  let attempts = 0;
  while (placed < loc.vegetation.boulderCount && attempts < loc.vegetation.boulderCount * 14) {
    attempts++;
    const range = loc.biome === 'swamp' ? 92 : 128;
    const x = (rand() * 2 - 1) * range;
    const z = (rand() * 2 - 1) * range;
    if (Math.hypot(x - loc.spawnX, z - loc.spawnZ) < 12) continue;
    if (inClearing(x, z, 1.8)) continue;

    const h = sampler.heightAt(x, z);
    // Concentrate boulders artistically along shallow shoreline, submerged stones, and rocky rises
    if (loc.biome === 'swamp') {
      if (h < -1.1 || h > 2.2) continue;
    } else {
      if (h < -2.6 || h > 16.0) continue;
    }

    const sBase = loc.biome === 'swamp' ? 0.45 + rand() * 0.95 : 0.65 + rand() * 2.15;
    const sx = sBase * (0.85 + rand() * 0.45);
    const sy = sBase * (0.58 + rand() * 0.48);
    const sz = sBase * (0.82 + rand() * 0.45);

    dummy.position.set(x, h + sy * 0.12 - (rand() * 0.18), z);
    dummy.rotation.set((rand() - 0.5) * 0.45, rand() * Math.PI * 2, (rand() - 0.5) * 0.45);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();

    const bi = placed % boulderGeos.length;
    boulderBuckets[bi].push(dummy.matrix.clone());
    const v = 0.78 + rand() * 0.36;
    tint.setRGB(v * (0.96 + rand() * 0.08), v, v * (0.92 + rand() * 0.08));
    boulderColors[bi].push(tint.clone());

    if (h > -2.35 && Math.max(sx, sz) > 0.58) {
      const boulderTopY = dummy.position.y + sy * 0.62;
      rockObstacles.push({
        x,
        z,
        radius: Math.max(sx, sz) * 0.78,
        topY: boulderTopY,
        kind: 'rock',
      });
    }
    placed++;
  }

  for (let i = 0; i < boulderGeos.length; i++) {
    const mats = boulderBuckets[i];
    if (!mats.length) continue;
    const count = Math.min(mats.length, perGeo + 2);
    const activeMats = mats.slice(0, count);
    const activeCols = boulderColors[i].slice(0, count);

    const im = new THREE.InstancedMesh(boulderGeos[i], boulderMat, count);
    const lod1Geo = createBoxMatchedRockLod1(boulderGeos[i], 2);
    const lod2Geo = createBoxMatchedRockLod2(boulderGeos[i]);
    disposables.push(lod1Geo, lod2Geo);
    const imLod1 = new THREE.InstancedMesh(lod1Geo, boulderMat, count);
    const imLod2 = new THREE.InstancedMesh(lod2Geo, boulderMat, count);

    for (let k = 0; k < count; k++) {
      im.setMatrixAt(k, activeMats[k]);
      im.setColorAt(k, activeCols[k]);
      imLod1.setMatrixAt(k, activeMats[k]);
      imLod1.setColorAt(k, activeCols[k]);
      imLod2.setMatrixAt(k, activeMats[k]);
      imLod2.setColorAt(k, activeCols[k]);
    }
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    imLod1.instanceMatrix.needsUpdate = true;
    if (imLod1.instanceColor) imLod1.instanceColor.needsUpdate = true;
    imLod2.instanceMatrix.needsUpdate = true;
    if (imLod2.instanceColor) imLod2.instanceColor.needsUpdate = true;

    im.castShadow = true;
    im.receiveShadow = true;
    imLod1.castShadow = true;
    imLod1.receiveShadow = true;
    imLod2.receiveShadow = true;
    im.computeBoundingSphere();
    imLod1.computeBoundingSphere();
    imLod2.computeBoundingSphere();
    group.add(im, imLod1, imLod2);

    if (culling) {
      const b = computeCombinedLocalBounds([boulderGeos[i]]);
      culling.registerBatch({
        name: `boulders_${i}`,
        kind: 'boulder',
        matrices: activeMats,
        colors: activeCols,
        localCenter: b.center,
        localRadius: b.radius,
        localTopY: b.topY,
        layers: [{ lod0: im, lod1: imLod1, lod2: imLod2, hasColor: true }],
        isOccluder: true,
        occluderRadiusScale: 0.72,
        occluderHeightScale: 0.78,
      });
    }
  }

  // ---------------------------------------------------------------------------
  // Composite Mossy Fallen Logs, Gnarled Root Snags & Decaying Cypress Stumps
  // ---------------------------------------------------------------------------
  if (loc.vegetation.logCount > 0) {
    const { woodGeo: logWoodGeo, mossGeo: logMossGeo } = buildFallenLogParts(loc.seed + 777);
    const snagGeo = buildRootSnagGeo(loc.seed + 881);
    disposables.push(logWoodGeo, logMossGeo, snagGeo);

    const logMat = new THREE.MeshStandardNodeMaterial();
    logMat.map = textures.barkCypress.map;
    logMat.normalMap = textures.barkCypress.normalMap;
    logMat.roughnessMap = textures.barkCypress.roughnessMap;
    logMat.colorNode = Fn(() => {
      const base = texture(textures.barkCypress.map).rgb.mul(vec3(0.84, 0.82, 0.76));
      const wet = float(1.0).sub(smoothstep(float(-0.05), float(0.32), positionWorld.y));
      return base.mul(mix(float(1.0), float(0.44), wet));
    })();
    logMat.roughnessNode = Fn(() => {
      const wet = float(1.0).sub(smoothstep(float(-0.05), float(0.32), positionWorld.y));
      return mix(float(0.86), float(0.22), wet);
    })();

    // Fuzzy, mottled moss cushion: world-space multi-scale greens, damp shadowed crevices & real relief
    const mossCapMat = new THREE.MeshStandardNodeMaterial();
    mossCapMat.color = new THREE.Color('#475c27');
    mossCapMat.metalness = 0.0;
    mossCapMat.colorNode = Fn(() => {
      const wp = positionWorld;
      const n1 = sin(wp.x.mul(5.7).add(sin(wp.z.mul(4.9)))).mul(sin(wp.z.mul(6.3).sub(wp.y.mul(3.1)))).mul(0.5).add(0.5);
      const n2 = sin(wp.x.mul(19.3).add(wp.z.mul(13.7))).mul(sin(wp.z.mul(17.1).sub(wp.x.mul(8.3)).add(wp.y.mul(21.0)))).mul(0.5).add(0.5);
      const n3 = sin(wp.x.mul(53.0).add(wp.y.mul(47.0))).mul(sin(wp.z.mul(59.0).sub(wp.x.mul(31.0)))).mul(0.5).add(0.5);
      const mossTone = n1.mul(0.5).add(n2.mul(0.32)).add(n3.mul(0.18));
      const deep = vec3(0.055, 0.075, 0.028);
      const fresh = vec3(0.19, 0.255, 0.085);
      const sunlit = vec3(0.30, 0.34, 0.12);
      const base = mix(deep, fresh, smoothstep(float(0.2), float(0.72), mossTone));
      const dryTip = smoothstep(float(0.62), float(0.92), mossTone);
      const col = mix(base, sunlit, dryTip.mul(0.55));
      const cloud = sampleCloudShadow(wp);
      return col.mul(mix(float(0.72), float(1.0), cloud));
    })();
    mossCapMat.roughnessNode = Fn(() => {
      const soilR = triplanarRough(soilSet.roughnessMap, positionWorld, normalWorld, float(0.95));
      return clamp(soilR.mul(0.35).add(0.68), float(0.72), float(0.98));
    })();
    mossCapMat.normalNode = Fn(() => {
      const detail = triplanarNormalOffset(soilSet.normalMap, positionWorld, normalWorld, float(0.85));
      const perturbedW = normalize(normalWorld.add(detail.mul(0.85)));
      return normalize(cameraViewMatrix.mul(vec4(perturbedW, float(0.0))).xyz);
    })();
    disposables.push(logMat, mossCapMat);

    const logMatrices: THREE.Matrix4[] = [];
    const snagMatrices: THREE.Matrix4[] = [];
    let lAttempts = 0;
    while (logMatrices.length + snagMatrices.length < loc.vegetation.logCount && lAttempts < loc.vegetation.logCount * 24) {
      lAttempts++;
      const range = loc.biome === 'swamp' ? 80 : 108;
      const x = (rand() * 2 - 1) * range;
      const z = (rand() * 2 - 1) * range;
      if (Math.hypot(x - loc.spawnX, z - loc.spawnZ) < 14) continue;
      if (inClearing(x, z, 3.4)) continue;
      if (loc.biome === 'swamp' && sampler.channelDistAt(x, z) < 9.5) continue;
      const h = sampler.heightAt(x, z);
      if (h < -0.58 || h > 0.72) continue;

      dummy.position.set(x, h + 0.06, z);
      dummy.rotation.set((rand() - 0.5) * 0.14, rand() * Math.PI * 2, (rand() - 0.5) * 0.12);
      const sc = 0.75 + rand() * 0.85;
      dummy.scale.set(sc, sc * (0.85 + rand() * 0.3), sc * (0.85 + rand() * 0.3));
      dummy.updateMatrix();
      const yaw = dummy.rotation.y;
      if (loc.biome === 'swamp' && rand() < 0.38) {
        snagMatrices.push(dummy.matrix.clone());
        rockObstacles.push({
          x,
          z,
          radius: 0.72 * sc,
          topY: dummy.position.y + 0.95 * sc,
          kind: 'log',
        });
      } else {
        logMatrices.push(dummy.matrix.clone());
        const cosY = Math.cos(yaw);
        const sinY = Math.sin(yaw);
        const halfSpan = 1.65 * sc;
        const logTop = dummy.position.y + 0.52 * sc;
        for (const t of [-1, 0, 1]) {
          rockObstacles.push({
            x: x + sinY * halfSpan * t,
            z: z + cosY * halfSpan * t,
            radius: 0.52 * sc,
            topY: logTop,
            kind: 'log',
          });
        }
      }
    }

    if (logMatrices.length > 0) {
      const logMesh = new THREE.InstancedMesh(logWoodGeo, logMat, logMatrices.length);
      const mossMesh = new THREE.InstancedMesh(logMossGeo, mossCapMat, logMatrices.length);
      const mossLod1 = new THREE.InstancedMesh(logMossGeo, mossCapMat, logMatrices.length);
      const logLod1Geo = createBoxMatchedLogLod1(logWoodGeo, false);
      disposables.push(logLod1Geo);
      const logLod1 = new THREE.InstancedMesh(logLod1Geo, logMat, logMatrices.length);
      logMatrices.forEach((m, idx) => {
        logMesh.setMatrixAt(idx, m);
        mossMesh.setMatrixAt(idx, m);
        mossLod1.setMatrixAt(idx, m);
        logLod1.setMatrixAt(idx, m);
      });
      logMesh.instanceMatrix.needsUpdate = true;
      mossMesh.instanceMatrix.needsUpdate = true;
      mossLod1.instanceMatrix.needsUpdate = true;
      logLod1.instanceMatrix.needsUpdate = true;
      logMesh.castShadow = true;
      logMesh.receiveShadow = true;
      mossMesh.receiveShadow = true;
      mossLod1.receiveShadow = true;
      logLod1.receiveShadow = true;
      logMesh.computeBoundingSphere();
      mossMesh.computeBoundingSphere();
      mossLod1.computeBoundingSphere();
      logLod1.computeBoundingSphere();
      group.add(logMesh, mossMesh, mossLod1, logLod1);

      if (culling) {
        const b = computeCombinedLocalBounds([logWoodGeo, logMossGeo]);
        culling.registerBatch({
          name: 'fallen_logs',
          kind: 'log',
          matrices: logMatrices,
          localCenter: b.center,
          localRadius: b.radius,
          localTopY: b.topY,
          layers: [
            { lod0: logMesh, lod1: logLod1 },
            { lod0: mossMesh, lod1: mossLod1 },
          ],
        });
      }
    }

    if (snagMatrices.length > 0) {
      const snagMesh = new THREE.InstancedMesh(snagGeo, logMat, snagMatrices.length);
      const snagLod1Geo = createBoxMatchedLogLod1(snagGeo, false);
      disposables.push(snagLod1Geo);
      const snagLod1 = new THREE.InstancedMesh(snagLod1Geo, logMat, snagMatrices.length);
      snagMatrices.forEach((m, idx) => {
        snagMesh.setMatrixAt(idx, m);
        snagLod1.setMatrixAt(idx, m);
      });
      snagMesh.instanceMatrix.needsUpdate = true;
      snagLod1.instanceMatrix.needsUpdate = true;
      snagMesh.castShadow = true;
      snagMesh.receiveShadow = true;
      snagLod1.receiveShadow = true;
      snagMesh.computeBoundingSphere();
      snagLod1.computeBoundingSphere();
      group.add(snagMesh, snagLod1);

      if (culling) {
        const b = computeCombinedLocalBounds([snagGeo]);
        culling.registerBatch({
          name: 'root_snags',
          kind: 'log',
          matrices: snagMatrices,
          localCenter: b.center,
          localRadius: b.radius,
          localTopY: b.topY,
          layers: [{ lod0: snagMesh, lod1: snagLod1 }],
        });
      }
    }

    // Decaying fluted cypress stumps emerging along swamp banks
    if (loc.biome === 'swamp') {
      const stumpGeo = buildCypressStumpGeo(loc.seed + 919);
      const stumpLod1Geo = createBoxMatchedLogLod1(stumpGeo, true);
      disposables.push(stumpGeo, stumpLod1Geo);
      const stumpMats: THREE.Matrix4[] = [];
      const stumpTarget = loc.id === 'cypress-bayou' ? 32 : 24;
      let sAtt = 0;
      while (stumpMats.length < stumpTarget && sAtt < stumpTarget * 28) {
        sAtt++;
        const x = (rand() * 2 - 1) * 86;
        const z = (rand() * 2 - 1) * 86;
        if (Math.hypot(x - loc.spawnX, z - loc.spawnZ) < 13) continue;
        if (sampler.channelDistAt(x, z) < 8.8) continue;
        const h = sampler.heightAt(x, z);
        if (h < -0.95 || h > 1.2) continue;
        dummy.position.set(x, Math.max(-0.5, h * 0.3), z);
        dummy.rotation.set((rand() - 0.5) * 0.08, rand() * Math.PI * 2, (rand() - 0.5) * 0.08);
        const sc = 0.72 + rand() * 0.85;
        dummy.scale.set(sc, sc * (0.78 + rand() * 0.55), sc);
        dummy.updateMatrix();
        stumpMats.push(dummy.matrix.clone());
        rockObstacles.push({
          x,
          z,
          radius: 0.88 * sc,
          topY: dummy.position.y + 1.05 * sc,
          kind: 'log',
        });
      }
      if (stumpMats.length > 0) {
        const stumpIM = new THREE.InstancedMesh(stumpGeo, logMat, stumpMats.length);
        const stumpLod1 = new THREE.InstancedMesh(stumpLod1Geo, logMat, stumpMats.length);
        stumpMats.forEach((m, i) => {
          stumpIM.setMatrixAt(i, m);
          stumpLod1.setMatrixAt(i, m);
        });
        stumpIM.instanceMatrix.needsUpdate = true;
        stumpLod1.instanceMatrix.needsUpdate = true;
        stumpIM.castShadow = true;
        stumpIM.receiveShadow = true;
        stumpLod1.receiveShadow = true;
        stumpIM.computeBoundingSphere();
        stumpLod1.computeBoundingSphere();
        group.add(stumpIM, stumpLod1);

        if (culling) {
          const b = computeCombinedLocalBounds([stumpGeo]);
          culling.registerBatch({
            name: 'cypress_stumps',
            kind: 'log',
            matrices: stumpMats,
            localCenter: b.center,
            localRadius: b.radius,
            localTopY: b.topY,
            layers: [{ lod0: stumpIM, lod1: stumpLod1 }],
            isOccluder: true,
            occluderRadiusScale: 0.62,
            occluderHeightScale: 0.8,
          });
        }
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Sculpted Shoreline River Cobbles & Pebbles (2 irregular displaced archetypes!)
  // ---------------------------------------------------------------------------
  const cobbleCount = loc.biome === 'swamp' ? 110 : 320;
  const cobbleGeos = [buildCobbleGeometry(loc.seed + 31), buildCobbleGeometry(loc.seed + 67)];
  cobbleGeos.forEach((g) => disposables.push(g));

  const cobbleMat = new THREE.MeshStandardNodeMaterial();
  cobbleMat.metalness = 0.04;
  cobbleMat.colorNode = Fn(() => {
    const tex = triplanarRock(positionWorld, normalWorld, float(1.1));
    const wet = float(1.0).sub(smoothstep(float(-0.04), float(0.36), positionWorld.y));
    return uRock.rgb.mul(tex.mul(1.5).add(0.22)).mul(sampleCloudShadow(positionWorld)).mul(mix(float(1.0), float(0.42), wet));
  })();
  cobbleMat.roughnessNode = Fn(() => {
    const rTex = triplanarRough(rockSet.roughnessMap, positionWorld, normalWorld, float(1.35));
    const wet = float(1.0).sub(smoothstep(float(-0.04), float(0.36), positionWorld.y));
    const dryR = mix(float(0.76), clamp(rTex.mul(0.95).add(0.1), float(0.44), float(0.92)), atmo.realismFactor);
    return mix(dryR, float(0.1), wet);
  })();
  cobbleMat.normalNode = Fn(() => {
    const wp = positionWorld;
    const wn = normalWorld;
    const nOff = triplanarNormalOffset(rockSet.normalMap, wp, wn, float(1.65));
    const perturbedW = normalize(wn.add(nOff.mul(0.55).mul(atmo.realismFactor)));
    return normalize(cameraViewMatrix.mul(vec4(perturbedW, float(0.0))).xyz);
  })();
  disposables.push(cobbleMat);

  const cobbleBuckets: THREE.Matrix4[][] = [[], []];
  const cobbleCols: THREE.Color[][] = [[], []];
  let cAtt = 0;
  let cobPlaced = 0;
  while (cobPlaced < cobbleCount && cAtt < cobbleCount * 22) {
    cAtt++;
    const range = loc.biome === 'swamp' ? 84 : 112;
    const x = (rand() * 2 - 1) * range;
    const z = (rand() * 2 - 1) * range;
    if (Math.hypot(x - loc.spawnX, z - loc.spawnZ) < 10) continue;
    const h = sampler.heightAt(x, z);
    if (h < -0.95 || h > 0.58) continue;

    const sc = 0.65 + rand() * 1.45;
    dummy.position.set(x, h + sc * 0.02, z);
    dummy.rotation.set((rand() - 0.5) * 0.3, rand() * Math.PI * 2, (rand() - 0.5) * 0.3);
    dummy.scale.set(sc * (0.85 + rand() * 0.4), sc * (0.7 + rand() * 0.45), sc * (0.85 + rand() * 0.4));
    dummy.updateMatrix();
    const bi = cobPlaced % 2;
    cobbleBuckets[bi].push(dummy.matrix.clone());
    const shade = 0.68 + rand() * 0.48;
    tint.setRGB(shade * (0.94 + rand() * 0.14), shade * (0.95 + rand() * 0.08), shade * (0.9 + rand() * 0.12));
    cobbleCols[bi].push(tint.clone());
    cobPlaced++;
  }
  for (let b = 0; b < 2; b++) {
    const mats = cobbleBuckets[b];
    if (mats.length === 0) continue;
    const cobLod1Geo = createBoxMatchedRockLod1(cobbleGeos[b], 0);
    disposables.push(cobLod1Geo);
    const cobIM = new THREE.InstancedMesh(cobbleGeos[b], cobbleMat, mats.length);
    const cobLod1 = new THREE.InstancedMesh(cobLod1Geo, cobbleMat, mats.length);
    for (let i = 0; i < mats.length; i++) {
      cobIM.setMatrixAt(i, mats[i]);
      cobIM.setColorAt(i, cobbleCols[b][i]);
      cobLod1.setMatrixAt(i, mats[i]);
      cobLod1.setColorAt(i, cobbleCols[b][i]);
    }
    cobIM.instanceMatrix.needsUpdate = true;
    if (cobIM.instanceColor) cobIM.instanceColor.needsUpdate = true;
    cobLod1.instanceMatrix.needsUpdate = true;
    if (cobLod1.instanceColor) cobLod1.instanceColor.needsUpdate = true;
    cobIM.receiveShadow = true;
    cobLod1.receiveShadow = true;
    cobIM.computeBoundingSphere();
    cobLod1.computeBoundingSphere();
    group.add(cobIM, cobLod1);

    if (culling) {
      const cb = computeCombinedLocalBounds([cobbleGeos[b]]);
      culling.registerBatch({
        name: `cobbles_${b}`,
        kind: 'cobble',
        matrices: mats,
        colors: cobbleCols[b],
        localCenter: cb.center,
        localRadius: cb.radius,
        localTopY: cb.topY,
        layers: [{ lod0: cobIM, lod1: cobLod1, hasColor: true }],
      });
    }
  }

  return {
    group,
    terrainMesh,
    heightmapTexture,
    heightMin: minH,
    heightMax: maxH,
    worldSize: loc.worldSize,
    rockObstacles,
    updateSun: (sunDir: THREE.Vector3) => {
      uSunDir.value.copy(sunDir);
    },
    dispose: () => {
      disposables.forEach((d) => d.dispose());
    },
  };
}
