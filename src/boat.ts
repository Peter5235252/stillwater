import * as THREE from 'three/webgpu';
import { Fn, texture, positionWorld, float, smoothstep, mix, vec3, uv, attribute } from 'three/tsl';
import { LocationConfig, TerrainSampler } from './locations';
import { TextureLibrary } from './textures';
import { sampleWaveHeight } from './water';

export type CameraMode = 'helm' | 'chase' | 'free';

export interface BoatInput {
  forward: boolean;
  backward: boolean;
  left: boolean;
  right: boolean;
  brake: boolean;
  /** Touch analog overrides (-1..1) */
  touchThrottle: number;
  touchSteer: number;
}

export interface Obstacle {
  x: number;
  z: number;
  radius: number;
  topY?: number;
  kind?: 'rock' | 'tree' | 'log' | 'knee';
}

export interface BoatSystem {
  group: THREE.Group;
  position: THREE.Vector3;
  heading: number;
  speed: number;
  throttle: number;
  cameraMode: CameraMode;
  setCameraMode: (mode: CameraMode) => void;
  cycleCameraMode: () => CameraMode;
  addCameraOrbit: (dx: number, dy: number) => void;
  addCameraZoom: (delta: number) => void;
  resetForLocation: (loc: LocationConfig) => void;
  setAnchor: (x: number, z: number, heading: number) => void;
  nudge: (dx: number, dz: number, rollImpulse?: number) => void;
  snapCameraToCurrent: () => void;
  update: (
    dt: number,
    elapsedTime: number,
    loc: LocationConfig,
    sampler: TerrainSampler,
    obstacles: Obstacle[],
    input: BoatInput,
    camera: THREE.PerspectiveCamera,
    applyCamera?: boolean,
    onExtraCollision?: (x: number, z: number, radius: number, vx: number, vz: number) => { x: number; z: number; hit: boolean },
    onHullBump?: (intensity: number) => void
  ) => void;
  dispose: () => void;
}

const LENGTH_HALF = 2.46; // 4.92m classic mahogany lapstrake runabout

/**
 * Evaluates beam half-width, keel depth, and sheer height along normalized longitudinal station s ∈ [0 (stern), 1 (bow)].
 */
function hullStation(s: number): { halfBeam: number; keelY: number; sheerY: number; chineY: number; chineBeam: number } {
  const sClamped = Math.max(0, Math.min(1, s));
  const beamBow = Math.pow(Math.max(0, 1 - sClamped), 0.54);
  const beamStern = 0.74 + 0.26 * Math.sin(Math.min(1, sClamped * 2.4) * Math.PI * 0.5);
  const tipClose = sClamped > 0.985 ? Math.max(0, (1 - sClamped) / 0.015) : 1;
  const halfBeam = Math.max(0.014, 0.96 * beamBow * beamStern * tipClose);

  // Graceful sweeping sheerline rising toward classic flared bow
  const sheerY = 0.56 + Math.pow(sClamped, 2.15) * 0.24 + Math.pow(Math.max(0, 1 - sClamped), 2.5) * 0.045;
  // Deep forefoot keel with subtle stern rocker
  const keelY =
    -0.36 +
    Math.pow(Math.max(0, sClamped - 0.52) / 0.48, 2.0) * 0.23 +
    Math.pow(Math.max(0, 0.2 - sClamped) / 0.2, 1.8) * 0.055;
  const chineY = keelY + 0.25 + sClamped * 0.065;
  const chineBeam = halfBeam * 0.79;
  return { halfBeam, keelY, sheerY, chineY, chineBeam };
}

/**
 * High-poly lofted clinker-lapstrake hull shell (72x32 stations/profile) with reverse chine & optional inner liner offset.
 */
function buildLoftedHullGeometry(thicknessOffset = 0, sMax = 1.0): THREE.BufferGeometry {
  const sSegs = 72;
  const vSegs = 32;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= sSegs; i++) {
    const s = (i / sSegs) * sMax;
    const z = LENGTH_HALF * (1 - 2 * s);
    const st = hullStation(s);

    for (let j = 0; j <= vSegs; j++) {
      const u = (j / vSegs) * 2 - 1;
      const side = u < 0 ? -1 : 1;
      const a = Math.abs(u);

      let x: number;
      let y: number;
      if (a < 0.48) {
        // Bottom hull deadrise with subtle concave spray rail near chine
        const t = a / 0.48;
        const concave = Math.sin(t * Math.PI) * -0.022;
        x = side * THREE.MathUtils.lerp(0, st.chineBeam, t);
        y = THREE.MathUtils.lerp(st.keelY, st.chineY, Math.pow(t, 0.9)) + concave;
      } else {
        // Flared topside hull panel with 7 crisp overlapping lapstrake planks
        const t = (a - 0.48) / 0.52;
        const flare = Math.pow(t, 0.82);
        const plankPhase = t * 7;
        const plankFrac = plankPhase - Math.floor(plankPhase);
        const lapstrake = thicknessOffset === 0 ? (plankFrac * 0.014 - 0.005) * (1 - s * 0.35) : 0;
        x = side * (THREE.MathUtils.lerp(st.chineBeam, st.halfBeam, flare) + lapstrake);
        y = THREE.MathUtils.lerp(st.chineY, st.sheerY, t);
      }

      if (thicknessOffset !== 0) {
        x -= Math.sign(x || 0) * Math.min(Math.abs(x) * 0.48, thicknessOffset);
        y += thicknessOffset * 0.72;
      }

      positions.push(x, y, z);
      uvs.push(s * 2.5, (j / vSegs) * 1.6);
    }
  }

  const stride = vSegs + 1;
  for (let i = 0; i < sSegs; i++) {
    for (let j = 0; j < vSegs; j++) {
      const a = i * stride + j;
      const b = (i + 1) * stride + j;
      const c = (i + 1) * stride + (j + 1);
      const d = i * stride + (j + 1);
      indices.push(a, d, b);
      indices.push(b, d, c);
    }
  }

  // Close stern transom cap cleanly
  const tCenterIdx = positions.length / 3;
  const st0 = hullStation(0);
  positions.push(0, (st0.keelY + st0.sheerY) * 0.5 + (thicknessOffset ? 0.04 : 0), LENGTH_HALF - (thicknessOffset ? 0.05 : 0));
  uvs.push(0.5, 0.5);
  for (let j = 0; j < vSegs; j++) {
    indices.push(tCenterIdx, j, j + 1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * High-poly cambered mahogany foredeck (32x20)
 */
function buildForedeckGeometry(): THREE.BufferGeometry {
  const sStart = 0.55;
  const sSegs = 32;
  const wSegs = 20;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= sSegs; i++) {
    const f = i / sSegs;
    const s = THREE.MathUtils.lerp(sStart, 1.0, f);
    const z = LENGTH_HALF * (1 - 2 * s);
    const st = hullStation(s);
    for (let j = 0; j <= wSegs; j++) {
      const u = (j / wSegs) * 2 - 1;
      const x = u * st.halfBeam * 0.995;
      const camber = (1 - u * u) * 0.092 * (1 - f * 0.62);
      positions.push(x, st.sheerY + camber, z);
      uvs.push(f * 1.6, (j / wSegs) * 1.2);
    }
  }

  const stride = wSegs + 1;
  for (let i = 0; i < sSegs; i++) {
    for (let j = 0; j < wSegs; j++) {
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
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Generates a high-resolution rounded beveled cushion geometry for classic marine pleated leather seating.
 */
function buildPleatedCushionGeometry(
  width: number,
  height: number,
  depth: number,
  pleats = 5
): THREE.BufferGeometry {
  const segX = Math.max(24, pleats * 6);
  const segY = 8;
  const segZ = 14;
  const geo = new THREE.BoxGeometry(width, height, depth, segX, segY, segZ);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const hw = width * 0.5;
  const hh = height * 0.5;
  const hd = depth * 0.5;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const nx = x / hw;
    const ny = y / hh;
    const nz = z / hd;

    // Soft pillow rounding on edges & corners
    const edgeRound = Math.max(0, Math.abs(nx) - 0.72) / 0.28;
    const endRound = Math.max(0, Math.abs(nz) - 0.72) / 0.28;
    const topMask = ny > 0 ? 1 : 0.35;
    y -= (edgeRound * edgeRound + endRound * endRound) * hh * 0.38 * topMask;

    // Gentle crown + sewn tuck-and-roll pleat ribs along top surface
    if (ny > 0.2) {
      const crown = (1 - nz * nz * 0.45) * 0.014;
      const pleatWave = Math.abs(Math.sin(((nx + 1) * 0.5) * Math.PI * pleats));
      y += crown + pleatWave * 0.01 * (1 - endRound * 0.7);
    }

    pos.setXYZ(i, x, y, z);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Generates a crisp procedural 512px analog brass marine instrument dial texture.
 */
function buildGaugeFaceTexture(label: string, unit: string, needleAngleDeg: number, redZone = false): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const cx = size / 2;
  const cy = size / 2;

  // Warm ivory antique marine gauge face with subtle vignette
  const bg = ctx.createRadialGradient(cx, cy, 10, cx, cy, cx);
  bg.addColorStop(0, '#f4ecda');
  bg.addColorStop(0.75, '#e5d8bc');
  bg.addColorStop(1, '#c3b290');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);

  // Outer fine track ring
  ctx.strokeStyle = '#25211a';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(cx, cy, 106, Math.PI * 0.75, Math.PI * 2.25);
  ctx.stroke();

  if (redZone) {
    ctx.strokeStyle = '#a63326';
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.arc(cx, cy, 98, Math.PI * 1.88, Math.PI * 2.25);
    ctx.stroke();
  }

  // Tick marks
  for (let i = 0; i <= 20; i++) {
    const t = i / 20;
    const ang = Math.PI * 0.75 + t * Math.PI * 1.5;
    const major = i % 4 === 0;
    const rIn = major ? 80 : 90;
    const rOut = 104;
    ctx.strokeStyle = major ? '#1e1b16' : '#4a4337';
    ctx.lineWidth = major ? 4 : 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(ang) * rIn, cy + Math.sin(ang) * rIn);
    ctx.lineTo(cx + Math.cos(ang) * rOut, cy + Math.sin(ang) * rOut);
    ctx.stroke();
  }

  // Subtle dial typography
  ctx.fillStyle = '#2e2922';
  ctx.textAlign = 'center';
  ctx.font = 'bold 20px sans-serif';
  ctx.fillText(label, cx, cy - 26);
  ctx.font = '15px sans-serif';
  ctx.fillStyle = '#5a5143';
  ctx.fillText(unit, cx, cy + 58);

  // Classic blued/crimson needle
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((needleAngleDeg * Math.PI) / 180);
  ctx.fillStyle = '#8d2a1f';
  ctx.beginPath();
  ctx.moveTo(-6, 18);
  ctx.lineTo(0, -88);
  ctx.lineTo(6, 18);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#b98f46';
  ctx.beginPath();
  ctx.arc(0, 0, 12, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

function buildGunwaleCurve(side: -1 | 1): THREE.CatmullRomCurve3 {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= 32; i++) {
    const s = i / 32;
    const z = LENGTH_HALF * (1 - 2 * s);
    const st = hullStation(s);
    pts.push(new THREE.Vector3(side * st.halfBeam, st.sheerY + 0.015, z));
  }
  return new THREE.CatmullRomCurve3(pts);
}

/**
 * Cast-brass horned marine cleat built from smooth swept splines.
 */
function buildSculptedCleat(brassMat: THREE.Material, disposables: Array<{ dispose: () => void }>): THREE.Group {
  const cGroup = new THREE.Group();
  const baseGeo = new THREE.CylinderGeometry(0.032, 0.044, 0.016, 16);
  baseGeo.scale(0.85, 1, 2.2);
  const stemCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.008, -0.025),
    new THREE.Vector3(0, 0.034, -0.018),
    new THREE.Vector3(0, 0.034, 0.018),
    new THREE.Vector3(0, 0.008, 0.025),
  ]);
  const hornCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.034, -0.115),
    new THREE.Vector3(0, 0.042, -0.055),
    new THREE.Vector3(0, 0.042, 0.055),
    new THREE.Vector3(0, 0.034, 0.115),
  ]);
  const stemGeo = new THREE.TubeGeometry(stemCurve, 14, 0.012, 10, false);
  const hornGeo = new THREE.TubeGeometry(hornCurve, 22, 0.014, 12, false);
  disposables.push(baseGeo, stemGeo, hornGeo);
  cGroup.add(new THREE.Mesh(baseGeo, brassMat), new THREE.Mesh(stemGeo, brassMat), new THREE.Mesh(hornGeo, brassMat));
  return cGroup;
}

/**
 * Lofted curved hydrofoil 3-blade brass propeller blade geometry.
 */
function buildPropBladeGeometry(): THREE.BufferGeometry {
  const rSegs = 12;
  const cSegs = 8;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= rSegs; i++) {
    const t = i / rSegs; // 0 (hub) -> 1 (tip)
    const r = 0.026 + t * 0.135;
    const chord = 0.035 + Math.sin(Math.pow(t, 0.7) * Math.PI) * 0.068;
    const pitchAngle = 0.72 - t * 0.28; // realistic decreasing pitch toward blade tip
    const rake = t * t * 0.018;
    for (let j = 0; j <= cSegs; j++) {
      const u = (j / cSegs) * 2 - 1;
      const localC = u * chord * 0.5;
      const camber = (1 - u * u) * 0.008;
      const x = localC * Math.cos(pitchAngle);
      const z = localC * Math.sin(pitchAngle) + rake + camber;
      positions.push(x, r, z);
      uvs.push(j / cSegs, t);
    }
  }
  const stride = cSegs + 1;
  for (let i = 0; i < rSegs; i++) {
    for (let j = 0; j < cSegs; j++) {
      const a = i * stride + j;
      const b = (i + 1) * stride + j;
      const c = (i + 1) * stride + (j + 1);
      const d = i * stride + (j + 1);
      indices.push(a, b, d, b, c, d);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export function createBoatSystem(
  loc: LocationConfig,
  textures: TextureLibrary
): BoatSystem {
  const group = new THREE.Group();
  group.name = 'wooden_boat';
  const disposables: Array<{ dispose: () => void }> = [];

  // ---------------------------------------------------------------------------
  // Physically Grounded Marine Materials
  // ---------------------------------------------------------------------------
  const mahoganyMat = new THREE.MeshPhysicalNodeMaterial();
  mahoganyMat.map = textures.mahogany.map;
  mahoganyMat.normalMap = textures.mahogany.normalMap;
  mahoganyMat.roughnessMap = textures.mahogany.roughnessMap;
  mahoganyMat.clearcoat = 1.0;
  mahoganyMat.clearcoatRoughness = 0.055;
  mahoganyMat.reflectivity = 0.94;
  mahoganyMat.envMapIntensity = 1.42;
  mahoganyMat.side = THREE.DoubleSide;
  mahoganyMat.colorNode = Fn(() => {
    const base = texture(textures.mahogany.map).rgb;
    const wet = float(1.0).sub(smoothstep(float(-0.08), float(0.28), positionWorld.y));
    return base.mul(mix(vec3(1.0, 1.0, 1.0), vec3(0.4, 0.37, 0.33), wet.mul(0.88)));
  })();
  disposables.push(mahoganyMat);

  const teakMat = new THREE.MeshStandardNodeMaterial();
  teakMat.map = textures.teak.map;
  teakMat.normalMap = textures.teak.normalMap;
  teakMat.roughnessMap = textures.teak.roughnessMap;
  teakMat.roughness = 0.48;
  teakMat.metalness = 0.0;
  teakMat.envMapIntensity = 1.1;
  disposables.push(teakMat);

  const bilgeMat = new THREE.MeshStandardNodeMaterial();
  bilgeMat.color = new THREE.Color('#201c17');
  bilgeMat.roughness = 0.85;
  bilgeMat.metalness = 0.0;
  disposables.push(bilgeMat);

  const leatherMat = new THREE.MeshPhysicalNodeMaterial();
  leatherMat.map = textures.leather.map;
  leatherMat.normalMap = textures.leather.normalMap;
  leatherMat.roughnessMap = textures.leather.roughnessMap;
  leatherMat.roughness = 0.44;
  leatherMat.clearcoat = 0.16;
  leatherMat.clearcoatRoughness = 0.45;
  leatherMat.envMapIntensity = 1.14;
  disposables.push(leatherMat);

  const brassMat = new THREE.MeshStandardNodeMaterial();
  brassMat.color = new THREE.Color('#d2a757');
  brassMat.metalness = 0.96;
  brassMat.roughness = 0.15;
  brassMat.envMapIntensity = 1.55;
  disposables.push(brassMat);

  const chromeMat = new THREE.MeshStandardNodeMaterial();
  chromeMat.color = new THREE.Color('#e6ebee');
  chromeMat.metalness = 0.98;
  chromeMat.roughness = 0.1;
  chromeMat.envMapIntensity = 1.6;
  disposables.push(chromeMat);

  const ropeMat = new THREE.MeshStandardNodeMaterial();
  ropeMat.color = new THREE.Color('#b69e74');
  ropeMat.roughness = 0.92;
  ropeMat.metalness = 0.0;
  disposables.push(ropeMat);

  const motorCowlMat = new THREE.MeshPhysicalNodeMaterial();
  motorCowlMat.color = new THREE.Color('#222c32');
  motorCowlMat.metalness = 0.36;
  motorCowlMat.roughness = 0.2;
  motorCowlMat.clearcoat = 1.0;
  motorCowlMat.clearcoatRoughness = 0.07;
  disposables.push(motorCowlMat);

  const motorAccentMat = new THREE.MeshPhysicalNodeMaterial();
  motorAccentMat.color = new THREE.Color('#dfd7c4');
  motorAccentMat.roughness = 0.22;
  motorAccentMat.clearcoat = 0.85;
  motorAccentMat.clearcoatRoughness = 0.1;
  disposables.push(motorAccentMat);

  const motorAlloyMat = new THREE.MeshStandardNodeMaterial();
  motorAlloyMat.color = new THREE.Color('#4a5459');
  motorAlloyMat.metalness = 0.78;
  motorAlloyMat.roughness = 0.34;
  disposables.push(motorAlloyMat);

  const redLensMat = new THREE.MeshStandardNodeMaterial();
  redLensMat.color = new THREE.Color('#c82824');
  redLensMat.emissive = new THREE.Color('#a01e18');
  redLensMat.emissiveIntensity = 0.7;
  redLensMat.roughness = 0.15;
  disposables.push(redLensMat);

  const greenLensMat = new THREE.MeshStandardNodeMaterial();
  greenLensMat.color = new THREE.Color('#1f9e55');
  greenLensMat.emissive = new THREE.Color('#187d44');
  greenLensMat.emissiveIntensity = 0.7;
  greenLensMat.roughness = 0.15;
  disposables.push(greenLensMat);

  const whiteLensMat = new THREE.MeshStandardNodeMaterial();
  whiteLensMat.color = new THREE.Color('#f7f0db');
  whiteLensMat.emissive = new THREE.Color('#ffecc2');
  whiteLensMat.emissiveIntensity = 0.85;
  whiteLensMat.roughness = 0.18;
  disposables.push(whiteLensMat);

  const glassMat = new THREE.MeshPhysicalNodeMaterial();
  glassMat.color = new THREE.Color('#d8e8ed');
  glassMat.transparent = true;
  glassMat.opacity = 0.24;
  glassMat.roughness = 0.03;
  glassMat.metalness = 0.08;
  glassMat.clearcoat = 1.0;
  glassMat.clearcoatRoughness = 0.02;
  glassMat.depthWrite = false;
  glassMat.side = THREE.DoubleSide;
  disposables.push(glassMat);

  // ---------------------------------------------------------------------------
  // 1. High-Poly Lofted Hull Shell, Inner Liner & Cambered Foredeck
  // ---------------------------------------------------------------------------
  const hullGeo = buildLoftedHullGeometry(0, 1.0);
  const innerHullGeo = buildLoftedHullGeometry(0.048, 0.96);
  disposables.push(hullGeo, innerHullGeo);
  const hullMesh = new THREE.Mesh(hullGeo, mahoganyMat);
  hullMesh.castShadow = true;
  hullMesh.receiveShadow = true;
  const innerHullMesh = new THREE.Mesh(innerHullGeo, teakMat);
  innerHullMesh.receiveShadow = true;
  group.add(hullMesh, innerHullMesh);

  const foredeckGeo = buildForedeckGeometry();
  disposables.push(foredeckGeo);
  const foredeckMesh = new THREE.Mesh(foredeckGeo, mahoganyMat);
  foredeckMesh.castShadow = true;
  foredeckMesh.receiveShadow = true;
  group.add(foredeckMesh);

  // Inlaid teak king-plank + curved bow hatch with brass hinges & pull ring
  const kingPlankGeo = new THREE.BoxGeometry(0.095, 0.022, 2.08);
  disposables.push(kingPlankGeo);
  const kingPlank = new THREE.Mesh(kingPlankGeo, teakMat);
  kingPlank.position.set(0, 0.768, -1.35);
  kingPlank.rotation.x = 0.068;
  group.add(kingPlank);

  const hatchFrameGeo = new THREE.BoxGeometry(0.56, 0.026, 0.52);
  const hatchRingGeo = new THREE.TorusGeometry(0.028, 0.0045, 10, 22);
  hatchRingGeo.rotateX(Math.PI / 2);
  disposables.push(hatchFrameGeo, hatchRingGeo);
  const hatch = new THREE.Mesh(hatchFrameGeo, teakMat);
  hatch.position.set(0, 0.745, -1.06);
  hatch.rotation.x = 0.07;
  hatch.receiveShadow = true;
  const hatchRing = new THREE.Mesh(hatchRingGeo, brassMat);
  hatchRing.position.set(0, 0.762, -1.01);
  group.add(hatch, hatchRing);
  for (const hx of [-0.18, 0.18]) {
    const hingeGeo = new THREE.BoxGeometry(0.042, 0.012, 0.055);
    disposables.push(hingeGeo);
    const hinge = new THREE.Mesh(hingeGeo, brassMat);
    hinge.position.set(hx, 0.772, -1.3);
    hinge.rotation.x = 0.07;
    group.add(hinge);
  }

  // Coiled twisted hemp docking rope resting on foredeck
  const ropePts: THREE.Vector3[] = [];
  for (let i = 0; i <= 72; i++) {
    const t = i / 72;
    const ang = t * Math.PI * 2 * 3.8;
    const r = 0.045 + t * 0.115;
    ropePts.push(new THREE.Vector3(Math.cos(ang) * r, 0.009 + Math.sin(ang * 2) * 0.002, Math.sin(ang) * r));
  }
  const ropeGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(ropePts), 96, 0.0095, 8, false);
  disposables.push(ropeGeo);
  const ropeCoil = new THREE.Mesh(ropeGeo, ropeMat);
  ropeCoil.position.set(-0.29, 0.74, -1.48);
  ropeCoil.rotation.x = 0.068;
  ropeCoil.castShadow = true;
  group.add(ropeCoil);

  // Brass bow cutwater stem band hugging curved prow
  const stemBandPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 16; i++) {
    const t = i / 16;
    stemBandPts.push(new THREE.Vector3(0, THREE.MathUtils.lerp(-0.14, 0.84, t), -LENGTH_HALF + (1 - t) * 0.24));
  }
  const stemBandGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(stemBandPts), 24, 0.015, 10, false);
  disposables.push(stemBandGeo);
  group.add(new THREE.Mesh(stemBandGeo, brassMat));

  // Brass stern nameplate plaque
  const plaqueGeo = new THREE.BoxGeometry(0.46, 0.1, 0.014);
  disposables.push(plaqueGeo);
  const plaque = new THREE.Mesh(plaqueGeo, brassMat);
  plaque.position.set(0, 0.44, LENGTH_HALF + 0.008);
  group.add(plaque);

  // ---------------------------------------------------------------------------
  // 2. Sculpted Gunwales, Brass Rub-Rails, Bilge Sole & Slatted Teak Floorboards
  // ---------------------------------------------------------------------------
  for (const side of [-1, 1] as const) {
    const gc = buildGunwaleCurve(side);
    const gunGeo = new THREE.TubeGeometry(gc, 56, 0.044, 16, false);
    const rubGeo = new THREE.TubeGeometry(
      new THREE.CatmullRomCurve3(gc.getPoints(32).map((p) => p.clone().add(new THREE.Vector3(side * 0.036, -0.025, 0)))),
      56,
      0.015,
      10,
      false
    );
    disposables.push(gunGeo, rubGeo);
    const gun = new THREE.Mesh(gunGeo, mahoganyMat);
    gun.castShadow = true;
    gun.receiveShadow = true;
    const rub = new THREE.Mesh(rubGeo, brassMat);
    group.add(gun, rub);
  }

  // Dark recessed bilge liner + 9 individual beveled teak floorboard planks
  const bilgeGeo = new THREE.BoxGeometry(1.38, 0.03, 2.58);
  disposables.push(bilgeGeo);
  const bilge = new THREE.Mesh(bilgeGeo, bilgeMat);
  bilge.position.set(0, -0.072, 0.88);
  group.add(bilge);

  const plankCount = 9;
  const plankWidth = 0.135;
  const plankGeo = new THREE.BoxGeometry(plankWidth, 0.028, 2.52);
  disposables.push(plankGeo);
  for (let i = 0; i < plankCount; i++) {
    const px = (i - (plankCount - 1) * 0.5) * (plankWidth + 0.014);
    const plank = new THREE.Mesh(plankGeo, teakMat);
    plank.position.set(px, -0.04, 0.88);
    plank.receiveShadow = true;
    group.add(plank);
  }

  // 10 curved structural oak/teak ribs lining the cockpit sides
  for (let i = 0; i < 10; i++) {
    const s = 0.05 + i * 0.052;
    const z = LENGTH_HALF * (1 - 2 * s);
    const st = hullStation(s);
    const ribPts = [
      new THREE.Vector3(-st.halfBeam * 0.92, st.sheerY - 0.04, z),
      new THREE.Vector3(-st.chineBeam * 0.88, st.chineY + 0.05, z),
      new THREE.Vector3(0, st.keelY + 0.19, z),
      new THREE.Vector3(st.chineBeam * 0.88, st.chineY + 0.05, z),
      new THREE.Vector3(st.halfBeam * 0.92, st.sheerY - 0.04, z),
    ];
    const ribGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(ribPts), 24, 0.022, 10, false);
    disposables.push(ribGeo);
    const rib = new THREE.Mesh(ribGeo, teakMat);
    rib.receiveShadow = true;
    group.add(rib);
  }

  // ---------------------------------------------------------------------------
  // 3. Sculpted Pleated Leather Thwart Benches & Teak Armrests
  // ---------------------------------------------------------------------------
  const addSeat = (zPos: number, width: number, depth: number, withBackrest: boolean) => {
    const baseGeo = new THREE.BoxGeometry(width, 0.058, depth);
    const cushGeo = buildPleatedCushionGeometry(width - 0.05, 0.095, depth - 0.03, 6);
    disposables.push(baseGeo, cushGeo);
    const base = new THREE.Mesh(baseGeo, teakMat);
    base.position.set(0, 0.23, zPos);
    base.castShadow = true;
    base.receiveShadow = true;
    const cush = new THREE.Mesh(cushGeo, leatherMat);
    cush.position.set(0, 0.305, zPos);
    cush.castShadow = true;
    cush.receiveShadow = true;
    group.add(base, cush);

    if (withBackrest) {
      const backGeo = buildPleatedCushionGeometry(width - 0.08, 0.26, 0.092, 6);
      disposables.push(backGeo);
      const back = new THREE.Mesh(backGeo, leatherMat);
      back.position.set(0, 0.49, zPos + depth * 0.45);
      back.rotation.x = -0.14;
      back.castShadow = true;
      back.receiveShadow = true;
      group.add(back);

      for (const side of [-1, 1] as const) {
        const armGeo = new THREE.BoxGeometry(0.065, 0.032, depth * 0.85);
        disposables.push(armGeo);
        const arm = new THREE.Mesh(armGeo, mahoganyMat);
        arm.position.set(side * (width * 0.48), 0.42, zPos + 0.02);
        arm.castShadow = true;
        group.add(arm);
      }
    }
  };
  addSeat(1.88, 1.4, 0.48, true); // stern sofa
  addSeat(0.62, 1.56, 0.44, false); // helm bench

  // ---------------------------------------------------------------------------
  // 4. Sculpted Mahogany Helm Console, Brass Gauges, Wheel, Throttle & Split Windshield
  // ---------------------------------------------------------------------------
  const consoleGroup = new THREE.Group();
  consoleGroup.position.set(0, 0.45, -0.18);

  const consBodyGeo = new THREE.BoxGeometry(1.58, 0.46, 0.44);
  const consBrowGeo = new THREE.BoxGeometry(1.62, 0.045, 0.5);
  disposables.push(consBodyGeo, consBrowGeo);
  const consBody = new THREE.Mesh(consBodyGeo, mahoganyMat);
  consBody.position.set(0, 0.06, 0);
  consBody.castShadow = true;
  consBody.receiveShadow = true;
  const consBrow = new THREE.Mesh(consBrowGeo, mahoganyMat);
  consBrow.position.set(0, 0.295, 0.02);
  consBrow.castShadow = true;
  consoleGroup.add(consBody, consBrow);

  // 4 Recessed Brass-Bezel Analog Marine Gauges with glass lens covers
  const gaugeSpecs: Array<{ x: number; label: string; unit: string; ang: number; red?: boolean }> = [
    { x: -0.44, label: 'KNOTS', unit: 'kn', ang: 18 },
    { x: -0.26, label: 'RPM', unit: 'x100', ang: -28, red: true },
    { x: -0.08, label: 'FUEL', unit: '%', ang: 48 },
    { x: 0.1, label: 'TEMP', unit: '°F', ang: -12 },
  ];
  const bezelGeo = new THREE.TorusGeometry(0.056, 0.008, 12, 28);
  const faceGeo = new THREE.CircleGeometry(0.053, 28);
  const lensGeo = new THREE.CircleGeometry(0.052, 24);
  disposables.push(bezelGeo, faceGeo, lensGeo);

  for (const gs of gaugeSpecs) {
    const gTex = buildGaugeFaceTexture(gs.label, gs.unit, gs.ang, gs.red);
    const fMat = new THREE.MeshStandardNodeMaterial();
    fMat.map = gTex;
    fMat.roughness = 0.4;
    disposables.push(gTex, fMat);

    const gHolder = new THREE.Group();
    gHolder.position.set(gs.x, 0.145, 0.228);
    const bezel = new THREE.Mesh(bezelGeo, brassMat);
    const face = new THREE.Mesh(faceGeo, fMat);
    face.position.z = -0.004;
    const lens = new THREE.Mesh(lensGeo, glassMat);
    lens.position.z = 0.006;
    gHolder.add(bezel, face, lens);
    consoleGroup.add(gHolder);
  }

  // Brass toggle switch bank (4 classic switches)
  const swBaseGeo = new THREE.BoxGeometry(0.18, 0.052, 0.012);
  const swPinGeo = new THREE.CylinderGeometry(0.0045, 0.0045, 0.024, 8);
  swPinGeo.rotateX(Math.PI / 2 - 0.25);
  disposables.push(swBaseGeo, swPinGeo);
  const swPanel = new THREE.Mesh(swBaseGeo, brassMat);
  swPanel.position.set(-0.62, 0.145, 0.226);
  consoleGroup.add(swPanel);
  for (let i = 0; i < 4; i++) {
    const pin = new THREE.Mesh(swPinGeo, chromeMat);
    pin.position.set(-0.68 + i * 0.04, 0.145, 0.238);
    consoleGroup.add(pin);
  }

  // Analog compass binnacle dome on dash brow
  const compassGeo = new THREE.CylinderGeometry(0.058, 0.068, 0.048, 28);
  const compassDomeGeo = new THREE.SphereGeometry(0.048, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.55);
  disposables.push(compassGeo, compassDomeGeo);
  const compass = new THREE.Mesh(compassGeo, brassMat);
  compass.position.set(0.04, 0.335, 0.06);
  const compassDome = new THREE.Mesh(compassDomeGeo, glassMat);
  compassDome.position.set(0.04, 0.355, 0.06);
  consoleGroup.add(compass, compassDome);

  // Curved wrap-around split windshield (36-segment brass frame + clearcoat glass + wiper blade!)
  const windCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.79, 0.31, 0.16),
    new THREE.Vector3(-0.56, 0.355, -0.22),
    new THREE.Vector3(0, 0.375, -0.36),
    new THREE.Vector3(0.56, 0.355, -0.22),
    new THREE.Vector3(0.79, 0.31, 0.16),
  ]);
  const windFrameGeo = new THREE.TubeGeometry(windCurve, 36, 0.017, 12, false);
  const windBotPoints = windCurve.getPoints(32);
  const windTopPoints = windBotPoints.map((p) => p.clone().add(new THREE.Vector3(0, 0.24, 0.095)));
  const windTopGeo = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(windTopPoints), 36, 0.017, 12, false);
  const glassPositions: number[] = [];
  const glassUvs: number[] = [];
  const glassIndices: number[] = [];
  for (let i = 0; i < windBotPoints.length; i++) {
    const u = i / (windBotPoints.length - 1);
    glassPositions.push(windBotPoints[i].x, windBotPoints[i].y, windBotPoints[i].z);
    glassPositions.push(windTopPoints[i].x, windTopPoints[i].y, windTopPoints[i].z);
    glassUvs.push(u, 0, u, 1);
    if (i < windBotPoints.length - 1) {
      const a = i * 2;
      glassIndices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
    }
  }
  const windGlassGeo = new THREE.BufferGeometry();
  windGlassGeo.setAttribute('position', new THREE.Float32BufferAttribute(glassPositions, 3));
  windGlassGeo.setAttribute('uv', new THREE.Float32BufferAttribute(glassUvs, 2));
  windGlassGeo.setIndex(glassIndices);
  windGlassGeo.computeVertexNormals();
  disposables.push(windFrameGeo, windTopGeo, windGlassGeo);
  consoleGroup.add(
    new THREE.Mesh(windFrameGeo, brassMat),
    new THREE.Mesh(windTopGeo, brassMat),
    new THREE.Mesh(windGlassGeo, glassMat)
  );

  // Brass windshield mullions (port, mid-port, center, mid-stbd, stbd)
  for (const frac of [0, 0.25, 0.5, 0.75, 1]) {
    const pt = windCurve.getPointAt(frac);
    const postGeo = new THREE.CylinderGeometry(0.012, 0.013, 0.26, 12);
    disposables.push(postGeo);
    const post = new THREE.Mesh(postGeo, brassMat);
    post.position.set(pt.x, pt.y + 0.12, pt.z + 0.048);
    post.rotation.x = 0.36;
    consoleGroup.add(post);
  }

  // Miniature brass windshield wiper arm on driver's pane
  const wiperGeo = new THREE.BoxGeometry(0.008, 0.18, 0.008);
  disposables.push(wiperGeo);
  const wiper = new THREE.Mesh(wiperGeo, chromeMat);
  wiper.position.set(0.32, 0.48, -0.25);
  wiper.rotation.set(0.36, -0.25, 0.22);
  consoleGroup.add(wiper);

  // High-poly spoked mahogany steering wheel (20x48 torus rim + chamfered brass hub + 6 turned spokes)
  const wheelPivot = new THREE.Group();
  wheelPivot.position.set(0.32, 0.2, 0.32);
  wheelPivot.rotation.x = -0.32;
  const rimGeo = new THREE.TorusGeometry(0.185, 0.018, 20, 48);
  const hubGeo = new THREE.CylinderGeometry(0.042, 0.05, 0.095, 24);
  hubGeo.rotateX(Math.PI / 2);
  const nutGeo = new THREE.CylinderGeometry(0.022, 0.026, 0.032, 6);
  nutGeo.rotateX(Math.PI / 2);
  disposables.push(rimGeo, hubGeo, nutGeo);
  const hubNut = new THREE.Mesh(nutGeo, chromeMat);
  hubNut.position.z = 0.05;
  wheelPivot.add(new THREE.Mesh(rimGeo, mahoganyMat), new THREE.Mesh(hubGeo, brassMat), hubNut);
  for (let i = 0; i < 6; i++) {
    const spokeGeo = new THREE.CylinderGeometry(0.007, 0.011, 0.34, 12);
    disposables.push(spokeGeo);
    const sp = new THREE.Mesh(spokeGeo, brassMat);
    sp.rotation.z = (i / 6) * Math.PI * 2;
    wheelPivot.add(sp);
  }
  consoleGroup.add(wheelPivot);

  // Sculpted dual-handle brass throttle & shift binnacle
  const throttlePivot = new THREE.Group();
  throttlePivot.position.set(0.65, 0.21, 0.2);
  const leverGeo = new THREE.CylinderGeometry(0.0085, 0.0115, 0.23, 12);
  leverGeo.translate(0, 0.115, 0);
  const knobGeo = new THREE.SphereGeometry(0.025, 18, 14);
  knobGeo.scale(1.0, 0.9, 1.35);
  disposables.push(leverGeo, knobGeo);
  const knob = new THREE.Mesh(knobGeo, mahoganyMat);
  knob.position.set(0, 0.23, 0);
  throttlePivot.add(new THREE.Mesh(leverGeo, brassMat), knob);
  consoleGroup.add(throttlePivot);

  group.add(consoleGroup);

  // ---------------------------------------------------------------------------
  // 5. Cast-Brass Cleats, Teardrop Nav Lights & Stern Anchor Light Pole
  // ---------------------------------------------------------------------------
  const bowCleat = buildSculptedCleat(brassMat, disposables);
  bowCleat.position.set(0, 0.77, -1.96);
  bowCleat.rotation.y = Math.PI * 0.5;
  const portCleat = buildSculptedCleat(brassMat, disposables);
  portCleat.position.set(-0.62, 0.62, 2.15);
  const stbdCleat = buildSculptedCleat(brassMat, disposables);
  stbdCleat.position.set(0.62, 0.62, 2.15);
  group.add(bowCleat, portCleat, stbdCleat);

  // Classic teardrop brass bow navigation light hood + dual red/green lenses
  const bowLampGeo = new THREE.SphereGeometry(0.048, 20, 14);
  bowLampGeo.scale(1.0, 0.7, 1.45);
  const sideLensGeo = new THREE.SphereGeometry(0.019, 12, 10);
  disposables.push(bowLampGeo, sideLensGeo);
  const bowLamp = new THREE.Mesh(bowLampGeo, brassMat);
  bowLamp.position.set(0, 0.79, -2.18);
  const portLens = new THREE.Mesh(sideLensGeo, redLensMat);
  portLens.position.set(-0.036, 0.79, -2.17);
  const stbdLens = new THREE.Mesh(sideLensGeo, greenLensMat);
  stbdLens.position.set(0.036, 0.79, -2.17);
  group.add(bowLamp, portLens, stbdLens);

  // Stern removable white anchor light mast
  const poleGeo = new THREE.CylinderGeometry(0.008, 0.011, 0.78, 12);
  const globeGeo = new THREE.SphereGeometry(0.034, 16, 12);
  const capGeo = new THREE.CylinderGeometry(0.036, 0.042, 0.018, 16);
  disposables.push(poleGeo, globeGeo, capGeo);
  const sternPole = new THREE.Mesh(poleGeo, chromeMat);
  sternPole.position.set(-0.46, 0.99, 2.26);
  const sternGlobe = new THREE.Mesh(globeGeo, whiteLensMat);
  sternGlobe.position.set(-0.46, 1.39, 2.26);
  const sternCap = new THREE.Mesh(capGeo, brassMat);
  sternCap.position.set(-0.46, 1.425, 2.26);
  group.add(sternPole, sternGlobe, sternCap);

  // ---------------------------------------------------------------------------
  // 6. High-Poly Vintage Outboard Motor with Twisted Hydrofoil Brass Propeller
  // ---------------------------------------------------------------------------
  const motorPivot = new THREE.Group();
  motorPivot.position.set(0, 0.44, LENGTH_HALF + 0.13);

  // Smooth LatheGeometry sculpted vintage cowling
  const cowlProfile = [
    new THREE.Vector2(0.0, 0.46),
    new THREE.Vector2(0.11, 0.45),
    new THREE.Vector2(0.19, 0.4),
    new THREE.Vector2(0.225, 0.3),
    new THREE.Vector2(0.232, 0.18),
    new THREE.Vector2(0.215, 0.09),
    new THREE.Vector2(0.16, 0.04),
    new THREE.Vector2(0.0, 0.04),
  ];
  const cowlGeo = new THREE.LatheGeometry(cowlProfile, 32);
  cowlGeo.scale(0.84, 1.0, 1.36);
  const beltGeo = new THREE.TorusGeometry(0.218, 0.014, 12, 36);
  beltGeo.rotateX(Math.PI / 2);
  beltGeo.scale(0.86, 1.0, 1.38);

  const shaftGeo = new THREE.CylinderGeometry(0.075, 0.062, 0.72, 18);
  shaftGeo.scale(0.75, 1.0, 1.45);
  const gearcaseGeo = new THREE.SphereGeometry(0.075, 20, 14);
  gearcaseGeo.scale(0.85, 0.92, 2.45);
  const cavGeo = new THREE.BoxGeometry(0.28, 0.024, 0.32);
  const skegGeo = new THREE.BoxGeometry(0.022, 0.24, 0.2);
  const clampGeo = new THREE.BoxGeometry(0.26, 0.24, 0.19);
  const steerArmGeo = new THREE.CylinderGeometry(0.012, 0.012, 0.34, 10);
  steerArmGeo.rotateZ(Math.PI / 2);
  disposables.push(cowlGeo, beltGeo, shaftGeo, gearcaseGeo, cavGeo, skegGeo, clampGeo, steerArmGeo);

  const cowl = new THREE.Mesh(cowlGeo, motorCowlMat);
  cowl.position.set(0, 0.04, 0.09);
  cowl.castShadow = true;
  const cowlBelt = new THREE.Mesh(beltGeo, motorAccentMat);
  cowlBelt.position.set(0, 0.24, 0.09);
  const brassBand = new THREE.Mesh(beltGeo, brassMat);
  brassBand.position.set(0, 0.265, 0.09);
  brassBand.scale.set(0.99, 0.65, 0.99);
  const shaft = new THREE.Mesh(shaftGeo, motorAlloyMat);
  shaft.position.set(0, -0.22, 0.11);
  const gearcase = new THREE.Mesh(gearcaseGeo, motorAlloyMat);
  gearcase.position.set(0, -0.58, 0.14);
  const cavPlate = new THREE.Mesh(cavGeo, motorAlloyMat);
  cavPlate.position.set(0, -0.46, 0.13);
  const skeg = new THREE.Mesh(skegGeo, motorAlloyMat);
  skeg.position.set(0, -0.7, 0.16);
  const clamp = new THREE.Mesh(clampGeo, motorAlloyMat);
  clamp.position.set(0, 0.0, -0.02);
  const steerArm = new THREE.Mesh(steerArmGeo, chromeMat);
  steerArm.position.set(0, 0.1, -0.04);
  motorPivot.add(cowl, cowlBelt, brassBand, shaft, gearcase, cavPlate, skeg, clamp, steerArm);

  // Spinning twisted hydrofoil 3-blade brass propeller
  const propPivot = new THREE.Group();
  propPivot.position.set(0, -0.58, 0.29);
  const propHubGeo = new THREE.CylinderGeometry(0.042, 0.026, 0.13, 18);
  propHubGeo.rotateX(Math.PI / 2);
  const bladeGeo = buildPropBladeGeometry();
  disposables.push(propHubGeo, bladeGeo);
  propPivot.add(new THREE.Mesh(propHubGeo, brassMat));
  const bladeMat = brassMat.clone();
  bladeMat.side = THREE.DoubleSide;
  disposables.push(bladeMat);
  for (let i = 0; i < 3; i++) {
    const blade = new THREE.Mesh(bladeGeo, bladeMat);
    blade.rotation.z = (i / 3) * Math.PI * 2;
    propPivot.add(blade);
  }
  motorPivot.add(propPivot);
  group.add(motorPivot);

  // ---------------------------------------------------------------------------
  // 7. Dynamic Bow Spray & Stern Mist Billboard Pool (native WGSL TSL, zero gl_PointCoord)
  // ---------------------------------------------------------------------------
  const SPRAY_COUNT = 128;
  const sprayPos = new Float32Array(SPRAY_COUNT * 3);
  const sprayVel = new Float32Array(SPRAY_COUNT * 3);
  const sprayLife = new Float32Array(SPRAY_COUNT);
  const sprayMaxLife = new Float32Array(SPRAY_COUNT);
  const spraySize = new Float32Array(SPRAY_COUNT);
  const sprayRot = new Float32Array(SPRAY_COUNT);
  const sprayAlpha = new Float32Array(SPRAY_COUNT);

  const sprayGeo = new THREE.PlaneGeometry(1, 1);
  const sprayAlphaAttr = new THREE.InstancedBufferAttribute(sprayAlpha, 1);
  sprayGeo.setAttribute('aAlpha', sprayAlphaAttr);
  disposables.push(sprayGeo);

  const sprayMat = new THREE.MeshBasicNodeMaterial();
  sprayMat.colorNode = vec3(0.96, 0.98, 0.99);
  sprayMat.opacityNode = texture(textures.softPuff, uv()).a.mul(attribute('aAlpha', 'float')).mul(0.55);
  sprayMat.transparent = true;
  sprayMat.depthWrite = false;
  sprayMat.side = THREE.DoubleSide;
  disposables.push(sprayMat);

  const sprayIM = new THREE.InstancedMesh(sprayGeo, sprayMat, SPRAY_COUNT);
  sprayIM.frustumCulled = false;
  sprayIM.renderOrder = 6;

  const _sprayDummy = new THREE.Object3D();
  const _groupInvQuat = new THREE.Quaternion();
  const _spinQuat = new THREE.Quaternion();
  const _zAxis = new THREE.Vector3(0, 0, 1);
  const _localBillboardQuat = new THREE.Quaternion();

  for (let i = 0; i < SPRAY_COUNT; i++) {
    sprayPos[i * 3 + 1] = -999;
    sprayLife[i] = 0;
    sprayMaxLife[i] = 1;
    spraySize[i] = 0.001;
    sprayAlpha[i] = 0;
    _sprayDummy.position.set(0, -999, 0);
    _sprayDummy.scale.setScalar(0.001);
    _sprayDummy.updateMatrix();
    sprayIM.setMatrixAt(i, _sprayDummy.matrix);
  }
  sprayIM.instanceMatrix.needsUpdate = true;
  group.add(sprayIM);
  let sprayCursor = 0;
  let sprayEmitAcc = 0;

  // ---------------------------------------------------------------------------
  // Physics, Buoyancy & Camera State
  // ---------------------------------------------------------------------------
  const position = new THREE.Vector3(loc.spawnX, 0, loc.spawnZ);
  let heading = loc.spawnHeading;
  let speed = 0;
  let throttle = 0;
  let steerAngle = 0;
  let yawRate = 0;
  let smoothedY = 0;
  let smoothedPitch = 0;
  let smoothedRoll = 0;
  let bumpRollJolt = 0;
  let bumpCooldown = 0;
  let driftVelX = 0;
  let driftVelZ = 0;

  let cameraMode: CameraMode = 'chase';
  let orbitYaw = 0;
  let orbitPitch = 0.18;
  let orbitDist = 8.4;
  const camCurrentPos = new THREE.Vector3();
  const camCurrentLook = new THREE.Vector3();
  let camInitialized = false;

  const _forward = new THREE.Vector3();
  const _right = new THREE.Vector3();
  const _desiredPos = new THREE.Vector3();
  const _desiredLook = new THREE.Vector3();
  const _eyeOffsetLocal = new THREE.Vector3();

  const resetForLocation = (nextLoc: LocationConfig) => {
    position.set(nextLoc.spawnX, 0, nextLoc.spawnZ);
    heading = nextLoc.spawnHeading;
    speed = 0;
    throttle = 0;
    steerAngle = 0;
    yawRate = 0;
    smoothedY = 0;
    smoothedPitch = 0;
    smoothedRoll = 0;
    orbitYaw = 0;
    orbitPitch = cameraMode === 'helm' ? 0.03 : 0.16;
    orbitDist = 8.4;
    camInitialized = false;
    group.position.copy(position);
    group.rotation.set(0, heading, 0, 'YXZ');
  };

  const setAnchor = (x: number, z: number, nextHeading: number) => {
    position.set(x, 0, z);
    heading = nextHeading;
    speed = 0;
    throttle = 0;
    steerAngle = 0;
    yawRate = 0;
    driftVelX = 0;
    driftVelZ = 0;
    smoothedY = 0;
    smoothedPitch = 0;
    smoothedRoll = 0;
    bumpRollJolt = 0;
    orbitYaw = 0;
    orbitPitch = cameraMode === 'helm' ? 0.03 : 0.16;
    orbitDist = 8.4;
    camInitialized = false;
    group.position.copy(position);
    group.rotation.set(0, heading, 0, 'YXZ');
  };

  resetForLocation(loc);

  const setCameraMode = (mode: CameraMode) => {
    cameraMode = mode;
    if (mode === 'helm') {
      orbitYaw = 0;
      orbitPitch = 0.02;
    } else if (mode === 'chase') {
      orbitYaw = 0;
      orbitPitch = 0.16;
      orbitDist = 8.4;
    } else {
      orbitPitch = 0.22;
      orbitDist = 9.8;
    }
  };

  const cycleCameraMode = (): CameraMode => {
    const next: CameraMode = cameraMode === 'chase' ? 'helm' : cameraMode === 'helm' ? 'free' : 'chase';
    setCameraMode(next);
    return next;
  };

  const update = (
    dt: number,
    elapsedTime: number,
    curLoc: LocationConfig,
    sampler: TerrainSampler,
    obstacles: Obstacle[],
    input: BoatInput,
    camera: THREE.PerspectiveCamera,
    applyCamera = true,
    onExtraCollision?: (x: number, z: number, radius: number, vx: number, vz: number) => { x: number; z: number; hit: boolean },
    onHullBump?: (intensity: number) => void
  ) => {
    const clampedDt = Math.min(0.05, dt);
    bumpCooldown = Math.max(0, bumpCooldown - clampedDt);
    bumpRollJolt = THREE.MathUtils.damp(bumpRollJolt, 0, 4.8, clampedDt);

    let targetThrottle = input.touchThrottle;
    if (input.forward) targetThrottle = 1.0;
    else if (input.backward) targetThrottle = -0.65;

    if (input.brake) {
      targetThrottle = 0;
      speed = THREE.MathUtils.damp(speed, 0, 2.2, clampedDt);
    }

    throttle = THREE.MathUtils.damp(throttle, targetThrottle, 3.2, clampedDt);

    let targetSteer = -input.touchSteer;
    if (input.left) targetSteer = 1.0;
    else if (input.right) targetSteer = -1.0;
    steerAngle = THREE.MathUtils.damp(steerAngle, targetSteer, 5.5, clampedDt);

    const maxForward = curLoc.biome === 'swamp' ? 6.2 : 8.6;
    const maxReverse = 2.6;
    const thrust = throttle >= 0 ? throttle * 4.4 : throttle * 3.1;
    speed += thrust * clampedDt;

    const drag = (0.38 * speed + 0.055 * speed * Math.abs(speed)) * clampedDt;
    speed -= drag;
    speed = THREE.MathUtils.clamp(speed, -maxReverse, maxForward);
    if (Math.abs(throttle) < 0.01 && Math.abs(speed) < 0.03) speed = 0;

    const speedFactor = Math.min(1, Math.abs(speed) / 2.2) * 0.78 + 0.22;
    const dirSign = speed >= -0.05 ? 1 : -1;
    const targetYawRate = steerAngle * 0.88 * speedFactor * dirSign;
    yawRate = THREE.MathUtils.damp(yawRate, targetYawRate, 4.6, clampedDt);
    heading += yawRate * clampedDt;

    _forward.set(-Math.sin(heading), 0, -Math.cos(heading));
    _right.set(Math.cos(heading), 0, -Math.sin(heading));

    let resolvedX = position.x + (_forward.x * speed + driftVelX) * clampedDt;
    let resolvedZ = position.z + (_forward.z * speed + driftVelZ) * clampedDt;
    driftVelX = THREE.MathUtils.damp(driftVelX, 0, 2.8, clampedDt);
    driftVelZ = THREE.MathUtils.damp(driftVelZ, 0, 2.8, clampedDt);

    const distOrigin = Math.hypot(resolvedX, resolvedZ);
    if (distOrigin > curLoc.maxDistanceFromOrigin) {
      const pull = curLoc.maxDistanceFromOrigin / distOrigin;
      resolvedX *= pull;
      resolvedZ *= pull;
      speed *= 0.94;
    }

    const bowX = resolvedX + _forward.x * 1.9;
    const bowZ = resolvedZ + _forward.z * 1.9;
    const sternX = resolvedX - _forward.x * 1.9;
    const sternZ = resolvedZ - _forward.z * 1.9;
    const minAllowedBed = -curLoc.minNavDepth;
    const bedHere = Math.max(sampler.heightAt(resolvedX, resolvedZ), sampler.heightAt(bowX, bowZ), sampler.heightAt(sternX, sternZ));
    if (bedHere > minAllowedBed) {
      const eps = 1.2;
      const gx = sampler.heightAt(resolvedX + eps, resolvedZ) - sampler.heightAt(resolvedX - eps, resolvedZ);
      const gz = sampler.heightAt(resolvedX, resolvedZ + eps) - sampler.heightAt(resolvedX, resolvedZ - eps);
      const gLen = Math.hypot(gx, gz) || 1;
      const push = Math.min(0.45, (bedHere - minAllowedBed) * 0.6 + 0.08);
      resolvedX -= (gx / gLen) * push;
      resolvedZ -= (gz / gLen) * push;
      speed *= 0.88;
    }

    const boatRadius = 1.38;
    let bumpedHard = 0;
    for (let i = 0; i < obstacles.length; i++) {
      const ob = obstacles[i];
      // Skip deeply submerged stones that sit well beneath the keel
      if (ob.kind === 'rock' && ob.topY !== undefined && ob.topY < -0.58) continue;
      const dx = resolvedX - ob.x;
      const dz = resolvedZ - ob.z;
      const minD = boatRadius + ob.radius;
      const dSq = dx * dx + dz * dz;
      if (dSq < minD * minD && dSq > 0.0001) {
        const d = Math.sqrt(dSq);
        const nx = dx / d;
        const nz = dz / d;
        const overlap = minD - d;
        resolvedX += nx * overlap;
        resolvedZ += nz * overlap;
        const impact = Math.abs(speed);
        if (impact > 0.45) {
          const sideSign = Math.sign(_right.x * nx + _right.z * nz) || 1;
          bumpRollJolt = THREE.MathUtils.clamp(bumpRollJolt + sideSign * Math.min(0.11, impact * 0.022), -0.14, 0.14);
          bumpedHard = Math.max(bumpedHard, Math.min(1, impact / 5.5));
        }
        speed *= 0.72;
      }
    }

    if (onExtraCollision) {
      const ext = onExtraCollision(
        resolvedX,
        resolvedZ,
        boatRadius * 0.92,
        _forward.x * speed + driftVelX,
        _forward.z * speed + driftVelZ
      );
      if (ext.hit) {
        resolvedX = ext.x;
        resolvedZ = ext.z;
        speed *= 0.9;
      }
    }

    if (bumpedHard > 0.08 && bumpCooldown <= 0 && onHullBump) {
      bumpCooldown = 0.42;
      onHullBump(bumpedHard);
    }

    position.x = resolvedX;
    position.z = resolvedZ;

    const waves = curLoc.water.waves;
    const hCenter = sampleWaveHeight(position.x, position.z, elapsedTime, waves);
    const hBow = sampleWaveHeight(position.x + _forward.x * 1.9, position.z + _forward.z * 1.9, elapsedTime, waves);
    const hStern = sampleWaveHeight(position.x - _forward.x * 1.9, position.z - _forward.z * 1.9, elapsedTime, waves);
    const hPort = sampleWaveHeight(position.x - _right.x * 0.84, position.z - _right.z * 0.84, elapsedTime, waves);
    const hStbd = sampleWaveHeight(position.x + _right.x * 0.84, position.z + _right.z * 0.84, elapsedTime, waves);

    const avgWaveY = (hCenter * 2 + hBow + hStern + hPort + hStbd) / 6;
    const wavePitch = Math.atan2(hBow - hStern, 3.8);
    const waveRoll = Math.atan2(hPort - hStbd, 1.68);

    const bowLift = Math.max(-0.02, throttle * 0.068 + (speed / maxForward) * 0.042);
    const turnHeel = -yawRate * Math.min(1, Math.abs(speed) / 4.2) * 0.13;
    const idleBob = Math.sin(elapsedTime * 1.15) * 0.012;

    smoothedY = THREE.MathUtils.damp(smoothedY, avgWaveY - 0.03 + idleBob, 6.5, clampedDt);
    smoothedPitch = THREE.MathUtils.damp(smoothedPitch, wavePitch * 0.92 + bowLift, 5.2, clampedDt);
    smoothedRoll = THREE.MathUtils.damp(smoothedRoll, waveRoll * 0.85 + turnHeel + bumpRollJolt, 5.0, clampedDt);

    group.position.set(position.x, smoothedY, position.z);
    group.rotation.set(smoothedPitch, heading, smoothedRoll, 'YXZ');

    wheelPivot.rotation.z = steerAngle * 0.95;
    throttlePivot.rotation.x = -throttle * 0.55;
    motorPivot.rotation.y = -steerAngle * 0.32;
    propPivot.rotation.z += (speed * 6.5 + throttle * 16.0 + 1.2) * clampedDt;

    const absSpd = Math.abs(speed);
    if (absSpd > 1.55) {
      sprayEmitAcc += clampedDt * (absSpd * 13.0);
      while (sprayEmitAcc >= 1) {
        sprayEmitAcc -= 1;
        const idx = sprayCursor * 3;
        const side = sprayCursor % 2 === 0 ? -1 : 1;
        const isBow = sprayCursor % 3 !== 0;
        if (isBow) {
          sprayPos[idx] = side * (0.48 + Math.random() * 0.2);
          sprayPos[idx + 1] = 0.08 + Math.random() * 0.14;
          sprayPos[idx + 2] = -1.72 + Math.random() * 0.72;
          sprayVel[idx] = side * (0.9 + absSpd * 0.18 + Math.random() * 0.5);
          sprayVel[idx + 1] = 0.7 + absSpd * 0.14 + Math.random() * 0.42;
          sprayVel[idx + 2] = absSpd * 0.44;
          spraySize[sprayCursor] = 0.36 + Math.random() * 0.32;
        } else {
          sprayPos[idx] = (Math.random() - 0.5) * 0.42;
          sprayPos[idx + 1] = 0.08 + Math.random() * 0.12;
          sprayPos[idx + 2] = 2.72 + Math.random() * 0.28;
          sprayVel[idx] = (Math.random() - 0.5) * 0.72;
          sprayVel[idx + 1] = 0.45 + absSpd * 0.1 + Math.random() * 0.35;
          sprayVel[idx + 2] = 1.7 + absSpd * 0.38;
          spraySize[sprayCursor] = 0.44 + Math.random() * 0.36;
        }
        const ml = 0.44 + Math.random() * 0.38;
        sprayLife[sprayCursor] = ml;
        sprayMaxLife[sprayCursor] = ml;
        sprayRot[sprayCursor] = Math.random() * Math.PI * 2;
        sprayCursor = (sprayCursor + 1) % SPRAY_COUNT;
      }
    }

    if (applyCamera) {
      if (cameraMode === 'helm') {
        // Seated captain's eye right inside the mahogany cockpit, looking past the wheel, gauges & curved windshield
        const breathY = Math.sin(elapsedTime * 1.45) * 0.008;
        const breathX = Math.sin(elapsedTime * 0.72) * 0.006;
        const turnLeanX = -steerAngle * Math.min(1, Math.abs(speed) / 4.5) * 0.055;
        _eyeOffsetLocal.set(0.32 + breathX + turnLeanX, 1.19 + breathY, 0.56).applyEuler(group.rotation);
        _desiredPos.copy(group.position).add(_eyeOffsetLocal);

        const lookYaw = heading + orbitYaw - steerAngle * 0.06;
        // Gentle inner-ear horizon stabilization blends boat pitch slightly into the sightline
        const stabilizedPitch = orbitPitch + smoothedPitch * 0.28;
        _desiredLook.set(
          _desiredPos.x - Math.sin(lookYaw) * Math.cos(stabilizedPitch) * 20,
          _desiredPos.y + Math.sin(stabilizedPitch) * 20 - 0.85,
          _desiredPos.z - Math.cos(lookYaw) * Math.cos(stabilizedPitch) * 20
        );
        if (!camInitialized) {
          camCurrentPos.copy(_desiredPos);
          camCurrentLook.copy(_desiredLook);
          camInitialized = true;
        } else {
          camCurrentPos.lerp(_desiredPos, 1 - Math.exp(-16 * clampedDt));
          camCurrentLook.lerp(_desiredLook, 1 - Math.exp(-14 * clampedDt));
        }
        const targetNear = 0.14;
        if (Math.abs(camera.near - targetNear) > 0.005) {
          camera.near = targetNear;
        }
        camera.fov = THREE.MathUtils.damp(camera.fov, 58 + Math.abs(speed) * 0.52, 3.5, clampedDt);
        camera.updateProjectionMatrix();
        camera.position.copy(camCurrentPos);
        camera.lookAt(camCurrentLook);
        // Subtle inner-ear roll coupling for tactile wave presence without nausea
        camera.rotation.z += smoothedRoll * 0.26;
      } else if (cameraMode === 'chase') {
        orbitYaw = THREE.MathUtils.damp(orbitYaw, 0, 0.85, clampedDt);
        const camAng = heading + orbitYaw;
        const dist = orbitDist + Math.abs(speed) * 0.16;
        const camH = 2.05 + orbitPitch * 6.5;
        _desiredPos.set(
          position.x + Math.sin(camAng) * dist,
          Math.max(1.05, smoothedY + camH),
          position.z + Math.cos(camAng) * dist
        );
        _desiredLook.set(
          position.x + _forward.x * 5.2,
          smoothedY + 1.08,
          position.z + _forward.z * 5.2
        );
        const camGround = sampler.heightAt(_desiredPos.x, _desiredPos.z);
        if (_desiredPos.y < camGround + 0.9) _desiredPos.y = camGround + 0.9;

        if (!camInitialized) {
          camCurrentPos.copy(_desiredPos);
          camCurrentLook.copy(_desiredLook);
          camInitialized = true;
        } else {
          camCurrentPos.lerp(_desiredPos, 1 - Math.exp(-5.2 * clampedDt));
          camCurrentLook.lerp(_desiredLook, 1 - Math.exp(-7.0 * clampedDt));
        }
        if (Math.abs(camera.near - 0.3) > 0.01) camera.near = 0.3;
        camera.fov = THREE.MathUtils.damp(camera.fov, 50 + Math.abs(speed) * 0.55, 3.0, clampedDt);
        camera.updateProjectionMatrix();
        camera.position.copy(camCurrentPos);
        camera.lookAt(camCurrentLook);
      } else {
        const camAng = heading + orbitYaw;
        const cosP = Math.cos(orbitPitch);
        _desiredPos.set(
          position.x + Math.sin(camAng) * cosP * orbitDist,
          Math.max(0.75, smoothedY + Math.sin(orbitPitch) * orbitDist + 0.95),
          position.z + Math.cos(camAng) * cosP * orbitDist
        );
        const camGround = sampler.heightAt(_desiredPos.x, _desiredPos.z);
        if (_desiredPos.y < camGround + 0.7) _desiredPos.y = camGround + 0.7;
        _desiredLook.set(position.x, smoothedY + 0.55, position.z);
        if (!camInitialized) {
          camCurrentPos.copy(_desiredPos);
          camCurrentLook.copy(_desiredLook);
          camInitialized = true;
        } else {
          camCurrentPos.lerp(_desiredPos, 1 - Math.exp(-8.0 * clampedDt));
          camCurrentLook.lerp(_desiredLook, 1 - Math.exp(-9.0 * clampedDt));
        }
        if (Math.abs(camera.near - 0.3) > 0.01) camera.near = 0.3;
        camera.fov = THREE.MathUtils.damp(camera.fov, 48, 4.0, clampedDt);
        camera.updateProjectionMatrix();
        camera.position.copy(camCurrentPos);
        camera.lookAt(camCurrentLook);
      }
    }

    // Update camera-facing soft spray billboards after camera orientation settles
    _groupInvQuat.copy(group.quaternion).invert();
    _localBillboardQuat.copy(_groupInvQuat).multiply(camera.quaternion);
    let sprayDirty = false;
    for (let i = 0; i < SPRAY_COUNT; i++) {
      if (sprayLife[i] > 0) {
        sprayLife[i] -= clampedDt;
        const idx = i * 3;
        if (sprayLife[i] <= 0) {
          sprayAlpha[i] = 0;
          _sprayDummy.position.set(0, -999, 0);
          _sprayDummy.scale.setScalar(0.001);
          _sprayDummy.updateMatrix();
          sprayIM.setMatrixAt(i, _sprayDummy.matrix);
        } else {
          sprayVel[idx + 1] -= 4.6 * clampedDt;
          sprayPos[idx] += sprayVel[idx] * clampedDt;
          sprayPos[idx + 1] += sprayVel[idx + 1] * clampedDt;
          sprayPos[idx + 2] += sprayVel[idx + 2] * clampedDt;
          const age = 1 - sprayLife[i] / sprayMaxLife[i];
          const fade = Math.sin(Math.min(1, age) * Math.PI);
          const curScale = spraySize[i] * (0.55 + age * 1.45);
          sprayAlpha[i] = fade;
          sprayRot[i] += (i % 2 === 0 ? 1.4 : -1.4) * clampedDt;
          _spinQuat.setFromAxisAngle(_zAxis, sprayRot[i]);
          _sprayDummy.position.set(sprayPos[idx], sprayPos[idx + 1], sprayPos[idx + 2]);
          _sprayDummy.quaternion.copy(_localBillboardQuat).multiply(_spinQuat);
          _sprayDummy.scale.setScalar(curScale);
          _sprayDummy.updateMatrix();
          sprayIM.setMatrixAt(i, _sprayDummy.matrix);
        }
        sprayDirty = true;
      }
    }
    if (sprayDirty) {
      sprayIM.instanceMatrix.needsUpdate = true;
      sprayAlphaAttr.needsUpdate = true;
    }
  };

  return {
    group,
    position,
    get heading() {
      return heading;
    },
    get speed() {
      return speed;
    },
    get throttle() {
      return throttle;
    },
    get cameraMode() {
      return cameraMode;
    },
    setCameraMode,
    cycleCameraMode,
    addCameraOrbit: (dx: number, dy: number) => {
      orbitYaw -= dx * 0.0055;
      if (cameraMode === 'helm') {
        orbitYaw = THREE.MathUtils.clamp(orbitYaw, -2.6, 2.6);
      }
      orbitPitch = THREE.MathUtils.clamp(
        orbitPitch + dy * 0.0042,
        cameraMode === 'helm' ? -0.58 : 0.04,
        cameraMode === 'helm' ? 0.78 : 0.95
      );
    },
    addCameraZoom: (delta: number) => {
      if (cameraMode === 'helm') return;
      orbitDist = THREE.MathUtils.clamp(orbitDist + delta * 0.008, 4.5, 22.0);
    },
    nudge: (dx: number, dz: number, rollImpulse = 0) => {
      driftVelX = THREE.MathUtils.clamp(driftVelX + dx, -1.6, 1.6);
      driftVelZ = THREE.MathUtils.clamp(driftVelZ + dz, -1.6, 1.6);
      bumpRollJolt = THREE.MathUtils.clamp(bumpRollJolt + rollImpulse, -0.14, 0.14);
    },
    snapCameraToCurrent: () => {
      camInitialized = false;
    },
    resetForLocation,
    setAnchor,
    update,
    dispose: () => {
      disposables.forEach((d) => d.dispose());
    },
  };
}
