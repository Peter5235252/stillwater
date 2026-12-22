import { LocationConfig, LocationId, TerrainSampler, mulberry32 } from './locations';
import type { Landmark } from './exploration';
import type { Obstacle } from './boat';

export interface TrailNoteDef {
  id: string;
  title: string;
  body: string;
}

export interface CollectedTrailNote extends TrailNoteDef {
  locationName: string;
}

export interface TrailNotesHudState {
  collected: number;
  total: number;
  notes: Array<TrailNoteDef & { collected: boolean }>;
  collectedAll: number;
  totalAll: number;
}

export interface TrailNoteSpot {
  noteId: string;
  x: number;
  y: number;
  z: number;
}

export const NOTE_STORAGE_KEY = 'stillwater_trail_notes_v1';

export const TRAIL_NOTES: Record<LocationId, TrailNoteDef[]> = {
  'alpine-lake': [
    {
      id: 'alpine-lake:note-1',
      title: 'First Light on the Mirror',
      body: 'The lake holds the sky so perfectly that for a moment I cannot tell where the mountains end and the water begins. Wind has not found this basin yet.',
    },
    {
      id: 'alpine-lake:note-2',
      title: 'Granite Crown',
      body: 'From the summit the whole lake reads like a blue map. The old climbers were right: the rock here is honest, steep and dry, and it rewards patience.',
    },
    {
      id: 'alpine-lake:note-3',
      title: 'Larch Hollow',
      body: 'The larches turn the colour of warm honey before they drop their needles. Deer bed down here in the afternoons, where the moss stays cool.',
    },
    {
      id: 'alpine-lake:note-4',
      title: 'The Blue Basin',
      body: 'Beneath the deepest point the water goes from jade to midnight in a single stroke. Something about the cold keeps the silt clear.',
    },
  ],
  'misty-cove': [
    {
      id: 'misty-cove:note-1',
      title: 'Stillwater Landing',
      body: 'Pine needles float in a pale skin across the cove. Mornings arrive quietly here, wrapped in fog and the smell of wet cedar.',
    },
    {
      id: 'misty-cove:note-2',
      title: 'Pine Ridge Crest',
      body: 'Above the fog the world turns gold and sharp. It feels strange to look down on a cloud that is hiding an entire lake.',
    },
    {
      id: 'misty-cove:note-3',
      title: 'Moss Grove',
      body: 'Every trunk wears a green coat of moss. Step quietly and you may surprise a heron resting on one leg.',
    },
    {
      id: 'misty-cove:note-4',
      title: 'Deep Fog Basin',
      body: "The fog thins to a silver disc where the cove opens up. Sound carries strangely: a loon's call seems to come from every direction at once.",
    },
  ],
  'dolomite-fjord': [
    {
      id: 'dolomite-fjord:note-1',
      title: 'Turquoise Shallows',
      body: 'The shallows glow an impossible turquoise, pale as glacier ice. It is only fine limestone dust suspended in cold water, but it looks like light made solid.',
    },
    {
      id: 'dolomite-fjord:note-2',
      title: 'Dolomite Spire',
      body: 'The pale walls rise like the ribs of a cathedral. Climbers have left small cairns along the ledges; I added one stone and took none.',
    },
    {
      id: 'dolomite-fjord:note-3',
      title: 'Talus Pines',
      body: 'These pines grow sideways out of fallen rock, patient and stubborn. On windless evenings their shadows stripe the scree like a ladder.',
    },
    {
      id: 'dolomite-fjord:note-4',
      title: 'Fjord Deep',
      body: 'The fjord drops away without warning beyond the shelf. Resting on the water, you can feel how much cold space lies underneath.',
    },
  ],
  'cypress-bayou': [
    {
      id: 'cypress-bayou:note-1',
      title: 'Spanish Moss Bend',
      body: 'Spanish moss hangs in grey curtains, moving even when there is no wind. The cypress trunks stand in tea-coloured water like old pillars.',
    },
    {
      id: 'cypress-bayou:note-2',
      title: 'Cypress Hummock',
      body: 'A small rise of dry ground in a drowned forest. Frogs, moss and a single twisted tree — the bayou makes an island out of anything it can.',
    },
    {
      id: 'cypress-bayou:note-3',
      title: 'Knee Flats',
      body: 'Cypress knees poke up through the shallows like little wooden sentries. Toss a twig and watch the bream scatter.',
    },
    {
      id: 'cypress-bayou:note-4',
      title: 'Bayou Deeps',
      body: 'The channel darkens and widens beneath the cypress canopy. Dragonflies stitch the air above the water, hunting in the warm haze.',
    },
  ],
  'reed-slough': [
    {
      id: 'reed-slough:note-1',
      title: 'Reed Shallows',
      body: 'The reeds whisper when the boat cuts through them. Mallards lift off in a clatter, circle once and settle again farther down the bank.',
    },
    {
      id: 'reed-slough:note-2',
      title: 'Slough Rise',
      body: 'From this low rise the marsh stretches flat to the horizon. At sunset the water channels turn to copper ribbons.',
    },
    {
      id: 'reed-slough:note-3',
      title: 'Willow Bank',
      body: 'The willows lean over the bank and trail their tips in the current. On hot days the shade underneath is alive with tiny fish.',
    },
    {
      id: 'reed-slough:note-4',
      title: 'Marsh Channel',
      body: 'A narrow ribbon of open water threading the reeds. The only way through is slow and quiet, which is exactly how the marsh prefers it.',
    },
  ],
  'dusk-lagoon': [
    {
      id: 'dusk-lagoon:note-1',
      title: 'Lotus Shore',
      body: 'Lotus leaves lie on the lagoon like scattered plates of green glass. As the light fails, the whole shoreline turns violet.',
    },
    {
      id: 'dusk-lagoon:note-2',
      title: 'Dusk Knoll',
      body: 'The best viewpoint for the evening. Fireflies rise from the grass in slow spirals as the first stars appear.',
    },
    {
      id: 'dusk-lagoon:note-3',
      title: 'Firefly Grove',
      body: 'Under these trees the fireflies gather in soft pulsing clouds. They are not in a hurry and neither am I.',
    },
    {
      id: 'dusk-lagoon:note-4',
      title: 'Star Mirror Pool',
      body: 'The water is so still that the stars seem to float just below the surface. Reach out and the night ripples apart, then heals itself.',
    },
  ],
  'frostpeak-basin': [
    {
      id: 'frostpeak-basin:note-1',
      title: 'Iceline Shore',
      body: 'The shoreline is edged with a thin lace of ice even in the afternoon. Every sound is crisp and small in the cold air.',
    },
    {
      id: 'frostpeak-basin:note-2',
      title: 'Frostpeak Summit',
      body: 'A white world of ridges and blue shadow. The wind steals your breath the moment you stand upright on the crest.',
    },
    {
      id: 'frostpeak-basin:note-3',
      title: 'Snowfir Grove',
      body: 'Snow loads the fir branches into white shelves. Underneath, the air is silent and smells of resin and clean frost.',
    },
    {
      id: 'frostpeak-basin:note-4',
      title: 'Glacier Basin',
      body: 'The basin holds a deep, dark pool of glacial water. Ice-floes nudge the rocks in slow motion, like clouds crossing a mirror.',
    },
  ],
  'eaglehorn-peak': [
    {
      id: 'eaglehorn-peak:note-1',
      title: 'Raptor Shore',
      body: 'A hawk hangs motionless over the tarn, riding an updraft you can barely feel from the ground. The water below is dark and calm.',
    },
    {
      id: 'eaglehorn-peak:note-2',
      title: 'Eaglehorn Spire',
      body: 'The granite spire narrows to a handful of handholds near the top. Sun-warmed rock, cold wind, and a view worth every pull-up.',
    },
    {
      id: 'eaglehorn-peak:note-3',
      title: 'Larch Shelf',
      body: 'A hidden bench of larches growing on a ledge halfway up the peak. The needles glow amber in the late light.',
    },
    {
      id: 'eaglehorn-peak:note-4',
      title: 'Tarn Deep',
      body: 'A small high tarn tucked beneath the spire. Its water is shockingly cold and clear as bottle glass.',
    },
  ],
  'sunken-caldera': [
    {
      id: 'sunken-caldera:note-1',
      title: 'Steam Shore',
      body: 'Warm mist drifts across the shore where springs seep into the crater lake. The air smells faintly of clean stone and sulfur.',
    },
    {
      id: 'sunken-caldera:note-2',
      title: 'Caldera Rim',
      body: 'From the rim the lake looks like a dark eye set in a ring of grey rock. The far wall is still crumbling, one stone at a time.',
    },
    {
      id: 'sunken-caldera:note-3',
      title: 'Basalt Pines',
      body: 'Pines root themselves in cracks of old lava. Their needles are short and tough, weathered by wind and ash.',
    },
    {
      id: 'sunken-caldera:note-4',
      title: 'Crater Deep',
      body: 'The lake floor drops steeply near the middle of the caldera. On calm mornings, steam columns rise from the deep like pale trees.',
    },
  ],
  'redstone-gorge': [
    {
      id: 'redstone-gorge:note-1',
      title: 'Redstone Landing',
      body: "The sandstone glows orange at the water's edge. Every layer in the canyon wall is a page of old desert history.",
    },
    {
      id: 'redstone-gorge:note-2',
      title: 'Mesa Overlook',
      body: 'From the mesa top the gorge twists away in red and violet folds. It is cooler here than in the canyon bottom, and the wind carries the scent of juniper.',
    },
    {
      id: 'redstone-gorge:note-3',
      title: 'Juniper Flat',
      body: 'Juniper roots grip the dry red soil and give shade where little else will. Bluebirds chatter in the branches.',
    },
    {
      id: 'redstone-gorge:note-4',
      title: 'Canyon Narrows',
      body: 'The walls close in until the sky becomes a bright blue seam above the water. Boats travel silent and careful through the narrows.',
    },
  ],
};

export function getTrailNotesForLocation(locId: LocationId): TrailNoteDef[] {
  return TRAIL_NOTES[locId] ?? [];
}

export function getTotalNoteCount(): number {
  return Object.values(TRAIL_NOTES).reduce((sum, list) => sum + list.length, 0);
}

export function loadCollectedNotes(): Record<string, string[]> {
  try {
    const raw = window.localStorage.getItem(NOTE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Record<string, string[]> = {};
    for (const key of Object.keys(parsed)) {
      const value = parsed[key];
      if (Array.isArray(value)) {
        out[key] = value.filter((v): v is string => typeof v === 'string');
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function saveCollectedNotes(map: Record<string, string[]>): void {
  try {
    window.localStorage.setItem(NOTE_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

export function buildTrailNotesState(
  locId: LocationId,
  collectedMap: Record<string, string[]>
): TrailNotesHudState {
  const defs = getTrailNotesForLocation(locId);
  const collectedSet = new Set(collectedMap[locId] ?? []);
  const totalAll = getTotalNoteCount();
  let actualCollectedAll = 0;
  for (const [loc, ids] of Object.entries(collectedMap)) {
    const valid = new Set((TRAIL_NOTES[loc as LocationId] ?? []).map((n) => n.id));
    actualCollectedAll += ids.filter((id) => valid.has(id)).length;
  }
  return {
    collected: defs.filter((d) => collectedSet.has(d.id)).length,
    total: defs.length,
    notes: defs.map((d) => ({ ...d, collected: collectedSet.has(d.id) })),
    collectedAll: actualCollectedAll,
    totalAll,
  };
}

function findNoteSpot(
  rng: () => number,
  loc: LocationConfig,
  sampler: TerrainSampler,
  obstacles: Obstacle[],
  chosen: Array<{ x: number; z: number }>,
  anchors: Array<{ x: number; z: number; radius: number; spread: number; maxSlope?: number }>
): { x: number; y: number; z: number } | null {
  for (const anchor of anchors) {
    const minSlope = anchor.maxSlope ?? 0.52;
    for (let attempt = 0; attempt < 180; attempt++) {
      const ang = rng() * Math.PI * 2;
      const dist = anchor.radius + rng() * anchor.spread;
      const x = anchor.x + Math.cos(ang) * dist;
      const z = anchor.z + Math.sin(ang) * dist;
      if (Math.hypot(x, z) > loc.maxDistanceFromOrigin + 32) continue;
      if (Math.abs(x) > loc.worldSize * 0.5 - 8 || Math.abs(z) > loc.worldSize * 0.5 - 8) continue;
      const h = sampler.heightAt(x, z);
      if (h < 0.35 || h > 26) continue;
      if (sampler.slopeAt(x, z) > minSlope) continue;
      let blocked = false;
      for (const ob of obstacles) {
        const dx = x - ob.x;
        const dz = z - ob.z;
        const r = ob.radius + 1.4;
        if (dx * dx + dz * dz < r * r) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;
      let tooClose = false;
      for (const c of chosen) {
        if (Math.hypot(x - c.x, z - c.z) < 7) {
          tooClose = true;
          break;
        }
      }
      if (tooClose) continue;
      return { x, y: h, z };
    }
  }
  return null;
}

/**
 * Deterministically places the four trail notes for a location:
 * one near the shoreline, one in the grove, one on open land, and one on the high ground.
 */
export function createTrailNoteSpots(
  loc: LocationConfig,
  sampler: TerrainSampler,
  landmarks: Landmark[],
  obstacles: Obstacle[]
): TrailNoteSpot[] {
  const defs = getTrailNotesForLocation(loc.id);
  const rng = mulberry32(loc.seed + 9041);
  const shore = landmarks.find((l) => l.kind === 'shore');
  const grove = landmarks.find((l) => l.kind === 'grove');
  const summit = landmarks.find((l) => l.kind === 'summit');
  const chosen: Array<{ x: number; z: number }> = [];
  const fallback = { x: loc.spawnX, z: loc.spawnZ };
  const anchorSets: Array<Array<{ x: number; z: number; radius: number; spread: number; maxSlope?: number }>> = [
    // 1) Shoreline note
    [
      { x: shore?.x ?? fallback.x, z: shore?.z ?? fallback.z, radius: 4.5, spread: 7 },
      { x: fallback.x, z: fallback.z, radius: 10, spread: 22 },
      { x: 0, z: 0, radius: 20, spread: 42 },
    ],
    // 2) Grove note
    [
      { x: grove?.x ?? fallback.x, z: grove?.z ?? fallback.z, radius: 4, spread: 8 },
      { x: fallback.x, z: fallback.z, radius: 14, spread: 30 },
      { x: 0, z: 0, radius: 24, spread: 50 },
    ],
    // 3) Scenic open-land note
    [
      { x: fallback.x, z: fallback.z, radius: 16, spread: 28 },
      { x: 0, z: 0, radius: 26, spread: 55 },
      { x: shore?.x ?? 0, z: shore?.z ?? 0, radius: 12, spread: 28 },
    ],
    // 4) High-ground note near the summit
    [
      { x: summit?.x ?? 0, z: summit?.z ?? 0, radius: 5, spread: 10, maxSlope: 0.66 },
      { x: fallback.x, z: fallback.z, radius: 20, spread: 36 },
      { x: 0, z: 0, radius: 20, spread: 60 },
    ],
  ];

  const spots: TrailNoteSpot[] = [];
  for (let i = 0; i < defs.length; i++) {
    const spot = findNoteSpot(rng, loc, sampler, obstacles, chosen, anchorSets[i] ?? anchorSets[2]);
    if (spot) {
      chosen.push({ x: spot.x, z: spot.z });
      spots.push({ noteId: defs[i].id, x: spot.x, y: spot.y, z: spot.z });
    }
  }
  return spots;
}
