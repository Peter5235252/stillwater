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
  normalWorld,
  cameraPosition,
  normalize,
  dot,
  pow,
  mix,
  smoothstep,
  clamp,
  sin,
  cos,
  uv,
  instanceIndex,
} from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { LocationConfig, TerrainSampler, mulberry32 } from './locations';
import { TextureLibrary } from './textures';
import { AtmosphereUniforms, buildCloudShadowSampler } from './atmosphere';
import {
  CullingLayer,
  SceneCullingManager,
  computeCombinedLocalBounds,
  createBoxMatchedDiscLod1,
  createBoxMatchedLogLod1,
  createBoxMatchedTrunkLod1,
  createSimplifiedGridCardsLod,
  createSimplifiedReedLod,
} from './culling';

export interface VegetationSystem {
  group: THREE.Group;
  treeObstacles: Array<{ x: number; z: number; radius: number; topY?: number; kind?: 'rock' | 'tree' | 'log' | 'knee' }>;
  atmosphericObjects: THREE.Object3D[];
  update: (elapsedTime: number, sunDir: THREE.Vector3) => void;
  setShadowCasting: (enabled: boolean) => void;
  dispose: () => void;
}

/** Circular keeper-out zone so trees, reeds and tall grass never obstruct the trailhead view or boat corridor. */
export interface TrailClearing {
  x: number;
  z: number;
  radius: number;
}

// Helper to ensure merged BufferGeometries have identical non-indexed attributes
function normalizeForMerge(raw: THREE.BufferGeometry, keepColor = false): THREE.BufferGeometry {
  const g = raw.index ? raw.toNonIndexed() : raw.clone();
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  const count = g.getAttribute('position').count;
  if (!g.getAttribute('uv')) {
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  }
  if (keepColor && !g.getAttribute('color')) {
    const col = new Float32Array(count * 3);
    col.fill(1);
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  }
  for (const key of Object.keys(g.attributes)) {
    if (key !== 'position' && key !== 'normal' && key !== 'uv' && !(keepColor && key === 'color')) {
      g.deleteAttribute(key);
    }
  }
  return g;
}

function safeMerge(geos: THREE.BufferGeometry[], keepColor = false): THREE.BufferGeometry {
  const normalized = geos.map((g) => normalizeForMerge(g, keepColor));
  const merged = mergeGeometries(normalized, false);
  normalized.forEach((g) => g.dispose());
  if (!merged) {
    throw new Error('Failed to merge procedural botanical geometry');
  }
  return merged;
}

/**
 * Extrudes a smoothly tapering, organically fluted curved trunk/limb/root along a spline.
 * Uses multi-harmonic asymmetric fluting so buttresses look truly organic, never gear-shaped.
 */
function buildTaperedBranch(
  curve: THREE.CatmullRomCurve3,
  radiusStart: number,
  radiusEnd: number,
  tubularSegs: number,
  radialSegs: number,
  fluteCount = 0,
  fluteStrength = 0,
  fluteSeed = 0,
  flareFactor = 0.42,
  closeTip = false,
  uvTileY = 4.5
): THREE.BufferGeometry {
  const frames = curve.computeFrenetFrames(tubularSegs, false);
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= tubularSegs; i++) {
    const t = i / tubularSegs;
    const p = curve.getPointAt(t);
    const N = frames.normals[i];
    const B = frames.binormals[i];
    const baseFlare = Math.pow(Math.max(0, 1 - t * 3.1), 2.15) * flareFactor;
    const rBase = THREE.MathUtils.lerp(radiusStart, radiusEnd, Math.pow(t, 0.84)) * (1 + baseFlare);
    const domeShrink = closeTip && i === tubularSegs ? 0.008 : closeTip && t > 0.86 ? Math.cos(((t - 0.86) / 0.14) * Math.PI * 0.46) : 1.0;

    for (let j = 0; j <= radialSegs; j++) {
      const u = j / radialSegs;
      const theta = u * Math.PI * 2;
      let flute = 1.0;
      if (fluteCount > 0) {
        const hMask = Math.pow(Math.max(0, 1 - t * 2.05), 1.55);
        const f1 = Math.sin(theta * fluteCount + fluteSeed + Math.sin(theta * 2 + fluteSeed * 0.7) * 0.45);
        const f2 = Math.sin(theta * (fluteCount + 3) - fluteSeed * 1.3 + t * 2.2) * 0.34;
        const f3 = Math.cos(theta * 3 + fluteSeed * 0.4) * 0.24;
        flute = 1 + fluteStrength * hMask * (0.48 + 0.52 * (f1 * 0.62 + f2 + f3));
      }
      // Subtle organic gnarled bark undulation along upper trunk & limbs
      const gnarl = 1 + Math.sin(t * 14.0 + fluteSeed + theta * 2.0) * 0.035;
      const r = Math.max(0, rBase * flute * gnarl * domeShrink);
      const cosT = Math.cos(theta);
      const sinT = Math.sin(theta);
      const nx = cosT * N.x + sinT * B.x;
      const ny = cosT * N.y + sinT * B.y;
      const nz = cosT * N.z + sinT * B.z;

      positions.push(p.x + r * nx, p.y + r * ny, p.z + r * nz);
      normals.push(nx, ny, nz);
      uvs.push(u * 2.0, t * uvTileY);
    }
  }

  const stride = radialSegs + 1;
  for (let i = 0; i < tubularSegs; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * stride + j;
      const b = (i + 1) * stride + j;
      const c = (i + 1) * stride + (j + 1);
      const d = i * stride + (j + 1);
      indices.push(a, b, d);
      indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Gently arched foliage card quad with radial outward crown normals
 * so canopies shade seamlessly like sunlit volume instead of flat intersecting planes.
 */
function buildFoliageCard(
  pos: THREE.Vector3,
  quat: THREE.Quaternion,
  width: number,
  height: number,
  crownCenter: THREE.Vector3,
  bend = 0.22,
  pivotBottom = false
): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(width, height, 3, 3);
  if (pivotBottom) {
    geo.translate(0, height * 0.5, 0);
  }
  const p = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const arch = -((x / (width * 0.5)) ** 2) * bend * width - ((y / Math.max(0.1, height)) ** 2) * bend * height * 0.35;
    p.setZ(i, arch);
  }
  const mat = new THREE.Matrix4().compose(pos, quat, new THREE.Vector3(1, 1, 1));
  geo.applyMatrix4(mat);

  const nAttr = geo.attributes.normal as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.set(p.getX(i) - crownCenter.x, (p.getY(i) - crownCenter.y) * 0.9 + 0.85, p.getZ(i) - crownCenter.z).normalize();
    nAttr.setXYZ(i, v.x, v.y, v.z);
  }
  return geo;
}

/**
 * Sculpted wavy, twisted hanging Spanish moss / weeping curtain ribbon (never a stiff flat quad!)
 */
function buildDrapedCurtain(
  topAnchor: THREE.Vector3,
  yaw: number,
  width: number,
  length: number,
  twistRad: number,
  wavePhase: number,
  crownCenter: THREE.Vector3,
  segW = 2,
  segH = 7
): THREE.BufferGeometry {
  const geo = new THREE.PlaneGeometry(width, length, segW, segH);
  // Shift so top edge hangs strictly from y = 0 down to y = -length
  geo.translate(0, -length * 0.5, 0);
  const p = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x0 = p.getX(i);
    const y0 = p.getY(i);
    const t = Math.max(0, Math.min(1, -y0 / Math.max(0.01, length))); // 0 top -> 1 tip
    // Natural tapered festoon profile with slight waist swell
    const widthScale = 0.72 + Math.sin(t * Math.PI * 0.85) * 0.34 - t * 0.25;
    const xScaled = x0 * widthScale;
    const bowZ = Math.sin(t * Math.PI) * width * 0.26 + Math.sin(t * 7.2 + wavePhase) * 0.085;
    const cupZ = -((x0 / Math.max(0.01, width * 0.5)) ** 2) * width * 0.14;
    const ang = t * twistRad;
    const cosA = Math.cos(ang);
    const sinA = Math.sin(ang);
    const rx = xScaled * cosA - (bowZ + cupZ) * sinA;
    const rz = xScaled * sinA + (bowZ + cupZ) * cosA;
    p.setXYZ(i, rx, y0, rz);
  }
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, yaw, 0));
  geo.applyMatrix4(new THREE.Matrix4().compose(topAnchor, q, new THREE.Vector3(1, 1, 1)));
  // Soft outward canopy normals blended slightly downward for delicate backlit moss glow
  const nAttr = geo.attributes.normal as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.set(p.getX(i) - crownCenter.x, (p.getY(i) - crownCenter.y) * 0.65 + 0.35, p.getZ(i) - crownCenter.z).normalize();
    nAttr.setXYZ(i, v.x, v.y, v.z);
  }
  return geo;
}

/**
 * Small sculpted bracket / shelf fungus fan for close-up cypress bark realism
 */
function buildShelfFungus(pos: THREE.Vector3, angle: number, scale: number): THREE.BufferGeometry {
  const geo = new THREE.CylinderGeometry(scale, scale * 0.55, scale * 0.18, 12, 1, false, 0, Math.PI);
  const p = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const r = Math.hypot(x, z);
    const ruffle = Math.sin(Math.atan2(x, z) * 6.0) * 0.025 * scale * (r / Math.max(0.01, scale));
    p.setY(i, y + ruffle - (r / Math.max(0.01, scale)) * 0.06 * scale);
  }
  geo.rotateY(angle);
  geo.translate(pos.x, pos.y, pos.z);
  geo.computeVertexNormals();
  return geo;
}

interface TreeArchetype {
  woodGeo: THREE.BufferGeometry;
  leafGeo: THREE.BufferGeometry;
  mossGeo?: THREE.BufferGeometry;
  leafCardSegs: [number, number];
  mossCardSegs?: [number, number];
}

/**
 * Tall layered alpine Spruce archetype
 */
function createSpruceArchetype(seed: number): TreeArchetype {
  const rand = mulberry32(seed);
  const woodParts: THREE.BufferGeometry[] = [];
  const leafParts: THREE.BufferGeometry[] = [];

  const H = 13.5 + rand() * 3.5;
  const leanX = (rand() - 0.5) * 0.55;
  const leanZ = (rand() - 0.5) * 0.55;

  const trunkPts = [
    new THREE.Vector3(0, -0.35, 0),
    new THREE.Vector3(leanX * 0.25, H * 0.25, leanZ * 0.25),
    new THREE.Vector3(leanX * 0.55, H * 0.55, leanZ * 0.55),
    new THREE.Vector3(leanX * 0.85, H * 0.82, leanZ * 0.85),
    new THREE.Vector3(leanX, H, leanZ),
  ];
  const trunkCurve = new THREE.CatmullRomCurve3(trunkPts);
  woodParts.push(buildTaperedBranch(trunkCurve, 0.34, 0.04, 18, 12));

  const crownCenter = new THREE.Vector3(leanX * 0.6, H * 0.56, leanZ * 0.6);
  const tiers = 14;
  for (let tier = 0; tier < tiers; tier++) {
    const t = 0.17 + (tier / (tiers - 1)) * 0.8;
    const base = trunkCurve.getPointAt(t);
    const tierRadius = (1 - Math.pow(t, 0.92)) * 4.05 + 0.55;
    const branchCount = Math.max(3, Math.round(7 - t * 3.5));

    for (let b = 0; b < branchCount; b++) {
      const ang = (b / branchCount) * Math.PI * 2 + tier * 1.15 + (rand() - 0.5) * 0.35;
      const bLen = tierRadius * (0.78 + rand() * 0.38);
      const droop = (1 - t) * 1.05 + 0.15;

      const bCurve = new THREE.CatmullRomCurve3([
        base.clone(),
        new THREE.Vector3(base.x + Math.cos(ang) * bLen * 0.5, base.y - droop * 0.55, base.z + Math.sin(ang) * bLen * 0.5),
        new THREE.Vector3(base.x + Math.cos(ang) * bLen, base.y - droop * 0.75 + 0.22, base.z + Math.sin(ang) * bLen),
      ]);
      woodParts.push(buildTaperedBranch(bCurve, 0.08 * (1 - t * 0.6), 0.015, 6, 7));

      const cardsPerBough = t < 0.62 ? 5 : 3;
      for (let c = 0; c < cardsPerBough; c++) {
        const ct = 0.38 + (c / cardsPerBough) * 0.62;
        const cp = bCurve.getPointAt(Math.min(1, ct));
        const cw = (1.35 + (1 - t) * 1.55) * (0.85 + rand() * 0.3);
        const ch = cw * 1.15;
        const q = new THREE.Quaternion().setFromEuler(
          new THREE.Euler(Math.PI * 0.38 + (rand() - 0.5) * 0.4, -ang + Math.PI * 0.5 + (rand() - 0.5) * 0.55, (rand() - 0.5) * 0.35, 'YXZ')
        );
        leafParts.push(buildFoliageCard(cp, q, cw, ch, crownCenter, 0.2, false));
      }
    }
  }

  for (let s = 0; s < 4; s++) {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.18, s * (Math.PI / 2) + 0.4, 0));
    leafParts.push(buildFoliageCard(new THREE.Vector3(leanX, H - 0.6, leanZ), q, 1.3, 2.2, crownCenter, 0.14, false));
  }

  return { woodGeo: safeMerge(woodParts), leafGeo: safeMerge(leafParts), leafCardSegs: [3, 3] };
}

/**
 * Broad-shouldered open Pine / Hemlock archetype
 */
function createPineArchetype(seed: number): TreeArchetype {
  const rand = mulberry32(seed);
  const woodParts: THREE.BufferGeometry[] = [];
  const leafParts: THREE.BufferGeometry[] = [];

  const H = 12.2 + rand() * 3.0;
  const cx = (rand() - 0.5) * 1.4;
  const cz = (rand() - 0.5) * 1.4;
  const trunkCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, -0.35, 0),
    new THREE.Vector3(cx * 0.35, H * 0.3, cz * 0.2),
    new THREE.Vector3(cx * 0.85, H * 0.62, cz * 0.7),
    new THREE.Vector3(cx, H * 0.94, cz),
  ]);
  woodParts.push(buildTaperedBranch(trunkCurve, 0.38, 0.08, 16, 12));

  const crownCenter = new THREE.Vector3(cx * 0.85, H * 0.74, cz * 0.85);
  const limbs = 11;
  for (let i = 0; i < limbs; i++) {
    const t = 0.44 + (i / (limbs - 1)) * 0.52;
    const base = trunkCurve.getPointAt(t);
    const ang = i * 2.399 + (rand() - 0.5) * 0.45;
    const bLen = (3.4 + (1 - t) * 2.2) * (0.75 + rand() * 0.35);
    const tip = new THREE.Vector3(base.x + Math.cos(ang) * bLen, base.y + 0.55 + rand() * 1.1, base.z + Math.sin(ang) * bLen);
    const bCurve = new THREE.CatmullRomCurve3([base.clone(), base.clone().lerp(tip, 0.5).add(new THREE.Vector3(0, -0.35, 0)), tip]);
    woodParts.push(buildTaperedBranch(bCurve, 0.14 * (1 - t * 0.4), 0.03, 8, 8));

    for (let c = 0; c < 5; c++) {
      const p = bCurve.getPointAt(0.5 + c * 0.12).add(new THREE.Vector3((rand() - 0.5) * 1.1, (rand() - 0.5) * 0.55, (rand() - 0.5) * 1.1));
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI * 0.32 + (rand() - 0.5) * 0.7, rand() * Math.PI * 2, (rand() - 0.5) * 0.4));
      const sz = 2.1 + rand() * 1.15;
      leafParts.push(buildFoliageCard(p, q, sz, sz * 1.05, crownCenter, 0.24, false));
    }
  }

  return { woodGeo: safeMerge(woodParts), leafGeo: safeMerge(leafParts), leafCardSegs: [3, 3] };
}

/**
 * Slender graceful white Birch archetype
 */
function createBirchArchetype(seed: number): TreeArchetype {
  const rand = mulberry32(seed);
  const woodParts: THREE.BufferGeometry[] = [];
  const leafParts: THREE.BufferGeometry[] = [];

  const H = 10.0 + rand() * 2.4;
  const curve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, -0.3, 0),
    new THREE.Vector3((rand() - 0.5) * 0.65, H * 0.35, (rand() - 0.5) * 0.65),
    new THREE.Vector3((rand() - 0.5) * 1.2, H * 0.7, (rand() - 0.5) * 1.1),
    new THREE.Vector3((rand() - 0.5) * 1.5, H, (rand() - 0.5) * 1.4),
  ]);
  woodParts.push(buildTaperedBranch(curve, 0.2, 0.035, 16, 10));

  const crownCenter = curve.getPointAt(0.76);
  for (let i = 0; i < 10; i++) {
    const t = 0.42 + (i / 9) * 0.54;
    const base = curve.getPointAt(t);
    const ang = i * 2.2 + (rand() - 0.5) * 0.5;
    const len = 1.9 + (1 - Math.abs(t - 0.65)) * 1.5;
    const tip = new THREE.Vector3(base.x + Math.cos(ang) * len, base.y + 0.9 + rand() * 0.8, base.z + Math.sin(ang) * len);
    const bc = new THREE.CatmullRomCurve3([base, base.clone().lerp(tip, 0.5).add(new THREE.Vector3(0, 0.3, 0)), tip]);
    woodParts.push(buildTaperedBranch(bc, 0.06, 0.015, 7, 6));

    for (let c = 0; c < 5; c++) {
      const p = bc.getPointAt(0.4 + c * 0.15).add(new THREE.Vector3((rand() - 0.5) * 0.85, (rand() - 0.5) * 0.55, (rand() - 0.5) * 0.85));
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler((rand() - 0.5) * 0.95, rand() * Math.PI * 2, (rand() - 0.5) * 0.5));
      const s = 1.7 + rand() * 0.9;
      leafParts.push(buildFoliageCard(p, q, s, s * 1.12, crownCenter, 0.22, false));
    }
  }

  return { woodGeo: safeMerge(woodParts), leafGeo: safeMerge(leafParts), leafCardSegs: [3, 3] };
}

/**
 * HIGH-POLY Southern Bald Cypress (3 distinct sculptural archetypes!)
 * - Asymmetric multi-harmonic fluted buttress trunk + exposed arching surface root spurs
 * - 3-level branching hierarchy (trunk -> primary crooked boughs -> forked secondary limbs/twigs)
 * - 3D bracket shelf fungus conks near lower bark flutes
 * - Dense layered arched foliage sprays + sculpted wavy twisted Spanish moss festoons
 */
function createCypressArchetype(seed: number, includeMoss: boolean, variant: 0 | 1 | 2): TreeArchetype {
  const rand = mulberry32(seed + variant * 1337);
  const woodParts: THREE.BufferGeometry[] = [];
  const leafParts: THREE.BufferGeometry[] = [];
  const mossParts: THREE.BufferGeometry[] = [];

  const H = variant === 1 ? 19.2 + rand() * 3.2 : variant === 2 ? 15.8 + rand() * 2.8 : 17.4 + rand() * 3.0;
  const cx = (variant === 0 ? 0.95 : 0.45) * (rand() - 0.35) * 2.0;
  const cz = (rand() - 0.5) * 1.4;

  const mainTrunk = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, -2.0, 0),
    new THREE.Vector3(cx * 0.12, 1.8, cz * 0.12),
    new THREE.Vector3(cx * 0.38, H * 0.36, cz * 0.38),
    new THREE.Vector3(cx * 0.78, H * 0.68, cz * 0.72),
    new THREE.Vector3(cx * 1.05, H, cz * 0.95),
  ]);
  const baseRadius = variant === 0 ? 1.38 : variant === 1 ? 1.15 : 1.24;
  woodParts.push(
    buildTaperedBranch(mainTrunk, baseRadius, 0.16, 26, 32, 8 + (variant % 2), 0.44, seed * 0.17, 1.52, true, 5.2)
  );

  // Secondary forked twin trunk on Variant 2 for dramatic ancient bayou silhouette
  const activeTrunks: THREE.CatmullRomCurve3[] = [mainTrunk];
  if (variant === 2) {
    const forkAng = rand() * Math.PI * 2;
    const fStart = mainTrunk.getPointAt(0.24);
    const fDist = 2.6 + rand() * 1.1;
    const twinCurve = new THREE.CatmullRomCurve3([
      fStart.clone(),
      new THREE.Vector3(fStart.x + Math.cos(forkAng) * fDist * 0.45, H * 0.44, fStart.z + Math.sin(forkAng) * fDist * 0.45),
      new THREE.Vector3(fStart.x + Math.cos(forkAng) * fDist * 0.92, H * 0.7, fStart.z + Math.sin(forkAng) * fDist * 0.92),
      new THREE.Vector3(fStart.x + Math.cos(forkAng) * fDist * 1.18, H * 0.88, fStart.z + Math.sin(forkAng) * fDist * 1.18),
    ]);
    woodParts.push(buildTaperedBranch(twinCurve, 0.56, 0.12, 18, 16, 5, 0.22, seed * 0.31, 0.55, true, 4.0));
    activeTrunks.push(twinCurve);
  }

  // Exposed arching buttress root spurs plunging into black bayou water
  const rootCount = variant === 0 ? 8 : 6;
  for (let r = 0; r < rootCount; r++) {
    const ang = (r / rootCount) * Math.PI * 2 + (rand() - 0.5) * 0.42;
    const attachH = 1.6 + rand() * 1.9;
    const reach = (variant === 0 ? 2.4 : 1.9) + rand() * 1.1;
    const rootCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(Math.cos(ang) * baseRadius * 0.42, attachH, Math.sin(ang) * baseRadius * 0.42),
      new THREE.Vector3(Math.cos(ang) * reach * 0.52, attachH * 0.42 + rand() * 0.22, Math.sin(ang) * reach * 0.52),
      new THREE.Vector3(Math.cos(ang + (rand() - 0.5) * 0.25) * reach * 0.88, 0.15 + (rand() - 0.5) * 0.25, Math.sin(ang + (rand() - 0.5) * 0.25) * reach * 0.88),
      new THREE.Vector3(Math.cos(ang + (rand() - 0.5) * 0.3) * reach * 1.16, -1.75, Math.sin(ang + (rand() - 0.5) * 0.3) * reach * 1.16),
    ]);
    woodParts.push(buildTaperedBranch(rootCurve, 0.34 + rand() * 0.14, 0.08, 10, 10, 3, 0.16, r * 1.7, 0.38, false, 2.2));
  }

  // Subtle shelf fungus conks sprouting near waterline bark flutes
  const conkCount = variant === 0 ? 5 : 3;
  for (let k = 0; k < conkCount; k++) {
    const ka = rand() * Math.PI * 2;
    const ky = 0.75 + rand() * 2.2;
    const kr = baseRadius * (1.25 - ky * 0.14);
    woodParts.push(
      buildShelfFungus(
        new THREE.Vector3(Math.cos(ka) * kr, ky, Math.sin(ka) * kr),
        ka + Math.PI * 0.5,
        0.16 + rand() * 0.14
      )
    );
  }

  const crownCenter = new THREE.Vector3(cx * 0.82, H * 0.76, cz * 0.82);

  for (let ti = 0; ti < activeTrunks.length; ti++) {
    const tCurve = activeTrunks[ti];
    const boughCount = ti === 0 ? (variant === 0 ? 15 : 13) : 7;
    const startT = ti === 0 ? (variant === 1 ? 0.58 : 0.48) : 0.44;

    for (let i = 0; i < boughCount; i++) {
      const t = startT + (i / Math.max(1, boughCount - 1)) * (0.98 - startT);
      const base = tCurve.getPointAt(t);
      const ang = i * 2.3999 + ti * 1.4 + (rand() - 0.5) * 0.44;
      const bLen = (3.8 + (1 - (t - startT) * 1.15) * (variant === 0 ? 3.9 : 3.1)) * (ti === 0 ? 1.0 : 0.72) * (0.82 + rand() * 0.32);

      const mid = new THREE.Vector3(
        base.x + Math.cos(ang) * bLen * 0.52,
        base.y + 0.35 + (rand() - 0.4) * 0.75,
        base.z + Math.sin(ang) * bLen * 0.52
      );
      const tip = new THREE.Vector3(
        base.x + Math.cos(ang) * bLen,
        base.y + 0.05 + rand() * 0.95,
        base.z + Math.sin(ang) * bLen
      );
      const bCurve = new THREE.CatmullRomCurve3([base, mid, tip]);
      const bRad = (ti === 0 ? 0.24 : 0.15) * (1.0 - (t - startT) * 0.65);
      woodParts.push(buildTaperedBranch(bCurve, bRad, 0.036, 12, 10, 0, 0, i, 0.3, true, 3.0));

      // Secondary crooked forked sub-branches for authentic feathery open-sky silhouette
      const subCount = t < 0.85 ? 3 : 2;
      for (let s = 0; s < subCount; s++) {
        const st = 0.34 + (s / subCount) * 0.48;
        const sBase = bCurve.getPointAt(st);
        const side = s % 2 === 0 ? 1 : -1;
        const sAng = ang + side * (0.48 + rand() * 0.42);
        const sLen = bLen * (0.36 + rand() * 0.2);
        const sTip = new THREE.Vector3(
          sBase.x + Math.cos(sAng) * sLen,
          sBase.y + 0.22 + (rand() - 0.3) * 0.55,
          sBase.z + Math.sin(sAng) * sLen
        );
        const sCurve = new THREE.CatmullRomCurve3([
          sBase,
          sBase.clone().lerp(sTip, 0.5).add(new THREE.Vector3(0, 0.15, 0)),
          sTip,
        ]);
        woodParts.push(buildTaperedBranch(sCurve, bRad * 0.55, 0.018, 7, 7, 0, 0, s, 0.18, true, 1.8));

        // Layered arched cypress foliage sprays clustered closely around sub-branch tips
        for (let c = 0; c < 3; c++) {
          const cp = sCurve.getPointAt(0.42 + c * 0.28).add(
            new THREE.Vector3((rand() - 0.5) * 0.9, 0.2 + (rand() - 0.5) * 0.38, (rand() - 0.5) * 0.9)
          );
          const q = new THREE.Quaternion().setFromEuler(
            new THREE.Euler(Math.PI * 0.42 + (rand() - 0.5) * 0.38, sAng + rand() * Math.PI, (rand() - 0.5) * 0.28)
          );
          const sz = 2.0 + rand() * 1.15;
          leafParts.push(buildFoliageCard(cp, q, sz * 1.2, sz * 0.95, crownCenter, 0.18, false));
        }

        // Sculpted wavy twisted Spanish moss festoons hanging beneath sub-branches
        if (includeMoss && rand() < 0.72) {
          const mp = sCurve.getPointAt(0.55 + rand() * 0.35);
          const mLen = 3.0 + rand() * 3.8;
          const mWid = 0.72 + rand() * 0.55;
          mossParts.push(
            buildDrapedCurtain(mp, sAng + rand() * 1.6, mWid, mLen, (rand() - 0.5) * 1.4, rand() * 6.28, crownCenter, 2, 7)
          );
        }
      }

      // Outer primary-tip foliage sprays
      for (let c = 0; c < 2; c++) {
        const cp = bCurve.getPointAt(0.76 + c * 0.2).add(
          new THREE.Vector3((rand() - 0.5) * 0.85, 0.28 + (rand() - 0.5) * 0.35, (rand() - 0.5) * 0.85)
        );
        const q = new THREE.Quaternion().setFromEuler(
          new THREE.Euler(Math.PI * 0.4 + (rand() - 0.5) * 0.36, ang + rand() * 2.2, (rand() - 0.5) * 0.24)
        );
        const sz = 2.25 + rand() * 1.05;
        leafParts.push(buildFoliageCard(cp, q, sz * 1.18, sz, crownCenter, 0.17, false));
      }

      // Primary-limb draped Spanish moss curtains (pair of angled twisted ribbons for 3D fullness!)
      if (includeMoss && i < 10) {
        const drops = 2 + (rand() > 0.55 ? 1 : 0);
        for (let d = 0; d < drops; d++) {
          const dp = bCurve.getPointAt(0.28 + rand() * 0.62);
          const mLen = 3.4 + rand() * 4.2;
          const mWid = 0.92 + rand() * 0.65;
          const baseYaw = ang + (rand() - 0.5) * 0.8;
          mossParts.push(buildDrapedCurtain(dp, baseYaw, mWid, mLen, (rand() - 0.5) * 1.2, rand() * 6.28, crownCenter, 2, 7));
          mossParts.push(
            buildDrapedCurtain(
              dp.clone().add(new THREE.Vector3((rand() - 0.5) * 0.3, -0.1, (rand() - 0.5) * 0.3)),
              baseYaw + Math.PI * 0.48 + (rand() - 0.5) * 0.3,
              mWid * 0.86,
              mLen * (0.78 + rand() * 0.3),
              (rand() - 0.5) * 1.5,
              rand() * 6.28,
              crownCenter,
              2,
              7
            )
          );
        }
      }
    }
  }

  return {
    woodGeo: safeMerge(woodParts),
    leafGeo: safeMerge(leafParts),
    mossGeo: mossParts.length > 0 ? safeMerge(mossParts) : undefined,
    leafCardSegs: [3, 3],
    mossCardSegs: [2, 7],
  };
}

/**
 * HIGH-POLY Overhanging Weeping Willow (2 distinct sculptural archetypes!)
 * - Variant 0: Gnarled water-leaning patriarch with exposed bank roots + arching secondary limbs
 * - Variant 1: Multi-stemmed lush shoreline willow cluster with 3 divergent trunks
 * - Dense cascading twisted layered curtain ribbons (never flat crossed slabs!)
 */
function createWillowArchetype(seed: number, includeMoss: boolean, variant: 0 | 1): TreeArchetype {
  const rand = mulberry32(seed + variant * 2111);
  const woodParts: THREE.BufferGeometry[] = [];
  const leafParts: THREE.BufferGeometry[] = [];
  const mossParts: THREE.BufferGeometry[] = [];

  const trunks: THREE.CatmullRomCurve3[] = [];
  const crownCenter = new THREE.Vector3(1.1, 6.2, 0);

  if (variant === 0) {
    const H = 8.8 + rand() * 1.8;
    const leanX = 1.2 + rand() * 1.1;
    const leanZ = (rand() - 0.5) * 1.0;
    const trunk = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, -0.95, 0),
      new THREE.Vector3(leanX * 0.28, H * 0.28, leanZ * 0.22),
      new THREE.Vector3(leanX * 0.68, H * 0.56, leanZ * 0.55),
      new THREE.Vector3(leanX, H * 0.72, leanZ),
    ]);
    woodParts.push(buildTaperedBranch(trunk, 0.56, 0.16, 20, 18, 6, 0.24, seed * 0.21, 0.65, true, 4.0));
    trunks.push(trunk);

    // Gripping exposed bank root spurs
    for (let r = 0; r < 5; r++) {
      const ang = (r / 5) * Math.PI * 2 + rand() * 0.4;
      const rc = new THREE.CatmullRomCurve3([
        new THREE.Vector3(Math.cos(ang) * 0.35, 0.9 + rand() * 0.4, Math.sin(ang) * 0.35),
        new THREE.Vector3(Math.cos(ang) * 1.15, 0.22, Math.sin(ang) * 1.15),
        new THREE.Vector3(Math.cos(ang) * 1.85, -0.85, Math.sin(ang) * 1.85),
      ]);
      woodParts.push(buildTaperedBranch(rc, 0.19, 0.05, 8, 8, 0, 0, r, 0.25, false, 1.8));
    }
    crownCenter.set(leanX * 0.85, H * 0.72, leanZ * 0.6);
  } else {
    // Multi-stemmed lush shoreline willow cluster
    for (let s = 0; s < 3; s++) {
      const sAng = (s - 1) * 0.92 + (rand() - 0.5) * 0.28;
      const H = 6.8 + rand() * 2.2;
      const reach = 1.6 + rand() * 1.2;
      const tc = new THREE.CatmullRomCurve3([
        new THREE.Vector3((rand() - 0.5) * 0.25, -0.85, (rand() - 0.5) * 0.25),
        new THREE.Vector3(Math.cos(sAng) * reach * 0.35, H * 0.36, Math.sin(sAng) * reach * 0.35),
        new THREE.Vector3(Math.cos(sAng) * reach, H * 0.76, Math.sin(sAng) * reach),
      ]);
      woodParts.push(buildTaperedBranch(tc, 0.34, 0.11, 16, 14, 4, 0.18, s * 2.1, 0.52, true, 3.2));
      trunks.push(tc);
    }
    crownCenter.set(0.9, 5.6, 0);
  }

  for (let ti = 0; ti < trunks.length; ti++) {
    const trunk = trunks[ti];
    const limbCount = variant === 0 ? 11 : 6;
    for (let i = 0; i < limbCount; i++) {
      const base = trunk.getPointAt(0.56 + (i / Math.max(1, limbCount - 1)) * 0.42);
      const ang = (i / limbCount) * Math.PI * 2 + ti * 1.1 + (rand() - 0.5) * 0.45;
      const spread = (variant === 0 ? 3.4 : 2.6) + rand() * 2.3;
      const archPeak = new THREE.Vector3(
        base.x + Math.cos(ang) * spread * 0.52,
        base.y + 1.65 + rand() * 1.3,
        base.z + Math.sin(ang) * spread * 0.52
      );
      const tip = new THREE.Vector3(
        base.x + Math.cos(ang) * spread,
        base.y - 0.25 + rand() * 0.8,
        base.z + Math.sin(ang) * spread
      );
      const bc = new THREE.CatmullRomCurve3([base, archPeak, tip]);
      const bRad = variant === 0 ? 0.18 : 0.12;
      woodParts.push(buildTaperedBranch(bc, bRad, 0.032, 12, 9, 0, 0, i, 0.22, true, 2.6));

      // Forked arching secondary weeping twigs
      for (let s = 0; s < 2; s++) {
        const sBase = bc.getPointAt(0.36 + s * 0.28);
        const side = s === 0 ? -1 : 1;
        const sAng = ang + side * (0.45 + rand() * 0.38);
        const sLen = spread * 0.48;
        const sMid = new THREE.Vector3(sBase.x + Math.cos(sAng) * sLen * 0.55, sBase.y + 0.65, sBase.z + Math.sin(sAng) * sLen * 0.55);
        const sTip = new THREE.Vector3(sBase.x + Math.cos(sAng) * sLen, sBase.y - 0.55, sBase.z + Math.sin(sAng) * sLen);
        const sc = new THREE.CatmullRomCurve3([sBase, sMid, sTip]);
        woodParts.push(buildTaperedBranch(sc, bRad * 0.52, 0.016, 8, 7, 0, 0, s, 0.12, true, 1.8));

        // Layered narrow curved trailing curtains hanging from secondary twig
        for (let c = 0; c < 3; c++) {
          const cp = sc.getPointAt(0.3 + c * 0.32);
          const curtainH = 2.8 + rand() * 2.2;
          const curtainW = 1.05 + rand() * 0.68;
          leafParts.push(
            buildDrapedCurtain(cp, sAng + c * 0.85 + (rand() - 0.5) * 0.5, curtainW, curtainH, (rand() - 0.5) * 1.1, rand() * 6.28, crownCenter, 2, 6)
          );
        }
      }

      // Main limb outer cascade
      for (let c = 0; c < 3; c++) {
        const cp = bc.getPointAt(0.45 + c * 0.25);
        const curtainH = 3.2 + rand() * 2.5;
        const curtainW = 1.2 + rand() * 0.72;
        leafParts.push(
          buildDrapedCurtain(cp, ang + (c % 2) * 1.15 + (rand() - 0.5) * 0.45, curtainW, curtainH, (rand() - 0.5) * 0.9, rand() * 6.28, crownCenter, 2, 6)
        );
      }

      if (includeMoss && i % 2 === 0) {
        const dp = bc.getPointAt(0.58 + rand() * 0.22);
        mossParts.push(buildDrapedCurtain(dp, ang + 0.4, 0.82, 2.5 + rand() * 2.1, (rand() - 0.5) * 1.2, rand() * 6.28, crownCenter, 2, 6));
      }
    }
  }

  return {
    woodGeo: safeMerge(woodParts),
    leafGeo: safeMerge(leafParts),
    mossGeo: mossParts.length > 0 ? safeMerge(mossParts) : undefined,
    leafCardSegs: [2, 6],
    mossCardSegs: [2, 6],
  };
}

/**
 * 3 Distinct Sculpted Closed Cypress Knee Archetypes (never hollow open cones!)
 */
function createCypressKneeArchetype(variant: 0 | 1 | 2): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  if (variant === 0) {
    // Tall slender undulating fluted spire with rounded knobby dome cap
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, -0.58, 0),
      new THREE.Vector3(0.04, 0.18, 0.03),
      new THREE.Vector3(-0.04, 0.65, -0.03),
      new THREE.Vector3(0.01, 1.05, 0.02),
      new THREE.Vector3(0, 1.18, 0),
    ]);
    parts.push(buildTaperedBranch(curve, 0.24, 0.085, 16, 18, 6, 0.24, 1.2, 0.62, true, 2.0));
  } else if (variant === 1) {
    // Twin-lobed gnarled knee cluster leaning outward from shared root crown
    const main = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, -0.58, 0),
      new THREE.Vector3(0.06, 0.25, -0.03),
      new THREE.Vector3(0.09, 0.72, -0.05),
      new THREE.Vector3(0.06, 1.02, -0.02),
    ]);
    const side = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-0.05, -0.55, 0.04),
      new THREE.Vector3(-0.14, 0.15, 0.08),
      new THREE.Vector3(-0.22, 0.56, 0.11),
      new THREE.Vector3(-0.2, 0.72, 0.09),
    ]);
    parts.push(buildTaperedBranch(main, 0.23, 0.09, 14, 16, 5, 0.22, 2.7, 0.65, true, 1.8));
    parts.push(buildTaperedBranch(side, 0.17, 0.075, 12, 14, 4, 0.18, 4.1, 0.45, true, 1.4));
  } else {
    // Squat broad weathered dome-knee with pronounced root buttress ridges
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, -0.55, 0),
      new THREE.Vector3(0.02, 0.16, 0.02),
      new THREE.Vector3(-0.02, 0.48, -0.01),
      new THREE.Vector3(0, 0.66, 0),
    ]);
    parts.push(buildTaperedBranch(curve, 0.34, 0.14, 14, 18, 7, 0.28, 5.5, 0.72, true, 1.5));
  }
  return safeMerge(parts);
}

/**
 * TRUE 3D Sculpted Cattail & Sawgrass Reed Blades (22 curved, tapered, V-folded 3D blades!)
 * Zero flat crossed planes! Vertex color shades muddy base -> olive sage -> sunlit golden straw tip.
 */
function createSculptedReedBladesGeometry(seed: number): THREE.BufferGeometry {
  const rand = mulberry32(seed);
  const parts: THREE.BufferGeometry[] = [];
  const bladeCount = 22;

  for (let b = 0; b < bladeCount; b++) {
    const segY = 6;
    const positions: number[] = [];
    const uvs: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];

    const ang = (b / bladeCount) * Math.PI * 2 + (rand() - 0.5) * 0.45;
    const rOff = Math.pow(rand(), 0.75) * 0.42;
    const baseX = Math.cos(ang) * rOff;
    const baseZ = Math.sin(ang) * rOff;
    const H = 1.05 + rand() * 1.15;
    const baseW = 0.032 + rand() * 0.026;
    const archOut = 0.24 + rand() * 0.52;
    const twist = (rand() - 0.5) * 0.65;
    const isDry = rand() > 0.72;

    const baseCol = new THREE.Color(isDry ? '#4b4522' : '#2c381a');
    const midCol = new THREE.Color(isDry ? '#9c8642' : '#587133');
    const tipCol = new THREE.Color(isDry ? '#ccb36a' : '#8da34d');
    const tmpCol = new THREE.Color();

    for (let i = 0; i <= segY; i++) {
      const t = i / segY;
      // Graceful parabolic bending arch outward
      const bend = Math.pow(t, 1.85) * archOut;
      const y = t * H - Math.pow(Math.max(0, t - 0.6), 2.0) * archOut * 0.42;
      const w = baseW * Math.pow(Math.max(0, 1 - t), 0.78);
      const keelDepth = w * 0.42; // Crisp V-fold ridge catches sunlight realistically!

      const yaw = ang + Math.PI * 0.5 + t * twist;
      const rx = Math.cos(yaw);
      const rz = Math.sin(yaw);
      const fx = Math.cos(ang);
      const fz = Math.sin(ang);
      const cx = baseX + fx * bend;
      const cz = baseZ + fz * bend;

      if (t < 0.55) tmpCol.copy(baseCol).lerp(midCol, t / 0.55);
      else tmpCol.copy(midCol).lerp(tipCol, (t - 0.55) / 0.45);

      // Left edge, central V-keel ridge, right edge
      positions.push(cx - rx * w, y, cz - rz * w);
      positions.push(cx - fx * keelDepth, y, cz - fz * keelDepth);
      positions.push(cx + rx * w, y, cz + rz * w);
      uvs.push(0, t, 0.5, t, 1, t);
      colors.push(tmpCol.r, tmpCol.g, tmpCol.b, tmpCol.r * 1.12, tmpCol.g * 1.12, tmpCol.b * 1.08, tmpCol.r, tmpCol.g, tmpCol.b);
    }

    for (let i = 0; i < segY; i++) {
      const r0 = i * 3;
      const r1 = (i + 1) * 3;
      indices.push(r0, r0 + 1, r1, r0 + 1, r1 + 1, r1);
      indices.push(r0 + 1, r0 + 2, r1 + 1, r0 + 2, r1 + 2, r1 + 1);
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    g.setIndex(indices);
    g.computeVertexNormals();
    parts.push(g);
  }

  return safeMerge(parts, true);
}

/**
 * TRUE 3D Sculpted Cattail (Typha) Flower Stalks + Plump Velvety Seed Heads + Male Tips
 */
function createCattailHeadsGeometry(seed: number): { stalkGeo: THREE.BufferGeometry; headGeo: THREE.BufferGeometry } {
  const rand = mulberry32(seed);
  const stalkParts: THREE.BufferGeometry[] = [];
  const headParts: THREE.BufferGeometry[] = [];

  // Lathe profile for authentic plump cylindrical cattail seed head with rounded ends
  const headProfile = [
    new THREE.Vector2(0.004, 0.0),
    new THREE.Vector2(0.018, 0.012),
    new THREE.Vector2(0.025, 0.038),
    new THREE.Vector2(0.026, 0.14),
    new THREE.Vector2(0.025, 0.24),
    new THREE.Vector2(0.019, 0.268),
    new THREE.Vector2(0.006, 0.28),
  ];

  const count = 4;
  for (let i = 0; i < count; i++) {
    const ang = (i / count) * Math.PI * 2 + rand() * 0.8;
    const rad = 0.08 + rand() * 0.2;
    const bx = Math.cos(ang) * rad;
    const bz = Math.sin(ang) * rad;
    const lean = 0.12 + rand() * 0.18;
    const H = 1.48 + rand() * 0.56;

    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(bx, -0.05, bz),
      new THREE.Vector3(bx + Math.cos(ang) * lean * 0.35, H * 0.55, bz + Math.sin(ang) * lean * 0.35),
      new THREE.Vector3(bx + Math.cos(ang) * lean, H, bz + Math.sin(ang) * lean),
    ]);
    stalkParts.push(buildTaperedBranch(curve, 0.015, 0.006, 10, 7, 0, 0, i, 0.05, true, 1.5));

    // Position velvety seed head tangent to upper stalk!
    const headAnchor = curve.getPointAt(0.76);
    const tangent = curve.getTangentAt(0.78).normalize();
    const head = new THREE.LatheGeometry(headProfile, 12);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), tangent);
    head.applyMatrix4(new THREE.Matrix4().compose(headAnchor, q, new THREE.Vector3(1, 0.92 + rand() * 0.22, 1)));
    headParts.push(head);
  }

  return { stalkGeo: safeMerge(stalkParts), headGeo: safeMerge(headParts) };
}

/**
 * 3D Arrow-Arum / Pickerelweed broadleaf marsh clump with sculpted heart-shaped curved leaves & lavender flower spikes!
 */
function createPickerelweedArchetype(seed: number): { leafGeo: THREE.BufferGeometry; flowerGeo: THREE.BufferGeometry } {
  const rand = mulberry32(seed);
  const leafParts: THREE.BufferGeometry[] = [];
  const flowerParts: THREE.BufferGeometry[] = [];

  const leafCount = 9;
  for (let i = 0; i < leafCount; i++) {
    const ang = (i / leafCount) * Math.PI * 2 + (rand() - 0.5) * 0.35;
    const stemH = 0.42 + rand() * 0.45;
    const out = 0.26 + rand() * 0.34;
    const stemCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, -0.06, 0),
      new THREE.Vector3(Math.cos(ang) * out * 0.35, stemH * 0.55, Math.sin(ang) * out * 0.35),
      new THREE.Vector3(Math.cos(ang) * out, stemH, Math.sin(ang) * out),
    ]);
    leafParts.push(buildTaperedBranch(stemCurve, 0.016, 0.008, 6, 6, 0, 0, i, 0.05, false, 1.0));

    // Sculpted heart-lance leaf blade perched atop petiole
    const lLen = 0.28 + rand() * 0.14;
    const lWid = 0.17 + rand() * 0.07;
    const blade = new THREE.PlaneGeometry(lWid, lLen, 4, 6);
    blade.translate(0, lLen * 0.42, 0);
    const bp = blade.attributes.position as THREE.BufferAttribute;
    for (let k = 0; k < bp.count; k++) {
      const x = bp.getX(k);
      const y = bp.getY(k);
      const t = Math.max(0, Math.min(1, y / lLen));
      // Broad heart/arrow base tapering gracefully to pointed apex
      const profile = Math.sin(Math.pow(t, 0.62) * Math.PI);
      const nx = x * (0.2 + 1.05 * profile);
      // Gentle arched spoon cup down midrib
      const cup = Math.abs(x / Math.max(0.01, lWid * 0.5)) * 0.032 - Math.pow(t, 2.0) * 0.055;
      bp.setXYZ(k, nx, y, cup);
    }
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.35 + rand() * 0.35, -ang + Math.PI * 0.5, 0, 'YXZ'));
    blade.applyMatrix4(new THREE.Matrix4().compose(stemCurve.getPointAt(1), q, new THREE.Vector3(1, 1, 1)));
    blade.computeVertexNormals();
    leafParts.push(blade);
  }

  // 2 tall sculpted lavender-violet flower spikes rising gently above leaves
  for (let f = 0; f < 2; f++) {
    const fa = rand() * Math.PI * 2;
    const fh = 0.78 + rand() * 0.28;
    const fTip = new THREE.Vector3(Math.cos(fa) * 0.22, fh, Math.sin(fa) * 0.22);
    const fc = new THREE.CatmullRomCurve3([new THREE.Vector3(0, -0.04, 0), new THREE.Vector3(Math.cos(fa) * 0.1, fh * 0.5, Math.sin(fa) * 0.1), fTip]);
    leafParts.push(buildTaperedBranch(fc, 0.012, 0.006, 6, 5, 0, 0, f, 0.02, true, 1.0));

    const spikeProf = [
      new THREE.Vector2(0.008, 0),
      new THREE.Vector2(0.036, 0.04),
      new THREE.Vector2(0.038, 0.12),
      new THREE.Vector2(0.026, 0.21),
      new THREE.Vector2(0.005, 0.27),
    ];
    const spike = new THREE.LatheGeometry(spikeProf, 10);
    // Subtle organic bumpy floret texture on flower spike
    const sp = spike.attributes.position as THREE.BufferAttribute;
    for (let k = 0; k < sp.count; k++) {
      const x = sp.getX(k);
      const y = sp.getY(k);
      const z = sp.getZ(k);
      const bump = 1 + Math.sin(y * 85 + Math.atan2(x, z) * 5) * 0.18;
      sp.setXYZ(k, x * bump, y, z * bump);
    }
    spike.translate(fTip.x, fTip.y - 0.06, fTip.z);
    spike.computeVertexNormals();
    flowerParts.push(spike);
  }

  return { leafGeo: safeMerge(leafParts), flowerGeo: safeMerge(flowerParts) };
}

/**
 * TRUE 3D Sculpted Polar-Disc Notched Water Lily Pad (36 radial segments x 5 rings!)
 * Organic undulating upturned rim, depressed central dimple, exact V-notch cleft, crisp radial UVs.
 */
function createSculptedLilyPadGeometry(): THREE.BufferGeometry {
  const angSegs = 36;
  const radSegs = 5;
  const R = 0.36;
  const notchHalf = 0.23; // ~26 deg V-notch cleft

  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let ri = 0; ri <= radSegs; ri++) {
    const rt = ri / radSegs;
    for (let ai = 0; ai <= angSegs; ai++) {
      const at = ai / angSegs;
      const a = notchHalf + at * (Math.PI * 2 - notchHalf * 2);
      const edgeWobble = 1 + Math.sin(a * 5.0) * 0.028 + Math.cos(a * 9.0) * 0.016;
      const r = rt * R * edgeWobble;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      // Gently cupped dimple in center + delicate ruffled upturned outer rim
      const cup = Math.pow(rt, 2.4) * 0.028 - Math.exp(-rt * 7.5) * 0.008;
      const ruffle = Math.pow(rt, 3.0) * Math.sin(a * 7.0) * 0.009;
      positions.push(x, cup + ruffle, z);
      // Map cleanly into [0.04..0.96] circular disc of 1024px cardLilyPad
      uvs.push(0.5 + (Math.cos(a) * rt * 0.44), 0.5 + (Math.sin(a) * rt * 0.44));
    }
  }

  const stride = angSegs + 1;
  for (let ri = 0; ri < radSegs; ri++) {
    for (let ai = 0; ai < angSegs; ai++) {
      const a = ri * stride + ai;
      const b = (ri + 1) * stride + ai;
      const c = (ri + 1) * stride + (ai + 1);
      const d = ri * stride + (ai + 1);
      indices.push(a, d, b);
      indices.push(b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Multi-whorl sculpted silky Water Lily / Lotus Blossom (petals + separate golden stamen heart!)
 */
function createWaterLilyBlossomParts(): { petalGeo: THREE.BufferGeometry; stamenGeo: THREE.BufferGeometry } {
  const petalParts: THREE.BufferGeometry[] = [];
  for (const [count, radius, tilt, width, height, yOff] of [
    [8, 0.042, 1.12, 0.058, 0.135, 0.012],
    [7, 0.026, 0.68, 0.046, 0.105, 0.024],
    [5, 0.013, 0.34, 0.032, 0.072, 0.034],
  ] as const) {
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + yOff * 24;
      const p = new THREE.PlaneGeometry(width, height, 3, 4);
      p.translate(0, height * 0.5, 0);
      const pos = p.attributes.position as THREE.BufferAttribute;
      for (let k = 0; k < pos.count; k++) {
        const px = pos.getX(k);
        const py = pos.getY(k);
        const t = Math.max(0, Math.min(1, py / height));
        const taper = Math.sin(t * Math.PI);
        pos.setX(k, px * (0.24 + 0.76 * taper));
        pos.setZ(k, Math.pow(t, 1.55) * 0.022 - (px / Math.max(0.01, width)) ** 2 * 0.011);
      }
      p.rotateX(tilt);
      p.translate(0, yOff, radius);
      p.rotateY(ang);
      p.computeVertexNormals();
      petalParts.push(p);
    }
  }

  // Sculpted golden stamen heart (receptacle dome + ring of delicate anther filaments)
  const stamenParts: THREE.BufferGeometry[] = [];
  const dome = new THREE.SphereGeometry(0.026, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.55);
  dome.translate(0, 0.026, 0);
  stamenParts.push(dome);
  for (let s = 0; s < 10; s++) {
    const sa = (s / 10) * Math.PI * 2;
    const f = new THREE.CylinderGeometry(0.0022, 0.0032, 0.044, 5, 1);
    f.translate(0, 0.022, 0);
    f.rotateX(0.32);
    f.translate(Math.cos(sa) * 0.022, 0.026, Math.sin(sa) * 0.022);
    f.rotateY(-sa + Math.PI * 0.5);
    stamenParts.push(f);
  }

  return { petalGeo: safeMerge(petalParts), stamenGeo: safeMerge(stamenParts) };
}

/**
 * Irregular organic scalloped floating duckweed mat (never a flat rectangular plane!)
 */
function createOrganicDuckweedGeo(): THREE.BufferGeometry {
  const segs = 28;
  const positions: number[] = [0, 0, 0];
  const uvs: number[] = [0.5, 0.5];
  const indices: number[] = [];
  const R = 2.05;
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const wobble = 0.78 + Math.sin(a * 3.0) * 0.14 + Math.cos(a * 5.0 + 1.1) * 0.09 + Math.sin(a * 8.0) * 0.04;
    positions.push(Math.cos(a) * R * wobble, 0, Math.sin(a) * R * wobble);
    uvs.push(0.5 + Math.cos(a) * 0.45 * wobble, 0.5 + Math.sin(a) * 0.45 * wobble);
  }
  for (let i = 1; i <= segs; i++) {
    indices.push(0, i + 1, i);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

/** Crossed alpha-card grass tuft (3 planes) with bottom-anchored UVs for wind sway */
function createGrassTuftGeometry(): THREE.BufferGeometry {
  const planes: THREE.BufferGeometry[] = [];
  for (let p = 0; p < 3; p++) {
    const g = new THREE.PlaneGeometry(1.2, 0.86, 1, 1);
    g.translate(0, 0.43, 0);
    g.rotateY((p / 3) * Math.PI + 0.18);
    planes.push(g);
  }
  const merged = mergeGeometries(planes, false);
  planes.forEach((g) => g.dispose());
  if (!merged) throw new Error('Unable to build grass tuft geometry');
  return merged;
}

/**
 * Curled ovate fallen leaf lying near the ground plane (indexed, folded along the midrib).
 * Tiny geometric leaves read crisply at boot level without needing alpha-card sorting.
 */
function createFallenLeafGeometry(): THREE.BufferGeometry {
  const stations = [
    { t: 0.0, w: 0.008, lift: 0.002 },
    { t: 0.14, w: 0.034, lift: 0.009 },
    { t: 0.36, w: 0.054, lift: 0.015 },
    { t: 0.6, w: 0.049, lift: 0.017 },
    { t: 0.82, w: 0.03, lift: 0.013 },
    { t: 1.0, w: 0.002, lift: 0.004 },
  ];
  const len = 0.145;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i < stations.length; i++) {
    const st = stations[i];
    const z = (st.t - 0.5) * len;
    const yc = 0.008 + Math.sin(st.t * Math.PI) * 0.013 + st.lift * 0.25;
    const sideY = yc + st.lift * 0.9;
    const zLag = z - Math.sin(st.t * Math.PI) * 0.008;
    // center, left edge, right edge
    positions.push(0, yc + 0.003, z);
    positions.push(-st.w, sideY, zLag);
    positions.push(st.w, sideY * 0.94, zLag);
    uvs.push(0.5, st.t, 0, st.t, 1, st.t);
    if (i < stations.length - 1) {
      const a = i * 3;
      const b = (i + 1) * 3;
      // left half and right half, pinched into the midrib
      indices.push(a + 1, a, b, a + 1, b, b + 1);
      indices.push(a, a + 2, b + 2, a, b + 2, b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

/** Splayed fan of weathered conifer needles lying on the forest floor. */
function createNeedleLitterGeometry(): THREE.BufferGeometry {
  const r = mulberry32(8841);
  const positions: number[] = [];
  const pushTri = (
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number
  ) => {
    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz);
  };
  const needles = 7;
  for (let i = 0; i < needles; i++) {
    const ang = (i / needles) * Math.PI * 2 + (r() - 0.5) * 0.85;
    const len = 0.085 + r() * 0.065;
    const baseR = 0.002 + r() * 0.008;
    const dx = Math.cos(ang);
    const dz = Math.sin(ang);
    const px = -dz;
    const pz = dx;
    const bx = dx * baseR;
    const bz = dz * baseR;
    const tx = bx + dx * len;
    const tz = bz + dz * len;
    const mx = bx + dx * len * 0.56 + px * (r() - 0.5) * 0.018;
    const mz = bz + dz * len * 0.56 + pz * (r() - 0.5) * 0.018;
    const y0 = 0.004 + r() * 0.004;
    const ym = y0 + 0.003 + r() * 0.004;
    const yt = y0 + 0.001 + r() * 0.006;
    const hb = 0.0012;
    const hm = 0.003;
    // base -> mid quad
    pushTri(bx - px * hb, y0, bz - pz * hb, bx + px * hb, y0, bz + pz * hb, mx + px * hm, ym, mz + pz * hm);
    pushTri(bx - px * hb, y0, bz - pz * hb, mx + px * hm, ym, mz + pz * hm, mx - px * hm, ym, mz - pz * hm);
    // mid -> tip
    pushTri(mx - px * hm, ym, mz - pz * hm, mx + px * hm, ym, mz + pz * hm, tx, yt, tz);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.computeVertexNormals();
  return g;
}

/** Small forked fallen twig resting flat on the ground. */
function createTwigGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const main = new THREE.CylinderGeometry(0.007, 0.014, 0.46, 5, 2);
  main.rotateZ(Math.PI * 0.5);
  main.translate(0, 0.016, 0);
  parts.push(main);
  const fork = new THREE.CylinderGeometry(0.0035, 0.0075, 0.21, 4, 1);
  fork.rotateZ(Math.PI * 0.62);
  fork.rotateY(0.42);
  fork.translate(0.075, 0.03, 0.055);
  parts.push(fork);
  const stub = new THREE.CylinderGeometry(0.003, 0.006, 0.13, 4, 1);
  stub.rotateZ(Math.PI * 0.43);
  stub.rotateY(-0.72);
  stub.translate(-0.105, 0.032, -0.03);
  parts.push(stub);
  const merged = safeMerge(parts);
  // Keep litter geometry position+normal only: matches the leaf/needle buffers so instanceColor is always honored.
  merged.deleteAttribute('uv');
  return merged;
}

export function createVegetationSystem(
  loc: LocationConfig,
  sampler: TerrainSampler,
  textures: TextureLibrary,
  sunDirInit: THREE.Vector3,
  culling?: SceneCullingManager,
  atmo?: AtmosphereUniforms,
  trailClearings?: TrailClearing[]
): VegetationSystem {
  const group = new THREE.Group();
  group.name = 'vegetation_system';
  const disposables: Array<{ dispose: () => void }> = [];
  const treeObstacles: Array<{ x: number; z: number; radius: number; topY?: number; kind?: 'rock' | 'tree' | 'log' | 'knee' }> = [];
  const atmosphericObjects: THREE.Object3D[] = [];
  const sampleCloudShadow = atmo ? buildCloudShadowSampler(atmo) : null;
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

  const veg = loc.vegetation;
  const uTime = uniform(0);
  const uSunDir = uniform(sunDirInit.clone());
  const uSunTint = uniform(new THREE.Color(loc.sky.sunTint));
  const uWindStr = uniform(veg.windStrength);
  const uBacklitCol = uniform(new THREE.Color(veg.backlitColor));
  const uBacklitStr = uniform(veg.backlitStrength);

  // Reusable TSL bark material with wet darkened waterline base + subtle mossy upper tint for cypress knees
  const makeBarkMaterial = (texSet: typeof textures.barkConifer, mossyTop = false) => {
    const m = new THREE.MeshStandardNodeMaterial();
    m.map = texSet.map;
    m.normalMap = texSet.normalMap;
    m.roughnessMap = texSet.roughnessMap;
    m.metalness = 0.0;
    m.colorNode = Fn(() => {
      const base = texture(texSet.map).rgb;
      const wet = float(1.0).sub(smoothstep(float(-0.08), float(0.68), positionWorld.y));
      const wetCol = base.mul(mix(float(1.0), float(0.4), wet));
      const shadowMul = sampleCloudShadow ? sampleCloudShadow(positionWorld) : float(1.0);
      if (!mossyTop) return wetCol.mul(shadowMul);
      const moss = smoothstep(float(0.65), float(0.95), normalWorld.y).mul(smoothstep(float(0.18), float(0.72), positionWorld.y));
      return mix(wetCol, wetCol.mul(vec3(0.66, 0.88, 0.48)), moss.mul(0.55)).mul(shadowMul);
    })();
    m.roughnessNode = Fn(() => {
      const wet = float(1.0).sub(smoothstep(float(-0.05), float(0.65), positionWorld.y));
      return mix(float(0.88), float(0.2), wet);
    })();
    disposables.push(m);
    return m;
  };

  // Reusable TSL alpha-tested foliage material with wind sway, micro-normal relief and backlit translucency
  const makeFoliageMaterial = (
    cardTex: THREE.CanvasTexture,
    normalTex: THREE.CanvasTexture,
    swayAmp: number,
    alphaThresh = 0.42
  ) => {
    const m = new THREE.MeshStandardNodeMaterial();
    m.map = cardTex;
    m.normalMap = normalTex;
    m.normalScale = new THREE.Vector2(0.62, 0.62);
    m.alphaTest = alphaThresh;
    m.side = THREE.DoubleSide;
    m.roughness = 0.64;
    m.metalness = 0.0;

    m.positionNode = Fn(() => {
      const p = positionLocal.toVar();
      const hWeight = clamp(p.y.mul(0.08), float(0.0), float(1.0));
      const instSeed = float(instanceIndex).mul(2.3999);
      const phase = p.x.mul(0.35).add(p.z.mul(0.28)).add(instSeed).add(uTime.mul(1.45));
      const gust = sin(phase).mul(0.65).add(sin(phase.mul(2.1).add(1.3)).mul(0.35));
      p.x.addAssign(gust.mul(uWindStr).mul(swayAmp).mul(hWeight));
      p.z.addAssign(sin(phase.mul(0.85).add(2.0)).mul(uWindStr).mul(swayAmp * 0.55).mul(hWeight));
      // Delicate high-frequency leaf flutter catches glints across the canopy
      const flutter = sin(uTime.mul(4.6).add(instSeed.mul(1.7)).add(p.y.mul(1.35)).add(p.x.mul(1.1)));
      p.y.addAssign(flutter.mul(uWindStr).mul(0.018).mul(hWeight));
      p.x.addAssign(flutter.mul(uWindStr).mul(0.012).mul(hWeight));
      return p;
    })();

    m.colorNode = Fn(() => {
      const tex = texture(cardTex);
      // Deeper interior canopy AO + sky-facing crown lift so trees read like lush 3D sunlit volumes
      const canopyAO = clamp(positionWorld.y.mul(0.082).add(0.58), float(0.58), float(1.08));
      const upBounce = smoothstep(float(-0.45), float(0.85), normalWorld.y);
      const shadowMul = sampleCloudShadow ? sampleCloudShadow(positionWorld) : float(1.0);
      // World-space leaf clump variation mimics clustered foliage volumes & sunlit outer sprays
      const clumpA = sin(positionWorld.x.mul(0.83).add(sin(positionWorld.z.mul(0.61))));
      const clumpB = sin(positionWorld.z.mul(1.37).sub(positionWorld.x.mul(0.47)).add(positionWorld.y.mul(0.9)));
      const clump = clamp(clumpA.mul(0.5).add(0.5).mul(0.6).add(clumpB.mul(0.5).add(0.5).mul(0.4)), float(0.0), float(1.0));
      const sunFacing = clamp(dot(normalWorld, uSunDir).mul(0.5).add(0.5), float(0.0), float(1.0));
      const leafVar = mix(float(0.8), float(1.14), clump.mul(0.72).add(sunFacing.mul(0.28)));
      const shaded = tex.rgb
        .mul(canopyAO)
        .mul(mix(vec3(0.81, 0.86, 0.9), vec3(1.06, 1.03, 0.96), upBounce))
        .mul(mix(vec3(0.96, 0.99, 1.04), vec3(1.08, 1.04, 0.94), clump.mul(0.55).add(sunFacing.mul(0.45))))
        .mul(leafVar)
        .mul(mix(float(0.78), float(1.0), shadowMul));
      return vec4(shaded, tex.a);
    })();

    // Waxy sunlit cuticle sheen on outer sun-facing leaves vs matte deep underside (High/Ultra realism)
    m.roughnessNode = Fn(() => {
      const upFac = smoothstep(float(-0.15), float(0.85), normalWorld.y);
      const sheen = atmo ? atmo.realismFactor : float(0.0);
      return mix(float(0.66), mix(float(0.76), float(0.42), upFac), sheen);
    })();

    m.emissiveNode = Fn(() => {
      const texAlpha = texture(cardTex).a;
      const viewToFrag = normalize(positionWorld.sub(cameraPosition));
      const sss = pow(clamp(dot(viewToFrag, uSunDir), float(0.0001), float(1.0)), float(3.0));
      const rim = float(1.0).sub(clamp(dot(normalWorld, viewToFrag.negate()), float(0.0), float(1.0))).mul(0.42);
      const canopyLift = clamp(positionWorld.y.mul(0.068).add(0.42), float(0.42), float(1.18));
      const shadowMul = sampleCloudShadow ? sampleCloudShadow(positionWorld) : float(1.0);
      return uBacklitCol.rgb.mul(uSunTint.rgb).mul(sss.mul(1.38).add(rim)).mul(uBacklitStr).mul(0.58).mul(canopyLift).mul(texAlpha).mul(shadowMul);
    })();

    disposables.push(m);
    return m;
  };

  // Hanging Spanish moss swaying material
  const makeMossMaterial = () => {
    const m = new THREE.MeshStandardNodeMaterial();
    m.map = textures.cardSpanishMoss;
    m.normalMap = textures.cardSpanishMossNormal;
    m.normalScale = new THREE.Vector2(0.5, 0.5);
    m.alphaTest = 0.28;
    m.side = THREE.DoubleSide;
    m.roughness = 0.9;
    m.metalness = 0.0;
    m.positionNode = Fn(() => {
      const p = positionLocal.toVar();
      const pend = clamp(float(12.0).sub(p.y).mul(0.06), float(0.0), float(1.0));
      const instSeed = float(instanceIndex).mul(1.917);
      const phase = p.x.mul(0.55).add(p.z.mul(0.45)).add(instSeed).add(uTime.mul(1.05));
      const sway = sin(phase).mul(0.28).add(sin(phase.mul(1.9).add(0.9)).mul(0.11));
      p.x.addAssign(sway.mul(uWindStr).mul(pend.add(0.18)));
      p.z.addAssign(sin(phase.mul(0.75).add(2.1)).mul(uWindStr).mul(0.16).mul(pend.add(0.18)));
      return p;
    })();
    m.colorNode = Fn(() => {
      const tex = texture(textures.cardSpanishMoss);
      const dampShade = clamp(positionWorld.y.mul(0.06).add(0.68), float(0.68), float(1.04));
      const shadowMul = sampleCloudShadow ? sampleCloudShadow(positionWorld) : float(1.0);
      return vec4(tex.rgb.mul(dampShade).mul(mix(float(0.8), float(1.0), shadowMul)), tex.a);
    })();
    m.emissiveNode = Fn(() => {
      const viewToFrag = normalize(positionWorld.sub(cameraPosition));
      const sss = pow(clamp(dot(viewToFrag, uSunDir), float(0.0001), float(1.0)), float(2.6));
      const shadowMul = sampleCloudShadow ? sampleCloudShadow(positionWorld) : float(1.0);
      return vec3(0.58, 0.62, 0.4).mul(uSunTint.rgb).mul(sss).mul(uBacklitStr).mul(0.56).mul(shadowMul);
    })();
    disposables.push(m);
    return m;
  };

  const rand = mulberry32(loc.seed + 901);
  const dummy = new THREE.Object3D();
  const tintA = new THREE.Color(veg.foliageTintA);
  const tintB = new THREE.Color(veg.foliageTintB);
  const instColor = new THREE.Color();

  const addTreeBatch = (
    arch: TreeArchetype,
    barkMat: THREE.Material,
    leafMat: THREE.Material,
    mossMat: THREE.Material | null,
    matrices: THREE.Matrix4[],
    tintMix: boolean,
    batchName = 'trees'
  ) => {
    if (matrices.length === 0) return;
    const woodLod1Geo = createBoxMatchedTrunkLod1(arch.woodGeo);
    const leafLod1Geo = createSimplifiedGridCardsLod(
      arch.leafGeo,
      arch.leafCardSegs[0],
      arch.leafCardSegs[1],
      1,
      1.02
    );
    // Keep 100% of cards at LOD2 (2 tris/card is still a 9x-12x reduction with zero canopy silhouette pop!)
    const leafLod2Geo = createSimplifiedGridCardsLod(
      arch.leafGeo,
      arch.leafCardSegs[0],
      arch.leafCardSegs[1],
      1,
      1.05
    );
    disposables.push(arch.woodGeo, arch.leafGeo, woodLod1Geo, leafLod1Geo, leafLod2Geo);

    const woodIM = new THREE.InstancedMesh(arch.woodGeo, barkMat, matrices.length);
    const leafIM = new THREE.InstancedMesh(arch.leafGeo, leafMat, matrices.length);
    const woodLod1 = new THREE.InstancedMesh(woodLod1Geo, barkMat, matrices.length);
    // Dedicated LOD2 trunk InstancedMesh sharing woodLod1Geo so distant trees never lose their trunk
    const woodLod2 = new THREE.InstancedMesh(woodLod1Geo, barkMat, matrices.length);
    const leafLod1 = new THREE.InstancedMesh(leafLod1Geo, leafMat, matrices.length);
    const leafLod2 = new THREE.InstancedMesh(leafLod2Geo, leafMat, matrices.length);

    let mossIM: THREE.InstancedMesh | null = null;
    let mossLod1: THREE.InstancedMesh | null = null;
    let mossLod2: THREE.InstancedMesh | null = null;
    if (arch.mossGeo && mossMat) {
      const ms = arch.mossCardSegs ?? [2, 7];
      const mossLod1Geo = createSimplifiedGridCardsLod(arch.mossGeo, ms[0], ms[1], 1, 1.02);
      const mossLod2Geo = createSimplifiedGridCardsLod(arch.mossGeo, ms[0], ms[1], 1, 1.05);
      disposables.push(arch.mossGeo, mossLod1Geo, mossLod2Geo);
      mossIM = new THREE.InstancedMesh(arch.mossGeo, mossMat, matrices.length);
      mossLod1 = new THREE.InstancedMesh(mossLod1Geo, mossMat, matrices.length);
      mossLod2 = new THREE.InstancedMesh(mossLod2Geo, mossMat, matrices.length);
    }

    const leafCols: THREE.Color[] = [];
    for (let i = 0; i < matrices.length; i++) {
      woodIM.setMatrixAt(i, matrices[i]);
      leafIM.setMatrixAt(i, matrices[i]);
      woodLod1.setMatrixAt(i, matrices[i]);
      woodLod2.setMatrixAt(i, matrices[i]);
      leafLod1.setMatrixAt(i, matrices[i]);
      leafLod2.setMatrixAt(i, matrices[i]);
      if (mossIM && mossLod1 && mossLod2) {
        mossIM.setMatrixAt(i, matrices[i]);
        mossLod1.setMatrixAt(i, matrices[i]);
        mossLod2.setMatrixAt(i, matrices[i]);
      }
      if (tintMix) {
        instColor.copy(tintA).lerp(tintB, rand());
        instColor.multiplyScalar(0.84 + rand() * 0.3);
        leafIM.setColorAt(i, instColor);
        leafLod1.setColorAt(i, instColor);
        leafLod2.setColorAt(i, instColor);
        leafCols.push(instColor.clone());
      }
    }
    woodIM.instanceMatrix.needsUpdate = true;
    leafIM.instanceMatrix.needsUpdate = true;
    woodLod1.instanceMatrix.needsUpdate = true;
    woodLod2.instanceMatrix.needsUpdate = true;
    leafLod1.instanceMatrix.needsUpdate = true;
    leafLod2.instanceMatrix.needsUpdate = true;
    if (leafIM.instanceColor) leafIM.instanceColor.needsUpdate = true;
    if (leafLod1.instanceColor) leafLod1.instanceColor.needsUpdate = true;
    if (leafLod2.instanceColor) leafLod2.instanceColor.needsUpdate = true;

    woodIM.castShadow = true;
    woodIM.receiveShadow = true;
    leafIM.castShadow = true;
    leafIM.receiveShadow = true;
    woodLod1.castShadow = true;
    woodLod1.receiveShadow = true;
    woodLod2.receiveShadow = true;
    leafLod1.castShadow = true;
    leafLod1.receiveShadow = true;
    leafLod2.castShadow = true;
    leafLod2.receiveShadow = true;

    woodIM.computeBoundingSphere();
    leafIM.computeBoundingSphere();
    woodLod1.computeBoundingSphere();
    woodLod2.computeBoundingSphere();
    leafLod1.computeBoundingSphere();
    leafLod2.computeBoundingSphere();
    group.add(woodIM, leafIM, woodLod1, woodLod2, leafLod1, leafLod2);
    if (mossIM && mossLod1 && mossLod2) {
      mossIM.instanceMatrix.needsUpdate = true;
      mossLod1.instanceMatrix.needsUpdate = true;
      mossLod2.instanceMatrix.needsUpdate = true;
      mossIM.receiveShadow = true;
      mossLod1.receiveShadow = true;
      mossLod2.receiveShadow = true;
      mossIM.computeBoundingSphere();
      mossLod1.computeBoundingSphere();
      mossLod2.computeBoundingSphere();
      group.add(mossIM, mossLod1, mossLod2);
    }

    if (culling) {
      const boundGeos = arch.mossGeo ? [arch.woodGeo, arch.leafGeo, arch.mossGeo] : [arch.woodGeo, arch.leafGeo];
      const b = computeCombinedLocalBounds(boundGeos);
      const layers: CullingLayer[] = [
        { lod0: woodIM, lod1: woodLod1, lod2: woodLod2 },
        { lod0: leafIM, lod1: leafLod1, lod2: leafLod2, hasColor: tintMix },
      ];
      if (mossIM && mossLod1 && mossLod2) {
        layers.push({ lod0: mossIM, lod1: mossLod1, lod2: mossLod2 });
      }

      culling.registerBatch({
        name: batchName,
        kind: 'tree',
        matrices,
        colors: tintMix ? leafCols : null,
        localCenter: b.center,
        localRadius: b.radius,
        localTopY: b.topY,
        layers,
        isOccluder: false,
      });
    }
  };

  // Distribute trees organically per biome recipe
  const spruceMats: THREE.Matrix4[] = [];
  const pineMats: THREE.Matrix4[] = [];
  const birchMats: THREE.Matrix4[] = [];
  const cypressBuckets: THREE.Matrix4[][] = [[], [], []];
  const willowBuckets: THREE.Matrix4[][] = [[], []];
  const cypressPositions: Array<{ x: number; z: number; h: number }> = [];

  let placed = 0;
  let attempts = 0;
  const maxAttempts = veg.treeCount * 24;

  while (placed < veg.treeCount && attempts < maxAttempts) {
    attempts++;
    const range = loc.biome === 'swamp' ? 115 : 158;
    const x = (rand() * 2 - 1) * range;
    const z = (rand() * 2 - 1) * range;
    if (Math.hypot(x - loc.spawnX, z - loc.spawnZ) < (loc.biome === 'swamp' ? 13 : 16)) continue;
    if (inClearing(x, z, 2.2)) continue;

    const h = sampler.heightAt(x, z);
    const slope = sampler.slopeAt(x, z);
    if (slope > 0.38) continue;

    if (loc.biome === 'lake') {
      if (h < 0.28 || h > (loc.id === 'alpine-lake' ? 23.0 : 28.0)) continue;
    } else if (loc.id === 'cypress-bayou') {
      const cDist = sampler.channelDistAt(x, z);
      if (cDist < 8.5 || h < -1.5 || h > 3.2) continue;
    } else {
      const cDist = sampler.channelDistAt(x, z);
      if (cDist < 10.5 || h < -0.55 || h > 5.0) continue;
    }

    const roll = rand();
    let species: 'spruce' | 'pine' | 'birch' | 'cypress' | 'willow' = 'spruce';
    if (roll < veg.spruceRatio) species = 'spruce';
    else if (roll < veg.spruceRatio + veg.pineRatio) species = 'pine';
    else if (roll < veg.spruceRatio + veg.pineRatio + veg.birchRatio) species = 'birch';
    else if (roll < veg.spruceRatio + veg.pineRatio + veg.birchRatio + veg.cypressRatio) species = 'cypress';
    else species = 'willow';

    const elevScale = loc.id === 'alpine-lake' ? Math.max(0.62, 1.08 - h * 0.016) : 1.0;
    const sc = (0.76 + rand() * 0.56) * elevScale;

    let rotY = rand() * Math.PI * 2;
    if (species === 'willow' && loc.biome === 'swamp') {
      rotY = x < 0 ? 0.1 + (rand() - 0.5) * 0.9 : Math.PI + (rand() - 0.5) * 0.9;
    }

    dummy.position.set(x, species === 'cypress' ? Math.max(-1.0, Math.min(0.4, h * 0.3)) : h - 0.15, z);
    dummy.rotation.set((rand() - 0.5) * 0.07, rotY, (rand() - 0.5) * 0.07);
    dummy.scale.set(sc, sc * (0.9 + rand() * 0.24), sc);
    dummy.updateMatrix();

    if (species === 'spruce') {
      spruceMats.push(dummy.matrix.clone());
      if (Math.hypot(x, z) < 125) {
        treeObstacles.push({ x, z, radius: 0.56 * sc, topY: h + 12 * sc, kind: 'tree' });
      }
    } else if (species === 'pine') {
      pineMats.push(dummy.matrix.clone());
      if (Math.hypot(x, z) < 125) {
        treeObstacles.push({ x, z, radius: 0.54 * sc, topY: h + 11 * sc, kind: 'tree' });
      }
    } else if (species === 'birch') {
      birchMats.push(dummy.matrix.clone());
      if (Math.hypot(x, z) < 125) {
        treeObstacles.push({ x, z, radius: 0.36 * sc, topY: h + 9 * sc, kind: 'tree' });
      }
    } else if (species === 'cypress') {
      const vi = Math.floor(rand() * 3) as 0 | 1 | 2;
      cypressBuckets[vi].push(dummy.matrix.clone());
      cypressPositions.push({ x, z, h });
      if (Math.hypot(x, z) < 105) {
        treeObstacles.push({ x, z, radius: 1.38 * sc, topY: h + 14 * sc, kind: 'tree' });
      }
    } else {
      const vi = Math.floor(rand() * 2) as 0 | 1;
      willowBuckets[vi].push(dummy.matrix.clone());
      if (h < 1.2 && Math.hypot(x, z) < 105) {
        treeObstacles.push({ x, z, radius: 0.98 * sc, topY: h + 9 * sc, kind: 'tree' });
      }
    }
    placed++;
  }

  if (spruceMats.length > 0) {
    addTreeBatch(createSpruceArchetype(loc.seed + 101), makeBarkMaterial(textures.barkConifer), makeFoliageMaterial(textures.cardSpruce, textures.cardSpruceNormal, 0.24, 0.42), null, spruceMats, true);
  }
  if (pineMats.length > 0) {
    addTreeBatch(createPineArchetype(loc.seed + 202), makeBarkMaterial(textures.barkConifer), makeFoliageMaterial(textures.cardPine, textures.cardPineNormal, 0.28, 0.4), null, pineMats, true);
  }
  if (birchMats.length > 0) {
    addTreeBatch(createBirchArchetype(loc.seed + 303), makeBarkMaterial(textures.barkBirch), makeFoliageMaterial(textures.cardBirch, textures.cardBirchNormal, 0.36, 0.42), null, birchMats, false);
  }

  const sharedMossMat = veg.mossCurtainDensity > 0 ? makeMossMaterial() : null;
  const cypressBarkMat = cypressBuckets.some((b) => b.length > 0) ? makeBarkMaterial(textures.barkCypress, true) : null;
  const cypressLeafMat = cypressBuckets.some((b) => b.length > 0) ? makeFoliageMaterial(textures.cardCypress, textures.cardCypressNormal, 0.26, 0.36) : null;
  if (cypressBarkMat && cypressLeafMat) {
    for (let v = 0; v < 3; v++) {
      if (cypressBuckets[v].length > 0) {
        addTreeBatch(
          createCypressArchetype(loc.seed + 404 + v * 97, veg.mossCurtainDensity > 0, v as 0 | 1 | 2),
          cypressBarkMat,
          cypressLeafMat,
          sharedMossMat,
          cypressBuckets[v],
          true
        );
      }
    }
  }

  const willowBarkMat = willowBuckets.some((b) => b.length > 0) ? makeBarkMaterial(textures.barkWillow, true) : null;
  const willowLeafMat = willowBuckets.some((b) => b.length > 0) ? makeFoliageMaterial(textures.cardWillow, textures.cardWillowNormal, 0.42, 0.34) : null;
  if (willowBarkMat && willowLeafMat) {
    for (let v = 0; v < 2; v++) {
      if (willowBuckets[v].length > 0) {
        addTreeBatch(
          createWillowArchetype(loc.seed + 505 + v * 113, veg.mossCurtainDensity > 0.3, v as 0 | 1),
          willowBarkMat,
          willowLeafMat,
          sharedMossMat,
          willowBuckets[v],
          true
        );
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 3 Distinct Sculpted Closed Cypress Knees radiating around buttressed trunks
  // ---------------------------------------------------------------------------
  if (veg.kneeClusters > 0 && cypressPositions.length > 0) {
    const kneeGeos = [
      createCypressKneeArchetype(0),
      createCypressKneeArchetype(1),
      createCypressKneeArchetype(2),
    ];
    kneeGeos.forEach((g) => disposables.push(g));
    const kneeMat = makeBarkMaterial(textures.barkCypress, true);
    const kneeBuckets: THREE.Matrix4[][] = [[], [], []];
    for (let i = 0; i < veg.kneeClusters; i++) {
      const host = cypressPositions[Math.floor(rand() * cypressPositions.length)];
      const cnt = 2 + Math.floor(rand() * 4);
      for (let k = 0; k < cnt; k++) {
        const a = rand() * Math.PI * 2;
        const r = 1.95 + rand() * 4.2;
        const kx = host.x + Math.cos(a) * r;
        const kz = host.z + Math.sin(a) * r;
        if (inClearing(kx, kz, 0.6)) continue;
        if (sampler.channelDistAt(kx, kz) < 7.0) continue;
        const kh = sampler.heightAt(kx, kz);
        if (kh > 0.65 || kh < -1.4) continue;
        dummy.position.set(kx, Math.max(-0.42, kh * 0.25) - 0.14, kz);
        dummy.rotation.set((rand() - 0.5) * 0.14, rand() * Math.PI * 2, (rand() - 0.5) * 0.14);
        const ks = 0.64 + rand() * 1.15;
        dummy.scale.set(ks, ks * (0.76 + rand() * 0.72), ks);
        dummy.updateMatrix();
        kneeBuckets[Math.floor(rand() * 3)].push(dummy.matrix.clone());
        if (Math.hypot(kx, kz) < 95) {
          treeObstacles.push({
            x: kx,
            z: kz,
            radius: 0.34 * ks,
            topY: dummy.position.y + 0.92 * ks,
            kind: 'knee',
          });
        }
      }
    }
    for (let v = 0; v < 3; v++) {
      const mats = kneeBuckets[v];
      if (mats.length === 0) continue;
      const kneeLod1Geo = createBoxMatchedLogLod1(kneeGeos[v], true);
      disposables.push(kneeLod1Geo);
      const kneeIM = new THREE.InstancedMesh(kneeGeos[v], kneeMat, mats.length);
      const kneeLod1 = new THREE.InstancedMesh(kneeLod1Geo, kneeMat, mats.length);
      mats.forEach((m, i) => {
        kneeIM.setMatrixAt(i, m);
        kneeLod1.setMatrixAt(i, m);
      });
      kneeIM.instanceMatrix.needsUpdate = true;
      kneeLod1.instanceMatrix.needsUpdate = true;
      kneeIM.castShadow = true;
      kneeIM.receiveShadow = true;
      kneeLod1.receiveShadow = true;
      kneeIM.computeBoundingSphere();
      kneeLod1.computeBoundingSphere();
      group.add(kneeIM, kneeLod1);

      if (culling) {
        const b = computeCombinedLocalBounds([kneeGeos[v]]);
        culling.registerBatch({
          name: `cypress_knees_${v}`,
          kind: 'knee',
          matrices: mats,
          localCenter: b.center,
          localRadius: b.radius,
          localTopY: b.topY,
          layers: [{ lod0: kneeIM, lod1: kneeLod1 }],
        });
      }
    }
  }

  // ---------------------------------------------------------------------------
  // TRUE 3D Sculpted Cattails & Sawgrass Reeds (22 V-folded blades + plump velvety heads!)
  // ---------------------------------------------------------------------------
  if (veg.reedClusters > 0) {
    const bladeGeo = createSculptedReedBladesGeometry(loc.seed + 711);
    const { stalkGeo, headGeo } = createCattailHeadsGeometry(loc.seed + 823);
    disposables.push(bladeGeo, stalkGeo, headGeo);

    const makeReedWindNode = () =>
      Fn(() => {
        const p = positionLocal.toVar();
        const hWeight = pow(clamp(p.y.mul(0.55), float(0.0001), float(1.0)), float(1.65));
        const instSeed = float(instanceIndex).mul(2.3999);
        const phase = p.x.mul(1.8).add(instSeed).add(uTime.mul(1.6));
        const sway = sin(phase).mul(0.11).add(sin(phase.mul(2.1).add(1.1)).mul(0.045));
        p.x.addAssign(sway.mul(uWindStr).mul(hWeight));
        p.z.addAssign(sin(phase.mul(0.85).add(2.0)).mul(uWindStr).mul(0.065).mul(hWeight));
        return p;
      })();

    const bladeMat = new THREE.MeshStandardNodeMaterial();
    bladeMat.vertexColors = true;
    bladeMat.side = THREE.DoubleSide;
    bladeMat.roughness = 0.44;
    bladeMat.metalness = 0.0;
    bladeMat.positionNode = makeReedWindNode();
    bladeMat.emissiveNode = Fn(() => {
      const viewToFrag = normalize(positionWorld.sub(cameraPosition));
      const sss = pow(clamp(dot(viewToFrag, uSunDir), float(0.0001), float(1.0)), float(2.8));
      const tipMask = smoothstep(float(0.15), float(1.4), positionWorld.y);
      return uBacklitCol.rgb.mul(uSunTint.rgb).mul(sss).mul(uBacklitStr).mul(0.42).mul(tipMask);
    })();
    disposables.push(bladeMat);

    const stalkMat = new THREE.MeshStandardNodeMaterial();
    stalkMat.color = new THREE.Color('#5b6830');
    stalkMat.roughness = 0.56;
    stalkMat.positionNode = makeReedWindNode();
    disposables.push(stalkMat);

    const headMat = new THREE.MeshStandardNodeMaterial();
    headMat.color = new THREE.Color('#472a18'); // velvety chestnut-umber seed cylinder
    headMat.roughness = 0.96;
    headMat.metalness = 0.0;
    headMat.positionNode = makeReedWindNode();
    disposables.push(headMat);

    const reedMats: THREE.Matrix4[] = [];
    const reedColors: THREE.Color[] = [];
    const cattailMats: THREE.Matrix4[] = [];
    let rAtt = 0;
    while (reedMats.length < veg.reedClusters && rAtt < veg.reedClusters * 22) {
      rAtt++;
      const range = loc.biome === 'swamp' ? 98 : 112;
      const x = (rand() * 2 - 1) * range;
      const z = (rand() * 2 - 1) * range;
      if (Math.hypot(x - loc.spawnX, z - loc.spawnZ) < 9.5) continue;
      if (inClearing(x, z, 1.4)) continue;
      if (loc.biome === 'swamp' && sampler.channelDistAt(x, z) < 7.2) continue;

      const h = sampler.heightAt(x, z);
      if (h < -0.52 || h > 0.65) continue;

      const sc = 0.78 + rand() * 0.72;
      dummy.position.set(x, h - 0.14, z);
      dummy.rotation.set((rand() - 0.5) * 0.12, rand() * Math.PI * 2, (rand() - 0.5) * 0.12);
      dummy.scale.set(sc, sc * (0.8 + rand() * 0.48), sc);
      dummy.updateMatrix();
      const matClone = dummy.matrix.clone();
      reedMats.push(matClone);
      if (rand() < (loc.id === 'reed-slough' ? 0.58 : 0.42)) {
        cattailMats.push(matClone);
      }

      const tone = 0.8 + rand() * 0.38;
      instColor.setRGB(tone * (0.94 + rand() * 0.16), tone, tone * (0.8 + rand() * 0.16));
      reedColors.push(instColor.clone());
    }

    if (reedMats.length > 0) {
      const reedLod1Geo = createSimplifiedReedLod(bladeGeo, 6, 1);
      disposables.push(reedLod1Geo);
      const reedIM = new THREE.InstancedMesh(bladeGeo, bladeMat, reedMats.length);
      const reedLod1 = new THREE.InstancedMesh(reedLod1Geo, bladeMat, reedMats.length);
      reedMats.forEach((m, i) => {
        reedIM.setMatrixAt(i, m);
        reedIM.setColorAt(i, reedColors[i]);
        reedLod1.setMatrixAt(i, m);
        reedLod1.setColorAt(i, reedColors[i]);
      });
      reedIM.instanceMatrix.needsUpdate = true;
      if (reedIM.instanceColor) reedIM.instanceColor.needsUpdate = true;
      reedLod1.instanceMatrix.needsUpdate = true;
      if (reedLod1.instanceColor) reedLod1.instanceColor.needsUpdate = true;
      reedIM.castShadow = true;
      reedIM.receiveShadow = true;
      reedLod1.receiveShadow = true;
      reedIM.computeBoundingSphere();
      reedLod1.computeBoundingSphere();
      group.add(reedIM, reedLod1);

      if (culling) {
        const b = computeCombinedLocalBounds([bladeGeo]);
        culling.registerBatch({
          name: 'reeds',
          kind: 'reed',
          matrices: reedMats,
          colors: reedColors,
          localCenter: b.center,
          localRadius: b.radius,
          localTopY: b.topY,
          layers: [{ lod0: reedIM, lod1: reedLod1, hasColor: true }],
        });
      }
    }

    if (cattailMats.length > 0) {
      const stalkIM = new THREE.InstancedMesh(stalkGeo, stalkMat, cattailMats.length);
      const headIM = new THREE.InstancedMesh(headGeo, headMat, cattailMats.length);
      // Reuse exact slim multi-stalk geometry for LOD1 so cattails never morph into one fat cylinder
      const stalkLod1 = new THREE.InstancedMesh(stalkGeo, stalkMat, cattailMats.length);
      const headLod1 = new THREE.InstancedMesh(headGeo, headMat, cattailMats.length);
      cattailMats.forEach((m, i) => {
        stalkIM.setMatrixAt(i, m);
        headIM.setMatrixAt(i, m);
        stalkLod1.setMatrixAt(i, m);
        headLod1.setMatrixAt(i, m);
      });
      stalkIM.instanceMatrix.needsUpdate = true;
      headIM.instanceMatrix.needsUpdate = true;
      stalkLod1.instanceMatrix.needsUpdate = true;
      headLod1.instanceMatrix.needsUpdate = true;
      headIM.castShadow = true;
      headIM.receiveShadow = true;
      headLod1.receiveShadow = true;
      stalkIM.computeBoundingSphere();
      headIM.computeBoundingSphere();
      stalkLod1.computeBoundingSphere();
      headLod1.computeBoundingSphere();
      group.add(stalkIM, headIM, stalkLod1, headLod1);

      if (culling) {
        const b = computeCombinedLocalBounds([stalkGeo, headGeo]);
        culling.registerBatch({
          name: 'cattails',
          kind: 'reed',
          matrices: cattailMats,
          localCenter: b.center,
          localRadius: b.radius,
          localTopY: b.topY,
          layers: [
            { lod0: stalkIM, lod1: stalkLod1 },
            { lod0: headIM, lod1: headLod1 },
          ],
        });
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 3D Sculpted Broadleaf Pickerelweed / Arrow-Arum Colonies (swamp margins!)
  // ---------------------------------------------------------------------------
  if (loc.biome === 'swamp') {
    const { leafGeo, flowerGeo } = createPickerelweedArchetype(loc.seed + 937);
    disposables.push(leafGeo, flowerGeo);

    const makePwSwayNode = () =>
      Fn(() => {
        const p = positionLocal.toVar();
        const instSeed = float(instanceIndex).mul(1.713);
        const sway = sin(uTime.mul(1.3).add(instSeed)).mul(0.045);
        p.x.addAssign(sway.mul(clamp(p.y, float(0.0), float(1.0))));
        return p;
      })();

    const pwLeafMat = new THREE.MeshStandardNodeMaterial();
    pwLeafMat.color = new THREE.Color('#3c5b28');
    pwLeafMat.roughness = 0.36; // waxy damp broad leaves catch sky sheen
    pwLeafMat.side = THREE.DoubleSide;
    pwLeafMat.positionNode = makePwSwayNode();
    disposables.push(pwLeafMat);

    const pwFlowerMat = new THREE.MeshStandardNodeMaterial();
    pwFlowerMat.color = new THREE.Color('#6f6ca8'); // soft swamp pickerelweed violet-blue
    pwFlowerMat.roughness = 0.68;
    pwFlowerMat.positionNode = makePwSwayNode();
    disposables.push(pwFlowerMat);

    const pwCount = loc.id === 'reed-slough' ? 140 : 95;
    const pwMats: THREE.Matrix4[] = [];
    const pwCols: THREE.Color[] = [];
    let pAtt = 0;
    while (pwMats.length < pwCount && pAtt < pwCount * 24) {
      pAtt++;
      const x = (rand() * 2 - 1) * 90;
      const z = (rand() * 2 - 1) * 90;
      if (Math.hypot(x - loc.spawnX, z - loc.spawnZ) < 10.5) continue;
      if (sampler.channelDistAt(x, z) < 7.0) continue;
      const h = sampler.heightAt(x, z);
      if (h < -0.58 || h > 0.22) continue;
      dummy.position.set(x, h - 0.06, z);
      dummy.rotation.set(0, rand() * Math.PI * 2, 0);
      const sc = 0.85 + rand() * 0.72;
      dummy.scale.set(sc, sc * (0.85 + rand() * 0.4), sc);
      dummy.updateMatrix();
      pwMats.push(dummy.matrix.clone());
      const v = 0.82 + rand() * 0.34;
      instColor.setRGB(v * 0.94, v, v * 0.86);
      pwCols.push(instColor.clone());
    }
    if (pwMats.length > 0) {
      const pwLeafIM = new THREE.InstancedMesh(leafGeo, pwLeafMat, pwMats.length);
      const pwFlwrIM = new THREE.InstancedMesh(flowerGeo, pwFlowerMat, pwMats.length);
      // Reuse exact delicate clump silhouette for LOD1 (scale-fades smoothly into shoreline at distance)
      const pwLeafLod1 = new THREE.InstancedMesh(leafGeo, pwLeafMat, pwMats.length);
      const pwFlwrLod1 = new THREE.InstancedMesh(flowerGeo, pwFlowerMat, pwMats.length);
      pwMats.forEach((m, i) => {
        pwLeafIM.setMatrixAt(i, m);
        pwLeafIM.setColorAt(i, pwCols[i]);
        pwLeafLod1.setMatrixAt(i, m);
        pwLeafLod1.setColorAt(i, pwCols[i]);
        pwFlwrIM.setMatrixAt(i, m);
        pwFlwrLod1.setMatrixAt(i, m);
      });
      pwLeafIM.instanceMatrix.needsUpdate = true;
      if (pwLeafIM.instanceColor) pwLeafIM.instanceColor.needsUpdate = true;
      pwLeafLod1.instanceMatrix.needsUpdate = true;
      if (pwLeafLod1.instanceColor) pwLeafLod1.instanceColor.needsUpdate = true;
      pwFlwrIM.instanceMatrix.needsUpdate = true;
      pwFlwrLod1.instanceMatrix.needsUpdate = true;
      pwLeafIM.castShadow = true;
      pwLeafIM.receiveShadow = true;
      pwLeafLod1.receiveShadow = true;
      pwFlwrIM.castShadow = true;
      pwFlwrIM.receiveShadow = true;
      pwFlwrLod1.receiveShadow = true;
      pwLeafIM.computeBoundingSphere();
      pwFlwrIM.computeBoundingSphere();
      pwLeafLod1.computeBoundingSphere();
      pwFlwrLod1.computeBoundingSphere();
      group.add(pwLeafIM, pwFlwrIM, pwLeafLod1, pwFlwrLod1);

      if (culling) {
        const b = computeCombinedLocalBounds([leafGeo, flowerGeo]);
        culling.registerBatch({
          name: 'pickerelweed',
          kind: 'flower',
          matrices: pwMats,
          colors: pwCols,
          localCenter: b.center,
          localRadius: b.radius,
          localTopY: b.topY,
          layers: [
            { lod0: pwLeafIM, lod1: pwLeafLod1, hasColor: true },
            { lod0: pwFlwrIM, lod1: pwFlwrLod1 },
          ],
        });
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Instanced Meadow Grass & Bank Undergrowth (crossed alpha cards with wind sway)
  // ---------------------------------------------------------------------------
  {
    const grassGeo = createGrassTuftGeometry();
    disposables.push(grassGeo);

    const grassMat = new THREE.MeshStandardNodeMaterial();
    grassMat.map = textures.cardGrass;
    grassMat.normalMap = textures.cardGrassNormal;
    grassMat.normalScale = new THREE.Vector2(0.5, 0.5);
    grassMat.alphaTest = 0.36;
    grassMat.side = THREE.DoubleSide;
    grassMat.roughness = 0.7;
    grassMat.metalness = 0.0;

    grassMat.positionNode = Fn(() => {
      const p = positionLocal.toVar();
      const hWeight = clamp(p.y.mul(1.15), float(0.0), float(1.0));
      const instSeed = float(instanceIndex).mul(2.3999);
      const phase = p.x.mul(2.1).add(p.z.mul(1.7)).add(instSeed).add(uTime.mul(1.7));
      const sway = sin(phase).mul(0.14).add(sin(phase.mul(2.2).add(0.7)).mul(0.05));
      p.x.addAssign(sway.mul(uWindStr).mul(hWeight));
      p.z.addAssign(sin(phase.mul(0.8).add(1.9)).mul(uWindStr).mul(0.08).mul(hWeight));
      return p;
    })();

    grassMat.emissiveNode = Fn(() => {
      const viewToFrag = normalize(positionWorld.sub(cameraPosition));
      const sss = pow(clamp(dot(viewToFrag, uSunDir), float(0.0001), float(1.0)), float(3.0));
      const tipMask = smoothstep(float(0.12), float(0.9), positionLocal.y);
      return uBacklitCol.rgb.mul(uSunTint.rgb).mul(sss).mul(uBacklitStr).mul(0.2).mul(tipMask);
    })();
    disposables.push(grassMat);

    const grassTarget =
      loc.id === 'frostpeak-basin' || loc.id === 'eaglehorn-peak'
        ? 0
        : loc.id === 'redstone-gorge'
          ? 2300
          : loc.id === 'sunken-caldera'
            ? 1900
            : loc.biome === 'lake'
              ? loc.id === 'dolomite-fjord'
                ? 6200
                : 5200
              : 2800;
    const grassMats: THREE.Matrix4[] = [];
    const grassCols: THREE.Color[] = [];
    let gAtt = 0;
    while (grassMats.length < grassTarget && gAtt < grassTarget * 28) {
      gAtt++;
      const range = loc.biome === 'swamp' ? 100 : 122;
      const x = (rand() * 2 - 1) * range;
      const z = (rand() * 2 - 1) * range;
      if (Math.hypot(x - loc.spawnX, z - loc.spawnZ) < 7) continue;
      if (inClearing(x, z, 0.3)) continue;
      const h = sampler.heightAt(x, z);
      if (h < 0.16) continue;
      const maxH = loc.biome === 'swamp' ? 2.6 : 5.4;
      if (h > maxH) continue;
      if (loc.biome === 'swamp' && sampler.channelDistAt(x, z) < 5.0) continue;
      if (h > 3.0 && rand() > 0.35) continue;
      if (sampler.slopeAt(x, z) > 0.46) continue;

      const sc = 0.72 + rand() * 0.72;
      dummy.position.set(x, h - 0.04, z);
      dummy.rotation.set(0, rand() * Math.PI * 2, 0);
      dummy.scale.set(sc * (0.85 + rand() * 0.35), sc * (0.62 + rand() * 0.58), sc);
      dummy.updateMatrix();
      grassMats.push(dummy.matrix.clone());

      const v = 0.5 + rand() * 0.26;
      if (loc.biome === 'swamp') instColor.setRGB(v * 1.0, v * 0.94, v * 0.68);
      else instColor.setRGB(v * 0.9, v * 0.96, v * 0.68);
      grassCols.push(instColor.clone());
    }

    if (grassMats.length > 0) {
      const grassIM = new THREE.InstancedMesh(grassGeo, grassMat, grassMats.length);
      grassMats.forEach((m, i) => {
        grassIM.setMatrixAt(i, m);
        grassIM.setColorAt(i, grassCols[i]);
      });
      grassIM.instanceMatrix.needsUpdate = true;
      if (grassIM.instanceColor) grassIM.instanceColor.needsUpdate = true;
      grassIM.receiveShadow = true;
      grassIM.castShadow = false;
      grassIM.computeBoundingSphere();
      group.add(grassIM);
    }
  }

  // ---------------------------------------------------------------------------
  // Grounded Forest-Floor Litter: fallen leaves, conifer needles, forked twigs & pebbles.
  // These tiny instanced meshes sit directly on the terrain beneath the player's feet,
  // breaking up smooth ground at close range and matching the surface footsteps you hear.
  // ---------------------------------------------------------------------------
  {
    const upVec = new THREE.Vector3(0, 1, 0);
    const nVec = new THREE.Vector3();
    const snowbound = loc.id === 'frostpeak-basin' || loc.id === 'eaglehorn-peak';
    const maxLitterH = Math.min(loc.terrain.snowElevation - 2.8, loc.biome === 'swamp' ? 3.5 : 10.5);
    const litterRange = loc.biome === 'swamp' ? 64 : 70;

    type LitterConfig = {
      name: string;
      count: number;
      palette: string[];
      minH: number;
      maxH: number;
      maxSlope: number;
      scaleMin: number;
      scaleMax: number;
      scalePow: number;
      sxJitter: number;
      syMin: number;
      syMax: number;
      lift: number;
      tilt: number;
      castShadow?: boolean;
    };

    const addLitterLayer = (geo: THREE.BufferGeometry, mat: THREE.Material, cfg: LitterConfig) => {
      if (cfg.count <= 0) return;
      const mats: THREE.Matrix4[] = [];
      const cols: THREE.Color[] = [];
      let attempts = 0;
      while (mats.length < cfg.count && attempts < cfg.count * 22) {
        attempts++;
        const x = loc.spawnX + (rand() * 2 - 1) * litterRange;
        const z = loc.spawnZ + (rand() * 2 - 1) * litterRange;
        const h = sampler.heightAt(x, z);
        if (h < cfg.minH || h > cfg.maxH) continue;
        if (sampler.slopeAt(x, z) > cfg.maxSlope) continue;
        if (loc.biome === 'swamp' && sampler.channelDistAt(x, z) < 4.5) continue;
        // Keep a tiny clear patch right at the trailhead so the first step lands cleanly
        if (Math.hypot(x - loc.spawnX, z - loc.spawnZ) < 0.8) continue;

        const sc = cfg.scaleMin + Math.pow(rand(), cfg.scalePow) * (cfg.scaleMax - cfg.scaleMin);
        const sy = sc * (cfg.syMin + rand() * (cfg.syMax - cfg.syMin));
        const sx = sc * (1 - cfg.sxJitter * 0.5 + rand() * cfg.sxJitter);
        const sz = sc * (1 - cfg.sxJitter * 0.35 + rand() * cfg.sxJitter * 0.7);

        // Align to the local terrain normal so leaves, twigs and pebbles hug slopes naturally
        const e = 0.55;
        const hx = (sampler.heightAt(x + e, z) - sampler.heightAt(x - e, z)) / (2 * e);
        const hz = (sampler.heightAt(x, z + e) - sampler.heightAt(x, z - e)) / (2 * e);
        nVec.set(-hx, 1, -hz).normalize();

        dummy.position.set(x, h + cfg.lift, z);
        dummy.quaternion.setFromUnitVectors(upVec, nVec);
        dummy.rotateY(rand() * Math.PI * 2);
        if (cfg.tilt > 0) {
          dummy.rotateX((rand() - 0.5) * cfg.tilt);
          dummy.rotateZ((rand() - 0.5) * cfg.tilt);
        }
        dummy.scale.set(sx, sy, sz);
        dummy.updateMatrix();
        mats.push(dummy.matrix.clone());

        instColor.set(cfg.palette[Math.floor(rand() * cfg.palette.length)]);
        instColor.multiplyScalar(0.78 + rand() * 0.44);
        cols.push(instColor.clone());
      }
      if (mats.length === 0) {
        geo.dispose();
        mat.dispose();
        return;
      }
      const im = new THREE.InstancedMesh(geo, mat, mats.length);
      im.name = cfg.name;
      for (let i = 0; i < mats.length; i++) {
        im.setMatrixAt(i, mats[i]);
        im.setColorAt(i, cols[i]);
      }
      im.instanceMatrix.needsUpdate = true;
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.receiveShadow = true;
      im.castShadow = Boolean(cfg.castShadow);
      im.computeBoundingSphere();
      group.add(im);
      disposables.push(geo, mat);
    };

    const makeLitterMat = (roughness: number) => {
      const m = new THREE.MeshStandardNodeMaterial();
      m.roughness = roughness;
      m.metalness = 0.0;
      m.side = THREE.DoubleSide;
      return m;
    };

    // Warm autumn leaf palette tuned to each biome's terrain tones
    const leafPalette =
      loc.biome === 'swamp'
        ? ['#5f4d2c', '#6d5a34', '#514126', '#766036', '#453622', '#84693c']
        : loc.id === 'redstone-gorge'
          ? ['#80572e', '#8e6334', '#6d4728', '#79502c', '#5e3e25', '#8a6438']
          : ['#63452a', '#6f4f2e', '#543b25', '#785a36', '#483624', '#665132', '#5c3f28'];
    const leafCount = snowbound ? 0 : loc.id === 'redstone-gorge' ? 2000 : 3600;
    addLitterLayer(createFallenLeafGeometry(), makeLitterMat(0.8), {
      name: 'litter_fallen_leaves',
      count: leafCount,
      palette: leafPalette,
      minH: 0.24,
      maxH: maxLitterH,
      maxSlope: 0.36,
      scaleMin: 0.78,
      scaleMax: 1.5,
      scalePow: 1.55,
      sxJitter: 0.45,
      syMin: 1,
      syMax: 1,
      lift: 0.011,
      tilt: 0.24,
    });

    const needleCount = snowbound || loc.biome === 'swamp' || loc.id === 'redstone-gorge' ? 0 : 3200;
    addLitterLayer(createNeedleLitterGeometry(), makeLitterMat(0.86), {
      name: 'litter_pine_needles',
      count: needleCount,
      palette: ['#7c5a2f', '#684927', '#8c693b', '#5e4326', '#826135'],
      minH: 0.24,
      maxH: maxLitterH,
      maxSlope: 0.4,
      scaleMin: 0.55,
      scaleMax: 1.1,
      scalePow: 1.45,
      sxJitter: 0.5,
      syMin: 1,
      syMax: 1,
      lift: 0.009,
      tilt: 0.1,
    });

    addLitterLayer(createTwigGeometry(), makeLitterMat(0.9), {
      name: 'litter_twigs',
      count: snowbound ? 260 : 820,
      palette: ['#423022', '#533b28', '#382a20', '#5e432c', '#493526'],
      minH: 0.24,
      maxH: maxLitterH + 1.2,
      maxSlope: 0.42,
      scaleMin: 0.4,
      scaleMax: 1.0,
      scalePow: 1.8,
      sxJitter: 0.35,
      syMin: 0.75,
      syMax: 1.15,
      lift: 0.016,
      tilt: 0.2,
    });

    const pebbleCount = snowbound ? 900 : 1250;
    const pebbleGeo = new THREE.DodecahedronGeometry(1, 0);
    pebbleGeo.deleteAttribute('uv');
    const pebbleMat = makeLitterMat(0.9);
    pebbleMat.color = new THREE.Color('#4c4842');
    addLitterLayer(pebbleGeo, pebbleMat, {
      name: 'litter_pebbles',
      count: pebbleCount,
      // Light multipliers: with the dark base material these resolve to natural river-stone greys
      palette: ['#d8d4cc', '#c4beb2', '#b8b2a8', '#e0d8ca', '#c9c2b4', '#a8a298'],
      minH: 0.2,
      maxH: maxLitterH + 2.4,
      maxSlope: 0.52,
      scaleMin: 0.013,
      scaleMax: 0.06,
      scalePow: 2.5,
      sxJitter: 0.55,
      syMin: 0.38,
      syMax: 0.78,
      lift: 0.005,
      tilt: 0.18,
    });
  }

  // ---------------------------------------------------------------------------
  // TRUE 3D Sculpted Polar-Disc Notched Lily Pads & Multi-Whorl Lotus Blossoms
  // ---------------------------------------------------------------------------
  if (veg.lilyPadClusters > 0) {
    const padGeo = createSculptedLilyPadGeometry();
    disposables.push(padGeo);

    const makeBobNode = () =>
      Fn(() => {
        const p = positionLocal.toVar();
        const instSeed = float(instanceIndex).mul(2.13);
        p.y.addAssign(sin(uTime.mul(1.2).add(instSeed)).mul(0.015));
        return p;
      })();

    const padMat = new THREE.MeshStandardNodeMaterial();
    padMat.map = textures.cardLilyPad;
    padMat.roughness = 0.3; // waxy damp leaf surface catches crisp sky glint
    padMat.metalness = 0.0;
    padMat.side = THREE.DoubleSide;
    padMat.positionNode = makeBobNode();
    disposables.push(padMat);

    const { petalGeo, stamenGeo } = createWaterLilyBlossomParts();
    disposables.push(petalGeo, stamenGeo);

    const petalMat = new THREE.MeshStandardNodeMaterial();
    petalMat.color = new THREE.Color('#f7ebe6');
    petalMat.roughness = 0.4;
    petalMat.metalness = 0.0;
    petalMat.side = THREE.DoubleSide;
    petalMat.positionNode = makeBobNode();
    disposables.push(petalMat);

    const stamenMat = new THREE.MeshStandardNodeMaterial();
    stamenMat.color = new THREE.Color('#e2b33d');
    stamenMat.roughness = 0.65;
    stamenMat.positionNode = makeBobNode();
    disposables.push(stamenMat);

    const padMats: THREE.Matrix4[] = [];
    const padCols: THREE.Color[] = [];
    const bloomMats: THREE.Matrix4[] = [];
    const bloomCols: THREE.Color[] = [];
    let cAtt = 0;
    while (cAtt < veg.lilyPadClusters * 16 && padMats.length < veg.lilyPadClusters * 9) {
      cAtt++;
      const range = loc.biome === 'swamp' ? 88 : 96;
      const cx = (rand() * 2 - 1) * range;
      const cz = (rand() * 2 - 1) * range;
      if (Math.hypot(cx - loc.spawnX, cz - loc.spawnZ) < 10) continue;
      if (inClearing(cx, cz, 0.6)) continue;
      if (loc.biome === 'swamp' && sampler.channelDistAt(cx, cz) < 6.5) continue;
      const ch = sampler.heightAt(cx, cz);
      if (ch > -0.18 || ch < -1.85) continue;

      const countInColony = 5 + Math.floor(rand() * 7);
      for (let k = 0; k < countInColony; k++) {
        const a = rand() * Math.PI * 2;
        const dist = Math.pow(rand(), 0.7) * 3.8;
        const px = cx + Math.cos(a) * dist;
        const pz = cz + Math.sin(a) * dist;
        if (sampler.heightAt(px, pz) > -0.12) continue;
        const s = 0.68 + rand() * 0.72;
        dummy.position.set(px, 0.032, pz);
        dummy.rotation.set(0, rand() * Math.PI * 2, 0);
        dummy.scale.set(s, 1, s);
        dummy.updateMatrix();
        padMats.push(dummy.matrix.clone());
        const v = 0.78 + rand() * 0.34;
        instColor.setRGB(v * (0.94 + rand() * 0.14), v, v * 0.88);
        padCols.push(instColor.clone());

        if (rand() < (loc.biome === 'swamp' ? 0.18 : 0.08)) {
          const bs = 0.92 + rand() * 0.56;
          dummy.position.set(px + (rand() - 0.5) * 0.35, 0.036, pz + (rand() - 0.5) * 0.35);
          dummy.rotation.set(0, rand() * Math.PI * 2, 0);
          dummy.scale.set(bs, bs, bs);
          dummy.updateMatrix();
          bloomMats.push(dummy.matrix.clone());
          instColor.set(rand() < 0.38 ? '#f2cdd2' : '#f7f1df');
          bloomCols.push(instColor.clone());
        }
      }
    }

    if (padMats.length > 0) {
      const padLod1Geo = createBoxMatchedDiscLod1(padGeo, 12, 0.44);
      disposables.push(padLod1Geo);
      const padIM = new THREE.InstancedMesh(padGeo, padMat, padMats.length);
      const padLod1 = new THREE.InstancedMesh(padLod1Geo, padMat, padMats.length);
      padMats.forEach((m, i) => {
        padIM.setMatrixAt(i, m);
        padIM.setColorAt(i, padCols[i]);
        padLod1.setMatrixAt(i, m);
        padLod1.setColorAt(i, padCols[i]);
      });
      padIM.instanceMatrix.needsUpdate = true;
      if (padIM.instanceColor) padIM.instanceColor.needsUpdate = true;
      padLod1.instanceMatrix.needsUpdate = true;
      if (padLod1.instanceColor) padLod1.instanceColor.needsUpdate = true;
      padIM.receiveShadow = true;
      padLod1.receiveShadow = true;
      padIM.computeBoundingSphere();
      padLod1.computeBoundingSphere();
      group.add(padIM, padLod1);

      if (culling) {
        const b = computeCombinedLocalBounds([padGeo]);
        culling.registerBatch({
          name: 'lily_pads',
          kind: 'lily',
          matrices: padMats,
          colors: padCols,
          localCenter: b.center,
          localRadius: b.radius,
          localTopY: b.topY,
          layers: [{ lod0: padIM, lod1: padLod1, hasColor: true }],
        });
      }
    }

    if (bloomMats.length > 0) {
      const petalIM = new THREE.InstancedMesh(petalGeo, petalMat, bloomMats.length);
      const stamenIM = new THREE.InstancedMesh(stamenGeo, stamenMat, bloomMats.length);
      // Reuse exact petal & stamen silhouette for LOD1 so blossoms never turn into rocks
      const petalLod1 = new THREE.InstancedMesh(petalGeo, petalMat, bloomMats.length);
      const stamenLod1 = new THREE.InstancedMesh(stamenGeo, stamenMat, bloomMats.length);
      bloomMats.forEach((m, i) => {
        petalIM.setMatrixAt(i, m);
        petalIM.setColorAt(i, bloomCols[i]);
        petalLod1.setMatrixAt(i, m);
        petalLod1.setColorAt(i, bloomCols[i]);
        stamenIM.setMatrixAt(i, m);
        stamenLod1.setMatrixAt(i, m);
      });
      petalIM.instanceMatrix.needsUpdate = true;
      if (petalIM.instanceColor) petalIM.instanceColor.needsUpdate = true;
      petalLod1.instanceMatrix.needsUpdate = true;
      if (petalLod1.instanceColor) petalLod1.instanceColor.needsUpdate = true;
      stamenIM.instanceMatrix.needsUpdate = true;
      stamenLod1.instanceMatrix.needsUpdate = true;
      petalIM.receiveShadow = true;
      petalIM.castShadow = true;
      petalLod1.receiveShadow = true;
      petalIM.computeBoundingSphere();
      petalLod1.computeBoundingSphere();
      stamenIM.computeBoundingSphere();
      stamenLod1.computeBoundingSphere();
      group.add(petalIM, stamenIM, petalLod1, stamenLod1);

      if (culling) {
        const b = computeCombinedLocalBounds([petalGeo, stamenGeo]);
        culling.registerBatch({
          name: 'lily_blossoms',
          kind: 'flower',
          matrices: bloomMats,
          colors: bloomCols,
          localCenter: b.center,
          localRadius: b.radius,
          localTopY: b.topY,
          layers: [
            { lod0: petalIM, lod1: petalLod1, hasColor: true },
            { lod0: stamenIM, lod1: stamenLod1 },
          ],
        });
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Organic Scalloped Duckweed / Algae Mats floating near swamp eddies
  // ---------------------------------------------------------------------------
  if (veg.duckweedPatches > 0) {
    const dwGeo = createOrganicDuckweedGeo();
    disposables.push(dwGeo);

    const dwMat = new THREE.MeshStandardNodeMaterial();
    dwMat.map = textures.cardDuckweed;
    dwMat.transparent = true;
    dwMat.depthWrite = false;
    dwMat.alphaTest = 0.12;
    dwMat.roughness = 0.62;
    dwMat.opacity = 0.82;
    disposables.push(dwMat);

    const dwMats: THREE.Matrix4[] = [];
    let dAtt = 0;
    while (dwMats.length < veg.duckweedPatches && dAtt < veg.duckweedPatches * 18) {
      dAtt++;
      const x = (rand() * 2 - 1) * 90;
      const z = (rand() * 2 - 1) * 90;
      if (sampler.channelDistAt(x, z) < 7.8) continue;
      const h = sampler.heightAt(x, z);
      if (h > -0.15 || h < -1.8) continue;
      const s = 0.85 + rand() * 1.45;
      dummy.position.set(x, 0.024, z);
      dummy.rotation.set(0, rand() * Math.PI * 2, 0);
      dummy.scale.set(s, 1, s * (0.7 + rand() * 0.5));
      dummy.updateMatrix();
      dwMats.push(dummy.matrix.clone());
    }
    if (dwMats.length > 0) {
      const dwLod1Geo = createBoxMatchedDiscLod1(dwGeo, 16, 0.45);
      disposables.push(dwLod1Geo);
      const dwIM = new THREE.InstancedMesh(dwGeo, dwMat, dwMats.length);
      const dwLod1 = new THREE.InstancedMesh(dwLod1Geo, dwMat, dwMats.length);
      dwMats.forEach((m, i) => {
        dwIM.setMatrixAt(i, m);
        dwLod1.setMatrixAt(i, m);
      });
      dwIM.instanceMatrix.needsUpdate = true;
      dwLod1.instanceMatrix.needsUpdate = true;
      dwIM.renderOrder = 3;
      dwLod1.renderOrder = 3;
      dwIM.computeBoundingSphere();
      dwLod1.computeBoundingSphere();
      group.add(dwIM, dwLod1);

      if (culling) {
        const b = computeCombinedLocalBounds([dwGeo]);
        culling.registerBatch({
          name: 'duckweed',
          kind: 'duckweed',
          matrices: dwMats,
          localCenter: b.center,
          localRadius: b.radius,
          localTopY: b.topY,
          layers: [{ lod0: dwIM, lod1: dwLod1 }],
        });
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Drifting Low Atmospheric Mist Sheets
  // ---------------------------------------------------------------------------
  if (veg.mistPlanes > 0) {
    const mistGeo = new THREE.PlaneGeometry(58, 16);
    disposables.push(mistGeo);
    const mistMat = new THREE.MeshBasicNodeMaterial();
    mistMat.map = textures.softPuff;
    mistMat.transparent = true;
    mistMat.depthWrite = false;
    mistMat.color = new THREE.Color(veg.mistColor);
    mistMat.opacity = veg.mistOpacity;
    mistMat.side = THREE.DoubleSide;
    mistMat.positionNode = Fn(() => {
      const p = positionLocal.toVar();
      p.x.addAssign(sin(uTime.mul(0.08).add(p.y.mul(0.05))).mul(2.5));
      return p;
    })();
    disposables.push(mistMat);

    for (let i = 0; i < veg.mistPlanes; i++) {
      const ang = (i / veg.mistPlanes) * Math.PI * 2 + rand() * 0.5;
      const dist = loc.biome === 'swamp' ? 28 + rand() * 56 : 55 + rand() * 75;
      const mMesh = new THREE.Mesh(mistGeo, mistMat);
      mMesh.position.set(Math.cos(ang) * dist, 3.2 + rand() * 5.2, Math.sin(ang) * dist);
      mMesh.rotation.y = ang + Math.PI * 0.5 + (rand() - 0.5) * 0.5;
      mMesh.scale.set(0.85 + rand() * 0.9, 0.75 + rand() * 0.7, 1);
      mMesh.renderOrder = 4;
      group.add(mMesh);
      atmosphericObjects.push(mMesh);
    }
  }

  // ---------------------------------------------------------------------------
  // Sunlit Drifting Pollen / Mist Motes (crossed radial-glow quads — crisp native WebGPU TSL)
  // ---------------------------------------------------------------------------
  if (veg.pollenCount > 0) {
    const qA = new THREE.PlaneGeometry(0.16, 0.16);
    const qB = new THREE.PlaneGeometry(0.16, 0.16);
    qB.rotateY(Math.PI * 0.5);
    const pGeo = safeMerge([qA, qB]);
    qA.dispose();
    qB.dispose();
    disposables.push(pGeo);

    const pMat = new THREE.MeshBasicNodeMaterial();
    pMat.transparent = true;
    pMat.depthWrite = false;
    pMat.blending = THREE.AdditiveBlending;
    pMat.side = THREE.DoubleSide;
    pMat.fog = false;
    const pollenColorNode = new THREE.Color(veg.pollenColor);
    pMat.colorNode = Fn(() => {
      const c = uv().sub(vec2(0.5, 0.5));
      const d = c.length().mul(2.0);
      const glow = pow(clamp(float(1.0).sub(d), float(0.0001), float(1.0)), float(2.6));
      const twinkle = sin(uTime.mul(1.8).add(positionWorld.x.mul(1.9)).add(positionWorld.z.mul(1.3))).mul(0.28).add(0.72);
      return vec3(pollenColorNode.r, pollenColorNode.g, pollenColorNode.b).mul(glow.mul(twinkle).mul(0.68));
    })();
    pMat.opacityNode = float(1.0);
    pMat.positionNode = Fn(() => {
      const p = positionLocal.toVar();
      const instSeed = float(instanceIndex).mul(2.3999);
      p.x.addAssign(sin(uTime.mul(0.26).add(instSeed)).mul(1.15));
      p.y.addAssign(sin(uTime.mul(0.34).add(instSeed.mul(1.4))).mul(0.52));
      return p;
    })();
    disposables.push(pMat);

    const pIM = new THREE.InstancedMesh(pGeo, pMat, veg.pollenCount);
    for (let i = 0; i < veg.pollenCount; i++) {
      const sc = 0.65 + rand() * 1.15;
      dummy.position.set((rand() * 2 - 1) * 76, 0.6 + rand() * 14, (rand() * 2 - 1) * 76);
      dummy.rotation.set((rand() - 0.5) * 0.4, rand() * Math.PI * 2, (rand() - 0.5) * 0.4);
      dummy.scale.setScalar(sc);
      dummy.updateMatrix();
      pIM.setMatrixAt(i, dummy.matrix);
    }
    pIM.instanceMatrix.needsUpdate = true;
    pIM.renderOrder = 5;
    pIM.computeBoundingSphere();
    group.add(pIM);
    atmosphericObjects.push(pIM);
  }

  // ---------------------------------------------------------------------------
  // 3D Angled Volumetric Sunbeam Shafts
  // ---------------------------------------------------------------------------
  const shaftCount = loc.id === 'cypress-bayou' ? 12 : loc.id === 'reed-slough' ? 8 : loc.id === 'alpine-lake' ? 7 : 0;
  if (shaftCount > 0) {
    const shaftGeo = new THREE.PlaneGeometry(7.5, 42, 1, 1);
    disposables.push(shaftGeo);

    const shaftMat = new THREE.MeshBasicNodeMaterial();
    shaftMat.transparent = true;
    shaftMat.depthWrite = false;
    shaftMat.blending = THREE.AdditiveBlending;
    shaftMat.side = THREE.DoubleSide;
    shaftMat.fog = false;

    shaftMat.colorNode = Fn(() => {
      const u = uv().x;
      const v = uv().y;
      const across = pow(clamp(float(1.0).sub(u.sub(0.5).abs().mul(2.0)), float(0.0001), float(1.0)), float(2.4));
      const along = smoothstep(float(0.0), float(0.28), v).mul(smoothstep(float(1.0), float(0.35), v));
      const shimmer = sin(v.mul(11.0).sub(uTime.mul(0.32)).add(u.mul(6.0))).mul(0.14).add(0.86);
      const viewDir = normalize(positionWorld.sub(cameraPosition));
      const edgeFade = pow(clamp(float(1.0).sub(dot(normalWorld, viewDir).abs()).mul(1.0).add(0.12), float(0.0001), float(1.0)), float(0.5));
      const baseStrength = loc.id === 'cypress-bayou' ? 0.085 : loc.id === 'reed-slough' ? 0.072 : 0.048;
      return uSunTint.rgb.mul(across.mul(along).mul(shimmer).mul(edgeFade).mul(baseStrength));
    })();
    shaftMat.opacityNode = float(1.0);
    disposables.push(shaftMat);

    const shaftGroup = new THREE.Group();
    shaftGroup.name = 'volumetric_shafts';
    const sunDirNorm = sunDirInit.clone().normalize();
    const shaftQuat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), sunDirNorm);

    for (let i = 0; i < shaftCount; i++) {
      const ang = (i / shaftCount) * Math.PI * 2 + rand() * 0.4;
      const dist = loc.biome === 'swamp' ? 14 + rand() * 44 : 28 + rand() * 64;
      const px = loc.spawnX + Math.cos(ang) * dist;
      const pz = loc.spawnZ - 18 + Math.sin(ang) * dist;
      const beamA = new THREE.Mesh(shaftGeo, shaftMat);
      beamA.position.set(px, 14.5 + rand() * 6, pz);
      beamA.quaternion.copy(shaftQuat);
      beamA.rotateY(rand() * Math.PI);
      const sc = 0.72 + rand() * 0.85;
      beamA.scale.set(sc, 0.9 + rand() * 0.45, 1);
      beamA.renderOrder = 6;
      shaftGroup.add(beamA);

      const beamB = beamA.clone();
      beamB.rotateY(Math.PI * 0.5);
      shaftGroup.add(beamB);
    }
    group.add(shaftGroup);
    atmosphericObjects.push(shaftGroup);
  }

  const shadowCasters: THREE.Object3D[] = [];
  group.traverse((obj) => {
    if (obj.castShadow) shadowCasters.push(obj);
  });

  return {
    group,
    treeObstacles,
    atmosphericObjects,
    update: (elapsedTime, sunDir) => {
      uTime.value = elapsedTime;
      uSunDir.value.copy(sunDir);
    },
    setShadowCasting: (enabled: boolean) => {
      for (const obj of shadowCasters) {
        obj.castShadow = enabled;
      }
    },
    dispose: () => {
      disposables.forEach((d) => d.dispose());
    },
  };
}
