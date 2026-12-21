import * as THREE from 'three/webgpu';
import {
  Fn,
  vec3,
  float,
  uniform,
  sin,
  clamp,
  instanceIndex,
} from 'three/tsl';
import { LocationConfig, TerrainSampler, mulberry32 } from './locations';
import { QualityTier } from './graphics';
import { sampleWaveHeight } from './water';
import { WeatherMode } from './weather';

export interface WaterfowlCollisionResult {
  x: number;
  z: number;
  hit: boolean;
  nx: number;
  nz: number;
  count: number;
}

export interface WildlifeObservable {
  speciesId: string;
  name: string;
  note: string;
  x: number;
  y: number;
  z: number;
  radius: number;
}

export interface WildlifeSystem {
  group: THREE.Group;
  setQualityTier: (tier: QualityTier) => void;
  setWeather: (mode: WeatherMode) => void;
  getObservables: () => WildlifeObservable[];
  spawnSplash: (x: number, y: number, z: number, intensity?: number) => void;
  resolveWaterfowlCollision: (
    entityX: number,
    entityZ: number,
    entityRadius: number,
    viewerX: number,
    viewerZ: number,
    viewerHeading: number,
    entityVelX?: number,
    entityVelZ?: number
  ) => WaterfowlCollisionResult;
  update: (
    dt: number,
    elapsedTime: number,
    boatX: number,
    boatZ: number,
    boatHeading: number,
    sunElevation: number,
    viewerX?: number,
    viewerZ?: number,
    viewerOnFoot?: boolean
  ) => void;
  dispose: () => void;
}

export const WILDLIFE_SPECIES: Record<string, { name: string; note: string }> = {
  loon: { name: 'Common Loon', note: 'A black-hooded diver patrolling the still water.' },
  duck: { name: 'Mallard', note: 'Dabbling ducks tipping for roots in the shallows.' },
  egret: { name: 'Great Egret', note: 'A tall white wader stalking the reed edges.' },
  hawk: { name: 'Red-tailed Hawk', note: 'Circling slow thermals above the ridge.' },
  heron: { name: 'Great Blue Heron', note: 'A broad-winged heron gliding over the marsh.' },
  dragonfly: { name: 'Darner Dragonfly', note: 'Iridescent jewel-wings darting near the bank.' },
  firefly: { name: 'Firefly', note: 'Amber sparks drifting in the shaded understory.' },
  deer: { name: 'White-tailed Deer', note: 'Shy woodland grazers — approach quietly and slowly.' },
  goat: { name: 'Mountain Goat', note: 'Sure-footed climbers perched on the high rock.' },
};

interface WaterfowlAgent {
  root: THREE.Group;
  speciesId: string;
  x: number;
  z: number;
  angle: number;
  speed: number;
  turnTimer: number;
  targetAngle: number;
  bobPhase: number;
  wakeTimer: number;
  homeX: number;
  homeZ: number;
  homeRadius: number;
  radius: number;
  startleTimer: number;
  bumpCooldown: number;
}

interface SoaringBirdAgent {
  root: THREE.Group;
  leftWing: THREE.Group;
  rightWing: THREE.Group;
  centerX: number;
  centerZ: number;
  orbitRadius: number;
  altitude: number;
  orbitAngle: number;
  orbitSpeed: number;
  flapPhase: number;
  flapActive: boolean;
  modeTimer: number;
  isHeron: boolean;
  speciesId: string;
}

interface LandAnimalAgent {
  root: THREE.Group;
  head: THREE.Object3D | null;
  speciesId: string;
  kind: 'deer' | 'goat';
  x: number;
  y: number;
  z: number;
  angle: number;
  targetAngle: number;
  speed: number;
  timer: number;
  fleeTimer: number;
  grazePhase: number;
  scale: number;
}

interface DragonflyAgent {
  root: THREE.Group;
  wings: THREE.Mesh[];
  homeX: number;
  homeY: number;
  homeZ: number;
  x: number;
  y: number;
  z: number;
  tx: number;
  ty: number;
  tz: number;
  pauseTimer: number;
  phase: number;
  heading: number;
}

interface RippleInstance {
  active: boolean;
  x: number;
  z: number;
  age: number;
  duration: number;
  startScale: number;
  endScale: number;
  peakOpacity: number;
}

interface DropletInstance {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  age: number;
  life: number;
  scale: number;
}

interface FishLeapInstance {
  active: boolean;
  x: number;
  z: number;
  dirX: number;
  dirZ: number;
  age: number;
  duration: number;
  peakY: number;
  scale: number;
}

const TIER_WILDLIFE_SCALE: Record<
  QualityTier,
  {
    fireflies: number;
    dragonflies: number;
    waterfowl: number;
    soaring: number;
    land: number;
    fishInterval: [number, number];
  }
> = {
  low: { fireflies: 82, dragonflies: 16, waterfowl: 7, soaring: 5, land: 3, fishInterval: [6.2, 12] },
  medium: { fireflies: 124, dragonflies: 22, waterfowl: 9, soaring: 7, land: 4, fishInterval: [5.0, 10] },
  high: { fireflies: 168, dragonflies: 32, waterfowl: 11, soaring: 8, land: 6, fishInterval: [4.2, 8.8] },
  ultra: { fireflies: 230, dragonflies: 42, waterfowl: 14, soaring: 11, land: 8, fishInterval: [3.2, 7.2] },
};

const MAX_RIPPLES = 72;
const MAX_DROPLETS = 48;
const MAX_FISH = 4;

const _dummy = new THREE.Object3D();
const _color = new THREE.Color();

function createRippleRingGeo(): THREE.BufferGeometry {
  const geo = new THREE.RingGeometry(0.76, 1.0, 28, 1);
  geo.rotateX(-Math.PI * 0.5);
  return geo;
}

function buildWaterfowlMesh(
  isEgret: boolean,
  isLoon: boolean,
  disposables: Array<{ dispose: () => void }>
): THREE.Group {
  const g = new THREE.Group();

  const bodyCol = isEgret ? '#edece6' : isLoon ? '#282d31' : '#4a3525';
  const neckCol = isEgret ? '#f4f2ec' : isLoon ? '#1c2124' : '#264f42';
  const wingCol = isEgret ? '#e6e4dc' : isLoon ? '#373e44' : '#574636';
  const billCol = isEgret ? '#d89a2c' : isLoon ? '#1b1d20' : '#4a473a';

  const bodyMat = new THREE.MeshStandardNodeMaterial();
  bodyMat.color = new THREE.Color(bodyCol);
  bodyMat.roughness = 0.78;
  bodyMat.metalness = 0.0;

  const neckMat = new THREE.MeshStandardNodeMaterial();
  neckMat.color = new THREE.Color(neckCol);
  neckMat.roughness = isLoon || isEgret ? 0.65 : 0.42;
  neckMat.metalness = isLoon || isEgret ? 0.0 : 0.25;

  const wingMat = new THREE.MeshStandardNodeMaterial();
  wingMat.color = new THREE.Color(wingCol);
  wingMat.roughness = 0.82;

  const billMat = new THREE.MeshStandardNodeMaterial();
  billMat.color = new THREE.Color(billCol);
  billMat.roughness = 0.45;

  disposables.push(bodyMat, neckMat, wingMat, billMat);

  const scale = isEgret ? 1.18 : isLoon ? 1.1 : 0.86;

  // Sculpted streamlined torso
  const bodyGeo = new THREE.SphereGeometry(0.22, 12, 10);
  bodyGeo.scale(0.88, 0.64, 1.55);
  const body = new THREE.Mesh(bodyGeo, bodyMat);
  body.position.y = 0.06;
  body.castShadow = true;
  body.receiveShadow = true;
  g.add(body);
  disposables.push(bodyGeo);

  // Subtle folded wing flanks for multi-tone plumage silhouette
  const wingGeo = new THREE.SphereGeometry(0.16, 10, 8);
  wingGeo.scale(0.45, 0.55, 1.35);
  for (const side of [-1, 1]) {
    const w = new THREE.Mesh(wingGeo, wingMat);
    w.position.set(side * 0.14, 0.1, -0.02);
    w.rotation.z = side * -0.18;
    g.add(w);
  }
  disposables.push(wingGeo);

  // Upturned tail wedge
  const tailGeo = new THREE.ConeGeometry(0.11, 0.24, 6);
  tailGeo.rotateX(-Math.PI * 0.36);
  const tail = new THREE.Mesh(tailGeo, wingMat);
  tail.position.set(0, 0.12, -0.34);
  g.add(tail);
  disposables.push(tailGeo);

  // Graceful curved neck
  const neckGeo = new THREE.CylinderGeometry(0.052, 0.072, isEgret ? 0.36 : 0.22, 8);
  const neck = new THREE.Mesh(neckGeo, neckMat);
  neck.position.set(0, isEgret ? 0.28 : 0.21, 0.22);
  neck.rotation.x = isEgret ? 0.18 : 0.26;
  neck.castShadow = true;
  g.add(neck);
  disposables.push(neckGeo);

  // Head
  const headGeo = new THREE.SphereGeometry(isEgret ? 0.068 : 0.075, 10, 8);
  headGeo.scale(0.92, 0.88, 1.15);
  const head = new THREE.Mesh(headGeo, neckMat);
  head.position.set(0, isEgret ? 0.45 : 0.32, isEgret ? 0.27 : 0.26);
  g.add(head);
  disposables.push(headGeo);

  // Sharp bill
  const billGeo = new THREE.ConeGeometry(0.024, isEgret ? 0.22 : isLoon ? 0.15 : 0.1, 6);
  billGeo.rotateX(Math.PI * 0.5);
  const bill = new THREE.Mesh(billGeo, billMat);
  bill.position.set(0, isEgret ? 0.44 : 0.31, isEgret ? 0.41 : 0.36);
  g.add(bill);
  disposables.push(billGeo);

  // Signature pale collar accents on Common Loon
  if (isLoon) {
    const collarGeo = new THREE.TorusGeometry(0.058, 0.012, 6, 12);
    const collarMat = new THREE.MeshStandardNodeMaterial();
    collarMat.color = new THREE.Color('#d8dce0');
    collarMat.roughness = 0.7;
    const collar = new THREE.Mesh(collarGeo, collarMat);
    collar.position.set(0, 0.24, 0.23);
    collar.rotation.x = Math.PI * 0.5 + 0.22;
    g.add(collar);
    disposables.push(collarGeo, collarMat);
  }

  g.scale.setScalar(scale);
  return g;
}

function buildSoaringBirdMesh(
  isHeron: boolean,
  disposables: Array<{ dispose: () => void }>
): { root: THREE.Group; leftWing: THREE.Group; rightWing: THREE.Group } {
  const root = new THREE.Group();

  const bodyCol = isHeron ? '#6e7c86' : '#322923';
  const tipCol = isHeron ? '#46525c' : '#241e19';

  const bodyMat = new THREE.MeshStandardNodeMaterial();
  bodyMat.color = new THREE.Color(bodyCol);
  bodyMat.roughness = 0.78;
  bodyMat.side = THREE.DoubleSide;

  const tipMat = new THREE.MeshStandardNodeMaterial();
  tipMat.color = new THREE.Color(tipCol);
  tipMat.roughness = 0.85;
  tipMat.side = THREE.DoubleSide;

  disposables.push(bodyMat, tipMat);

  const bodyGeo = new THREE.ConeGeometry(0.11, isHeron ? 1.15 : 0.86, 6);
  bodyGeo.rotateX(Math.PI * 0.5);
  const body = new THREE.Mesh(bodyGeo, bodyMat);
  root.add(body);
  disposables.push(bodyGeo);

  // Subtle trailing tail fan
  const tailGeo = new THREE.PlaneGeometry(0.32, 0.36);
  tailGeo.rotateX(-Math.PI * 0.5);
  const tail = new THREE.Mesh(tailGeo, tipMat);
  tail.position.set(0, 0.01, isHeron ? -0.56 : -0.44);
  root.add(tail);
  disposables.push(tailGeo);

  // Articulated swept wings (inner camber + outer primary feather tip)
  const makeWing = (side: -1 | 1): THREE.Group => {
    const wg = new THREE.Group();
    const spanIn = isHeron ? 0.68 : 0.62;
    const spanOut = isHeron ? 0.78 : 0.56;

    const innerGeo = new THREE.PlaneGeometry(spanIn, 0.34, 2, 1);
    innerGeo.rotateX(-Math.PI * 0.5);
    innerGeo.translate(side * (spanIn * 0.5), 0, -0.02);
    const inner = new THREE.Mesh(innerGeo, bodyMat);
    wg.add(inner);

    const outerShape = new THREE.Shape();
    outerShape.moveTo(0, 0.14);
    outerShape.lineTo(spanOut, 0.02);
    outerShape.lineTo(spanOut * 0.88, -0.14);
    outerShape.lineTo(0, -0.17);
    outerShape.closePath();
    const outerGeo = new THREE.ShapeGeometry(outerShape);
    outerGeo.rotateX(-Math.PI * 0.5);
    if (side === -1) {
      outerGeo.scale(-1, 1, 1);
    }
    const outer = new THREE.Mesh(outerGeo, tipMat);
    outer.position.set(side * spanIn, isHeron ? -0.01 : 0.02, -0.04);
    outer.rotation.z = side * (isHeron ? -0.12 : 0.1);
    wg.add(outer);

    disposables.push(innerGeo, outerGeo);
    return wg;
  };

  const leftWing = makeWing(-1);
  const rightWing = makeWing(1);
  root.add(leftWing, rightWing);

  // Subtle head/neck silhouette for soaring herons
  if (isHeron) {
    const neckGeo = new THREE.CylinderGeometry(0.032, 0.045, 0.34, 6);
    neckGeo.rotateX(Math.PI * 0.5);
    const neck = new THREE.Mesh(neckGeo, bodyMat);
    neck.position.set(0, 0.02, 0.56);
    root.add(neck);
    disposables.push(neckGeo);
  }

  return { root, leftWing, rightWing };
}

function buildDragonflyMesh(
  hueHex: string,
  disposables: Array<{ dispose: () => void }>
): { root: THREE.Group; wings: THREE.Mesh[] } {
  const root = new THREE.Group();

  const bodyMat = new THREE.MeshStandardNodeMaterial();
  bodyMat.color = new THREE.Color(hueHex);
  bodyMat.metalness = 0.65;
  bodyMat.roughness = 0.24;

  const wingMat = new THREE.MeshBasicNodeMaterial();
  wingMat.color = new THREE.Color('#dce8ec');
  wingMat.transparent = true;
  wingMat.opacity = 0.52;
  wingMat.side = THREE.DoubleSide;
  wingMat.depthWrite = false;

  disposables.push(bodyMat, wingMat);

  const thoraxGeo = new THREE.SphereGeometry(0.026, 6, 5);
  thoraxGeo.scale(0.9, 0.9, 1.45);
  const thorax = new THREE.Mesh(thoraxGeo, bodyMat);
  root.add(thorax);

  const tailGeo = new THREE.CylinderGeometry(0.008, 0.013, 0.19, 5);
  tailGeo.rotateX(Math.PI * 0.5);
  const tail = new THREE.Mesh(tailGeo, bodyMat);
  tail.position.z = -0.11;
  root.add(tail);

  const wingGeo = new THREE.PlaneGeometry(0.145, 0.032);
  wingGeo.rotateX(-Math.PI * 0.5);
  disposables.push(thoraxGeo, tailGeo, wingGeo);

  const wings: THREE.Mesh[] = [];
  for (const [zOff, side] of [
    [0.01, -1],
    [0.01, 1],
    [-0.02, -1],
    [-0.02, 1],
  ] as const) {
    const w = new THREE.Mesh(wingGeo, wingMat);
    w.position.set(side * 0.072, 0.014, zOff);
    root.add(w);
    wings.push(w);
  }

  root.scale.setScalar(1.35);
  return { root, wings };
}

function buildDeerMesh(disposables: Array<{ dispose: () => void }>): {
  root: THREE.Group;
  head: THREE.Group;
} {
  const root = new THREE.Group();
  const coat = new THREE.MeshStandardNodeMaterial();
  coat.color = new THREE.Color('#7a5b3f');
  coat.roughness = 0.94;
  coat.metalness = 0.0;
  const pale = new THREE.MeshStandardNodeMaterial();
  pale.color = new THREE.Color('#cfb99b');
  pale.roughness = 0.95;
  const dark = new THREE.MeshStandardNodeMaterial();
  dark.color = new THREE.Color('#2c2118');
  dark.roughness = 0.9;
  disposables.push(coat, pale, dark);

  const bodyGeo = new THREE.SphereGeometry(0.36, 12, 9);
  bodyGeo.scale(0.82, 0.82, 1.45);
  const body = new THREE.Mesh(bodyGeo, coat);
  body.position.set(0, 1.02, -0.1);
  body.castShadow = true;
  root.add(body);
  disposables.push(bodyGeo);

  const bellyGeo = new THREE.SphereGeometry(0.24, 10, 7);
  bellyGeo.scale(0.8, 0.62, 1.25);
  const belly = new THREE.Mesh(bellyGeo, pale);
  belly.position.set(0, 0.84, -0.05);
  root.add(belly);
  disposables.push(bellyGeo);

  const legGeo = new THREE.CylinderGeometry(0.042, 0.032, 0.62, 6);
  for (const [lx, lz] of [
    [-0.17, 0.34],
    [0.17, 0.34],
    [-0.17, -0.44],
    [0.17, -0.44],
  ] as const) {
    const leg = new THREE.Mesh(legGeo, coat);
    leg.position.set(lx, 0.42, lz);
    leg.castShadow = true;
    root.add(leg);
  }
  disposables.push(legGeo);

  const tailGeo = new THREE.SphereGeometry(0.1, 8, 6);
  tailGeo.scale(0.7, 1.0, 0.5);
  const tail = new THREE.Mesh(tailGeo, pale);
  tail.position.set(0, 1.1, -0.62);
  root.add(tail);
  disposables.push(tailGeo);

  const head = new THREE.Group();
  head.position.set(0, 1.32, 0.42);
  root.add(head);

  const neckGeo = new THREE.CylinderGeometry(0.085, 0.12, 0.5, 8);
  const neck = new THREE.Mesh(neckGeo, coat);
  neck.position.set(0, 0.14, 0.06);
  neck.rotation.x = 0.42;
  head.add(neck);
  disposables.push(neckGeo);

  const headGeo = new THREE.SphereGeometry(0.13, 10, 8);
  headGeo.scale(0.82, 0.88, 1.25);
  const headMesh = new THREE.Mesh(headGeo, coat);
  headMesh.position.set(0, 0.39, 0.18);
  head.add(headMesh);
  disposables.push(headGeo);

  const muzzleGeo = new THREE.SphereGeometry(0.068, 8, 6);
  muzzleGeo.scale(0.85, 0.8, 1.25);
  const muzzle = new THREE.Mesh(muzzleGeo, pale);
  muzzle.position.set(0, 0.35, 0.34);
  head.add(muzzle);
  disposables.push(muzzleGeo);

  const earGeo = new THREE.ConeGeometry(0.045, 0.17, 5);
  earGeo.rotateZ(Math.PI * 0.5);
  for (const side of [-1, 1]) {
    const ear = new THREE.Mesh(earGeo, coat);
    ear.position.set(side * 0.12, 0.48, 0.12);
    ear.rotation.z = side * -0.5;
    head.add(ear);
  }
  disposables.push(earGeo);

  const antlerGeo = new THREE.CylinderGeometry(0.015, 0.02, 0.34, 5);
  for (const side of [-1, 1]) {
    const antler = new THREE.Mesh(antlerGeo, dark);
    antler.position.set(side * 0.08, 0.58, 0.14);
    antler.rotation.z = side * -0.42;
    head.add(antler);
    const tine = new THREE.Mesh(antlerGeo, dark);
    tine.scale.set(0.75, 0.55, 0.75);
    tine.position.set(side * 0.16, 0.68, 0.14);
    tine.rotation.z = side * -0.12;
    head.add(tine);
  }
  disposables.push(antlerGeo);

  return { root, head };
}

function buildGoatMesh(disposables: Array<{ dispose: () => void }>): {
  root: THREE.Group;
  head: THREE.Group;
} {
  const root = new THREE.Group();
  const fur = new THREE.MeshStandardNodeMaterial();
  fur.color = new THREE.Color('#d3d0c6');
  fur.roughness = 0.96;
  const dark = new THREE.MeshStandardNodeMaterial();
  dark.color = new THREE.Color('#3b3832');
  dark.roughness = 0.82;
  disposables.push(fur, dark);

  const bodyGeo = new THREE.SphereGeometry(0.29, 11, 8);
  bodyGeo.scale(0.82, 0.82, 1.35);
  const body = new THREE.Mesh(bodyGeo, fur);
  body.position.set(0, 0.74, -0.05);
  body.castShadow = true;
  root.add(body);
  disposables.push(bodyGeo);

  const legGeo = new THREE.CylinderGeometry(0.034, 0.028, 0.5, 6);
  for (const [lx, lz] of [
    [-0.14, 0.28],
    [0.14, 0.28],
    [-0.14, -0.34],
    [0.14, -0.34],
  ] as const) {
    const leg = new THREE.Mesh(legGeo, dark);
    leg.position.set(lx, 0.27, lz);
    leg.castShadow = true;
    root.add(leg);
  }
  disposables.push(legGeo);

  const head = new THREE.Group();
  head.position.set(0, 0.98, 0.34);
  root.add(head);

  const neckGeo = new THREE.CylinderGeometry(0.065, 0.095, 0.34, 7);
  const neck = new THREE.Mesh(neckGeo, fur);
  neck.position.set(0, 0.1, 0.04);
  neck.rotation.x = 0.4;
  head.add(neck);
  const headGeo = new THREE.SphereGeometry(0.105, 9, 7);
  headGeo.scale(0.82, 0.9, 1.3);
  const headMesh = new THREE.Mesh(headGeo, fur);
  headMesh.position.set(0, 0.27, 0.14);
  head.add(headMesh);
  const beardGeo = new THREE.ConeGeometry(0.03, 0.14, 5);
  const beard = new THREE.Mesh(beardGeo, fur);
  beard.position.set(0, 0.18, 0.24);
  beard.rotation.x = 0.55;
  head.add(beard);
  const hornGeo = new THREE.CylinderGeometry(0.012, 0.025, 0.26, 5);
  for (const side of [-1, 1]) {
    const horn = new THREE.Mesh(hornGeo, dark);
    horn.position.set(side * 0.075, 0.46, 0.08);
    horn.rotation.z = side * 0.55;
    horn.rotation.x = -0.25;
    head.add(horn);
  }
  disposables.push(neckGeo, headGeo, beardGeo, hornGeo);

  return { root, head };
}

function buildFishMesh(disposables: Array<{ dispose: () => void }>): THREE.Group {
  const g = new THREE.Group();
  const mat = new THREE.MeshStandardNodeMaterial();
  mat.color = new THREE.Color('#c8d3d4');
  mat.metalness = 0.72;
  mat.roughness = 0.22;

  const bodyGeo = new THREE.SphereGeometry(0.11, 10, 8);
  bodyGeo.scale(0.38, 0.65, 1.85);
  const body = new THREE.Mesh(bodyGeo, mat);
  g.add(body);

  const tailGeo = new THREE.ConeGeometry(0.08, 0.16, 4);
  tailGeo.scale(0.28, 1.0, 1.0);
  tailGeo.rotateX(-Math.PI * 0.5);
  const tail = new THREE.Mesh(tailGeo, mat);
  tail.position.z = -0.22;
  g.add(tail);

  disposables.push(mat, bodyGeo, tailGeo);
  return g;
}

export function createWildlifeSystem(
  loc: LocationConfig,
  sampler: TerrainSampler,
  initialTier: QualityTier,
  onFishRiseSound?: (pan: number, distanceNorm: number) => void,
  onWaterfowlBump?: (pan: number, distanceNorm: number) => void
): WildlifeSystem {
  const group = new THREE.Group();
  group.name = 'wildlife_system';
  const disposables: Array<{ dispose: () => void }> = [];
  const rand = mulberry32(loc.seed + 4409);

  let tier: QualityTier = initialTier;
  let weather: WeatherMode = 'clear';
  let lastElapsedTime = 0;

  // Helper: pick an open-water spot inside the basin
  const findWaterSpot = (minDepth: number, maxRange: number): { x: number; z: number } | null => {
    for (let i = 0; i < 60; i++) {
      const x = (rand() * 2 - 1) * maxRange;
      const z = (rand() * 2 - 1) * maxRange;
      if (sampler.heightAt(x, z) < -minDepth) {
        return { x, z };
      }
    }
    return null;
  };

  // Helper: pick a shallow shoreline/reed edge spot for fireflies & dragonflies
  const findShoreSpot = (maxRange: number): { x: number; z: number; h: number } => {
    for (let i = 0; i < 80; i++) {
      const x = (rand() * 2 - 1) * maxRange;
      const z = (rand() * 2 - 1) * maxRange;
      const h = sampler.heightAt(x, z);
      if (h >= -0.75 && h <= 1.25) {
        return { x, z, h };
      }
    }
    return { x: loc.spawnX + (rand() - 0.5) * 40, z: loc.spawnZ + (rand() - 0.5) * 40, h: 0.2 };
  };

  // ---------------------------------------------------------------------------
  // 1. Drifting Pulsing Fireflies (TSL emissive glow, bloom-ready!)
  // ---------------------------------------------------------------------------
  const maxFireflies = TIER_WILDLIFE_SCALE.ultra.fireflies;
  const fireflyGeo = new THREE.SphereGeometry(0.044, 7, 6);
  const uTime = uniform(0);
  const uFireflyBrightness = uniform(1.0);

  const fireflyMat = new THREE.MeshBasicNodeMaterial();
  fireflyMat.transparent = true;
  fireflyMat.blending = THREE.AdditiveBlending;
  fireflyMat.depthWrite = false;
  fireflyMat.colorNode = Fn(() => {
    const seed = float(instanceIndex).mul(2.39996);
    // Calm dual-harmonic breathing glow so fireflies drift in soft darkness between warm amber blooms
    const slow = sin(uTime.mul(0.82).add(seed)).mul(0.5).add(0.5);
    const carrier = sin(uTime.mul(0.36).add(seed.mul(1.7))).mul(0.5).add(0.5);
    const flash = slow.mul(slow).mul(carrier.mul(0.85).add(0.15));
    const base = vec3(1.48, 1.12, 0.38);
    const glow = clamp(flash.mul(1.25).add(0.06), float(0.0), float(1.35)).mul(uFireflyBrightness);
    return base.mul(glow);
  })();
  disposables.push(fireflyGeo, fireflyMat);

  const fireflyIM = new THREE.InstancedMesh(fireflyGeo, fireflyMat, maxFireflies);
  fireflyIM.frustumCulled = false;
  fireflyIM.renderOrder = 6;
  const fireflyData: Array<{
    bx: number;
    by: number;
    bz: number;
    amp: number;
    speed: number;
    phase: number;
    scale: number;
  }> = [];

  for (let i = 0; i < maxFireflies; i++) {
    const spot = findShoreSpot(loc.biome === 'swamp' ? 92 : 108);
    const by = Math.max(0.45, spot.h + 0.55) + rand() * 2.4;
    fireflyData.push({
      bx: spot.x,
      by,
      bz: spot.z,
      amp: 0.75 + rand() * 1.45,
      speed: 0.42 + rand() * 0.55,
      phase: rand() * Math.PI * 2,
      scale: 0.65 + rand() * 0.95,
    });
    _color.set(rand() < 0.7 ? '#ffd66b' : '#c8f06a');
    fireflyIM.setColorAt(i, _color);
  }
  if (fireflyIM.instanceColor) fireflyIM.instanceColor.needsUpdate = true;
  group.add(fireflyIM);

  // ---------------------------------------------------------------------------
  // 2. Darting Iridescent Dragonflies near reeds & lily pads
  // ---------------------------------------------------------------------------
  const maxDragonflies = TIER_WILDLIFE_SCALE.ultra.dragonflies;
  const dragonflies: DragonflyAgent[] = [];
  const dfColors = ['#29b8b0', '#2b86d6', '#8ab835', '#c9882c'];
  for (let i = 0; i < maxDragonflies; i++) {
    const spot = findShoreSpot(loc.biome === 'swamp' ? 76 : 86);
    const { root, wings } = buildDragonflyMesh(dfColors[i % dfColors.length], disposables);
    const y = 0.55 + rand() * 1.25;
    root.position.set(spot.x, y, spot.z);
    group.add(root);
    dragonflies.push({
      root,
      wings,
      homeX: spot.x,
      homeY: y,
      homeZ: spot.z,
      x: spot.x,
      y,
      z: spot.z,
      tx: spot.x,
      ty: y,
      tz: spot.z,
      pauseTimer: rand() * 2.2,
      phase: rand() * Math.PI * 2,
      heading: rand() * Math.PI * 2,
    });
  }

  // ---------------------------------------------------------------------------
  // 3. Gliding Waterfowl (Loons, Wood Ducks, Egrets)
  // ---------------------------------------------------------------------------
  const maxWaterfowl = TIER_WILDLIFE_SCALE.ultra.waterfowl;
  const waterfowl: WaterfowlAgent[] = [];
  for (let i = 0; i < maxWaterfowl; i++) {
    const spot = findWaterSpot(0.95, 84) ?? { x: loc.spawnX + (rand() - 0.5) * 32, z: loc.spawnZ + (rand() - 0.5) * 32 };
    const isSwamp = loc.biome === 'swamp';
    const isEgret = isSwamp && i % 3 === 0;
    const isLoon = !isSwamp && i % 2 === 0;
    const root = buildWaterfowlMesh(isEgret, isLoon, disposables);
    const angle = rand() * Math.PI * 2;
    root.position.set(spot.x, 0, spot.z);
    group.add(root);
    waterfowl.push({
      root,
      speciesId: isEgret ? 'egret' : isLoon ? 'loon' : 'duck',
      x: spot.x,
      z: spot.z,
      angle,
      speed: isEgret ? 0.42 + rand() * 0.25 : 0.72 + rand() * 0.48,
      turnTimer: 3.5 + rand() * 6.5,
      targetAngle: angle,
      bobPhase: rand() * Math.PI * 2,
      wakeTimer: rand() * 0.9,
      homeX: spot.x,
      homeZ: spot.z,
      homeRadius: 16 + rand() * 18,
      radius: isEgret ? 0.56 : isLoon ? 0.5 : 0.44,
      startleTimer: 0,
      bumpCooldown: 0,
    });
  }

  // ---------------------------------------------------------------------------
  // 4. Distant Soaring Birds (Eagles, Hawks, Great Blue Herons)
  // ---------------------------------------------------------------------------
  const maxSoaring = TIER_WILDLIFE_SCALE.ultra.soaring;
  const soaringBirds: SoaringBirdAgent[] = [];
  for (let i = 0; i < maxSoaring; i++) {
    const isHeron = loc.biome === 'swamp';
    const { root, leftWing, rightWing } = buildSoaringBirdMesh(isHeron, disposables);
    const orbitRadius = 32 + rand() * 58;
    const altitude = (isHeron ? 16 : 26) + rand() * 26;
    const orbitAngle = rand() * Math.PI * 2;
    const dir = rand() < 0.5 ? 1 : -1;
    const scale = (isHeron ? 1.15 : 1.05) + rand() * 0.35;
    root.scale.setScalar(scale);
    group.add(root);
    soaringBirds.push({
      root,
      leftWing,
      rightWing,
      centerX: (rand() - 0.5) * 44,
      centerZ: (rand() - 0.5) * 44,
      orbitRadius,
      altitude,
      orbitAngle,
      orbitSpeed: dir * (0.055 + rand() * 0.048),
      flapPhase: rand() * Math.PI * 2,
      flapActive: rand() < 0.2,
      modeTimer: 5.5 + rand() * 7.5,
      isHeron,
      speciesId: isHeron ? 'heron' : 'hawk',
    });
  }

  // ---------------------------------------------------------------------------
  // 4b. Land Wildlife (White-tailed Deer in the woods, Mountain Goats on rock)
  // ---------------------------------------------------------------------------
  const landAnimals: LandAnimalAgent[] = [];
  const isMountainLoc =
    loc.id === 'frostpeak-basin' ||
    loc.id === 'eaglehorn-peak' ||
    loc.id === 'sunken-caldera' ||
    loc.id === 'redstone-gorge';
  const maxLand = TIER_WILDLIFE_SCALE.ultra.land;
  for (let i = 0; i < maxLand; i++) {
    const kind: 'deer' | 'goat' = isMountainLoc && i % 2 === 0 ? 'goat' : 'deer';
    let px = loc.spawnX + 20;
    let pz = loc.spawnZ + 20;
    let py = 2;
    let found = false;
    for (let attempt = 0; attempt < 160; attempt++) {
      const range = loc.biome === 'swamp' ? 86 : 104;
      const x = (rand() * 2 - 1) * range;
      const z = (rand() * 2 - 1) * range;
      if (Math.hypot(x - loc.spawnX, z - loc.spawnZ) < 10) continue;
      const h = sampler.heightAt(x, z);
      const sl = sampler.slopeAt(x, z);
      if (kind === 'goat') {
        if (h < 1.3 || h > 58 || sl > 1.0) continue;
      } else {
        if (h < 0.55 || h > 16 || sl > 0.36) continue;
      }
      px = x;
      pz = z;
      py = h;
      found = true;
      break;
    }
    if (!found) continue;
    const built = kind === 'goat' ? buildGoatMesh(disposables) : buildDeerMesh(disposables);
    const scale = kind === 'goat' ? 0.95 + rand() * 0.35 : 0.92 + rand() * 0.3;
    built.root.scale.setScalar(scale);
    built.root.position.set(px, py, pz);
    built.root.rotation.y = rand() * Math.PI * 2;
    group.add(built.root);
    landAnimals.push({
      root: built.root,
      head: built.head,
      speciesId: kind,
      kind,
      x: px,
      y: py,
      z: pz,
      angle: rand() * Math.PI * 2,
      targetAngle: 0,
      speed: 0,
      timer: rand() * 3.5,
      fleeTimer: 0,
      grazePhase: rand() * Math.PI * 2,
      scale,
    });
  }

  // ---------------------------------------------------------------------------
  // 5. Shared Expanding Water Ripple Rings (Fish rises + Waterfowl trailing wakes!)
  // ---------------------------------------------------------------------------
  const rippleGeo = createRippleRingGeo();
  const rippleMat = new THREE.MeshBasicNodeMaterial();
  rippleMat.color = new THREE.Color('#c8dce4');
  rippleMat.transparent = true;
  rippleMat.opacity = 0.55;
  rippleMat.blending = THREE.AdditiveBlending;
  rippleMat.depthWrite = false;
  rippleMat.side = THREE.DoubleSide;
  disposables.push(rippleGeo, rippleMat);

  const rippleIM = new THREE.InstancedMesh(rippleGeo, rippleMat, MAX_RIPPLES);
  rippleIM.frustumCulled = false;
  rippleIM.renderOrder = 4;
  rippleIM.count = 0;
  group.add(rippleIM);

  const ripples: RippleInstance[] = Array.from({ length: MAX_RIPPLES }, () => ({
    active: false,
    x: 0,
    z: 0,
    age: 0,
    duration: 2.2,
    startScale: 0.15,
    endScale: 2.8,
    peakOpacity: 0.7,
  }));
  let rippleCursor = 0;

  const spawnRipple = (
    x: number,
    z: number,
    duration: number,
    startScale: number,
    endScale: number,
    peakOpacity: number
  ) => {
    const r = ripples[rippleCursor];
    rippleCursor = (rippleCursor + 1) % MAX_RIPPLES;
    r.active = true;
    r.x = x;
    r.z = z;
    r.age = 0;
    r.duration = duration;
    r.startScale = startScale;
    r.endScale = endScale;
    r.peakOpacity = peakOpacity;
  };

  // ---------------------------------------------------------------------------
  // 6. Splash Droplets & Leaping Fish Arcs (synchronized with spatial plop audio!)
  // ---------------------------------------------------------------------------
  const dropletGeo = new THREE.SphereGeometry(0.036, 5, 4);
  const dropletMat = new THREE.MeshBasicNodeMaterial();
  dropletMat.color = new THREE.Color('#f0f5f7');
  dropletMat.transparent = true;
  dropletMat.opacity = 0.78;
  dropletMat.depthWrite = false;
  disposables.push(dropletGeo, dropletMat);

  const dropletIM = new THREE.InstancedMesh(dropletGeo, dropletMat, MAX_DROPLETS);
  dropletIM.frustumCulled = false;
  dropletIM.count = 0;
  group.add(dropletIM);

  const droplets: DropletInstance[] = Array.from({ length: MAX_DROPLETS }, () => ({
    active: false,
    x: 0,
    y: 0,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    age: 0,
    life: 0.6,
    scale: 1,
  }));
  let dropletCursor = 0;

  const spawnDroplets = (x: number, y: number, z: number, count: number) => {
    for (let i = 0; i < count; i++) {
      const d = droplets[dropletCursor];
      dropletCursor = (dropletCursor + 1) % MAX_DROPLETS;
      const a = Math.random() * Math.PI * 2;
      const spd = 0.75 + Math.random() * 1.45;
      d.active = true;
      d.x = x + Math.cos(a) * 0.08;
      d.y = y + 0.05;
      d.z = z + Math.sin(a) * 0.08;
      d.vx = Math.cos(a) * spd;
      d.vy = 2.1 + Math.random() * 1.8;
      d.vz = Math.sin(a) * spd;
      d.age = 0;
      d.life = 0.45 + Math.random() * 0.35;
      d.scale = 0.7 + Math.random() * 0.85;
    }
  };

  const fishMeshes: THREE.Group[] = [];
  const fishLeaps: FishLeapInstance[] = Array.from({ length: MAX_FISH }, () => {
    const mesh = buildFishMesh(disposables);
    mesh.visible = false;
    group.add(mesh);
    fishMeshes.push(mesh);
    return {
      active: false,
      x: 0,
      z: 0,
      dirX: 1,
      dirZ: 0,
      age: 0,
      duration: 0.62,
      peakY: 0.85,
      scale: 1,
    };
  });
  let fishCursor = 0;
  let fishTimer = 2.8 + rand() * 3.5;

  const triggerFishRise = (boatX: number, boatZ: number, boatHeading: number) => {
    // Pick a scenic open-water spot around the boat's forward hemisphere (12m..40m away)
    let fx = boatX;
    let fz = boatZ;
    let found = false;
    for (let attempt = 0; attempt < 24; attempt++) {
      const ang = boatHeading + (Math.random() - 0.5) * 2.2;
      const dist = 12 + Math.random() * 28;
      const tx = boatX + Math.sin(ang) * dist;
      const tz = boatZ + Math.cos(ang) * dist;
      if (sampler.heightAt(tx, tz) < -0.7) {
        fx = tx;
        fz = tz;
        found = true;
        break;
      }
    }
    if (!found) return;

    const wy = sampleWaveHeight(fx, fz, uTime.value, loc.water.waves);
    const f = fishLeaps[fishCursor];
    const fm = fishMeshes[fishCursor];
    fishCursor = (fishCursor + 1) % MAX_FISH;

    const leapAng = Math.random() * Math.PI * 2;
    f.active = true;
    f.x = fx;
    f.z = fz;
    f.dirX = Math.cos(leapAng);
    f.dirZ = Math.sin(leapAng);
    f.age = 0;
    f.duration = 0.56 + Math.random() * 0.16;
    f.peakY = 0.62 + Math.random() * 0.42;
    f.scale = 0.8 + Math.random() * 0.5;
    fm.visible = true;

    // Concentric expanding surface ripples + glistening splash droplets
    spawnRipple(fx, fz, 2.6, 0.14, 3.2, 0.8);
    spawnRipple(fx, fz, 3.3, 0.08, 4.5, 0.54);
    if (tier === 'high' || tier === 'ultra') {
      spawnRipple(fx, fz, 4.1, 0.05, 5.6, 0.28);
    }
    spawnDroplets(fx, wy, fz, tier === 'ultra' || tier === 'high' ? 9 : 6);

    // Compute stereo pan & normalized distance relative to boat heading for exact 3D audio sync!
    if (onFishRiseSound) {
      const dx = fx - boatX;
      const dz = fz - boatZ;
      const dist = Math.hypot(dx, dz);
      const rightX = Math.cos(boatHeading);
      const rightZ = -Math.sin(boatHeading);
      const pan = Math.max(-0.95, Math.min(0.95, (dx * rightX + dz * rightZ) / Math.max(8, dist)));
      const distNorm = Math.max(0.15, Math.min(1, dist / 45));
      onFishRiseSound(pan, distNorm);
    }
  };

  const applyTierCounts = () => {
    const cfg = TIER_WILDLIFE_SCALE[tier];
    fireflyIM.count = cfg.fireflies;
    for (let i = 0; i < dragonflies.length; i++) {
      dragonflies[i].root.visible = i < cfg.dragonflies;
    }
    for (let i = 0; i < waterfowl.length; i++) {
      waterfowl[i].root.visible = i < cfg.waterfowl;
    }
    for (let i = 0; i < soaringBirds.length; i++) {
      soaringBirds[i].root.visible = i < cfg.soaring;
    }
    for (let i = 0; i < landAnimals.length; i++) {
      landAnimals[i].root.visible = i < cfg.land;
    }
  };
  applyTierCounts();

  const update = (
    dt: number,
    elapsedTime: number,
    boatX: number,
    boatZ: number,
    boatHeading: number,
    sunElevation: number,
    viewerXArg?: number,
    viewerZArg?: number,
    viewerOnFootArg?: boolean
  ) => {
    uTime.value = elapsedTime;
    lastElapsedTime = elapsedTime;
    const cfg = TIER_WILDLIFE_SCALE[tier];
    const viewerX = viewerXArg ?? boatX;
    const viewerZ = viewerZArg ?? boatZ;
    const viewerOnFoot = viewerOnFootArg ?? false;

    // Fireflies shine strongest in swamps, misty fog, or lower golden-hour sun; soften in heavy rain
    const lowSunBoost = THREE.MathUtils.clamp((0.46 - sunElevation) * 1.9, 0, 1);
    const biomeBoost = loc.biome === 'swamp' ? 1.25 : 0.85;
    const weatherMult = weather === 'rain' ? 0.25 : weather === 'fog' ? 1.35 : 1.0;
    const targetBrightness = biomeBoost * (0.68 + lowSunBoost * 0.85) * weatherMult;
    uFireflyBrightness.value += (targetBrightness - uFireflyBrightness.value) * Math.min(1, dt * 2.5);

    // 1. Animate Fireflies
    for (let i = 0; i < cfg.fireflies; i++) {
      const f = fireflyData[i];
      const t = elapsedTime * f.speed + f.phase;
      const fx = f.bx + Math.sin(t * 0.83) * f.amp;
      const fy = f.by + Math.sin(t * 1.31 + 1.2) * (f.amp * 0.38);
      const fz = f.bz + Math.cos(t * 0.71 + 0.5) * f.amp;
      const pulseScale = 0.75 + 0.45 * (Math.sin(elapsedTime * 1.85 + i * 2.39996) * 0.5 + 0.5);
      _dummy.position.set(fx, fy, fz);
      _dummy.rotation.set(0, 0, 0);
      _dummy.scale.setScalar(f.scale * pulseScale);
      _dummy.updateMatrix();
      fireflyIM.setMatrixAt(i, _dummy.matrix);
    }
    fireflyIM.instanceMatrix.needsUpdate = true;

    // 2. Animate Dragonflies (hide slightly during heavy rain)
    const dfVisibleMult = weather === 'rain' ? 0.35 : 1.0;
    const activeDf = Math.floor(cfg.dragonflies * dfVisibleMult);
    for (let i = 0; i < dragonflies.length; i++) {
      const d = dragonflies[i];
      const show = i < activeDf;
      d.root.visible = show;
      if (!show) continue;

      d.pauseTimer -= dt;
      if (d.pauseTimer <= 0) {
        const dist = 1.2 + Math.random() * 4.2;
        const a = Math.random() * Math.PI * 2;
        d.tx = d.homeX + Math.cos(a) * dist;
        d.tz = d.homeZ + Math.sin(a) * dist;
        d.ty = d.homeY + (Math.random() - 0.5) * 0.75;
        d.pauseTimer = 1.9 + Math.random() * 3.4;
      }

      const dx = d.tx - d.x;
      const dy = d.ty - d.y;
      const dz = d.tz - d.z;
      const lerpAmt = Math.min(1, dt * 2.65);
      d.x += dx * lerpAmt;
      d.y += dy * lerpAmt + Math.sin(elapsedTime * 3.4 + d.phase) * dt * 0.14;
      d.z += dz * lerpAmt;
      if (dx * dx + dz * dz > 0.01) {
        d.heading = Math.atan2(dx, dz);
      }
      d.root.position.set(d.x, d.y, d.z);
      d.root.rotation.set(0, d.heading, Math.sin(elapsedTime * 2.2 + d.phase) * 0.08);

      const wingBeat = Math.sin(elapsedTime * 54 + d.phase) * 0.42;
      d.wings[0].rotation.z = wingBeat;
      d.wings[1].rotation.z = -wingBeat;
      d.wings[2].rotation.z = -wingBeat * 0.85;
      d.wings[3].rotation.z = wingBeat * 0.85;
    }

    // 3. Animate Gliding Waterfowl (follow wave buoyancy + emit trailing water ripples!)
    for (let i = 0; i < cfg.waterfowl; i++) {
      const w = waterfowl[i];
      w.turnTimer -= dt;
      if (w.turnTimer <= 0) {
        w.turnTimer = 3.5 + Math.random() * 6.0;
        const toHome = Math.atan2(w.homeX - w.x, w.homeZ - w.z);
        const homeDist = Math.hypot(w.x - w.homeX, w.z - w.homeZ);
        if (homeDist > w.homeRadius) {
          w.targetAngle = toHome + (Math.random() - 0.5) * 0.6;
        } else {
          w.targetAngle = w.angle + (Math.random() - 0.5) * 1.4;
        }
      }

      // Smooth steering + gentle avoidance of shallow ground & the player boat
      const aheadX = w.x + Math.sin(w.angle) * 3.2;
      const aheadZ = w.z + Math.cos(w.angle) * 3.2;
      if (sampler.heightAt(aheadX, aheadZ) > -0.42) {
        w.targetAngle = Math.atan2(w.homeX - w.x, w.homeZ - w.z) + 0.5;
      }
      const bdx = w.x - boatX;
      const bdz = w.z - boatZ;
      const bDist = Math.hypot(bdx, bdz);
      if (bDist < 8.5) {
        w.targetAngle = Math.atan2(bdx, bdz);
      }

      let diff = w.targetAngle - w.angle;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      w.angle += diff * Math.min(1, dt * 1.15);

      w.startleTimer = Math.max(0, w.startleTimer - dt);
      w.bumpCooldown = Math.max(0, w.bumpCooldown - dt);
      const startledBoost = w.startleTimer > 0 ? 2.4 : bDist < 8.5 ? 1.55 : 1.0;
      const moveSpd = w.speed * startledBoost;
      w.x += Math.sin(w.angle) * moveSpd * dt;
      w.z += Math.cos(w.angle) * moveSpd * dt;

      // Subtle startled wing-flutter hop when bumped by boat or swimmer
      const wy = sampleWaveHeight(w.x, w.z, elapsedTime, loc.water.waves);
      const startleHop = w.startleTimer > 0 ? Math.abs(Math.sin(elapsedTime * 18 + w.bobPhase)) * 0.14 * Math.min(1, w.startleTimer) : 0;
      w.root.position.set(w.x, wy + Math.sin(elapsedTime * 2.1 + w.bobPhase) * 0.015 + startleHop, w.z);
      w.root.rotation.set(
        Math.sin(elapsedTime * 1.6 + w.bobPhase) * 0.035 + (w.startleTimer > 0 ? -0.14 : 0),
        w.angle,
        Math.cos(elapsedTime * (w.startleTimer > 0 ? 16 : 1.4) + w.bobPhase) * (w.startleTimer > 0 ? 0.16 : 0.04)
      );

      // Trailing gentle ripple rings behind gliding waterfowl
      w.wakeTimer -= dt;
      if (w.wakeTimer <= 0 && Math.hypot(w.x - boatX, w.z - boatZ) < 95) {
        w.wakeTimer = 0.95 + Math.random() * 0.45;
        spawnRipple(w.x - Math.sin(w.angle) * 0.3, w.z - Math.cos(w.angle) * 0.3, 2.2, 0.22, 1.45, 0.42);
      }
    }

    // 4. Animate Distant Soaring Birds
    for (let i = 0; i < cfg.soaring; i++) {
      const b = soaringBirds[i];
      b.orbitAngle += b.orbitSpeed * dt;
      b.modeTimer -= dt;
      if (b.modeTimer <= 0) {
        b.flapActive = !b.flapActive;
        b.modeTimer = b.flapActive ? 1.8 + Math.random() * 2.0 : 6.0 + Math.random() * 8.0;
      }

      const x = b.centerX + Math.cos(b.orbitAngle) * b.orbitRadius;
      const z = b.centerZ + Math.sin(b.orbitAngle) * b.orbitRadius;
      const y = b.altitude + Math.sin(elapsedTime * 0.45 + b.flapPhase) * 1.8;

      const dirSign = b.orbitSpeed >= 0 ? 1 : -1;
      const heading = Math.atan2(-Math.sin(b.orbitAngle) * dirSign, Math.cos(b.orbitAngle) * dirSign);
      b.root.position.set(x, y, z);
      b.root.rotation.set(0.03, heading, -dirSign * 0.24);

      if (b.flapActive) {
        const freq = b.isHeron ? 4.2 : 6.4;
        const flap = Math.sin(elapsedTime * freq + b.flapPhase) * (b.isHeron ? 0.52 : 0.45);
        b.leftWing.rotation.z = flap;
        b.rightWing.rotation.z = -flap;
      } else {
        const glideDihedral = 0.08 + Math.sin(elapsedTime * 0.9 + b.flapPhase) * 0.03;
        b.leftWing.rotation.z = glideDihedral;
        b.rightWing.rotation.z = -glideDihedral;
      }
    }

    // 4b. Animate Land Wildlife (deer graze & flee; goats pick along rocky slopes)
    for (let i = 0; i < cfg.land; i++) {
      const a = landAnimals[i];
      if (!a) continue;
      a.root.visible = true;
      const viewerDist = Math.hypot(a.x - viewerX, a.z - viewerZ);
      const scareRadius = a.kind === 'deer' ? 11.5 : 8.5;
      if (a.fleeTimer <= 0 && viewerDist < scareRadius && (viewerOnFoot || viewerDist < 6.0)) {
        a.fleeTimer = a.kind === 'deer' ? 2.6 : 2.2;
        a.targetAngle = Math.atan2(a.x - viewerX, a.z - viewerZ);
      }
      a.fleeTimer = Math.max(0, a.fleeTimer - dt);
      if (a.fleeTimer > 0) {
        let diff = a.targetAngle - a.angle;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        a.angle += diff * Math.min(1, dt * 5.0);
        a.speed = a.kind === 'deer' ? 3.4 : 2.4;
      } else {
        a.timer -= dt;
        if (a.timer <= 0) {
          a.timer = 2.4 + Math.random() * 4.8;
          a.targetAngle = a.angle + (Math.random() - 0.5) * 2.0;
          a.speed = Math.random() < 0.42 ? 0 : 0.35 + Math.random() * 0.45;
        }
        let diff = a.targetAngle - a.angle;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        a.angle += diff * Math.min(1, dt * 1.4);
      }
      const nx = a.x + Math.sin(a.angle) * a.speed * dt;
      const nz = a.z + Math.cos(a.angle) * a.speed * dt;
      const nh = sampler.heightAt(nx, nz);
      const nsl = sampler.slopeAt(nx, nz);
      const valid =
        a.kind === 'goat'
          ? nh > 0.9 && nh < 65 && nsl < 1.3
          : nh > 0.42 && nh < 18 && nsl < 0.82;
      if (valid) {
        a.x = nx;
        a.z = nz;
        a.y = THREE.MathUtils.damp(a.y, nh, 9.0, dt);
      } else {
        a.targetAngle = a.angle + Math.PI * (0.6 + Math.random() * 0.4);
        a.timer = 1.0 + Math.random() * 1.5;
      }
      a.root.position.set(a.x, a.y, a.z);
      a.root.rotation.y = a.angle;
      if (a.head) {
        const grazing = a.fleeTimer <= 0 && a.speed < 0.15
          ? Math.pow(Math.sin(elapsedTime * 0.75 + a.grazePhase) * 0.5 + 0.5, 2.0)
          : 0;
        a.head.rotation.x = grazing * 0.85 + Math.sin(elapsedTime * 1.8 + a.grazePhase) * 0.035;
      }
    }

    // 5. Periodic Synchronized Fish Rises
    fishTimer -= dt;
    if (fishTimer <= 0) {
      const [minI, maxI] = cfg.fishInterval;
      fishTimer = minI + Math.random() * (maxI - minI);
      triggerFishRise(boatX, boatZ, boatHeading);
    }

    // Update leaping fish arcs
    for (let i = 0; i < MAX_FISH; i++) {
      const f = fishLeaps[i];
      const fm = fishMeshes[i];
      if (!f.active) continue;
      f.age += dt;
      const t = f.age / f.duration;
      if (t >= 1) {
        f.active = false;
        fm.visible = false;
        const endX = f.x + f.dirX * 0.9;
        const endZ = f.z + f.dirZ * 0.9;
        const wy = sampleWaveHeight(endX, endZ, elapsedTime, loc.water.waves);
        spawnRipple(endX, endZ, 2.2, 0.14, 2.6, 0.72);
        spawnDroplets(endX, wy, endZ, 6);
        continue;
      }
      const wy = sampleWaveHeight(f.x, f.z, elapsedTime, loc.water.waves);
      const px = f.x + f.dirX * (t * 0.9);
      const pz = f.z + f.dirZ * (t * 0.9);
      const py = wy - 0.14 + Math.sin(t * Math.PI) * f.peakY;
      const pitch = (t - 0.5) * 1.9;
      fm.position.set(px, py, pz);
      fm.rotation.set(pitch, Math.atan2(f.dirX, f.dirZ), 0);
      fm.scale.setScalar(f.scale);
    }

    // 6. Update Expanding Water Ripple Rings
    let rCount = 0;
    for (let i = 0; i < MAX_RIPPLES; i++) {
      const r = ripples[i];
      if (!r.active) continue;
      r.age += dt;
      const t = r.age / r.duration;
      if (t >= 1) {
        r.active = false;
        continue;
      }
      const eased = 1 - Math.pow(1 - t, 2.1);
      const sc = r.startScale + (r.endScale - r.startScale) * eased;
      const fade = (1 - t) * (1 - t) * r.peakOpacity;
      const wy = sampleWaveHeight(r.x, r.z, elapsedTime, loc.water.waves);
      _dummy.position.set(r.x, wy + 0.042, r.z);
      _dummy.rotation.set(0, 0, 0);
      // Shrink slightly along ring width visually at tail of life by flattening height
      _dummy.scale.set(sc, Math.max(0.05, fade), sc);
      _dummy.updateMatrix();
      rippleIM.setMatrixAt(rCount, _dummy.matrix);
      _color.setRGB(fade, fade, fade);
      rippleIM.setColorAt(rCount, _color);
      rCount++;
    }
    rippleIM.count = rCount;
    rippleIM.visible = rCount > 0;
    if (rCount > 0) {
      rippleIM.instanceMatrix.needsUpdate = true;
      if (rippleIM.instanceColor) rippleIM.instanceColor.needsUpdate = true;
    }

    // 7. Update Splash Droplets
    let dCount = 0;
    for (let i = 0; i < MAX_DROPLETS; i++) {
      const d = droplets[i];
      if (!d.active) continue;
      d.age += dt;
      if (d.age >= d.life) {
        d.active = false;
        continue;
      }
      d.vy -= 9.8 * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      d.z += d.vz * dt;
      const shrink = (1 - d.age / d.life) * d.scale;
      _dummy.position.set(d.x, d.y, d.z);
      _dummy.rotation.set(0, 0, 0);
      _dummy.scale.setScalar(Math.max(0.05, shrink));
      _dummy.updateMatrix();
      dropletIM.setMatrixAt(dCount++, _dummy.matrix);
    }
    dropletIM.count = dCount;
    dropletIM.visible = dCount > 0;
    if (dCount > 0) {
      dropletIM.instanceMatrix.needsUpdate = true;
    }
  };

  const getObservables = (): WildlifeObservable[] => {
    const out: WildlifeObservable[] = [];
    const cfg = TIER_WILDLIFE_SCALE[tier];
    const push = (speciesId: string, x: number, y: number, z: number, radius: number) => {
      const meta = WILDLIFE_SPECIES[speciesId];
      if (!meta) return;
      out.push({ speciesId, name: meta.name, note: meta.note, x, y, z, radius });
    };

    for (let i = 0; i < cfg.waterfowl; i++) {
      const w = waterfowl[i];
      if (!w.root.visible) continue;
      const wy = sampleWaveHeight(w.x, w.z, lastElapsedTime, loc.water.waves);
      push(w.speciesId, w.x, wy + 0.32, w.z, 0.62);
    }
    for (let i = 0; i < waterfowl.length; i++) {
      waterfowl[i].root.visible = i < cfg.waterfowl;
    }
    for (let i = 0; i < cfg.soaring; i++) {
      const b = soaringBirds[i];
      if (!b.root.visible) continue;
      push(b.speciesId, b.root.position.x, b.root.position.y, b.root.position.z, 1.25);
    }
    const dfCount = Math.min(cfg.dragonflies, 18);
    for (let i = 0; i < dfCount; i++) {
      const d = dragonflies[i];
      if (!d.root.visible) continue;
      push('dragonfly', d.x, d.y, d.z, 0.32);
    }
    const ffCount = Math.min(cfg.fireflies, 14);
    for (let i = 0; i < ffCount; i++) {
      const f = fireflyData[i];
      const t = lastElapsedTime * f.speed + f.phase;
      push(
        'firefly',
        f.bx + Math.sin(t * 0.83) * f.amp,
        f.by + Math.sin(t * 1.31 + 1.2) * (f.amp * 0.38),
        f.bz + Math.cos(t * 0.71 + 0.5) * f.amp,
        0.22
      );
    }
    for (let i = 0; i < cfg.land; i++) {
      const a = landAnimals[i];
      if (!a || !a.root.visible) continue;
      push(a.speciesId, a.x, a.y + (a.kind === 'deer' ? 1.12 : 0.82) * a.scale, a.z, 0.85);
    }
    return out;
  };

  const spawnSplash = (x: number, y: number, z: number, intensity = 1.0) => {
    const k = Math.max(0.25, Math.min(2.0, intensity));
    spawnRipple(x, z, 2.1 + k * 0.7, 0.16, 2.4 + k * 1.4, Math.min(0.9, 0.48 + k * 0.25));
    spawnRipple(x, z, 2.9 + k * 0.8, 0.08, 3.6 + k * 1.8, Math.min(0.75, 0.32 + k * 0.2));
    const count = Math.round(5 + k * 9);
    spawnDroplets(x, y, z, count);
  };

  const resolveWaterfowlCollision = (
    entityX: number,
    entityZ: number,
    entityRadius: number,
    viewerX: number,
    viewerZ: number,
    viewerHeading: number,
    entityVelX = 0,
    entityVelZ = 0
  ): WaterfowlCollisionResult => {
    const cfg = TIER_WILDLIFE_SCALE[tier];
    let ex = entityX;
    let ez = entityZ;
    let hit = false;
    let outNx = 0;
    let outNz = 0;
    let count = 0;

    for (let i = 0; i < cfg.waterfowl; i++) {
      const w = waterfowl[i];
      if (!w.root.visible) continue;
      const dx = ex - w.x;
      const dz = ez - w.z;
      const minD = entityRadius + w.radius;
      const dSq = dx * dx + dz * dz;
      if (dSq < minD * minD && dSq > 0.00001) {
        const d = Math.sqrt(dSq);
        const nx = dx / d;
        const nz = dz / d;
        const overlap = minD - d;

        // Share separation: solid waterfowl deflect the player/boat slightly while skittering briskly away
        ex += nx * overlap * 0.38;
        ez += nz * overlap * 0.38;
        w.x -= nx * (overlap * 0.62 + 0.08);
        w.z -= nz * (overlap * 0.62 + 0.08);

        // Keep displaced waterfowl out of dry ground
        if (sampler.heightAt(w.x, w.z) > -0.35) {
          w.x += nx * 0.14;
          w.z += nz * 0.14;
        }

        // Aim startled bird directly away from collision (+ slight forward shove momentum)
        const fleeX = -nx + entityVelX * 0.18;
        const fleeZ = -nz + entityVelZ * 0.18;
        w.targetAngle = Math.atan2(fleeX, fleeZ);
        w.angle = w.targetAngle;
        w.startleTimer = 1.6;

        if (w.bumpCooldown <= 0) {
          w.bumpCooldown = 1.25;
          const wy = sampleWaveHeight(w.x, w.z, uTime.value, loc.water.waves);
          spawnSplash(w.x, wy, w.z, 0.72);
          if (onWaterfowlBump) {
            const vdx = w.x - viewerX;
            const vdz = w.z - viewerZ;
            const dist = Math.hypot(vdx, vdz);
            const rightX = Math.cos(viewerHeading);
            const rightZ = -Math.sin(viewerHeading);
            const pan = Math.max(-0.95, Math.min(0.95, (vdx * rightX + vdz * rightZ) / Math.max(4, dist)));
            const distNorm = Math.max(0.1, Math.min(1, dist / 40));
            onWaterfowlBump(pan, distNorm);
          }
        }

        hit = true;
        outNx += nx;
        outNz += nz;
        count++;
      }
    }

    if (hit) {
      const nLen = Math.hypot(outNx, outNz) || 1;
      outNx /= nLen;
      outNz /= nLen;
    }

    return { x: ex, z: ez, hit, nx: outNx, nz: outNz, count };
  };

  const setQualityTier = (nextTier: QualityTier) => {
    if (nextTier === tier) return;
    tier = nextTier;
    applyTierCounts();
  };

  const setWeather = (mode: WeatherMode) => {
    weather = mode;
  };

  const dispose = () => {
    for (const d of disposables) {
      d.dispose();
    }
  };

  return {
    group,
    setQualityTier,
    setWeather,
    getObservables,
    spawnSplash,
    resolveWaterfowlCollision,
    update,
    dispose,
  };
}
