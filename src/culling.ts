import * as THREE from 'three/webgpu';
import { TerrainSampler } from './locations';
import { LodQuality } from './graphics';

export interface CullingStats {
  total: number;
  visible: number;
  lod0: number;
  lod1: number;
  lod2: number;
  frustumCulled: number;
  occlusionCulled: number;
  distanceCulled: number;
}

export type CullingKind =
  | 'tree'
  | 'knee'
  | 'reed'
  | 'flower'
  | 'lily'
  | 'duckweed'
  | 'boulder'
  | 'log'
  | 'cobble';

export interface CullingLayer {
  lod0: THREE.InstancedMesh;
  lod1?: THREE.InstancedMesh | null;
  lod2?: THREE.InstancedMesh | null;
  hasColor?: boolean;
}

export interface CullingBatchConfig {
  name: string;
  kind: CullingKind;
  matrices: THREE.Matrix4[];
  colors?: THREE.Color[] | null;
  localCenter: THREE.Vector3;
  localRadius: number;
  localTopY: number;
  layers: CullingLayer[];
  isOccluder?: boolean;
  occluderRadiusScale?: number;
  occluderHeightScale?: number;
}

interface OccluderEntry {
  x: number;
  y: number;
  z: number;
  radius: number;
  height: number;
}

interface ManagedBatch {
  name: string;
  kind: CullingKind;
  count: number;
  matrices: Float32Array; // 16 floats per instance
  // Per-instance packed world bounding data: [cx, cy, cz, radius, topY] (5 floats)
  bounds: Float32Array;
  // Optional per-instance RGB colors (3 floats per instance)
  colors: Float32Array | null;
  layers: CullingLayer[];
  // Previous frame bucket per instance for flicker-free hysteresis: -1 culled, 0/1/2 LOD tier
  prevTier: Int8Array;
  // Per-tier compacted write indices & smooth distance scale-out factors (0..1)
  idx0: Int32Array;
  idx1: Int32Array;
  idx2: Int32Array;
  fade0: Float32Array;
  fade1: Float32Array;
  fade2: Float32Array;
}

interface DistanceSpec {
  lod1: number;
  lod2: number;
  cull: number;
  scaleFade: boolean;
}

// Base distance thresholds (meters) calibrated so LOD transitions stay unobtrusive
// and major silhouettes remain visible across the entire fogged basin.
const BASE_DISTANCES: Record<CullingKind, DistanceSpec> = {
  tree: { lod1: 118, lod2: 245, cull: 660, scaleFade: false },
  boulder: { lod1: 96, lod2: 215, cull: 600, scaleFade: false },
  log: { lod1: 82, lod2: 180, cull: 480, scaleFade: false },
  knee: { lod1: 72, lod2: 160, cull: 400, scaleFade: true },
  reed: { lod1: 68, lod2: 148, cull: 360, scaleFade: true },
  flower: { lod1: 60, lod2: 132, cull: 310, scaleFade: true },
  lily: { lod1: 66, lod2: 142, cull: 340, scaleFade: true },
  duckweed: { lod1: 72, lod2: 152, cull: 360, scaleFade: true },
  cobble: { lod1: 58, lod2: 122, cull: 290, scaleFade: true },
};

const LOD_SCALE: Record<LodQuality, number> = {
  off: 100,
  low: 0.88,
  medium: 1.15,
  high: 1.55,
  ultra: 2.2,
};

// Hysteresis deadband prevents shimmering/popping when gliding near a threshold
const HYST_UP_FACTOR = 0.84; // Must move 16% closer to upgrade LOD or un-cull
const OCC_W = 40;
const OCC_H = 22;

// Reusable scratch objects (zero per-frame GC allocations)
const _projScreen = new THREE.Matrix4();
const _frustum = new THREE.Frustum();
const _sphere = new THREE.Sphere();
const _camPos = new THREE.Vector3();
const _camForward = new THREE.Vector3();
const _camRight = new THREE.Vector3();
const _camUp = new THREE.Vector3();
const _v = new THREE.Vector3();
const _p = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _scale = new THREE.Vector3();
const _pos = new THREE.Vector3();

function safeBBox(geo: THREE.BufferGeometry): THREE.Box3 {
  if (!geo.boundingBox) geo.computeBoundingBox();
  return (geo.boundingBox ?? new THREE.Box3(new THREE.Vector3(-0.5, 0, -0.5), new THREE.Vector3(0.5, 1, 0.5))).clone();
}

/**
 * Simplifies merged grid-card foliage geometry (PlaneGeometry(w, h, segW, segH))
 * by collapsing each card into a single UV-matched, normal-matched 2-triangle quad.
 * Optionally keeps every `keepEvery`-th card (gently boosted around its own center)
 * so LOD1 and LOD2 retain 100% identical UVs, silhouettes, wind sway, and colors.
 */
export function createSimplifiedGridCardsLod(
  geo: THREE.BufferGeometry,
  segW: number,
  segH: number,
  keepEvery = 1,
  scaleBoost = 1.0
): THREE.BufferGeometry {
  const srcPos = geo.attributes.position as THREE.BufferAttribute | undefined;
  const srcUv = geo.attributes.uv as THREE.BufferAttribute | undefined;
  const srcNrm = geo.attributes.normal as THREE.BufferAttribute | undefined;
  if (!srcPos || !srcUv || !srcNrm) {
    return createBoxMatchedCanopyLod1(geo);
  }

  const cols = segW + 1;
  const rows = segH + 1;
  const vertsPerCard = cols * rows;
  if (vertsPerCard < 4 || srcPos.count % vertsPerCard !== 0) {
    return createBoxMatchedCanopyLod1(geo);
  }

  const cardCount = Math.floor(srcPos.count / vertsPerCard);
  const c0 = 0; // bottom-left / top-left corner depending on PlaneGeometry winding
  const c1 = segW; // opposite corner on first row
  const c2 = segH * cols; // first corner on last row
  const c3 = segH * cols + segW; // opposite corner on last row

  const positions: number[] = [];
  const uvs: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  let vOut = 0;

  for (let i = 0; i < cardCount; i++) {
    if (keepEvery > 1 && i % keepEvery !== 0) continue;
    const base = i * vertsPerCard;
    const corners = [base + c0, base + c1, base + c2, base + c3];

    let mx = 0;
    let my = 0;
    let mz = 0;
    for (let k = 0; k < 4; k++) {
      const idx = corners[k];
      mx += srcPos.getX(idx);
      my += srcPos.getY(idx);
      mz += srcPos.getZ(idx);
    }
    mx *= 0.25;
    my *= 0.25;
    mz *= 0.25;

    for (let k = 0; k < 4; k++) {
      const idx = corners[k];
      const px = mx + (srcPos.getX(idx) - mx) * scaleBoost;
      const py = my + (srcPos.getY(idx) - my) * scaleBoost;
      const pz = mz + (srcPos.getZ(idx) - mz) * scaleBoost;
      positions.push(px, py, pz);
      uvs.push(srcUv.getX(idx), srcUv.getY(idx));
      normals.push(srcNrm.getX(idx), srcNrm.getY(idx), srcNrm.getZ(idx));
    }

    indices.push(vOut, vOut + 2, vOut + 1, vOut + 1, vOut + 2, vOut + 3);
    vOut += 4;
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  out.setIndex(indices);
  out.computeBoundingSphere();
  return out;
}

/**
 * Simplifies merged sculpted V-folded reed blades (3 verts/row x (segY+1) rows)
 * into slim 2-segment arched ribbons (5 verts, 3 tris per blade) using the exact
 * base/mid/tip vertex positions, UVs, and vertex colors of the source clump.
 */
export function createSimplifiedReedLod(
  bladeGeo: THREE.BufferGeometry,
  segY = 6,
  keepEvery = 1
): THREE.BufferGeometry {
  const srcPos = bladeGeo.attributes.position as THREE.BufferAttribute | undefined;
  const srcUv = bladeGeo.attributes.uv as THREE.BufferAttribute | undefined;
  const srcCol = bladeGeo.attributes.color as THREE.BufferAttribute | undefined;
  if (!srcPos || !srcUv || !srcCol) {
    return createReedClusterLod1();
  }

  const rows = segY + 1;
  const vertsPerBlade = rows * 3;
  if (srcPos.count % vertsPerBlade !== 0) {
    return createReedClusterLod1();
  }

  const bladeCount = Math.floor(srcPos.count / vertsPerBlade);
  const midRow = Math.floor(segY * 0.5);
  const tipRow = segY;
  const widthBoost = keepEvery > 1 ? 1.28 : 1.08;

  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  let vBase = 0;

  const pushSide = (leftIdx: number, rightIdx: number) => {
    const mx = (srcPos.getX(leftIdx) + srcPos.getX(rightIdx)) * 0.5;
    const my = (srcPos.getY(leftIdx) + srcPos.getY(rightIdx)) * 0.5;
    const mz = (srcPos.getZ(leftIdx) + srcPos.getZ(rightIdx)) * 0.5;
    positions.push(
      mx + (srcPos.getX(leftIdx) - mx) * widthBoost,
      my + (srcPos.getY(leftIdx) - my) * widthBoost,
      mz + (srcPos.getZ(leftIdx) - mz) * widthBoost,
      mx + (srcPos.getX(rightIdx) - mx) * widthBoost,
      my + (srcPos.getY(rightIdx) - my) * widthBoost,
      mz + (srcPos.getZ(rightIdx) - mz) * widthBoost
    );
    uvs.push(srcUv.getX(leftIdx), srcUv.getY(leftIdx), srcUv.getX(rightIdx), srcUv.getY(rightIdx));
    colors.push(
      srcCol.getX(leftIdx), srcCol.getY(leftIdx), srcCol.getZ(leftIdx),
      srcCol.getX(rightIdx), srcCol.getY(rightIdx), srcCol.getZ(rightIdx)
    );
  };

  for (let b = 0; b < bladeCount; b++) {
    if (keepEvery > 1 && b % keepEvery !== 0) continue;
    const off = b * vertsPerBlade;
    pushSide(off + 0, off + 2);
    pushSide(off + midRow * 3 + 0, off + midRow * 3 + 2);

    const tipIdx = off + tipRow * 3 + 1;
    positions.push(srcPos.getX(tipIdx), srcPos.getY(tipIdx), srcPos.getZ(tipIdx));
    uvs.push(srcUv.getX(tipIdx), srcUv.getY(tipIdx));
    colors.push(srcCol.getX(tipIdx), srcCol.getY(tipIdx), srcCol.getZ(tipIdx));

    indices.push(
      vBase, vBase + 1, vBase + 2,
      vBase + 1, vBase + 3, vBase + 2,
      vBase + 2, vBase + 3, vBase + 4
    );
    vBase += 5;
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.setIndex(indices);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/**
 * Creates a flared 8-sided multi-segment tapered trunk matching the exact bounding box of `woodGeo`.
 */
export function createBoxMatchedTrunkLod1(woodGeo: THREE.BufferGeometry): THREE.BufferGeometry {
  const box = safeBBox(woodGeo);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const height = Math.max(0.5, size.y * 0.86);
  const baseRadius = Math.max(0.16, Math.min(size.x, size.z) * 0.14);
  const topRadius = baseRadius * 0.24;
  const g = new THREE.CylinderGeometry(topRadius, baseRadius, height, 8, 3, false);
  const pos = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const t = Math.max(0, Math.min(1, (y + height * 0.5) / height));
    const flare = 1.0 + Math.pow(1.0 - t, 3.2) * 0.45;
    pos.setX(i, pos.getX(i) * flare);
    pos.setZ(i, pos.getZ(i) * flare);
  }
  g.translate(center.x * 0.16, box.min.y + height * 0.5, center.z * 0.16);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/**
 * Fallback multi-plane canopy proxy when source geometry isn't composed of regular grid cards.
 */
export function createBoxMatchedCanopyLod1(leafGeo: THREE.BufferGeometry): THREE.BufferGeometry {
  const box = safeBBox(leafGeo);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const w = Math.max(1.2, Math.max(size.x, size.z) * 0.96);
  const h = Math.max(1.2, size.y * 0.96);

  const positions: number[] = [];
  const uvs: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  let vOffset = 0;

  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI;
    const dx = Math.cos(a) * w * 0.5;
    const dz = Math.sin(a) * w * 0.5;
    const nx = -Math.sin(a);
    const nz = Math.cos(a);
    const y0 = center.y - h * 0.5;
    const y1 = center.y + h * 0.5;
    const tilt = (i % 2 === 0 ? 1 : -1) * w * 0.06;

    positions.push(
      center.x - dx, y0, center.z - dz,
      center.x + dx, y0, center.z + dz,
      center.x + dx + nx * tilt, y1, center.z + dz + nz * tilt,
      center.x - dx + nx * tilt, y1, center.z - dz + nz * tilt
    );
    uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
    normals.push(nx, 0.3, nz, nx, 0.3, nz, nx, 0.3, nz, nx, 0.3, nz);
    indices.push(vOffset, vOffset + 1, vOffset + 2, vOffset, vOffset + 2, vOffset + 3);
    vOffset += 4;
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  g.setIndex(indices);
  g.computeBoundingSphere();
  return g;
}

/**
 * Fallback 3-plane canopy proxy for distant LOD2 trees.
 */
export function createBoxMatchedCanopyLod2(leafGeo: THREE.BufferGeometry): THREE.BufferGeometry {
  const box = safeBBox(leafGeo);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const w = Math.max(1.2, Math.max(size.x, size.z) * 0.96);
  const h = Math.max(1.2, size.y * 0.98);
  const y0 = Math.max(0.0, center.y - h * 0.56);
  const y1 = center.y + h * 0.5;

  const positions: number[] = [];
  const uvs: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  let vOffset = 0;

  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI;
    const dx = Math.cos(a) * w * 0.5;
    const dz = Math.sin(a) * w * 0.5;
    const nx = -Math.sin(a);
    const nz = Math.cos(a);
    positions.push(
      center.x - dx, y0, center.z - dz,
      center.x + dx, y0, center.z + dz,
      center.x + dx, y1, center.z + dz,
      center.x - dx, y1, center.z - dz
    );
    uvs.push(0, 0, 1, 0, 1, 1, 0, 1);
    normals.push(nx, 0.3, nz, nx, 0.3, nz, nx, 0.3, nz, nx, 0.3, nz);
    indices.push(vOffset, vOffset + 1, vOffset + 2, vOffset, vOffset + 2, vOffset + 3);
    vOffset += 4;
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  g.setIndex(indices);
  g.computeBoundingSphere();
  return g;
}

/**
 * Rounded organic rock hull matched to `geo`'s bounding box for LOD1 boulders & cobbles.
 */
export function createBoxMatchedRockLod1(geo: THREE.BufferGeometry, detail = 1): THREE.BufferGeometry {
  const box = safeBBox(geo);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const g = new THREE.IcosahedronGeometry(0.5, detail);
  const pos = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const lump = 0.92 + 0.14 * Math.sin(x * 7.3 + z * 5.1) * Math.cos(y * 6.2 - x * 3.4);
    pos.setXYZ(i, x * lump, y * (y < 0 ? 0.88 : lump), z * lump);
  }
  g.scale(Math.max(0.15, size.x), Math.max(0.15, size.y), Math.max(0.15, size.z));
  g.translate(center.x, center.y, center.z);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/**
 * Smooth 80-face icosahedron rock proxy for distant LOD2 boulders (matches organic silhouette cleanly).
 */
export function createBoxMatchedRockLod2(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const box = safeBBox(geo);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const g = new THREE.IcosahedronGeometry(0.5, 1);
  const pos = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const lump = 0.94 + 0.1 * Math.sin(x * 7.3 + z * 5.1) * Math.cos(y * 6.2 - x * 3.4);
    pos.setXYZ(i, x * lump, y * (y < 0 ? 0.9 : lump), z * lump);
  }
  g.scale(Math.max(0.15, size.x * 0.99), Math.max(0.15, size.y * 0.98), Math.max(0.15, size.z * 0.99));
  g.translate(center.x, center.y, center.z);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/**
 * 8-sided 2-segment tapered prism matching the primary axis of fallen logs, stumps, or cypress knees.
 */
export function createBoxMatchedLogLod1(geo: THREE.BufferGeometry, vertical = false): THREE.BufferGeometry {
  const box = safeBBox(geo);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  if (vertical) {
    const r = Math.max(0.08, Math.min(size.x, size.z) * 0.44);
    const h = Math.max(0.25, size.y);
    const g = new THREE.CylinderGeometry(r * 0.32, r, h, 8, 2);
    const pos = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      const t = Math.max(0, Math.min(1, (y + h * 0.5) / h));
      const flare = 1.0 + Math.pow(1.0 - t, 2.5) * 0.28;
      pos.setX(i, pos.getX(i) * flare);
      pos.setZ(i, pos.getZ(i) * flare);
    }
    g.translate(center.x, center.y, center.z);
    g.computeVertexNormals();
    g.computeBoundingSphere();
    return g;
  }

  const alongX = size.x >= size.z;
  const len = Math.max(0.4, alongX ? size.x : size.z);
  const rad = Math.max(0.08, (alongX ? Math.min(size.y, size.z) : Math.min(size.x, size.y)) * 0.44);
  const g = new THREE.CylinderGeometry(rad * 0.72, rad, len, 8, 2);
  if (alongX) g.rotateZ(Math.PI * 0.5);
  else g.rotateX(Math.PI * 0.5);
  g.translate(center.x, center.y, center.z);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/**
 * Fallback 8-blade arched 2-segment reed cluster matching the high-poly reed clump material.
 */
export function createReedClusterLod1(): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  let vBase = 0;

  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + (i % 2) * 0.18;
    const rad = 0.08 + (i % 3) * 0.06;
    const ox = Math.cos(a) * rad;
    const oz = Math.sin(a) * rad;
    const px = -Math.sin(a) * 0.068;
    const pz = Math.cos(a) * 0.068;
    const mx = ox + Math.cos(a) * 0.14;
    const mz = oz + Math.sin(a) * 0.14;
    const tx = ox + Math.cos(a) * 0.36;
    const tz = oz + Math.sin(a) * 0.36;
    const h = 1.38 + (i % 3) * 0.28;
    const mh = h * 0.58;

    positions.push(
      ox - px, 0, oz - pz,
      ox + px, 0, oz + pz,
      mx - px * 0.65, mh, mz - pz * 0.65,
      mx + px * 0.65, mh, mz + pz * 0.65,
      tx, h, tz
    );
    uvs.push(0, 0, 1, 0, 0, 0.55, 1, 0.55, 0.5, 1);
    colors.push(
      0.16, 0.22, 0.08,
      0.16, 0.22, 0.08,
      0.32, 0.38, 0.14,
      0.32, 0.38, 0.14,
      0.48, 0.52, 0.2
    );
    indices.push(
      vBase, vBase + 1, vBase + 2,
      vBase + 1, vBase + 3, vBase + 2,
      vBase + 2, vBase + 3, vBase + 4
    );
    vBase += 5;
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  g.setIndex(indices);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/**
 * Exact bounding-box-matched radial disc matching the radius, wobble scale,
 * and `[0.04..0.96]` radial UVs of sculpted lily pads and duckweed mats.
 */
export function createBoxMatchedDiscLod1(geo: THREE.BufferGeometry, segs = 12, uvScale = 0.44): THREE.BufferGeometry {
  const box = safeBBox(geo);
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  const rx = Math.max(0.15, size.x * 0.5);
  const rz = Math.max(0.15, size.z * 0.5);
  const positions: number[] = [center.x, center.y, center.z];
  const uvs: number[] = [0.5, 0.5];
  const indices: number[] = [];

  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    positions.push(center.x + ca * rx, center.y, center.z + sa * rz);
    uvs.push(0.5 + ca * uvScale, 0.5 + sa * uvScale);
  }
  for (let i = 1; i <= segs; i++) {
    indices.push(0, i + 1, i);
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  g.setIndex(indices);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/**
 * Low-poly disc matching sculpted lily pads / duckweed mats (legacy signature kept safe).
 */
export function createDiscLod1(radius = 0.36, segs = 10): THREE.BufferGeometry {
  const g = new THREE.CircleGeometry(radius, segs);
  g.rotateX(-Math.PI * 0.5);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

export interface WireframeTargets {
  scene: THREE.Scene;
  terrainMesh?: THREE.Mesh | null;
  waterMesh?: THREE.Mesh | null;
  boatGroup?: THREE.Group | null;
  skyMesh?: THREE.Mesh | null;
  hiddenInWireframe?: THREE.Object3D[];
}

export class SceneCullingManager {
  private batches: ManagedBatch[] = [];
  private occluders: OccluderEntry[] = [];
  private occDepth = new Float32Array(OCC_W * OCC_H);
  private sampler: TerrainSampler | null = null;
  private lodQuality: LodQuality = 'high';
  private frustumEnabled = true;
  private occlusionEnabled = true;
  private shadowMarginEnabled = true;
  private wireframeEnabled = false;
  private dirty = true;
  private frameCounter = 0;

  // Last camera state to skip redundant compaction when camera hasn't moved
  private lastCamPos = new THREE.Vector3(Infinity, Infinity, Infinity);
  private lastCamFwd = new THREE.Vector3(0, 0, -1);

  private stats: CullingStats = {
    total: 0,
    visible: 0,
    lod0: 0,
    lod1: 0,
    lod2: 0,
    frustumCulled: 0,
    occlusionCulled: 0,
    distanceCulled: 0,
  };

  // Wireframe diagnostic materials (pure MeshBasicNodeMaterial, zero textures/attributes needed)
  private wireLod0: THREE.MeshBasicNodeMaterial;
  private wireLod1: THREE.MeshBasicNodeMaterial;
  private wireLod2: THREE.MeshBasicNodeMaterial;
  private wireTerrain: THREE.MeshBasicNodeMaterial;
  private wireWater: THREE.MeshBasicNodeMaterial;
  private wireBoat: THREE.MeshBasicNodeMaterial;

  private savedMaterials = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
  private savedVisibility = new Map<THREE.Object3D, boolean>();
  private savedBackground: THREE.Color | THREE.Texture | THREE.CubeTexture | null = null;
  private savedFog: THREE.Scene['fog'] = null;
  private activeWireframeTargets: WireframeTargets | null = null;

  constructor() {
    const makeWireMat = (hex: string) => {
      const m = new THREE.MeshBasicNodeMaterial();
      m.color = new THREE.Color(hex);
      m.wireframe = true;
      m.side = THREE.DoubleSide;
      m.fog = false;
      return m;
    };
    this.wireLod0 = makeWireMat('#3ee69a'); // Emerald: full LOD0 detail
    this.wireLod1 = makeWireMat('#f2b84b'); // Amber: simplified LOD1
    this.wireLod2 = makeWireMat('#b48cff'); // Violet: far LOD2 proxy
    this.wireTerrain = makeWireMat('#335163'); // Muted slate-blue: terrain occluder
    this.wireWater = makeWireMat('#2b7d8e'); // Muted teal: water surface
    this.wireBoat = makeWireMat('#f2f0ec'); // Clean bone white: boat
  }

  setTerrainSampler(sampler: TerrainSampler): void {
    this.sampler = sampler;
    this.dirty = true;
  }

  clearScene(): void {
    if (this.wireframeEnabled && this.activeWireframeTargets) {
      this.restoreMaterials();
    }
    this.batches = [];
    this.occluders = [];
    this.savedMaterials.clear();
    this.savedVisibility.clear();
    this.activeWireframeTargets = null;
    this.lastCamPos.set(Infinity, Infinity, Infinity);
    this.dirty = true;
    this.stats = {
      total: 0,
      visible: 0,
      lod0: 0,
      lod1: 0,
      lod2: 0,
      frustumCulled: 0,
      occlusionCulled: 0,
      distanceCulled: 0,
    };
  }

  registerBatch(cfg: CullingBatchConfig): void {
    const count = cfg.matrices.length;
    if (count === 0) return;

    const matrices = new Float32Array(count * 16);
    const bounds = new Float32Array(count * 5);
    const colors = cfg.colors && cfg.colors.length === count ? new Float32Array(count * 3) : null;

    for (let i = 0; i < count; i++) {
      const m = cfg.matrices[i];
      m.toArray(matrices, i * 16);
      m.decompose(_pos, _quat, _scale);
      const maxS = Math.max(_scale.x, _scale.y, _scale.z);

      _v.copy(cfg.localCenter).applyMatrix4(m);
      bounds[i * 5 + 0] = _v.x;
      bounds[i * 5 + 1] = _v.y;
      bounds[i * 5 + 2] = _v.z;
      bounds[i * 5 + 3] = Math.max(0.25, cfg.localRadius * maxS);

      _p.set(cfg.localCenter.x, cfg.localTopY, cfg.localCenter.z).applyMatrix4(m);
      bounds[i * 5 + 4] = _p.y;

      if (colors && cfg.colors) {
        const c = cfg.colors[i];
        colors[i * 3 + 0] = c.r;
        colors[i * 3 + 1] = c.g;
        colors[i * 3 + 2] = c.b;
      }

      if (cfg.isOccluder) {
        const occR = cfg.localRadius * maxS * (cfg.occluderRadiusScale ?? 0.52);
        const occH = Math.max(0.8, (cfg.localTopY - 0) * _scale.y * (cfg.occluderHeightScale ?? 0.72));
        if (occR >= 0.85) {
          this.occluders.push({
            x: _pos.x,
            y: _pos.y + occH * 0.42,
            z: _pos.z,
            radius: occR,
            height: occH,
          });
        }
      }
    }

    for (const layer of cfg.layers) {
      layer.lod0.frustumCulled = false;
      if (layer.lod1) layer.lod1.frustumCulled = false;
      if (layer.lod2) layer.lod2.frustumCulled = false;
    }

    const prevTier = new Int8Array(count);
    prevTier.fill(-1);

    this.batches.push({
      name: cfg.name,
      kind: cfg.kind,
      count,
      matrices,
      bounds,
      colors,
      layers: cfg.layers,
      prevTier,
      idx0: new Int32Array(count),
      idx1: new Int32Array(count),
      idx2: new Int32Array(count),
      fade0: new Float32Array(count),
      fade1: new Float32Array(count),
      fade2: new Float32Array(count),
    });

    this.dirty = true;
  }

  configure(opts: {
    lodQuality: LodQuality;
    frustumCulling: boolean;
    occlusionCulling: boolean;
    shadowMarginEnabled: boolean;
  }): void {
    if (
      this.lodQuality !== opts.lodQuality ||
      this.frustumEnabled !== opts.frustumCulling ||
      this.occlusionEnabled !== opts.occlusionCulling ||
      this.shadowMarginEnabled !== opts.shadowMarginEnabled
    ) {
      this.lodQuality = opts.lodQuality;
      this.frustumEnabled = opts.frustumCulling;
      this.occlusionEnabled = opts.occlusionCulling;
      this.shadowMarginEnabled = opts.shadowMarginEnabled;
      this.dirty = true;
    }
  }

  getStats(): CullingStats {
    return this.stats;
  }

  isWireframe(): boolean {
    return this.wireframeEnabled;
  }

  private saveAndSwap(mesh: THREE.Mesh, nextMat: THREE.Material): void {
    if (!this.savedMaterials.has(mesh)) {
      this.savedMaterials.set(mesh, mesh.material);
    }
    mesh.material = nextMat;
  }

  private restoreMaterials(): void {
    for (const [mesh, orig] of this.savedMaterials) {
      mesh.material = orig;
    }
    this.savedMaterials.clear();

    for (const [obj, vis] of this.savedVisibility) {
      obj.visible = vis;
    }
    this.savedVisibility.clear();

    if (this.activeWireframeTargets) {
      this.activeWireframeTargets.scene.background = this.savedBackground;
      this.activeWireframeTargets.scene.fog = this.savedFog;
    }
  }

  private applyWireframeMaterials(targets: WireframeTargets): void {
    this.activeWireframeTargets = targets;
    this.savedBackground = targets.scene.background;
    this.savedFog = targets.scene.fog;
    targets.scene.background = new THREE.Color('#091014');
    targets.scene.fog = null;

    if (targets.skyMesh) {
      this.savedVisibility.set(targets.skyMesh, targets.skyMesh.visible);
      targets.skyMesh.visible = false;
    }
    if (targets.hiddenInWireframe) {
      for (const obj of targets.hiddenInWireframe) {
        this.savedVisibility.set(obj, obj.visible);
        obj.visible = false;
      }
    }
    if (targets.terrainMesh) {
      this.saveAndSwap(targets.terrainMesh, this.wireTerrain);
    }
    if (targets.waterMesh) {
      this.saveAndSwap(targets.waterMesh, this.wireWater);
    }
    if (targets.boatGroup) {
      targets.boatGroup.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          this.saveAndSwap(obj as THREE.Mesh, this.wireBoat);
        }
      });
    }

    for (const batch of this.batches) {
      for (const layer of batch.layers) {
        this.saveAndSwap(layer.lod0, this.wireLod0);
        if (layer.lod1) this.saveAndSwap(layer.lod1, this.wireLod1);
        if (layer.lod2) this.saveAndSwap(layer.lod2, this.wireLod2);
      }
    }
  }

  setWireframeMode(enabled: boolean, targets: WireframeTargets): void {
    if (enabled === this.wireframeEnabled) {
      if (enabled && targets !== this.activeWireframeTargets) {
        this.savedMaterials.clear();
        this.savedVisibility.clear();
        this.applyWireframeMaterials(targets);
      }
      return;
    }
    this.wireframeEnabled = enabled;
    if (enabled) {
      this.applyWireframeMaterials(targets);
    } else {
      this.restoreMaterials();
    }
    this.dirty = true;
  }

  /**
   * Builds a conservative 40x22 software view-space depth buffer from terrain ridges
   * and solid registered boulders / cypress stumps (never porous tree canopies).
   */
  private buildOcclusionBuffer(camera: THREE.PerspectiveCamera): void {
    const occ = this.occDepth;
    occ.fill(Infinity);

    const tanHalfV = Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));
    const tanHalfH = tanHalfV * camera.aspect;

    // 1. Front-to-back terrain crest sweep across horizontal columns (32 dense steps + wide safety margin)
    if (this.sampler) {
      const steps = 32;
      for (let cx = 0; cx < OCC_W; cx++) {
        const ndcX = ((cx + 0.5) / OCC_W) * 2 - 1;
        const dirX = _camForward.x + _camRight.x * ndcX * tanHalfH;
        const dirZ = _camForward.z + _camRight.z * ndcX * tanHalfH;
        const horizLen = Math.hypot(dirX, dirZ);
        if (horizLen < 0.001) continue;
        const invH = 1 / horizLen;
        const rx = dirX * invH;
        const rz = dirZ * invH;

        let maxNdcY = -2;
        for (let s = 1; s <= steps; s++) {
          const t = s / steps;
          const dist = 12 + t * t * 180;
          const wx = _camPos.x + rx * dist;
          const wz = _camPos.z + rz * dist;
          // Generous downward safety offset so ridge crests never cause popping on peeking background geometry
          const wy = this.sampler.heightAt(wx, wz) - 1.55;

          _p.set(wx, wy, wz).project(camera);
          if (_p.z < -1 || _p.z > 1) continue;

          if (_p.y > maxNdcY) {
            maxNdcY = _p.y;
            const viewDist =
              (wx - _camPos.x) * _camForward.x +
              (wy - _camPos.y) * _camForward.y +
              (wz - _camPos.z) * _camForward.z;
            if (viewDist > 2.5) {
              const topRow = Math.min(OCC_H - 1, Math.floor((_p.y * 0.5 + 0.5) * OCC_H));
              for (let ry = 0; ry <= topRow; ry++) {
                const idx = ry * OCC_W + cx;
                if (viewDist < occ[idx]) occ[idx] = viewDist;
              }
            }
          }
        }
      }
    }

    // 2. Conservative solid boulder & cypress stump occluder proxies (shrunk inward slightly)
    for (let i = 0; i < this.occluders.length; i++) {
      const o = this.occluders[i];
      const dx = o.x - _camPos.x;
      const dy = o.y - _camPos.y;
      const dz = o.z - _camPos.z;
      const viewDist = dx * _camForward.x + dy * _camForward.y + dz * _camForward.z;
      if (viewDist < 4.5 || viewDist > 90) continue;

      _p.set(o.x, o.y, o.z).project(camera);
      if (_p.z < -1 || _p.z > 1 || Math.abs(_p.x) > 1.1 || Math.abs(_p.y) > 1.1) continue;

      const halfNdcX = (o.radius * 0.52) / (viewDist * tanHalfH);
      const halfNdcY = (o.height * 0.34) / (viewDist * tanHalfV);

      const x0 = Math.max(0, Math.floor(((_p.x - halfNdcX) * 0.5 + 0.5) * OCC_W));
      const x1 = Math.min(OCC_W - 1, Math.floor(((_p.x + halfNdcX) * 0.5 + 0.5) * OCC_W));
      const y0 = Math.max(0, Math.floor(((_p.y - halfNdcY) * 0.5 + 0.5) * OCC_H));
      const y1 = Math.min(OCC_H - 1, Math.floor(((_p.y + halfNdcY) * 0.5 + 0.5) * OCC_H));

      const farDepth = viewDist + o.radius * 1.15;
      for (let ry = y0; ry <= y1; ry++) {
        const rowOff = ry * OCC_W;
        for (let cx = x0; cx <= x1; cx++) {
          if (farDepth < occ[rowOff + cx]) {
            occ[rowOff + cx] = farDepth;
          }
        }
      }
    }
  }

  private isPointOccluded(
    wx: number,
    wy: number,
    wz: number,
    nearDist: number,
    camera: THREE.PerspectiveCamera,
    margin: number
  ): boolean {
    _p.set(wx, wy, wz).project(camera);
    if (_p.z < -1 || _p.z > 1) return false;
    if (_p.x < -0.98 || _p.x > 0.98 || _p.y < -0.98 || _p.y > 0.98) return false;
    const cx = Math.max(0, Math.min(OCC_W - 1, Math.floor((_p.x * 0.5 + 0.5) * OCC_W)));
    const ry = Math.max(0, Math.min(OCC_H - 1, Math.floor((_p.y * 0.5 + 0.5) * OCC_H)));
    return nearDist > this.occDepth[ry * OCC_W + cx] + margin;
  }

  update(camera: THREE.PerspectiveCamera): void {
    if (this.batches.length === 0) return;

    camera.updateMatrixWorld();
    _camPos.setFromMatrixPosition(camera.matrixWorld);
    camera.getWorldDirection(_camForward).normalize();

    this.frameCounter++;
    const posMoved = _camPos.distanceToSquared(this.lastCamPos);
    const dirDot = _camForward.dot(this.lastCamFwd);
    if (!this.dirty && posMoved < 0.02 && dirDot > 0.99975 && (this.frameCounter % 6 !== 0)) {
      return;
    }

    this.dirty = false;
    this.lastCamPos.copy(_camPos);
    this.lastCamFwd.copy(_camForward);

    _camRight.crossVectors(_camForward, camera.up).normalize();
    _camUp.crossVectors(_camRight, _camForward).normalize();

    _projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    _frustum.setFromProjectionMatrix(_projScreen);

    if (this.occlusionEnabled) {
      this.buildOcclusionBuffer(camera);
    }

    const lodScale = LOD_SCALE[this.lodQuality];
    const useLod = this.lodQuality !== 'off';
    const shadowPad = this.shadowMarginEnabled && !this.wireframeEnabled;

    let total = 0;
    let visible = 0;
    let lod0Total = 0;
    let lod1Total = 0;
    let lod2Total = 0;
    let frustumCulled = 0;
    let occlusionCulled = 0;
    let distanceCulled = 0;

    for (let b = 0; b < this.batches.length; b++) {
      const batch = this.batches[b];
      const spec = BASE_DISTANCES[batch.kind];
      const lod1Dist = spec.lod1 * lodScale;
      const lod2Dist = spec.lod2 * lodScale;
      const cullDist = useLod ? spec.cull * lodScale : Infinity;

      const lod1DistSq = lod1Dist * lod1Dist;
      const lod1UpSq = (lod1Dist * HYST_UP_FACTOR) ** 2;
      const lod2DistSq = lod2Dist * lod2Dist;
      const lod2UpSq = (lod2Dist * HYST_UP_FACTOR) ** 2;
      const cullDistSq = cullDist * cullDist;
      const cullUpSq = useLod ? (cullDist * HYST_UP_FACTOR) ** 2 : Infinity;
      const fadeStart = spec.scaleFade && useLod ? cullDist * 0.62 : Infinity;
      const fadeSpan = Math.max(1, cullDist - fadeStart);

      const extraPad = shadowPad && batch.kind === 'tree' ? 6.5 : this.wireframeEnabled ? 0.2 : 1.0;

      let c0 = 0;
      let c1 = 0;
      let c2 = 0;
      const hasLod1 = batch.layers.some((l) => Boolean(l.lod1));
      const hasLod2 = batch.layers.some((l) => Boolean(l.lod2));

      const bounds = batch.bounds;
      const prevTier = batch.prevTier;

      for (let i = 0; i < batch.count; i++) {
        total++;
        const bi = i * 5;
        const cx = bounds[bi + 0];
        const cy = bounds[bi + 1];
        const cz = bounds[bi + 2];
        const radius = bounds[bi + 3];
        const topY = bounds[bi + 4];
        const prev = prevTier[i];

        const dx = cx - _camPos.x;
        const dy = cy - _camPos.y;
        const dz = cz - _camPos.z;
        const distSq = dx * dx + dy * dy + dz * dz;

        // 1. Distance cull with hysteresis deadband
        const activeCullSq = prev === -1 ? cullUpSq : cullDistSq;
        if (distSq > activeCullSq) {
          prevTier[i] = -1;
          distanceCulled++;
          continue;
        }

        // 2. Frustum cull
        if (this.frustumEnabled) {
          _sphere.center.set(cx, cy, cz);
          _sphere.radius = radius + extraPad;
          if (!_frustum.intersectsSphere(_sphere)) {
            prevTier[i] = -1;
            frustumCulled++;
            continue;
          }
        }

        // 3. Conservative multi-point Occlusion cull with wide hysteresis (never culls < 30m or peeks over ridges)
        if (this.occlusionEnabled && distSq > 900) {
          const viewDist = dx * _camForward.x + dy * _camForward.y + dz * _camForward.z;
          const nearDist = Math.max(0.5, viewDist - radius * 1.28);
          const halfW = radius * 0.78;
          const highY = Math.max(cy, topY + 1.25);
          const occMargin = prev === -1 ? 8.5 : 5.5;

          const topHidden =
            this.isPointOccluded(cx, highY, cz, nearDist, camera, occMargin) &&
            this.isPointOccluded(cx - _camRight.x * halfW, highY, cz - _camRight.z * halfW, nearDist, camera, occMargin) &&
            this.isPointOccluded(cx + _camRight.x * halfW, highY, cz + _camRight.z * halfW, nearDist, camera, occMargin);

          if (
            topHidden &&
            this.isPointOccluded(cx, cy, cz, nearDist, camera, occMargin) &&
            this.isPointOccluded(cx - _camRight.x * halfW, cy, cz - _camRight.z * halfW, nearDist, camera, occMargin) &&
            this.isPointOccluded(cx + _camRight.x * halfW, cy, cz + _camRight.z * halfW, nearDist, camera, occMargin)
          ) {
            prevTier[i] = -1;
            occlusionCulled++;
            continue;
          }
        }

        // 4. Smooth scale-out fade factor for distant small ground cover
        let fade = 1.0;
        if (fadeStart < Infinity) {
          const dist = Math.sqrt(distSq);
          if (dist > fadeStart) {
            const t = Math.max(0, Math.min(1, (cullDist - dist) / fadeSpan));
            fade = t * t * (3 - 2 * t);
            if (fade < 0.04) {
              prevTier[i] = -1;
              distanceCulled++;
              continue;
            }
          }
        }

        // 5. Hysteresis-stabilized multi-tier LoD bucket assignment
        visible++;
        const enterLod1Sq = prev === 0 ? lod1DistSq : lod1UpSq;
        const enterLod2Sq = prev <= 1 ? lod2DistSq : lod2UpSq;

        if (!useLod || distSq < enterLod1Sq || !hasLod1) {
          batch.idx0[c0] = i;
          batch.fade0[c0] = fade;
          c0++;
          prevTier[i] = 0;
          lod0Total++;
        } else if (distSq < enterLod2Sq || !hasLod2) {
          batch.idx1[c1] = i;
          batch.fade1[c1] = fade;
          c1++;
          prevTier[i] = 1;
          lod1Total++;
        } else {
          batch.idx2[c2] = i;
          batch.fade2[c2] = fade;
          c2++;
          prevTier[i] = 2;
          lod2Total++;
        }
      }

      // Compact GPU instance buffers for each layer
      for (let li = 0; li < batch.layers.length; li++) {
        const layer = batch.layers[li];
        this.writeCompacted(layer.lod0, batch.matrices, batch.colors, batch.idx0, batch.fade0, c0, Boolean(layer.hasColor));
        if (layer.lod1) {
          this.writeCompacted(layer.lod1, batch.matrices, batch.colors, batch.idx1, batch.fade1, c1, Boolean(layer.hasColor));
        }
        if (layer.lod2) {
          this.writeCompacted(layer.lod2, batch.matrices, batch.colors, batch.idx2, batch.fade2, c2, Boolean(layer.hasColor));
        }
      }
    }

    this.stats = {
      total,
      visible,
      lod0: lod0Total,
      lod1: lod1Total,
      lod2: lod2Total,
      frustumCulled,
      occlusionCulled,
      distanceCulled,
    };
  }

  private writeCompacted(
    mesh: THREE.InstancedMesh,
    srcMatrices: Float32Array,
    srcColors: Float32Array | null,
    indices: Int32Array,
    fades: Float32Array,
    count: number,
    hasColor: boolean
  ): void {
    mesh.count = count;
    mesh.visible = count > 0;
    if (count === 0) return;

    const dstMat = mesh.instanceMatrix.array as Float32Array;
    const dstCol = hasColor && srcColors && mesh.instanceColor ? (mesh.instanceColor.array as Float32Array) : null;

    for (let k = 0; k < count; k++) {
      const srcIdx = indices[k];
      const f = fades[k];
      const sOff = srcIdx * 16;
      const dOff = k * 16;

      if (f >= 0.999) {
        dstMat[dOff + 0] = srcMatrices[sOff + 0];
        dstMat[dOff + 1] = srcMatrices[sOff + 1];
        dstMat[dOff + 2] = srcMatrices[sOff + 2];
        dstMat[dOff + 3] = srcMatrices[sOff + 3];
        dstMat[dOff + 4] = srcMatrices[sOff + 4];
        dstMat[dOff + 5] = srcMatrices[sOff + 5];
        dstMat[dOff + 6] = srcMatrices[sOff + 6];
        dstMat[dOff + 7] = srcMatrices[sOff + 7];
        dstMat[dOff + 8] = srcMatrices[sOff + 8];
        dstMat[dOff + 9] = srcMatrices[sOff + 9];
        dstMat[dOff + 10] = srcMatrices[sOff + 10];
        dstMat[dOff + 11] = srcMatrices[sOff + 11];
      } else {
        dstMat[dOff + 0] = srcMatrices[sOff + 0] * f;
        dstMat[dOff + 1] = srcMatrices[sOff + 1] * f;
        dstMat[dOff + 2] = srcMatrices[sOff + 2] * f;
        dstMat[dOff + 3] = srcMatrices[sOff + 3];
        dstMat[dOff + 4] = srcMatrices[sOff + 4] * f;
        dstMat[dOff + 5] = srcMatrices[sOff + 5] * f;
        dstMat[dOff + 6] = srcMatrices[sOff + 6] * f;
        dstMat[dOff + 7] = srcMatrices[sOff + 7];
        dstMat[dOff + 8] = srcMatrices[sOff + 8] * f;
        dstMat[dOff + 9] = srcMatrices[sOff + 9] * f;
        dstMat[dOff + 10] = srcMatrices[sOff + 10] * f;
        dstMat[dOff + 11] = srcMatrices[sOff + 11];
      }
      dstMat[dOff + 12] = srcMatrices[sOff + 12];
      dstMat[dOff + 13] = srcMatrices[sOff + 13];
      dstMat[dOff + 14] = srcMatrices[sOff + 14];
      dstMat[dOff + 15] = srcMatrices[sOff + 15];

      if (dstCol && srcColors) {
        const csOff = srcIdx * 3;
        const cdOff = k * 3;
        dstCol[cdOff + 0] = srcColors[csOff + 0];
        dstCol[cdOff + 1] = srcColors[csOff + 1];
        dstCol[cdOff + 2] = srcColors[csOff + 2];
      }
    }

    mesh.instanceMatrix.needsUpdate = true;
    if (dstCol && mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  }

  dispose(): void {
    this.wireLod0.dispose();
    this.wireLod1.dispose();
    this.wireLod2.dispose();
    this.wireTerrain.dispose();
    this.wireWater.dispose();
    this.wireBoat.dispose();
    this.clearScene();
  }
}

/**
 * Helper to compute local bounding center, radius, and topY across one or more geometries.
 */
export function computeCombinedLocalBounds(geos: THREE.BufferGeometry[]): {
  center: THREE.Vector3;
  radius: number;
  topY: number;
} {
  const box = new THREE.Box3();
  for (const g of geos) {
    if (!g.boundingBox) g.computeBoundingBox();
    if (g.boundingBox) box.union(g.boundingBox);
  }
  const center = new THREE.Vector3();
  const size = new THREE.Vector3();
  box.getCenter(center);
  box.getSize(size);
  const radius = Math.max(0.3, size.length() * 0.5);
  return { center, radius, topY: box.max.y };
}
