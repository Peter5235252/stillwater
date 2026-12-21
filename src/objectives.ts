import { LocationConfig } from './locations';
import { Landmark } from './exploration';
import { WILDLIFE_SPECIES } from './wildlife';

export type ObjectiveCategory =
  | 'ascent'
  | 'wildlife'
  | 'water'
  | 'camp'
  | 'nature'
  | 'landmarks';

export type ResourceKind = 'wood' | 'stone' | 'tinder';

export const CAMP_COST: Record<ResourceKind, number> = {
  wood: 3,
  stone: 2,
  tinder: 1,
};

export const RESOURCE_LABEL: Record<ResourceKind, string> = {
  wood: 'Driftwood',
  stone: 'Camp stone',
  tinder: 'Dry tinder',
};

export interface ObjectiveDef {
  id: string;
  category: ObjectiveCategory;
  title: string;
  description: string;
  targetX?: number;
  targetY?: number;
  targetZ?: number;
  radius?: number;
  requiredSpecies?: string[];
  requiredCount?: number;
}

export interface ObjectiveRuntime {
  id: string;
  category: ObjectiveCategory;
  title: string;
  description: string;
  completed: boolean;
  progress: number;
  progressText: string;
  targetX?: number;
  targetZ?: number;
}

export interface ObjectivesHudState {
  objectives: ObjectiveRuntime[];
  trackedId: string;
  trackedName: string;
  trackedProgressText: string;
  trackedDist: number;
  trackedBearing: number;
  completedCount: number;
  totalCount: number;
}

export interface ObjectiveContext {
  capturedSpecies: Set<string>;
  campBuilt: boolean;
  resources: Record<ResourceKind, number>;
  discoveredLandmarks: Set<string>;
  totalLandmarks: number;
  playerActive: boolean;
  viewerX: number;
  viewerY: number;
  viewerZ: number;
  observables: Array<{ speciesId: string; x: number; z: number }>;
}

const STORAGE_KEY = 'stillwater_objectives_v1';

export function loadCompletedObjectives(): Record<string, string[]> {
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

export function saveCompletedObjectives(map: Record<string, string[]>): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

export function getRequiredSpecies(loc: LocationConfig): string[] {
  if (loc.id === 'frostpeak-basin' || loc.id === 'eaglehorn-peak') {
    return ['goat', 'hawk', 'loon', 'deer'];
  }
  if (loc.id === 'sunken-caldera') {
    return ['goat', 'hawk', 'loon', 'deer'];
  }
  if (loc.id === 'redstone-gorge') {
    return ['goat', 'hawk', 'duck', 'deer'];
  }
  if (loc.biome === 'swamp') {
    return ['egret', 'heron', 'firefly', 'deer'];
  }
  return ['loon', 'duck', 'hawk', 'deer'];
}

export function createObjectives(
  loc: LocationConfig,
  landmarks: Landmark[],
  campX: number,
  campY: number,
  campZ: number
): ObjectiveDef[] {
  const summit = landmarks.find((l) => l.kind === 'summit');
  const deep = landmarks.find((l) => l.kind === 'deep');
  const grove = landmarks.find((l) => l.kind === 'grove');
  const requiredSpecies = getRequiredSpecies(loc);
  const speciesNames = requiredSpecies
    .map((id) => WILDLIFE_SPECIES[id]?.name ?? id)
    .join(', ');

  const defs: ObjectiveDef[] = [];

  if (summit) {
    defs.push({
      id: `${loc.id}:ascent`,
      category: 'ascent',
      title: `Summit ${summit.name}`,
      description: `Climb ${summit.name} on foot and stand on the summit. Steep rock switches you into climbing mode automatically.`,
      targetX: summit.x,
      targetY: summit.y,
      targetZ: summit.z,
      radius: 15,
    });
  }

  defs.push({
    id: `${loc.id}:wildlife`,
    category: 'wildlife',
    title: 'Capture the local wildlife',
    description: `Zoom with Z, frame a creature and press F to photograph it. Capture any 2 of: ${speciesNames}. Approach quietly — deer and goats flee if you get close.`,
    requiredSpecies,
    requiredCount: 2,
  });

  if (deep) {
    defs.push({
      id: `${loc.id}:water`,
      category: 'water',
      title: `Chart ${deep.name}`,
      description: `Cruise by boat or swim out to the deep basin at ${deep.name}.`,
      targetX: deep.x,
      targetZ: deep.z,
      radius: 18,
    });
  }

  defs.push({
    id: `${loc.id}:camp`,
    category: 'camp',
    title: 'Make camp',
    description: `Scavenge 3 driftwood, 2 camp stones and 1 dry tinder around the trailhead, then press B within the camp clearing to pitch your campfire.`,
    targetX: campX,
    targetY: campY,
    targetZ: campZ,
    radius: 9,
  });

  if (grove) {
    defs.push({
      id: `${loc.id}:nature`,
      category: 'nature',
      title: `Find ${grove.name}`,
      description: `Follow the waypoint into the quiet heart of ${grove.name}.`,
      targetX: grove.x,
      targetZ: grove.z,
      radius: grove.radius,
    });
  }

  defs.push({
    id: `${loc.id}:landmarks`,
    category: 'landmarks',
    title: 'Chart every landmark',
    description: `Discover all ${landmarks.length} named landmarks around ${loc.name}.`,
  });

  return defs;
}

/**
 * Evaluates objective progress/completion and derives a live compass target for tracked objectives.
 */
export function evaluateObjectives(
  locId: string,
  defs: ObjectiveDef[],
  completed: Set<string>,
  ctx: ObjectiveContext
): Array<ObjectiveRuntime & { justCompleted?: boolean }> {
  const out: Array<ObjectiveRuntime & { justCompleted?: boolean }> = [];

  for (const def of defs) {
    const isDone = completed.has(def.id);
    let progress = 0;
    let progressText = '';
    let completedNow = isDone;

    if (def.category === 'wildlife') {
      const req = def.requiredSpecies ?? [];
      const captured = req.filter((s) => ctx.capturedSpecies.has(s));
      const needed = def.requiredCount ?? req.length;
      progress = Math.min(1, captured.length / Math.max(1, needed));
      progressText = `${Math.min(captured.length, needed)}/${needed} species photographed`;
      if (captured.length >= needed) completedNow = true;
    } else if (def.category === 'camp') {
      const w = Math.min(ctx.resources.wood, CAMP_COST.wood);
      const st = Math.min(ctx.resources.stone, CAMP_COST.stone);
      const td = Math.min(ctx.resources.tinder, CAMP_COST.tinder);
      const doneUnits = w + st + td;
      const totalUnits = CAMP_COST.wood + CAMP_COST.stone + CAMP_COST.tinder;
      progress = ctx.campBuilt ? 1 : doneUnits / totalUnits;
      progressText = ctx.campBuilt
        ? 'Camp pitched'
        : `Wood ${ctx.resources.wood}/${CAMP_COST.wood} · Stone ${ctx.resources.stone}/${CAMP_COST.stone} · Tinder ${ctx.resources.tinder}/${CAMP_COST.tinder}`;
      if (ctx.campBuilt) completedNow = true;
    } else if (def.category === 'landmarks') {
      const found = Array.from(ctx.discoveredLandmarks).filter((id) => id.startsWith(`${locId}:`)).length;
      progress = ctx.totalLandmarks > 0 ? found / ctx.totalLandmarks : 0;
      progressText = `${found}/${ctx.totalLandmarks} landmarks discovered`;
      if (ctx.totalLandmarks > 0 && found >= ctx.totalLandmarks) completedNow = true;
    } else if (def.category === 'ascent') {
      const tx = def.targetX ?? 0;
      const tz = def.targetZ ?? 0;
      const ty = def.targetY ?? 0;
      const d = ctx.playerActive ? Math.hypot(ctx.viewerX - tx, ctx.viewerZ - tz) : Infinity;
      const alt = Math.max(0, ctx.viewerY);
      progress = isDone ? 1 : 0;
      progressText = isDone
        ? 'Summit reached'
        : ctx.playerActive
          ? `${Math.round(d)} m away · altitude ${Math.round(alt)} m`
          : 'Disembark and climb on foot';
      if (ctx.playerActive && d < (def.radius ?? 15) && ctx.viewerY > ty - 8) completedNow = true;
    } else if (def.category === 'water') {
      const tx = def.targetX ?? 0;
      const tz = def.targetZ ?? 0;
      const d = Math.hypot(ctx.viewerX - tx, ctx.viewerZ - tz);
      progress = isDone ? 1 : 0;
      progressText = isDone ? 'Basin reached' : `${Math.round(d)} m away`;
      if (d < (def.radius ?? 18)) completedNow = true;
    } else if (def.category === 'nature') {
      const tx = def.targetX ?? 0;
      const tz = def.targetZ ?? 0;
      const d = Math.hypot(ctx.viewerX - tx, ctx.viewerZ - tz);
      progress = isDone ? 1 : 0;
      progressText = isDone ? 'Located' : `${Math.round(d)} m away`;
      if (d < (def.radius ?? 12)) completedNow = true;
    }

    // Live target selection for the compass arrow
    let targetX = def.targetX;
    let targetZ = def.targetZ;
    if (!completedNow && def.category === 'wildlife') {
      const req = new Set(def.requiredSpecies ?? []);
      let best = Infinity;
      for (const ob of ctx.observables) {
        if (!req.has(ob.speciesId) || ctx.capturedSpecies.has(ob.speciesId)) continue;
        const d = Math.hypot(ob.x - ctx.viewerX, ob.z - ctx.viewerZ);
        if (d < best) {
          best = d;
          targetX = ob.x;
          targetZ = ob.z;
        }
      }
    }

    out.push({
      id: def.id,
      category: def.category,
      title: def.title,
      description: def.description,
      completed: completedNow,
      progress,
      progressText,
      targetX,
      targetZ,
      justCompleted: completedNow && !isDone,
    });
  }

  return out;
}
