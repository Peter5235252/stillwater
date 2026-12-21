import * as THREE from 'three/webgpu';
import { float, uniform, vec3, sin, instanceIndex } from 'three/tsl';
import { LocationConfig, TerrainSampler } from './locations';
import { Obstacle } from './boat';
import { sampleWaveHeight } from './water';

export type PlayerMode = 'boat' | 'land' | 'wading' | 'swimming' | 'underwater';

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

export interface PlayerStepCallbacks {
  onFootstep?: (inWater: boolean, intensity: number) => void;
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
  readonly underwaterDepth: number;
  readonly isSubmerged: boolean;
  readonly submergedFactor: number;
  readonly lensWetness: number;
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
  returnToBoat: () => void;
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
const EYE_HEIGHT_SWIMMING = 0.24;
const PLAYER_RADIUS = 0.42;
const GRAVITY = 17.5;
const JUMP_SPEED_LAND = 6.2;
const JUMP_SPEED_WATER = 5.4;
const MAX_BUBBLES = 76;
const MOTE_COUNT = 220;

const _dummy = new THREE.Object3D();
const _fwd = new THREE.Vector3();
const _right = new THREE.Vector3();
const _lookTarget = new THREE.Vector3();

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

    // Choose a clear exit spot beside the boat (starboard, port, stern, bow)
    const candidates: Array<[number, number, number]> = [
      [boatPos.x + rightX * 2.25, boatPos.z + rightZ * 2.25, boatHeading - Math.PI * 0.5],
      [boatPos.x - rightX * 2.25, boatPos.z - rightZ * 2.25, boatHeading + Math.PI * 0.5],
      [boatPos.x - fwdX * 3.45, boatPos.z - fwdZ * 3.45, boatHeading + Math.PI],
      [boatPos.x + fwdX * 3.35, boatPos.z + fwdZ * 3.35, boatHeading],
    ];

    let spawnX = candidates[0][0];
    let spawnZ = candidates[0][1];
    let spawnYaw = candidates[0][2];
    for (const [cx, cz, cyaw] of candidates) {
      if (isPositionClear(cx, cz, obstacles, 0.2)) {
        spawnX = cx;
        spawnZ = cz;
        spawnYaw = cyaw;
        break;
      }
    }

    const groundY = sampler.heightAt(spawnX, spawnZ);
    const waveY = sampleWaveHeight(spawnX, spawnZ, elapsedTime, loc.water.waves);
    const inDeepWater = groundY < waveY - 0.85;

    yaw = spawnYaw;
    pitch = inDeepWater ? -0.1 : -0.05;
    bobPhase = 0;
    stepAcc = 0;
    strokeAcc = 0;
    wasSubmerged = false;
    submergedFactor = 0;
    landingSquash = 0;
    jumpCooldown = 0.22;

    if (inDeepWater) {
      // Hop briskly off the gunwale into the water with a satisfying small splash!
      position.set(spawnX, waveY + 0.42, spawnZ);
      velocity.set(-Math.sin(yaw) * 1.6, 1.45, -Math.cos(yaw) * 1.6);
      grounded = false;
      mode = 'swimming';
      lensWetness = 0.65;
      for (let i = 0; i < 14; i++) {
        spawnBubble(spawnX, waveY - 0.22, spawnZ, 0.9, 1.05);
      }
    } else {
      position.set(spawnX, Math.max(groundY, waveY - 0.8), spawnZ);
      velocity.set(0, 0.5, 0);
      grounded = true;
      mode = groundY < waveY - 0.08 ? 'wading' : 'land';
      lensWetness = 0;
    }

    eyePosition.set(position.x, position.y + (inDeepWater ? 0.25 : EYE_HEIGHT_STANDING), position.z);
    distToBoat = Math.hypot(position.x - boatPos.x, position.z - boatPos.z);
    return { splashed: inDeepWater, waveY };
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

    // Determine player movement mode smoothly
    const prevMode = mode;
    const isUnderwaterNow = eyePosition.y < waveY - 0.08;
    const chestSubmerged = position.y < waveY - 0.85 && waterDepthAtPos > 0.95;

    if (isUnderwaterNow) {
      mode = 'underwater';
    } else if (chestSubmerged || (prevMode === 'swimming' && waterDepthAtPos > 0.78 && !grounded) || (prevMode === 'underwater' && waterDepthAtPos > 0.72)) {
      mode = 'swimming';
    } else if (waterDepthAtPos > 0.14 && position.y <= waveY + 0.18) {
      mode = 'wading';
    } else {
      mode = 'land';
    }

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

    // -------------------------------------------------------------------------
    // Mode-specific Physics & Kinematics
    // -------------------------------------------------------------------------
    if (mode === 'land' || mode === 'wading') {
      const wadingSlow = mode === 'wading' ? THREE.MathUtils.lerp(1.0, 0.56, Math.min(1, waterDepthAtPos / 0.88)) : 1.0;
      const targetSpd = (input.sprint ? 5.9 : 3.55) * wadingSlow;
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
        if (mode === 'wading') {
          callbacks.onSplash?.(position.x, waveY, position.z, 0.65);
        }
      }

      velocity.y -= GRAVITY * clampedDt;
      position.y += velocity.y * clampedDt;

      if (position.y <= supportY) {
        if (!grounded && velocity.y < -3.2) {
          landingSquash = Math.min(0.18, Math.abs(velocity.y) * 0.018);
          if (mode === 'wading') {
            callbacks.onSplash?.(position.x, waveY, position.z, Math.min(1.5, Math.abs(velocity.y) * 0.18));
          } else {
            callbacks.onFootstep?.(false, Math.min(1.0, Math.abs(velocity.y) * 0.14));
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

      // Footsteps & wading slosh cadence
      const horizSpeed = Math.hypot(velocity.x, velocity.z);
      if (grounded && horizSpeed > 0.35) {
        bobPhase += clampedDt * (horizSpeed * 2.15 + 1.8);
        stepAcc += clampedDt * horizSpeed;
        const stepStride = input.sprint ? 2.15 : 1.65;
        if (stepAcc >= stepStride) {
          stepAcc = 0;
          callbacks.onFootstep?.(mode === 'wading', Math.min(1, horizSpeed / 5.5));
          if (mode === 'wading') {
            callbacks.onSplash?.(position.x, waveY, position.z, 0.25);
          }
        }
      }
    } else {
      // Swimming on surface OR true 3D Underwater diving (with infinite breathing!)
      grounded = false;
      const inDeepDive = mode === 'underwater';
      const swimSpd = input.sprint
        ? inDeepDive ? 4.3 : 3.9
        : inDeepDive ? 2.65 : 2.35;

      // Full 3D look-directed thrust while diving underwater!
      let targetVx = moveX * swimSpd;
      let targetVz = moveZ * swimSpd;
      let targetVy = 0;

      if (inDeepDive) {
        // Looking up/down while swimming forward smoothly glides vertically through the water
        const pitchCos = Math.cos(pitch);
        const pitchSin = Math.sin(pitch);
        if (Math.abs(moveFwdInput) > 0.04) {
          targetVx = (_fwd.x * pitchCos * moveFwdInput + _right.x * moveStrafeInput) * swimSpd;
          targetVz = (_fwd.z * pitchCos * moveFwdInput + _right.z * moveStrafeInput) * swimSpd;
          targetVy = pitchSin * moveFwdInput * swimSpd * 0.92;
        }
        if (input.jump) targetVy += 2.65 * (input.sprint ? 1.25 : 1.0);
        if (input.dive) targetVy -= 2.45 * (input.sprint ? 1.25 : 1.0);
        // Gentle neutral buoyancy keeps you calmly suspended when not actively swimming
        if (!hasMove && !input.jump && !input.dive) {
          targetVy = Math.sin(elapsedTime * 1.1) * 0.06;
        }
        velocity.x = THREE.MathUtils.damp(velocity.x, targetVx, 4.4, clampedDt);
        velocity.z = THREE.MathUtils.damp(velocity.z, targetVz, 4.4, clampedDt);
        velocity.y = THREE.MathUtils.damp(velocity.y, targetVy, 4.8, clampedDt);
      } else {
        // Surface swimming: buoyant float right at eye height above rippling waves
        velocity.x = THREE.MathUtils.damp(velocity.x, targetVx, 4.8, clampedDt);
        velocity.z = THREE.MathUtils.damp(velocity.z, targetVz, 4.8, clampedDt);

        const floatTargetY = waveY - 0.14;
        if (input.dive) {
          // Smooth purposeful dive beneath the surface!
          velocity.y = THREE.MathUtils.damp(velocity.y, -3.1, 6.0, clampedDt);
        } else if (input.jump && position.y <= waveY + 0.16 && jumpCooldown <= 0) {
          // Energetic leap straight up out of the water!
          velocity.y = JUMP_SPEED_WATER;
          jumpCooldown = 0.42;
          callbacks.onSplash?.(position.x, waveY, position.z, 1.18);
          for (let i = 0; i < 12; i++) spawnBubble(position.x, waveY - 0.15, position.z, 1.0, 1.1);
        } else if (position.y > waveY + 0.12) {
          // Falling back down from a water jump under gravity
          velocity.y -= GRAVITY * clampedDt;
        } else {
          // Buoyant spring pulling calmly back to wave surface
          const buoyErr = floatTargetY - position.y;
          velocity.y += buoyErr * 18.0 * clampedDt;
          velocity.y = THREE.MathUtils.damp(velocity.y, 0, 5.2, clampedDt);
        }

        // Also allow diving by looking steeply downward and pressing forward!
        if (moveFwdInput > 0.25 && pitch < -0.52) {
          velocity.y = Math.min(velocity.y, -1.85);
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

    // Very steep cliff slope guard (stops climbing vertical mountain walls)
    const nextGround = sampler.heightAt(nextX, nextZ);
    if (nextGround > groundAtFeet + 1.35 && grounded) {
      const steepness = (nextGround - groundAtFeet) / Math.max(0.05, Math.hypot(nextX - position.x, nextZ - position.z));
      if (steepness > 1.75) {
        nextX = position.x;
        nextZ = position.z;
        velocity.x *= 0.25;
        velocity.z *= 0.25;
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
    speed = Math.hypot(velocity.x, velocity.z);
    distToBoat = Math.hypot(position.x - boatPos.x, position.z - boatPos.z);

    // -------------------------------------------------------------------------
    // Photorealistic First-Person Eye Position, Bob & Sway
    // -------------------------------------------------------------------------
    let eyeTargetY = position.y;
    let swayX = 0;
    let rollZ = 0;

    if (mode === 'land' || mode === 'wading') {
      const walkBob = grounded ? Math.sin(bobPhase) * 0.042 * Math.min(1, speed / 3.8) : 0;
      const walkSway = grounded ? Math.cos(bobPhase * 0.5) * 0.018 * Math.min(1, speed / 3.8) : 0;
      eyeTargetY = position.y + EYE_HEIGHT_STANDING + walkBob - landingSquash;
      swayX = walkSway;
      rollZ = -moveStrafeInput * 0.022;
    } else if (mode === 'swimming') {
      const strokeBob = Math.sin(bobPhase) * (0.048 + Math.min(0.032, speed * 0.012));
      eyeTargetY = position.y + EYE_HEIGHT_SWIMMING + 0.18 + strokeBob;
      swayX = Math.cos(bobPhase * 0.5) * 0.026 * Math.min(1, speed / 2.2);
      rollZ = Math.sin(bobPhase * 0.5) * 0.038 * Math.min(1, speed / 2.0) - moveStrafeInput * 0.03;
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
      : input.sprint && speed > 4.2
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
    get distToBoat() {
      return distToBoat;
    },
    get canBoardBoat() {
      return active && distToBoat < 5.6;
    },
    enterFromBoat,
    returnToBoat,
    addLook,
    setTouchInput,
    update,
    dispose: () => {
      disposables.forEach((d) => d.dispose());
    },
  };
}
