import * as THREE from 'three/webgpu';
import { float, uniform, vec3, sin, instanceIndex } from 'three/tsl';
import { LocationConfig, TerrainSampler } from './locations';
import { Obstacle } from './boat';
import { sampleWaveHeight } from './water';
import type { FootstepSurface } from './audio';

export type PlayerMode = 'boat' | 'land' | 'wading' | 'climbing' | 'swimming' | 'underwater';

export interface PlayerInput {
  forward: boolean;
  backward: boolean;
  left: boolean;
  right: boolean;
  jump: boolean;
  dive: boolean;
  sprint: boolean;
  touchThrottle: number;
  touchSteer: number;
}

export interface FootstepEvent {
  surface: FootstepSurface;
  intensity: number;
  sprinting: boolean;
  /** -1 = left foot, +1 = right foot (drives subtle stereo alternation) */
  side: -1 | 1;
  mode: PlayerMode;
  speed: number;
}

export interface PlayerStepCallbacks {
  onFootstep?: (step: FootstepEvent) => void;
  onJump?: (surface: FootstepSurface, wading: boolean) => void;
  onLand?: (surface: FootstepSurface, intensity: number) => void;
  onSplash?: (x: number, y: number, z: number, intensity: number) => void;
  onSwimStroke?: (underwater: boolean, intensity: number) => void;
  onSubmergeChange?: (submerged: boolean) => void;
  onBoatNudge?: (dx: number, dz: number, rollImpulse: number) => void;
  onWaterfowlCollide?: (
    x: number,
    z: number,
    radius: number,
    vx: number,
    vz: number
  ) => { x: number; z: number; hit: boolean };
}

export interface PlayerController {
  readonly group: THREE.Group;
  readonly active: boolean;
  readonly mode: PlayerMode;
  readonly position: THREE.Vector3;
  readonly eyePosition: THREE.Vector3;
  readonly yaw: number;
  readonly pitch: number;
  readonly speed: number;
  readonly surface: FootstepSurface;
  readonly underwaterDepth: number;
  readonly isSubmerged: boolean;
  readonly submergedFactor: number;
  readonly lensWetness: number;
  readonly breath: number;
  readonly stamina: number;
  readonly distToBoat: number;
  readonly canBoardBoat: boolean;
  enterFromBoat: (
    boatPos: THREE.Vector3,
    boatHeading: number,
    sampler: TerrainSampler,
    obstacles: Obstacle[],
    loc: LocationConfig,
    elapsedTime: number
  ) => { splashed: boolean; waveY: number };
  enterOnFoot: (
    x: number,
    z: number,
    faceYaw: number,
    sampler: TerrainSampler,
    loc: LocationConfig,
    elapsedTime: number,
    boatPos: THREE.Vector3
  ) => void;
  returnToBoat: () => void;
  restAtCamp: () => void;
  addLook: (dx: number, dy: number) => void;
  setTouchInput: (throttle: number, steer: number) => void;
  update: (
    dt: number,
    elapsedTime: number,
    loc: LocationConfig,
    sampler: TerrainSampler,
    obstacles: Obstacle[],
    boatPos: THREE.Vector3,
    boatHeading: number,
    input: PlayerInput,
    camera: THREE.PerspectiveCamera,
    callbacks: PlayerStepCallbacks
  ) => void;
  dispose: () => void;
}

interface BubbleState {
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
  phase: number;
}

const EYE_HEIGHT_STANDING = 1.66;
const EYE_HEIGHT_CLIMBING = 1.32;
const EYE_HEIGHT_SWIMMING = 0.24;
const PLAYER_RADIUS = 0.42;
const GRAVITY = 17.5;
const JUMP_SPEED_LAND = 6.2;
const MAX_BUBBLES = 76;
const MOTE_COUNT = 220;
/** Maximum coastline distance at which E steps the player directly onto dry land/wading shore. */
export const STEP_ASHORE_DISTANCE = 7.0;
const BOARD_BOAT_DISTANCE = 7.2;

export interface ShoreExitInfo {
  available: boolean;
  x: number;
  z: number;
  y: number;
  dist: number;
  wading: boolean;
}

/**
 * Finds the nearest walkable shoreline point (dry bank or ankle-deep margin) reachable from the boat.
 * Used both for the context-aware "Go ashore" / "Swim" prompt and for realistic boat exit placement.
 */
export function findShoreExit(
  boatPos: THREE.Vector3,
  sampler: TerrainSampler,
  obstacles: Obstacle[],
  loc: LocationConfig,
  elapsedTime: number,
  maxDist = 16,
  angles = 24,
  step = 0.8,
  maxDepth = 0.72,
  obstaclePad = 0.72,
  maxSlope = 0.62
): ShoreExitInfo {
  let best: ShoreExitInfo | null = null;
  let bestScore = Infinity;

  for (let ai = 0; ai < angles; ai++) {
    const ang = (ai / angles) * Math.PI * 2;
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    for (let d = 2.0; d <= maxDist; d += step) {
      const x = boatPos.x + ca * d;
      const z = boatPos.z + sa * d;
      if (Math.hypot(x, z) > loc.maxDistanceFromOrigin + 22) break;
      const ground = sampler.heightAt(x, z);
      const wave = sampleWaveHeight(x, z, elapsedTime, loc.water.waves);
      const depth = wave - ground;
      // Allow dry bank and knee/waist-deep wading shelves right off the boat's beaching depth
      if (depth > maxDepth) continue;
      if (sampler.slopeAt(x, z) > maxSlope) continue;

      let blocked = false;
      for (let i = 0; i < obstacles.length; i++) {
        const ob = obstacles[i];
        const dx = x - ob.x;
        const dz = z - ob.z;
        const r = ob.radius + obstaclePad;
        if (dx * dx + dz * dz < r * r) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;

      const wading = depth > 0.06;
      const score = d + (wading ? 1.2 : 0);
      if (score < bestScore) {
        bestScore = score;
        best = { available: true, x, z, y: ground, dist: d, wading };
      }
      // Nearest valid spot along this ray is all we need
      break;
    }
  }

  return best ?? { available: false, x: boatPos.x, z: boatPos.z, y: 0, dist: Infinity, wading: false };
}

export interface TrailheadInfo {
  shoreX: number;
  shoreZ: number;
  shoreY: number;
  yaw: number;
  boatX: number;
  boatZ: number;
  heading: number;
}

/**
 * Finds a walkable shoreline trailhead near the location's scenic spawn and a navigable
 * boat anchorage a few metres offshore, letting every location start as an on-foot expedition
 * with the boat moored within boarding distance.
 */
export function findTrailhead(
  loc: LocationConfig,
  sampler: TerrainSampler,
  obstacles: Obstacle[],
  elapsedTime: number
): TrailheadInfo | null {
  const origin = new THREE.Vector3(loc.spawnX, 0, loc.spawnZ);
  // Stay comfortably above the highest wave crest so every expedition genuinely starts on dry land
  // (never ankle-deep in the shallows) with a clean view of the moored boat and the basin beyond.
  const waveMax = loc.water.waves.reduce((sum, w) => sum + w.amplitude, 0);
  let shore = findShoreExit(origin, sampler, obstacles, loc, elapsedTime, 180, 48, 2.2, -waveMax - 0.05, 1.15, 0.34);
  if (!shore.available) {
    shore = findShoreExit(origin, sampler, obstacles, loc, elapsedTime, 180, 48, 2.2, 0.0, 1.05, 0.42);
  }
  if (!shore.available) {
    shore = findShoreExit(origin, sampler, obstacles, loc, elapsedTime, 180, 48, 2.2, 0.12, 0.95, 0.55);
  }
  if (!shore.available) {
    shore = findShoreExit(origin, sampler, obstacles, loc, elapsedTime, 180, 48, 2.2, 0.5, 0.8, 0.62);
  }
  if (!shore.available) return null;
  // Start facing across the water toward the moored boat and the scenic basin beyond
  const walkingYaw = (dx: number, dz: number): number => Math.atan2(-dx, -dz);

  const tryAnchor = (dx: number, dz: number): TrailheadInfo | null => {
    for (let d = 4.4; d <= 12.5; d += 0.55) {
      const x = shore.x + dx * d;
      const z = shore.z + dz * d;
      const ground = sampler.heightAt(x, z);
      const wave = sampleWaveHeight(x, z, elapsedTime, loc.water.waves);
      const depth = wave - ground;
      if (depth < 1.0 || depth > 6.5) continue;

      // Boat points waterward (away from the trailhead)
      const heading = Math.atan2(-dx, -dz);
      const hx = -Math.sin(heading);
      const hz = -Math.cos(heading);
      for (const off of [-2.15, 0, 2.15]) {
        const px = x + hx * off;
        const pz = z + hz * off;
        const ph = sampler.heightAt(px, pz);
        const pw = sampleWaveHeight(px, pz, elapsedTime, loc.water.waves);
        if (pw - ph < 0.86) continue;
      }
      const bowH = sampler.heightAt(x + hx * 2.15, z + hz * 2.15);
      const bowW = sampleWaveHeight(x + hx * 2.15, z + hz * 2.15, elapsedTime, loc.water.waves);
      const sternH = sampler.heightAt(x - hx * 2.15, z - hz * 2.15);
      const sternW = sampleWaveHeight(x - hx * 2.15, z - hz * 2.15, elapsedTime, loc.water.waves);
      if (bowW - bowH < 0.86 || sternW - sternH < 0.86) continue;

      let blocked = false;
      for (let i = 0; i < obstacles.length; i++) {
        const ob = obstacles[i];
        const ox = x - ob.x;
        const oz = z - ob.z;
        const r = ob.radius + 2.2;
        if (ox * ox + oz * oz < r * r) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;
      return {
        shoreX: shore.x,
        shoreZ: shore.z,
        shoreY: shore.y,
        yaw: walkingYaw(dx, dz),
        boatX: x,
        boatZ: z,
        heading,
      };
    }
    return null;
  };

  // Prefer heading toward original open-water spawn, then try all directions around the shore
  const sdx = origin.x - shore.x;
  const sdz = origin.z - shore.z;
  const sl = Math.hypot(sdx, sdz);
  if (sl > 0.5) {
    const res = tryAnchor(sdx / sl, sdz / sl);
    if (res) return res;
  }
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2 + 0.3;
    const res = tryAnchor(Math.cos(a), Math.sin(a));
    if (res) return res;
  }
  return null;
}

const _dummy = new THREE.Object3D();
const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _lookTarget = new THREE.Vector3();

/**
 * Resolves the surface under the player's boots for layered footstep synthesis.
 * Mirrors the terrain shader's snow line / wet bank / rock-slope logic so audio matches the visuals.
 */
function detectFootSurface(
  loc: LocationConfig,
  x: number,
  z: number,
  height: number,
  slope: number,
  mode: PlayerMode,
  waterDepth: number
): FootstepSurface {
  if (mode === 'climbing') return 'rock';
  if (mode === 'wading') {
    return loc.biome === 'swamp' && waterDepth < 0.28 ? 'mud' : 'shallowWater';
  }
  // Snow fields above the location's snow line (Frostpeak is snowbound nearly to the waterline)
  const snowCut = loc.id === 'frostpeak-basin' ? 0.55 : loc.terrain.snowElevation - 2.0;
  if (height > snowCut && slope < 0.64) return 'snow';
  if (loc.biome === 'swamp') {
    if (height < 0.68 && slope < 0.32) return 'mud';
    const n = Math.sin(x * 0.21 + loc.seed) + Math.sin(z * 0.27 - x * 0.11 + loc.seed * 0.7) * 0.6;
    return n > 0.1 ? 'grass' : 'soil';
  }
  if (slope > 0.5) return 'rock';
  // Cobble/gravel margins rimming the lake and steeper loose scree slopes
  if (slope > 0.34 || height < 0.64) return 'gravel';
  const n =
    Math.sin(x * 0.21 + loc.seed) * 0.5 +
    Math.sin(z * 0.27 - x * 0.11 + loc.seed * 0.7) * 0.3 +
    Math.sin((x + z) * 0.63 + loc.seed * 0.3) * 0.2;
  if (n > 0.12) return 'grass';
  if (n < -0.3) return 'soil';
  return 'gravel';
}

/**
 * First-person on-foot, wading, jumping, surface swimming & infinite-breath underwater diving controller.
 * Includes rock/log stepping, solid obstacle & duck collision, boat hull collision,
 * rising sunlit air bubbles, and suspended underwater plankton/silt motes.
 */
export function createPlayerController(): PlayerController {
  const group = new THREE.Group();
  group.name = 'player_fx';

  const disposables: Array<{ dispose: () => void }> = [];

  // ---------------------------------------------------------------------------
  // 1. Rising Translucent Underwater Air Bubbles (pure TSL, zero external assets)
  // ---------------------------------------------------------------------------
  const bubbleGeo = new THREE.SphereGeometry(0.036, 10, 8);
  const bubbleMat = new THREE.MeshPhysicalNodeMaterial();
  bubbleMat.color = new THREE.Color('#dff4f8');
  bubbleMat.transparent = true;
  bubbleMat.opacity = 0.42;
  bubbleMat.roughness = 0.04;
  bubbleMat.metalness = 0.1;
  bubbleMat.clearcoat = 1.0;
  bubbleMat.clearcoatRoughness = 0.02;
  bubbleMat.depthWrite = false;
  disposables.push(bubbleGeo, bubbleMat);

  const bubbleIM = new THREE.InstancedMesh(bubbleGeo, bubbleMat, MAX_BUBBLES);
  bubbleIM.frustumCulled = false;
  bubbleIM.renderOrder = 5;
  bubbleIM.count = 0;
  group.add(bubbleIM);

  const bubbles: BubbleState[] = Array.from({ length: MAX_BUBBLES }, () => ({
    active: false,
    x: 0,
    y: -999,
    z: 0,
    vx: 0,
    vy: 0,
    vz: 0,
    age: 0,
    life: 1.5,
    scale: 1,
    phase: 0,
  }));
  let bubbleCursor = 0;
  let bubbleEmitTimer = 0;

  const spawnBubble = (x: number, y: number, z: number, speedScale = 1.0, scaleMul = 1.0) => {
    const b = bubbles[bubbleCursor];
    bubbleCursor = (bubbleCursor + 1) % MAX_BUBBLES;
    b.active = true;
    b.x = x + (Math.random() - 0.5) * 0.28;
    b.y = y + (Math.random() - 0.5) * 0.16;
    b.z = z + (Math.random() - 0.5) * 0.28;
    b.vx = (Math.random() - 0.5) * 0.18;
    b.vy = (0.55 + Math.random() * 0.75) * speedScale;
    b.vz = (Math.random() - 0.5) * 0.18;
    b.age = 0;
    b.life = 1.2 + Math.random() * 1.4;
    b.scale = (0.45 + Math.random() * 1.1) * scaleMul;
    b.phase = Math.random() * Math.PI * 2;
  };

  // ---------------------------------------------------------------------------
  // 2. Sunlit Suspended Underwater Silt / Plankton Motes (wraps smoothly around camera!)
  // ---------------------------------------------------------------------------
  const uTime = uniform(0);
  const uMoteOpacity = uniform(0.0);
  const moteGeo = new THREE.SphereGeometry(0.014, 5, 4);
  const moteMat = new THREE.MeshBasicNodeMaterial();
  moteMat.transparent = true;
  moteMat.depthWrite = false;
  moteMat.blending = THREE.AdditiveBlending;
  moteMat.colorNode = vec3(0.58, 0.76, 0.74).mul(
    sin(uTime.mul(0.8).add(float(instanceIndex).mul(1.73))).mul(0.28).add(0.72)
  );
  moteMat.opacityNode = uMoteOpacity.mul(
    sin(uTime.mul(0.6).add(float(instanceIndex).mul(2.39))).mul(0.25).add(0.6)
  );
  disposables.push(moteGeo, moteMat);

  const moteIM = new THREE.InstancedMesh(moteGeo, moteMat, MOTE_COUNT);
  moteIM.frustumCulled = false;
  moteIM.renderOrder = 4;
  moteIM.visible = false;
  group.add(moteIM);

  const moteOffsets = new Float32Array(MOTE_COUNT * 3);
  const moteSpeeds = new Float32Array(MOTE_COUNT);
  const moteScales = new Float32Array(MOTE_COUNT);
  const MOTE_SPAN = 14;
  for (let i = 0; i < MOTE_COUNT; i++) {
    moteOffsets[i * 3] = Math.random() * MOTE_SPAN;
    moteOffsets[i * 3 + 1] = Math.random() * 7;
    moteOffsets[i * 3 + 2] = Math.random() * MOTE_SPAN;
    moteSpeeds[i] = 0.08 + Math.random() * 0.22;
    moteScales[i] = 0.55 + Math.random() * 1.15;
  }

  // ---------------------------------------------------------------------------
  // State
  // ---------------------------------------------------------------------------
  let active = false;
  let mode: PlayerMode = 'boat';
  const position = new THREE.Vector3(); // Feet position on land / body center in water
  const eyePosition = new THREE.Vector3();
  const velocity = new THREE.Vector3();
  let yaw = 0;
  let pitch = -0.06;
  let speed = 0;
  let grounded = false;
  let coyoteTimer = 0;
  let jumpCooldown = 0;
  let bobPhase = 0;
  let stepAcc = 0;
  let strokeAcc = 0;
  let wasSubmerged = false;
  let submergedFactor = 0;
  let underwaterDepth = 0;
  let lensWetness = 0;
  let distToBoat = 0;
  let landingSquash = 0;
  let touchThrottle = 0;
  let touchSteer = 0;
  let breath = 1;
  let stamina = 1;
  let stepSide: -1 | 1 = 1;
  let currentSurface: FootstepSurface = 'soil';

  const isPositionClear = (
    x: number,
    z: number,
    obstacles: Obstacle[],
    pad: number
  ): boolean => {
    for (let i = 0; i < obstacles.length; i++) {
      const ob = obstacles[i];
      const dx = x - ob.x;
      const dz = z - ob.z;
      const r = ob.radius + PLAYER_RADIUS + pad;
      if (dx * dx + dz * dz < r * r) return false;
    }
    return true;
  };

  const enterFromBoat: PlayerController['enterFromBoat'] = (
    boatPos,
    boatHeading,
    sampler,
    obstacles,
    loc,
    elapsedTime
  ) => {
    active = true;
    const rightX = Math.cos(boatHeading);
    const rightZ = -Math.sin(boatHeading);
    const fwdX = -Math.sin(boatHeading);
    const fwdZ = -Math.cos(boatHeading);

    // Context-aware exit: near a bank, step ashore and explore on foot; otherwise slip into the water to swim.
    const shore = findShoreExit(boatPos, sampler, obstacles, loc, elapsedTime, STEP_ASHORE_DISTANCE, 28, 0.65);
    const steppingAshore = shore.available;

    let spawnX: number;
    let spawnZ: number;
    let spawnYaw: number;

    if (steppingAshore) {
      spawnX = shore.x;
      spawnZ = shore.z;
      // Face inland (away from the boat)
      spawnYaw = Math.atan2(-(shore.x - boatPos.x), -(shore.z - boatPos.z));
    } else {
      // Open water: enter beside the boat, preferring the side facing the nearest distant shore
      const farShore = findShoreExit(boatPos, sampler, obstacles, loc, elapsedTime, 20, 24, 0.9);
      const candidates: Array<[number, number]> = [];
      if (farShore.available) {
        const dx = farShore.x - boatPos.x;
        const dz = farShore.z - boatPos.z;
        const dl = Math.max(0.001, Math.hypot(dx, dz));
        candidates.push([boatPos.x + (dx / dl) * 2.25, boatPos.z + (dz / dl) * 2.25]);
      }
      candidates.push(
        [boatPos.x + rightX * 2.25, boatPos.z + rightZ * 2.25],
        [boatPos.x - rightX * 2.25, boatPos.z - rightZ * 2.25],
        [boatPos.x - fwdX * 3.45, boatPos.z - fwdZ * 3.45],
        [boatPos.x + fwdX * 3.35, boatPos.z + fwdZ * 3.35]
      );
      spawnX = candidates[0][0];
      spawnZ = candidates[0][1];
      for (const [cx, cz] of candidates) {
        if (isPositionClear(cx, cz, obstacles, 0.2)) {
          spawnX = cx;
          spawnZ = cz;
          break;
        }
      }
      if (farShore.available) {
        spawnYaw = Math.atan2(-(farShore.x - boatPos.x), -(farShore.z - boatPos.z));
      } else {
        spawnYaw = boatHeading - Math.PI * 0.5;
      }
    }

    const groundY = sampler.heightAt(spawnX, spawnZ);
    const waveY = sampleWaveHeight(spawnX, spawnZ, elapsedTime, loc.water.waves);
    const waterDepth = Math.max(0, waveY - groundY);
    const inDeepWater = !steppingAshore && waterDepth > 1.05;

    yaw = spawnYaw;
    pitch = inDeepWater ? -0.06 : -0.04;
    bobPhase = 0;
    stepAcc = 0;
    stepSide = 1;
    strokeAcc = 0;
    breath = 1;
    stamina = 1;
    wasSubmerged = false;
    submergedFactor = 0;
    landingSquash = 0;
    jumpCooldown = 0.22;

    if (steppingAshore) {
      position.set(spawnX, groundY, spawnZ);
      velocity.set(0, 0, 0);
      grounded = true;
      mode = waterDepth > 0.08 ? 'wading' : 'land';
      lensWetness = 0;
    } else if (inDeepWater) {
      // Slip gently off the gunwale into the water and float up to the surface
      position.set(spawnX, waveY - 0.14, spawnZ);
      velocity.set(-Math.sin(spawnYaw) * 1.15, 0.25, -Math.cos(spawnYaw) * 1.15);
      grounded = false;
      mode = 'swimming';
      lensWetness = 0.72;
      for (let i = 0; i < 10; i++) {
        spawnBubble(spawnX, waveY - 0.3, spawnZ, 0.85, 1.0);
      }
    } else {
      // Shallow water near shore: wade in
      position.set(spawnX, Math.max(groundY, waveY - 0.3), spawnZ);
      velocity.set(0, 0, 0);
      grounded = true;
      mode = waterDepth > 0.08 ? 'wading' : 'land';
      lensWetness = 0;
    }

    eyePosition.set(
      position.x,
      position.y + (mode === 'swimming' ? EYE_HEIGHT_SWIMMING + 0.4 : EYE_HEIGHT_STANDING),
      position.z
    );
    distToBoat = Math.hypot(position.x - boatPos.x, position.z - boatPos.z);
    return { splashed: !steppingAshore && waterDepth > 0.22, waveY };
  };

  const enterOnFoot: PlayerController['enterOnFoot'] = (
    x,
    z,
    faceYaw,
    sampler,
    loc,
    elapsedTime,
    boatPos
  ) => {
    active = true;
    const groundY = sampler.heightAt(x, z);
    const waveY = sampleWaveHeight(x, z, elapsedTime, loc.water.waves);
    const depth = Math.max(0, waveY - groundY);
    yaw = faceYaw;
    pitch = -0.03;
    bobPhase = 0;
    stepAcc = 0;
    stepSide = 1;
    strokeAcc = 0;
    breath = 1;
    stamina = 1;
    wasSubmerged = false;
    submergedFactor = 0;
    landingSquash = 0;
    jumpCooldown = 0;
    lensWetness = 0;
    position.set(x, groundY, z);
    velocity.set(0, 0, 0);
    grounded = true;
    mode = depth > 0.14 ? 'wading' : 'land';
    eyePosition.set(x, groundY + EYE_HEIGHT_STANDING, z);
    distToBoat = Math.hypot(x - boatPos.x, z - boatPos.z);
  };

  const restAtCamp = () => {
    stamina = 1;
    breath = 1;
  };

  const returnToBoat = () => {
    active = false;
    mode = 'boat';
    velocity.set(0, 0, 0);
    speed = 0;
    wasSubmerged = false;
    submergedFactor = 0;
    underwaterDepth = 0;
    lensWetness = 0;
    breath = 1;
    stamina = 1;
    moteIM.visible = false;
    bubbleIM.count = 0;
  };

  const addLook = (dx: number, dy: number) => {
    yaw -= dx * 0.0046;
    pitch = THREE.MathUtils.clamp(pitch - dy * 0.0042, -1.42, 1.42);
  };

  const setTouchInput = (throttle: number, steer: number) => {
    touchThrottle = throttle;
    touchSteer = steer;
  };

  const update: PlayerController['update'] = (
    dt,
    elapsedTime,
    loc,
    sampler,
    obstacles,
    boatPos,
    boatHeading,
    input,
    camera,
    callbacks
  ) => {
    const clampedDt = Math.min(0.05, Math.max(0.001, dt));
    uTime.value = elapsedTime;

    // Slowly fade any lingering camera lens droplets even after re-boarding
    if (!active) {
      lensWetness = Math.max(0, lensWetness - clampedDt * 0.35);
      return;
    }

    jumpCooldown = Math.max(0, jumpCooldown - clampedDt);
    landingSquash = THREE.MathUtils.damp(landingSquash, 0, 9.0, clampedDt);

    const waveY = sampleWaveHeight(position.x, position.z, elapsedTime, loc.water.waves);
    const groundAtFeet = sampler.heightAt(position.x, position.z);

    // Determine standable support height (terrain + standable boulders/logs/knees beneath feet!)
    let supportY = groundAtFeet;
    for (let i = 0; i < obstacles.length; i++) {
      const ob = obstacles[i];
      if (ob.topY === undefined || ob.kind === 'tree') continue;
      const dx = position.x - ob.x;
      const dz = position.z - ob.z;
      const r = ob.radius * 0.92 + 0.16;
      if (dx * dx + dz * dz < r * r && ob.topY <= position.y + 0.52 && ob.topY > supportY) {
        supportY = ob.topY;
      }
    }

    const waterDepthAtPos = Math.max(0, waveY - supportY);
    const moveFwdInput = (input.forward ? 1 : 0) - (input.backward ? 1 : 0) + (Math.abs(touchThrottle) > 0.05 ? touchThrottle : 0);
    const moveStrafeInput = (input.right ? 1 : 0) - (input.left ? 1 : 0) + (Math.abs(touchSteer) > 0.05 ? touchSteer : 0);
    const hasMove = Math.abs(moveFwdInput) > 0.04 || Math.abs(moveStrafeInput) > 0.04;

    // Horizontal camera-basis directions
    _fwd.set(-Math.sin(yaw), 0, -Math.cos(yaw));
    _right.set(Math.cos(yaw), 0, -Math.sin(yaw));

    let moveX = _fwd.x * moveFwdInput + _right.x * moveStrafeInput;
    let moveZ = _fwd.z * moveFwdInput + _right.z * moveStrafeInput;
    const mLen = Math.hypot(moveX, moveZ);
    if (mLen > 1) {
      moveX /= mLen;
      moveZ /= mLen;
    }

    // Terrain steepness directly ahead along the current movement direction (for hiking slowdown & climbing)
    let probeSlopeAhead = 0;
    if (mLen > 0.05) {
      const pnx = moveX / mLen;
      const pnz = moveZ / mLen;
      const probeH = sampler.heightAt(position.x + pnx * 0.75, position.z + pnz * 0.75);
      probeSlopeAhead = (probeH - supportY) / 0.75;
    }
    const slopeAtFeet = sampler.slopeAt(position.x, position.z);

    // Determine player movement mode with coherent land ↔ climb ↔ wade ↔ surface-swim ↔ dive transitions
    const prevMode = mode;
    const overHeadDepth = waterDepthAtPos > 1.05;
    const wasGroundMode = prevMode === 'land' || prevMode === 'wading' || prevMode === 'climbing';
    const isDivingIntent = input.dive || pitch < -0.38 || velocity.y < -0.65;
    const onDryGround = waterDepthAtPos < 0.14;

    if (prevMode === 'underwater') {
      // Surface once the eyes break the waterline (exhausted breath forces an ascent in the physics below)
      if (eyePosition.y > waveY - 0.04) {
        mode = waterDepthAtPos > 0.82 ? 'swimming' : waterDepthAtPos > 0.14 ? 'wading' : 'land';
      } else {
        mode = 'underwater';
      }
    } else if (prevMode === 'swimming') {
      if (!overHeadDepth && waterDepthAtPos < 0.86) {
        // Reached the shallows — stand up and start wading / walking
        mode = waterDepthAtPos > 0.14 ? 'wading' : 'land';
      } else if (eyePosition.y < waveY - 0.06 && isDivingIntent) {
        mode = 'underwater';
      } else if (eyePosition.y < waveY - 0.6) {
        mode = 'underwater';
      } else {
        mode = 'swimming';
      }
    } else if (prevMode === 'climbing') {
      // Stay on the rock face while it remains steep; step onto flat ground or stamina exhausted releases the climb
      if (stamina <= 0.002 || slopeAtFeet < 0.16 || !onDryGround) {
        mode = waterDepthAtPos > 0.14 ? 'wading' : 'land';
      } else {
        mode = 'climbing';
      }
    } else {
      // On foot / wading: stepping into over-head-deep water starts swimming at the surface
      if (overHeadDepth) {
        mode = 'swimming';
      } else if (
        grounded &&
        onDryGround &&
        hasMove &&
        moveFwdInput > 0.08 &&
        probeSlopeAhead > 0.95 &&
        probeSlopeAhead < 3.6 &&
        stamina > 0.03
      ) {
        // Steep rock ahead → switch into rock-climbing mode automatically
        mode = 'climbing';
      } else if (waterDepthAtPos > 0.14 && position.y <= waveY + 0.18) {
        mode = 'wading';
      } else {
        mode = 'land';
      }
    }

    if (mode === 'land' || mode === 'wading' || mode === 'climbing') {
      currentSurface = detectFootSurface(
        loc,
        position.x,
        position.z,
        supportY,
        slopeAtFeet,
        mode,
        waterDepthAtPos
      );
    }

    if (wasGroundMode && mode === 'swimming') {
      // Walking off a drop-off: pop up to the surface instead of sinking straight to the lake bed
      position.y = Math.max(position.y, waveY - 0.32);
      velocity.y = Math.max(velocity.y, 1.25);
      grounded = false;
      lensWetness = Math.max(lensWetness, 0.5);
      callbacks.onSplash?.(position.x, waveY, position.z, 0.6);
    }
    if (prevMode === 'swimming' && (mode === 'wading' || mode === 'land')) {
      grounded = true;
    }

    // Breath-hold meter: drains underwater (faster when sprinting), recovers quickly when breathing air
    if (mode === 'underwater') {
      breath = Math.max(0, breath - clampedDt / (input.sprint && stamina > 0.03 ? 20 : 30));
    } else {
      breath = Math.min(1, breath + clampedDt / 2.2);
    }

    // -------------------------------------------------------------------------
    // Mode-specific Physics & Kinematics
    // -------------------------------------------------------------------------
    if (mode === 'land' || mode === 'wading') {
      const wadingSlow = mode === 'wading' ? THREE.MathUtils.lerp(1.0, 0.56, Math.min(1, waterDepthAtPos / 0.88)) : 1.0;
      // Uphill hiking slows you down realistically; sprinting requires stamina
      const slopeSlow = mode === 'land' ? 1 / (1 + Math.min(1.2, slopeAtFeet * 1.5)) : 1.0;
      const canSprint = input.sprint && stamina > 0.03;
      const targetSpd = (canSprint ? 5.9 : 3.55) * wadingSlow * slopeSlow;
      if (canSprint && hasMove && grounded) {
        stamina = Math.max(0, stamina - clampedDt * (mode === 'wading' ? 0.1 : 0.135));
      } else if (grounded) {
        stamina = Math.min(1, stamina + clampedDt * (hasMove ? 0.15 : 0.26));
      }
      const desiredVx = moveX * targetSpd;
      const desiredVz = moveZ * targetSpd;
      const accel = grounded ? 11.5 : 4.2;

      velocity.x = THREE.MathUtils.damp(velocity.x, desiredVx, accel, clampedDt);
      velocity.z = THREE.MathUtils.damp(velocity.z, desiredVz, accel, clampedDt);

      // Jump with gentle coyote time
      if (grounded) coyoteTimer = 0.14;
      else coyoteTimer = Math.max(0, coyoteTimer - clampedDt);

      if (input.jump && coyoteTimer > 0 && jumpCooldown <= 0) {
        velocity.y = JUMP_SPEED_LAND * (mode === 'wading' ? 0.92 : 1.0);
        grounded = false;
        coyoteTimer = 0;
        jumpCooldown = 0.28;
        callbacks.onJump?.(currentSurface, mode === 'wading');
        if (mode === 'wading') {
          callbacks.onSplash?.(position.x, waveY, position.z, 0.65);
        }
      }

      velocity.y -= GRAVITY * clampedDt;
      position.y += velocity.y * clampedDt;

      if (position.y <= supportY) {
        if (!grounded && velocity.y < -3.2) {
          landingSquash = Math.min(0.22, Math.abs(velocity.y) * 0.021);
          if (mode === 'wading') {
            callbacks.onSplash?.(position.x, waveY, position.z, Math.min(1.5, Math.abs(velocity.y) * 0.18));
          } else {
            callbacks.onLand?.(currentSurface, Math.min(1.25, Math.abs(velocity.y) * 0.17));
          }
        }
        position.y = supportY;
        velocity.y = 0;
        grounded = true;
      } else if (position.y > supportY + 0.08) {
        grounded = false;
      }

      // Soft step-up for gentle uneven banks
      if (grounded && groundAtFeet > position.y && groundAtFeet - position.y < 0.36) {
        position.y = groundAtFeet;
      }

      // Footsteps & wading slosh cadence. bobPhase is locked to the real stride cycle so the
      // camera's vertical weight shift and the audible footfalls land on the exact same beat.
      const horizSpeed = Math.hypot(velocity.x, velocity.z);
      if (grounded && horizSpeed > 0.3) {
        const stride =
          (canSprint && input.sprint ? 1.9 : 1.5) * (mode === 'wading' ? 1.24 : 1.0);
        const stepFreq = horizSpeed / stride;
        bobPhase += clampedDt * stepFreq * Math.PI * 2;
        stepAcc += clampedDt * horizSpeed;
        if (stepAcc >= stride) {
          stepAcc -= stride;
          stepSide = stepSide === 1 ? -1 : 1;
          callbacks.onFootstep?.({
            surface: currentSurface,
            intensity: Math.min(1.0, horizSpeed / 5.2),
            sprinting: canSprint && input.sprint,
            side: stepSide,
            mode,
            speed: horizSpeed,
          });
          if (mode === 'wading') {
            callbacks.onSplash?.(position.x, waveY, position.z, 0.24);
          }
        }
      }
    } else if (mode === 'climbing') {
      // Rock / mountain climbing: adhere to steep terrain, move along the face, drain stamina
      grounded = true;
      const climbSpd = input.sprint && stamina > 0.15 ? 1.65 : 1.25;
      velocity.x = THREE.MathUtils.damp(velocity.x, moveX * climbSpd, 8.0, clampedDt);
      velocity.z = THREE.MathUtils.damp(velocity.z, moveZ * climbSpd, 8.0, clampedDt);
      if (input.jump) {
        // Short upward pull-up lunge while stamina allows
        position.y += 0.45 * clampedDt;
        stamina = Math.max(0, stamina - clampedDt * 0.035);
      }
      if (hasMove) {
        stamina = Math.max(0, stamina - clampedDt * (input.sprint ? 0.075 : 0.055));
        const spdNow = Math.hypot(velocity.x, velocity.z);
        if (spdNow > 0.25) {
          bobPhase += clampedDt * (spdNow * 2.4 + 1.5);
          stepAcc += clampedDt * spdNow;
          if (stepAcc >= 1.05) {
            stepAcc = 0;
            stepSide = stepSide === 1 ? -1 : 1;
            callbacks.onFootstep?.({
              surface: 'rock',
              intensity: 0.52,
              sprinting: input.sprint,
              side: stepSide,
              mode: 'climbing',
              speed: spdNow,
            });
          }
        }
      } else {
        // Catching your breath while hanging on the wall recovers slowly
        stamina = Math.min(1, stamina + clampedDt * 0.07);
        bobPhase += clampedDt * 0.8;
      }
    } else {
      // Swimming on surface OR 3D underwater diving
      grounded = false;
      const inDeepDive = mode === 'underwater';
      const canSwimSprint = input.sprint && stamina > 0.03;
      const swimSpd = canSwimSprint
        ? inDeepDive ? 3.85 : 3.45
        : inDeepDive ? 2.45 : 2.25;
      if (canSwimSprint && hasMove) {
        stamina = Math.max(0, stamina - clampedDt * (inDeepDive ? 0.10 : 0.12));
      } else {
        stamina = Math.min(1, stamina + clampedDt * (inDeepDive ? 0.025 : 0.1));
      }

      // Full 3D look-directed thrust while diving underwater
      let targetVx = moveX * swimSpd;
      let targetVz = moveZ * swimSpd;
      let targetVy = 0;

      if (inDeepDive) {
        // Looking up/down while kicking forward glides naturally through the water column
        const pitchCos = Math.cos(pitch);
        const pitchSin = Math.sin(pitch);
        if (Math.abs(moveFwdInput) > 0.04) {
          targetVx = (_fwd.x * pitchCos * moveFwdInput + _right.x * moveStrafeInput) * swimSpd;
          targetVz = (_fwd.z * pitchCos * moveFwdInput + _right.z * moveStrafeInput) * swimSpd;
          targetVy = pitchSin * moveFwdInput * swimSpd * 0.92;
        }
        if (input.jump) targetVy += 2.5 * (input.sprint ? 1.2 : 1.0);
        if (input.dive) targetVy -= 2.35 * (input.sprint ? 1.2 : 1.0);
        // Out of breath → natural buoyancy lifts you gently to the surface
        if (breath <= 0.001) targetVy = Math.max(targetVy, 2.35);
        // Gentle neutral buoyancy keeps you calmly suspended when not actively swimming
        if (!hasMove && !input.jump && !input.dive && breath > 0.001) {
          targetVy = Math.sin(elapsedTime * 1.1) * 0.05;
        }
        velocity.x = THREE.MathUtils.damp(velocity.x, targetVx, 4.4, clampedDt);
        velocity.z = THREE.MathUtils.damp(velocity.z, targetVz, 4.4, clampedDt);
        velocity.y = THREE.MathUtils.damp(velocity.y, targetVy, 4.8, clampedDt);
      } else {
        // Surface swimming: body floats along the actual moving wave surface with gentle stroke surge
        const strokeSurge = hasMove ? 1.0 + Math.sin(bobPhase * 2.0) * 0.08 : 1.0;
        velocity.x = THREE.MathUtils.damp(velocity.x, targetVx * strokeSurge, 3.8, clampedDt);
        velocity.z = THREE.MathUtils.damp(velocity.z, targetVz * strokeSurge, 3.8, clampedDt);

        const floatTargetY = waveY - 0.14;
        if (input.dive) {
          // Purposeful duck-dive beneath the surface
          velocity.y = THREE.MathUtils.damp(velocity.y, -2.9, 6.0, clampedDt);
        } else if (position.y > waveY + 0.12) {
          // Entering from a drop or falling back under gravity
          velocity.y -= GRAVITY * clampedDt;
        } else {
          // Buoyant spring pulling calmly back to the moving wave surface
          const buoyErr = floatTargetY - position.y;
          velocity.y += buoyErr * 17.0 * clampedDt;
          velocity.y = THREE.MathUtils.damp(velocity.y, 0, 5.4, clampedDt);
        }

        // Also duck under by looking steeply downward and pressing forward
        if (moveFwdInput > 0.25 && pitch < -0.52) {
          velocity.y = Math.min(velocity.y, -1.8);
        }
      }

      position.y += velocity.y * clampedDt;

      // Detect forceful splash entry from jumping out of the water
      const nextWaveY = sampleWaveHeight(position.x, position.z, elapsedTime, loc.water.waves);
      if (prevMode !== 'underwater' && velocity.y < -3.6 && position.y <= nextWaveY + 0.08 && position.y >= nextWaveY - 0.55) {
        callbacks.onSplash?.(position.x, nextWaveY, position.z, Math.min(1.85, Math.abs(velocity.y) * 0.25));
        for (let i = 0; i < 16; i++) spawnBubble(position.x, nextWaveY - 0.18, position.z, 1.1, 1.15);
      }

      // Clamp to lake bed when diving deep so camera never clips beneath terrain!
      const minEyeClearance = inDeepDive ? supportY + 0.36 : supportY;
      if (position.y < minEyeClearance) {
        position.y = minEyeClearance;
        if (velocity.y < 0) velocity.y = 0;
      }

      const swimSpdNow = Math.hypot(velocity.x, velocity.z);
      if (swimSpdNow > 0.25) {
        bobPhase += clampedDt * (swimSpdNow * 1.65 + 1.4);
        strokeAcc += clampedDt * swimSpdNow;
        const strokeGap = inDeepDive ? 2.4 : 1.95;
        if (strokeAcc >= strokeGap) {
          strokeAcc = 0;
          callbacks.onSwimStroke?.(inDeepDive, Math.min(1, swimSpdNow / 4.2));
          if (!inDeepDive) {
            callbacks.onSplash?.(position.x, waveY, position.z, 0.34);
          } else {
            for (let i = 0; i < 5; i++) {
              spawnBubble(eyePosition.x + _fwd.x * 0.3, eyePosition.y - 0.16, eyePosition.z + _fwd.z * 0.3, 0.85, 0.8);
            }
          }
        }
      } else {
        bobPhase += clampedDt * 1.1;
      }
    }

    // -------------------------------------------------------------------------
    // Horizontal Movement + Full Solid Collision (Rocks, Logs, Trees, Knees, Boat & Ducks!)
    // -------------------------------------------------------------------------
    let nextX = position.x + velocity.x * clampedDt;
    let nextZ = position.z + velocity.z * clampedDt;

    // World perimeter clamp
    const distOrigin = Math.hypot(nextX, nextZ);
    const maxPlayerDist = loc.maxDistanceFromOrigin + 28;
    if (distOrigin > maxPlayerDist) {
      const pull = maxPlayerDist / distOrigin;
      nextX *= pull;
      nextZ *= pull;
    }

    // Slope guard: walking cannot ascend steep faces, climbing can scale rock up to near-vertical
    if (grounded) {
      const stepDist = Math.hypot(nextX - position.x, nextZ - position.z);
      if (stepDist > 0.0005) {
        const nextGround = sampler.heightAt(nextX, nextZ);
        const stepSlope = (nextGround - groundAtFeet) / stepDist;
        const maxSlope = mode === 'climbing' ? 3.5 : 1.05;
        if ((mode === 'land' || mode === 'wading') && stepSlope > maxSlope) {
          nextX = position.x;
          nextZ = position.z;
          velocity.x *= 0.25;
          velocity.z *= 0.25;
        } else if (mode === 'climbing' && stepSlope > 3.6) {
          nextX = position.x;
          nextZ = position.z;
          velocity.x *= 0.3;
          velocity.z *= 0.3;
        }
      }
    }

    // 1. Solid obstacles (boulders, fallen logs, stumps, snags, tree trunks, cypress knees)
    for (let i = 0; i < obstacles.length; i++) {
      const ob = obstacles[i];
      // Allow standing cleanly ON TOP of low rocks/logs/knees once feet are above their top!
      if (ob.topY !== undefined && ob.kind !== 'tree' && position.y >= ob.topY - 0.24) {
        continue;
      }
      // Allow swimming smoothly OVER submerged boulders when diving above them
      if (ob.topY !== undefined && ob.kind !== 'tree' && mode === 'underwater' && eyePosition.y > ob.topY + 0.15) {
        continue;
      }
      const dx = nextX - ob.x;
      const dz = nextZ - ob.z;
      const minD = PLAYER_RADIUS + ob.radius;
      const dSq = dx * dx + dz * dz;
      if (dSq < minD * minD && dSq > 0.00001) {
        const d = Math.sqrt(dSq);
        const nx = dx / d;
        const nz = dz / d;
        nextX = ob.x + nx * minD;
        nextZ = ob.z + nz * minD;
        // Remove inward velocity component for silky sliding around trunks & boulders
        const vn = velocity.x * nx + velocity.z * nz;
        if (vn < 0) {
          velocity.x -= nx * vn;
          velocity.z -= nz * vn;
        }
      }
    }

    // 2. Solid collision with the empty wooden boat hull (capsule approximation aligned with boat heading!)
    const bdx = nextX - boatPos.x;
    const bdz = nextZ - boatPos.z;
    const bFwdX = -Math.sin(boatHeading);
    const bFwdZ = -Math.cos(boatHeading);
    const bRightX = Math.cos(boatHeading);
    const bRightZ = -Math.sin(boatHeading);
    const along = bdx * bFwdX + bdz * bFwdZ;
    const clampedAlong = THREE.MathUtils.clamp(along, -1.85, 1.85);
    const closestX = boatPos.x + bFwdX * clampedAlong;
    const closestZ = boatPos.z + bFwdZ * clampedAlong;
    const cdx = nextX - closestX;
    const cdz = nextZ - closestZ;
    const boatHalfBeam = 1.04 + PLAYER_RADIUS;
    // Allow swimming underneath the keel when diving deep!
    const verticallyOverlapsHull = position.y < boatPos.y + 0.95 && eyePosition.y > boatPos.y - 0.58;
    const cdSq = cdx * cdx + cdz * cdz;
    if (verticallyOverlapsHull && cdSq < boatHalfBeam * boatHalfBeam && cdSq > 0.00001) {
      const cd = Math.sqrt(cdSq);
      const nx = cdx / cd;
      const nz = cdz / cd;
      nextX = closestX + nx * boatHalfBeam;
      nextZ = closestZ + nz * boatHalfBeam;
      const pushSpeed = Math.hypot(velocity.x, velocity.z);
      if (pushSpeed > 0.4) {
        const sideSign = Math.sign(bRightX * -nx + bRightZ * -nz) || 1;
        callbacks.onBoatNudge?.(-nx * 0.28, -nz * 0.28, sideSign * 0.025);
      }
    }

    // 3. Solid collision with live waterfowl (ducks, loons, egrets!)
    if (callbacks.onWaterfowlCollide && mode !== 'underwater') {
      const wf = callbacks.onWaterfowlCollide(nextX, nextZ, PLAYER_RADIUS, velocity.x, velocity.z);
      if (wf.hit) {
        nextX = wf.x;
        nextZ = wf.z;
        velocity.x *= 0.65;
        velocity.z *= 0.65;
      }
    }

    position.x = nextX;
    position.z = nextZ;
    if (mode === 'climbing') {
      // Glue feet to the rock face after collision resolution
      const rockY = sampler.heightAt(position.x, position.z);
      position.y = THREE.MathUtils.damp(position.y, rockY, 18.0, clampedDt);
    }
    speed = Math.hypot(velocity.x, velocity.z);
    distToBoat = Math.hypot(position.x - boatPos.x, position.z - boatPos.z);

    // -------------------------------------------------------------------------
    // Photorealistic First-Person Eye Position, Bob & Sway
    // -------------------------------------------------------------------------
    let eyeTargetY = position.y;
    let swayX = 0;
    let rollZ = 0;

    if (mode === 'land' || mode === 'wading') {
      // Heel-strike weighted bob (slight second harmonic) locked to the real stride; lateral weight
      // shifts from left to right at half cadence so walking and sprinting feel physically planted.
      const speedGain = Math.min(1.2, speed / 3.4);
      const sprintGain = input.sprint && stamina > 0.03 ? 1.16 : 1.0;
      const walkBob = grounded
        ? (Math.sin(bobPhase) * 0.035 + Math.sin(bobPhase * 2.0 + 0.35) * 0.007) * speedGain * sprintGain
        : 0;
      const walkSway = grounded ? Math.cos(bobPhase * 0.5) * 0.021 * speedGain : 0;
      eyeTargetY = position.y + EYE_HEIGHT_STANDING + walkBob - landingSquash;
      swayX = walkSway;
      rollZ =
        -moveStrafeInput * 0.024 +
        Math.cos(bobPhase * 0.5) * 0.006 * speedGain * (grounded ? 1 : 0) -
        (mode === 'wading' ? Math.sin(bobPhase) * 0.008 : 0);
    } else if (mode === 'climbing') {
      // Face-hugging climbing sway with hand-over-hand rhythm
      const climbBob = Math.sin(bobPhase) * 0.035;
      eyeTargetY = position.y + EYE_HEIGHT_CLIMBING + climbBob;
      swayX = Math.cos(bobPhase * 0.5) * 0.05 * Math.min(1, speed / 1.2);
      rollZ = Math.sin(bobPhase * 0.5) * 0.05 * Math.min(1, speed / 1.2);
    } else if (mode === 'swimming') {
      // Front-crawl feel: alternating pull roll, gentle head rise for a breath each stroke, lateral sway
      const effort = Math.min(1, speed / 2.2);
      const strokeBob = Math.sin(bobPhase) * (0.042 + effort * 0.03) + Math.sin(bobPhase * 2.0) * 0.014;
      eyeTargetY = position.y + EYE_HEIGHT_SWIMMING + 0.19 + strokeBob;
      swayX = Math.cos(bobPhase * 0.5) * (0.02 + effort * 0.016);
      rollZ = Math.sin(bobPhase * 0.5) * 0.062 * effort - moveStrafeInput * 0.036;
    } else {
      // Underwater gentle buoyant glide sway
      eyeTargetY = position.y + 0.22 + Math.sin(bobPhase * 0.85) * 0.035;
      swayX = Math.cos(bobPhase * 0.5) * 0.024;
      rollZ = Math.sin(bobPhase * 0.5) * 0.028 - moveStrafeInput * 0.042;
    }

    const desiredEyeX = position.x + _right.x * swayX;
    const desiredEyeZ = position.z + _right.z * swayX;
    // Prevent camera eye from clipping beneath terrain floor
    const eyeFloor = sampler.heightAt(desiredEyeX, desiredEyeZ) + 0.22;
    const finalEyeY = Math.max(eyeFloor, eyeTargetY);

    eyePosition.x = THREE.MathUtils.damp(eyePosition.x, desiredEyeX, 18, clampedDt);
    eyePosition.y = THREE.MathUtils.damp(eyePosition.y, finalEyeY, 14, clampedDt);
    eyePosition.z = THREE.MathUtils.damp(eyePosition.z, desiredEyeZ, 18, clampedDt);

    // Exact wave height directly at camera eye for seamless meniscus & submersion transition
    const waveAtEye = sampleWaveHeight(eyePosition.x, eyePosition.z, elapsedTime, loc.water.waves);
    underwaterDepth = Math.max(0, waveAtEye - eyePosition.y);
    const targetSubmerged = THREE.MathUtils.clamp((waveAtEye - eyePosition.y + 0.06) / 0.14, 0, 1);
    submergedFactor = THREE.MathUtils.damp(submergedFactor, targetSubmerged, 20, clampedDt);

    const isSubNow = eyePosition.y < waveAtEye - 0.015;
    if (isSubNow !== wasSubmerged) {
      wasSubmerged = isSubNow;
      callbacks.onSubmergeChange?.(isSubNow);
      if (isSubNow) {
        for (let i = 0; i < 14; i++) {
          spawnBubble(eyePosition.x, waveAtEye - 0.14, eyePosition.z, 0.85, 0.9);
        }
      }
    }

    // Glistening camera lens droplets cling & slowly evaporate right after surfacing!
    if (isSubNow || (mode === 'swimming' && Math.abs(eyePosition.y - waveAtEye) < 0.22)) {
      lensWetness = isSubNow ? 1.0 : Math.max(lensWetness, 0.48);
    } else {
      lensWetness = Math.max(0, lensWetness - clampedDt * 0.28);
    }

    // Apply immersive camera transform & subtle FOV breathing
    const targetFov = mode === 'underwater'
      ? 64 + Math.min(4, speed * 0.65)
      : mode === 'swimming'
      ? 60 + Math.min(3, speed * 0.5)
      : mode === 'climbing'
      ? 57
      : input.sprint && stamina > 0.03 && speed > 4.2
      ? 62
      : 58;
    if (Math.abs(camera.near - 0.12) > 0.01) camera.near = 0.12;
    camera.fov = THREE.MathUtils.damp(camera.fov, targetFov, 4.5, clampedDt);
    camera.updateProjectionMatrix();

    camera.position.copy(eyePosition);
    const cosP = Math.cos(pitch);
    _lookTarget.set(
      eyePosition.x - Math.sin(yaw) * cosP * 10,
      eyePosition.y + Math.sin(pitch) * 10,
      eyePosition.z - Math.cos(yaw) * cosP * 10
    );
    camera.lookAt(_lookTarget);
    camera.rotation.z += rollZ;

    // -------------------------------------------------------------------------
    // 3. Animate Underwater Air Bubbles & Suspended Sunlit Motes
    // -------------------------------------------------------------------------
    if (isSubNow) {
      bubbleEmitTimer -= clampedDt;
      if (bubbleEmitTimer <= 0) {
        bubbleEmitTimer = speed > 0.5 ? 0.14 : 0.48;
        spawnBubble(
          eyePosition.x + _fwd.x * 0.22 + _right.x * (Math.random() - 0.5) * 0.3,
          eyePosition.y - 0.22,
          eyePosition.z + _fwd.z * 0.22 + _right.z * (Math.random() - 0.5) * 0.3,
          0.95,
          0.65 + Math.random() * 0.55
        );
      }
    }

    let bCount = 0;
    for (let i = 0; i < MAX_BUBBLES; i++) {
      const b = bubbles[i];
      if (!b.active) continue;
      b.age += clampedDt;
      const bw = sampleWaveHeight(b.x, b.z, elapsedTime, loc.water.waves);
      if (b.age >= b.life || b.y >= bw) {
        b.active = false;
        continue;
      }
      b.x += (b.vx + Math.sin(elapsedTime * 5.2 + b.phase) * 0.24) * clampedDt;
      b.y += b.vy * clampedDt;
      b.z += (b.vz + Math.cos(elapsedTime * 4.4 + b.phase) * 0.24) * clampedDt;
      const expand = 1.0 + (b.age / b.life) * 0.45;
      _dummy.position.set(b.x, b.y, b.z);
      _dummy.rotation.set(0, 0, 0);
      _dummy.scale.setScalar(b.scale * expand);
      _dummy.updateMatrix();
      bubbleIM.setMatrixAt(bCount++, _dummy.matrix);
    }
    bubbleIM.count = bCount;
    bubbleIM.visible = bCount > 0;
    if (bCount > 0) bubbleIM.instanceMatrix.needsUpdate = true;

    // Wrap sunlit plankton/silt motes smoothly inside a box centered on the underwater camera
    uMoteOpacity.value = submergedFactor * 0.42;
    moteIM.visible = submergedFactor > 0.05;
    if (moteIM.visible) {
      for (let i = 0; i < MOTE_COUNT; i++) {
        const i3 = i * 3;
        const sp = moteSpeeds[i];
        const rx = moteOffsets[i3] + Math.sin(elapsedTime * 0.35 + i) * 0.35;
        const ry = moteOffsets[i3 + 1] + elapsedTime * sp * 0.25;
        const rz = moteOffsets[i3 + 2] + Math.cos(elapsedTime * 0.28 + i * 1.4) * 0.35;

        const wx = eyePosition.x + (((rx - eyePosition.x) % MOTE_SPAN) + MOTE_SPAN) % MOTE_SPAN - MOTE_SPAN * 0.5;
        const wz = eyePosition.z + (((rz - eyePosition.z) % MOTE_SPAN) + MOTE_SPAN) % MOTE_SPAN - MOTE_SPAN * 0.5;
        const rawY = (((ry - eyePosition.y) % 7) + 7) % 7 - 3.5;
        const wy = Math.min(waveAtEye - 0.16, eyePosition.y + rawY);

        _dummy.position.set(wx, wy, wz);
        _dummy.rotation.set(0, 0, 0);
        _dummy.scale.setScalar(moteScales[i]);
        _dummy.updateMatrix();
        moteIM.setMatrixAt(i, _dummy.matrix);
      }
      moteIM.instanceMatrix.needsUpdate = true;
    }
  };

  return {
    group,
    get active() {
      return active;
    },
    get mode() {
      return mode;
    },
    position,
    eyePosition,
    get yaw() {
      return yaw;
    },
    get pitch() {
      return pitch;
    },
    get speed() {
      return speed;
    },
    get surface() {
      return currentSurface;
    },
    get underwaterDepth() {
      return underwaterDepth;
    },
    get isSubmerged() {
      return wasSubmerged;
    },
    get submergedFactor() {
      return submergedFactor;
    },
    get lensWetness() {
      return lensWetness;
    },
    get breath() {
      return breath;
    },
    get stamina() {
      return stamina;
    },
    get distToBoat() {
      return distToBoat;
    },
    get canBoardBoat() {
      return active && distToBoat < BOARD_BOAT_DISTANCE;
    },
    enterFromBoat,
    enterOnFoot,
    returnToBoat,
    restAtCamp,
    addLook,
    setTouchInput,
    update,
    dispose: () => {
      disposables.forEach((d) => d.dispose());
    },
  };
}
