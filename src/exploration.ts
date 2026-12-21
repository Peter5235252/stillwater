import * as THREE from 'three/webgpu';
import { LocationConfig, LocationId, TerrainSampler } from './locations';
import { Obstacle } from './boat';
import { findShoreExit } from './player';

export type LandmarkKind = 'summit' | 'deep' | 'shore' | 'grove';

export interface Landmark {
  id: string;
  kind: LandmarkKind;
  name: string;
  subtitle: string;
  x: number;
  y: number;
  z: number;
  radius: number;
}

export interface ExplorationHudState {
  discovered: number;
  total: number;
  nearestName: string;
  nearestDist: number;
  nearestKind: LandmarkKind | '';
  nearestBearing: number;
}

const LANDMARK_NAMES: Record<
  LocationId,
  { summit: string; deep: string; shore: string; grove: string }
> = {
  'alpine-lake': {
    summit: 'Granite Crown',
    deep: 'The Blue Basin',
    shore: 'Mirror Cove',
    grove: 'Larch Hollow',
  },
  'misty-cove': {
    summit: 'Pine Ridge Crest',
    deep: 'Deep Fog Basin',
    shore: 'Stillwater Landing',
    grove: 'Moss Grove',
  },
  'dolomite-fjord': {
    summit: 'Dolomite Spire',
    deep: 'Fjord Deep',
    shore: 'Turquoise Shallows',
    grove: 'Talus Pines',
  },
  'cypress-bayou': {
    summit: 'Cypress Hummock',
    deep: 'Bayou Deeps',
    shore: 'Spanish Moss Bend',
    grove: 'Knee Flats',
  },
  'reed-slough': {
    summit: 'Slough Rise',
    deep: 'Marsh Channel',
    shore: 'Reed Shallows',
    grove: 'Willow Bank',
  },
  'dusk-lagoon': {
    summit: 'Dusk Knoll',
    deep: 'Star Mirror Pool',
    shore: 'Lotus Shore',
    grove: 'Firefly Grove',
  },
  'frostpeak-basin': {
    summit: 'Frostpeak Summit',
    deep: 'Glacier Basin',
    shore: 'Iceline Shore',
    grove: 'Snowfir Grove',
  },
  'eaglehorn-peak': {
    summit: 'Eaglehorn Spire',
    deep: 'Tarn Deep',
    shore: 'Raptor Shore',
    grove: 'Larch Shelf',
  },
  'sunken-caldera': {
    summit: 'Caldera Rim',
    deep: 'Crater Deep',
    shore: 'Steam Shore',
    grove: 'Basalt Pines',
  },
  'redstone-gorge': {
    summit: 'Mesa Overlook',
    deep: 'Canyon Narrows',
    shore: 'Redstone Landing',
    grove: 'Juniper Flat',
  },
};

const KIND_SUBTITLE: Record<LandmarkKind, string> = {
  summit: 'Mountain summit',
  deep: 'Deep water',
  shore: 'Shoreline viewpoint',
  grove: 'Woodland grove',
};

const KIND_RADIUS: Record<LandmarkKind, number> = {
  summit: 18,
  deep: 20,
  shore: 12,
  grove: 13,
};

const STORAGE_KEY = 'stillwater_explored_v1';

export function loadExploredMap(): Record<string, string[]> {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, string[]> = {};
    for (const key of Object.keys(parsed)) {
      const val = parsed[key];
      if (Array.isArray(val)) {
        out[key] = val.filter((v): v is string => typeof v === 'string');
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function saveExploredMap(map: Record<string, string[]>): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Generates a handful of notable exploration targets for this location from the terrain:
 * the highest summit, deepest basin, nearest scenic shore, and a wooded land grove.
 */
export function createLandmarks(
  loc: LocationConfig,
  sampler: TerrainSampler,
  obstacles: Obstacle[],
  elapsedTime: number
): Landmark[] {
  const names = LANDMARK_NAMES[loc.id] ?? {
    summit: `${loc.shortName} Summit`,
    deep: 'Deep Basin',
    shore: 'Shoreline',
    grove: 'Grove',
  };
  const landmarks: Landmark[] = [];
  const R = Math.min(loc.worldSize * 0.5 - 24, loc.maxDistanceFromOrigin + 26);
  const grid = 30;

  let summit = { x: loc.spawnX, z: loc.spawnZ, h: -Infinity };
  let deepest = { x: loc.spawnX, z: loc.spawnZ, h: Infinity };

  for (let iz = 0; iz < grid; iz++) {
    for (let ix = 0; ix < grid; ix++) {
      const x = ((ix + 0.5) / grid * 2 - 1) * R;
      const z = ((iz + 0.5) / grid * 2 - 1) * R;
      if (Math.hypot(x, z) > R) continue;
      const h = sampler.heightAt(x, z);
      if (h > summit.h) summit = { x, z, h };
      if (h < deepest.h) deepest = { x, z, h };
    }
  }

  if (isFinite(summit.h)) {
    landmarks.push({
      id: `${loc.id}:summit`,
      kind: 'summit',
      name: names.summit,
      subtitle: KIND_SUBTITLE.summit,
      x: summit.x,
      y: summit.h,
      z: summit.z,
      radius: KIND_RADIUS.summit,
    });
  }
  if (isFinite(deepest.h) && deepest.h < -0.35) {
    landmarks.push({
      id: `${loc.id}:deep`,
      kind: 'deep',
      name: names.deep,
      subtitle: KIND_SUBTITLE.deep,
      x: deepest.x,
      y: deepest.h,
      z: deepest.z,
      radius: KIND_RADIUS.deep,
    });
  }

  // Nearest walkable shore from the original spawn (also the trailhead starting area)
  const origin = new THREE.Vector3(loc.spawnX, 0, loc.spawnZ);
  const shore = findShoreExit(origin, sampler, obstacles, loc, elapsedTime, R, 40, 3.0);
  if (shore.available) {
    landmarks.push({
      id: `${loc.id}:shore`,
      kind: 'shore',
      name: names.shore,
      subtitle: KIND_SUBTITLE.shore,
      x: shore.x,
      y: shore.y,
      z: shore.z,
      radius: KIND_RADIUS.shore,
    });
  }

  // Wooded / grassy land grove: gentle low-to-mid elevation land well away from other points
  let bestGrove: { x: number; y: number; z: number; score: number } | null = null;
  const groveTargetR = R * 0.52;
  for (let iz = 0; iz < grid; iz++) {
    for (let ix = 0; ix < grid; ix++) {
      const x = ((ix + 0.5) / grid * 2 - 1) * R;
      const z = ((iz + 0.5) / grid * 2 - 1) * R;
      const rr = Math.hypot(x, z);
      if (rr > R) continue;
      const h = sampler.heightAt(x, z);
      if (h < 0.55 || h > (loc.biome === 'swamp' ? 3.2 : 14)) continue;
      if (sampler.slopeAt(x, z) > 0.34) continue;

      let tooClose = false;
      for (const lm of landmarks) {
        if (Math.hypot(x - lm.x, z - lm.z) < 24) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;

      // Deterministic scoring favors mid-distance gentle land near the target radius
      const score = -Math.abs(rr - groveTargetR) + h * 0.35;
      if (!bestGrove || score > bestGrove.score) {
        bestGrove = { x, y: h, z, score };
      }
    }
  }
  if (bestGrove) {
    landmarks.push({
      id: `${loc.id}:grove`,
      kind: 'grove',
      name: names.grove,
      subtitle: KIND_SUBTITLE.grove,
      x: bestGrove.x,
      y: bestGrove.y,
      z: bestGrove.z,
      radius: KIND_RADIUS.grove,
    });
  }

  return landmarks;
}
