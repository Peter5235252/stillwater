import * as THREE from 'three/webgpu';
import { LocationConfig } from './locations';
import { QualityTier } from './graphics';
import { sampleWaveHeight } from './water';

export type WeatherMode = 'clear' | 'fog' | 'rain';

export interface WeatherSystem {
  group: THREE.Group;
  mode: WeatherMode;
  rainFactor: number;
  fogFactor: number;
  setMode: (mode: WeatherMode) => void;
  setQualityTier: (tier: QualityTier) => void;
  update: (
    dt: number,
    elapsedTime: number,
    camera: THREE.PerspectiveCamera,
    boatX: number,
    boatZ: number
  ) => void;
  dispose: () => void;
}

const TIER_RAIN_COUNTS: Record<QualityTier, { streaks: number; splashes: number }> = {
  low: { streaks: 1050, splashes: 105 },
  medium: { streaks: 1550, splashes: 145 },
  high: { streaks: 2050, splashes: 185 },
  ultra: { streaks: 2700, splashes: 240 },
};

const MAX_STREAKS = TIER_RAIN_COUNTS.ultra.streaks;
const MAX_SPLASHES = TIER_RAIN_COUNTS.ultra.splashes;
const BOX_SPAN = 42;
const BOX_HEIGHT = 24;

interface StreakData {
  ox: number;
  oy: number;
  oz: number;
  speed: number;
  len: number;
}

interface SplashData {
  active: boolean;
  x: number;
  z: number;
  age: number;
  life: number;
  maxScale: number;
}

const _dummy = new THREE.Object3D();
const _col = new THREE.Color();

export function createWeatherSystem(
  loc: LocationConfig,
  initialTier: QualityTier
): WeatherSystem {
  const group = new THREE.Group();
  group.name = 'weather_system';

  let mode: WeatherMode = 'clear';
  let tier: QualityTier = initialTier;
  let rainFactor = 0;
  let fogFactor = 0;

  // 1. Falling translucent rain streaks wrapped seamlessly around camera
  const streakGeo = new THREE.PlaneGeometry(0.022, 1.0);
  const streakMat = new THREE.MeshBasicNodeMaterial();
  streakMat.color = new THREE.Color('#c8d8e4');
  streakMat.transparent = true;
  streakMat.opacity = 0.0;
  streakMat.depthWrite = false;
  streakMat.side = THREE.DoubleSide;

  const streakIM = new THREE.InstancedMesh(streakGeo, streakMat, MAX_STREAKS);
  streakIM.frustumCulled = false;
  streakIM.renderOrder = 10;
  streakIM.visible = false;

  const streaks: StreakData[] = [];
  for (let i = 0; i < MAX_STREAKS; i++) {
    streaks.push({
      ox: (Math.random() - 0.5) * BOX_SPAN,
      oy: Math.random() * BOX_HEIGHT,
      oz: (Math.random() - 0.5) * BOX_SPAN,
      speed: 17.5 + Math.random() * 8.5,
      len: 0.72 + Math.random() * 0.68,
    });
  }
  group.add(streakIM);

  // 2. Expanding rain splash ripple rings on the water surface
  const splashGeo = new THREE.RingGeometry(0.72, 1.0, 18, 1);
  splashGeo.rotateX(-Math.PI * 0.5);
  const splashMat = new THREE.MeshBasicNodeMaterial();
  splashMat.color = new THREE.Color('#c8dce6');
  splashMat.transparent = true;
  splashMat.opacity = 0.0;
  splashMat.blending = THREE.AdditiveBlending;
  splashMat.depthWrite = false;
  splashMat.side = THREE.DoubleSide;

  const splashIM = new THREE.InstancedMesh(splashGeo, splashMat, MAX_SPLASHES);
  splashIM.frustumCulled = false;
  splashIM.renderOrder = 5;
  splashIM.visible = false;

  const splashes: SplashData[] = Array.from({ length: MAX_SPLASHES }, () => ({
    active: false,
    x: 0,
    z: 0,
    age: 0,
    life: 0.65,
    maxScale: 0.45,
  }));
  let splashCursor = 0;
  let splashAccum = 0;
  group.add(splashIM);

  const setMode = (nextMode: WeatherMode) => {
    mode = nextMode;
  };

  const setQualityTier = (nextTier: QualityTier) => {
    tier = nextTier;
  };

  const update = (
    dt: number,
    elapsedTime: number,
    camera: THREE.PerspectiveCamera,
    boatX: number,
    boatZ: number
  ) => {
    const targetRain = mode === 'rain' ? 1.0 : 0.0;
    const targetFog = mode === 'fog' ? 1.0 : mode === 'rain' ? 0.48 : 0.0;
    const blend = Math.min(1, dt * 1.45);
    rainFactor += (targetRain - rainFactor) * blend;
    fogFactor += (targetFog - fogFactor) * blend;

    const counts = TIER_RAIN_COUNTS[tier];

    if (rainFactor < 0.015) {
      streakIM.visible = false;
      splashIM.visible = false;
      return;
    }

    // Slight wind slant driven by biome wind strength
    const windTiltX = 0.14 + loc.vegetation.windStrength * 0.12;
    const windDriftX = windTiltX * 12.0;

    // 1. Update rain streaks seamlessly wrapped around camera position
    const cx = camera.position.x;
    const cy = camera.position.y;
    const cz = camera.position.z;
    const activeStreaks = Math.floor(counts.streaks * (0.35 + rainFactor * 0.65));

    streakIM.visible = true;
    streakIM.count = activeStreaks;
    streakMat.opacity = 0.34 * rainFactor;

    const camYaw = Math.atan2(camera.position.x - boatX, camera.position.z - boatZ);
    for (let i = 0; i < activeStreaks; i++) {
      const s = streaks[i];
      let y = (s.oy - elapsedTime * s.speed) % BOX_HEIGHT;
      if (y < 0) y += BOX_HEIGHT;
      const worldY = Math.max(0.15, cy - 5.0 + y);

      let rx = (s.ox + elapsedTime * windDriftX) % BOX_SPAN;
      if (rx < -BOX_SPAN * 0.5) rx += BOX_SPAN;
      if (rx > BOX_SPAN * 0.5) rx -= BOX_SPAN;

      let rz = s.oz;
      const wx = cx + rx;
      const wz = cz + rz;

      _dummy.position.set(wx, worldY, wz);
      _dummy.rotation.set(0, camYaw, -windTiltX);
      _dummy.scale.set(1.0, s.len * (0.7 + rainFactor * 0.45), 1.0);
      _dummy.updateMatrix();
      streakIM.setMatrixAt(i, _dummy.matrix);
    }
    streakIM.instanceMatrix.needsUpdate = true;

    // 2. Spawn & animate expanding water-surface rain splash rings around boat
    const activeMaxSplashes = counts.splashes;
    const spawnRate = activeMaxSplashes * 1.45 * rainFactor;
    splashAccum += dt * spawnRate;
    while (splashAccum >= 1) {
      splashAccum -= 1;
      const sp = splashes[splashCursor];
      splashCursor = (splashCursor + 1) % activeMaxSplashes;
      const ang = Math.random() * Math.PI * 2;
      const rad = 1.5 + Math.pow(Math.random(), 0.72) * 32;
      sp.active = true;
      sp.x = boatX + Math.cos(ang) * rad;
      sp.z = boatZ + Math.sin(ang) * rad;
      sp.age = 0;
      sp.life = 0.42 + Math.random() * 0.34;
      sp.maxScale = 0.28 + Math.random() * 0.36;
    }

    splashMat.opacity = 0.46 * rainFactor;
    let sCount = 0;
    for (let i = 0; i < activeMaxSplashes; i++) {
      const sp = splashes[i];
      if (!sp.active) continue;
      sp.age += dt;
      const t = sp.age / sp.life;
      if (t >= 1) {
        sp.active = false;
        continue;
      }
      const sc = 0.05 + sp.maxScale * (1 - (1 - t) * (1 - t));
      const fade = (1 - t) * rainFactor;
      const wy = sampleWaveHeight(sp.x, sp.z, elapsedTime, loc.water.waves);
      _dummy.position.set(sp.x, wy + 0.044, sp.z);
      _dummy.rotation.set(0, 0, 0);
      _dummy.scale.set(sc, Math.max(0.05, fade), sc);
      _dummy.updateMatrix();
      splashIM.setMatrixAt(sCount, _dummy.matrix);
      _col.setRGB(fade, fade, fade);
      splashIM.setColorAt(sCount, _col);
      sCount++;
    }
    splashIM.count = sCount;
    splashIM.visible = sCount > 0;
    if (sCount > 0) {
      splashIM.instanceMatrix.needsUpdate = true;
      if (splashIM.instanceColor) splashIM.instanceColor.needsUpdate = true;
    }
  };

  const dispose = () => {
    streakGeo.dispose();
    streakMat.dispose();
    splashGeo.dispose();
    splashMat.dispose();
  };

  return {
    group,
    get mode() {
      return mode;
    },
    get rainFactor() {
      return rainFactor;
    },
    get fogFactor() {
      return fogFactor;
    },
    setMode,
    setQualityTier,
    update,
    dispose,
  };
}
