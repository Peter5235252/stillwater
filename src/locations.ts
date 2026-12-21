export type BiomeType = 'lake' | 'swamp';

export type LocationId =
  | 'alpine-lake'
  | 'misty-cove'
  | 'dolomite-fjord'
  | 'cypress-bayou'
  | 'reed-slough'
  | 'dusk-lagoon'
  | 'frostpeak-basin'
  | 'eaglehorn-peak'
  | 'sunken-caldera'
  | 'redstone-gorge';

export interface WaveComponent {
  /** Normalized horizontal direction */
  dirX: number;
  dirZ: number;
  /** Wavelength in meters */
  wavelength: number;
  /** Amplitude in meters */
  amplitude: number;
  /** Gerstner steepness (0..0.45) */
  steepness: number;
  /** Phase speed multiplier */
  speed: number;
}

export interface WaterParams {
  shallowColor: string;
  deepColor: string;
  /** Beer-Lambert RGB extinction coefficients (higher = absorbs faster) */
  absorption: [number, number, number];
  /** Color of submerged light scatter / silt */
  scatterColor: string;
  foamColor: string;
  roughness: number;
  reflectionStrength: number;
  reflectionDistortion: number;
  rippleScale: number;
  rippleStrength: number;
  rippleSpeed: number;
  shoreFoamWidth: number;
  causticStrength: number;
  waves: WaveComponent[];
}

export interface SkyParams {
  sunElevationDeg: number;
  sunAzimuthDeg: number;
  turbidity: number;
  overcast: number;
  zenithColor: string;
  horizonColor: string;
  sunTint: string;
  cloudColor: string;
  cloudShadowColor: string;
  cloudCoverage: number;
  cloudSoftness: number;
  cloudSpeed: number;
  fogColor: string;
  fogDensity: number;
  ambientSkyColor: string;
  ambientGroundColor: string;
  ambientIntensity: number;
  sunIntensity: number;
  exposure: number;
  bloomStrength: number;
  bloomThreshold: number;
  contrast: number;
  saturation: number;
}

export interface TerrainPalette {
  bedLow: string;
  bedHigh: string;
  wetShore: string;
  soil: string;
  moss: string;
  rock: string;
  scree: string;
  snow: string;
  snowElevation: number;
  triplanarScale: number;
  rockSlopeStart: number;
  rockSlopeEnd: number;
  wetBandHeight: number;
}

export interface VegetationRecipe {
  treeCount: number;
  spruceRatio: number;
  pineRatio: number;
  birchRatio: number;
  cypressRatio: number;
  willowRatio: number;
  kneeClusters: number;
  mossCurtainDensity: number;
  reedClusters: number;
  lilyPadClusters: number;
  duckweedPatches: number;
  boulderCount: number;
  logCount: number;
  windStrength: number;
  pollenCount: number;
  pollenColor: string;
  foliageTintA: string;
  foliageTintB: string;
  backlitColor: string;
  backlitStrength: number;
  mistPlanes: number;
  mistColor: string;
  mistOpacity: number;
}

export interface AudioProfile {
  windFreq: number;
  windGain: number;
  waterLapGain: number;
  insectGain: number;
  insectFreq: number;
  birdIntervalSec: [number, number];
  isSwamp: boolean;
}

export interface LocationConfig {
  id: LocationId;
  shortName: string;
  name: string;
  biome: BiomeType;
  seed: number;
  worldSize: number;
  terrainSegments: number;
  spawnX: number;
  spawnZ: number;
  /** Facing angle in radians (0 = -Z) */
  spawnHeading: number;
  minNavDepth: number;
  maxDistanceFromOrigin: number;
  water: WaterParams;
  sky: SkyParams;
  terrain: TerrainPalette;
  vegetation: VegetationRecipe;
  audio: AudioProfile;
}

export const LOCATIONS: LocationConfig[] = [
  {
    id: 'alpine-lake',
    shortName: 'Alpine Mirror',
    name: 'Alpine Mirror Lake',
    biome: 'lake',
    seed: 1047,
    worldSize: 440,
    terrainSegments: 320,
    spawnX: 0,
    spawnZ: 28,
    spawnHeading: -0.14,
    minNavDepth: 0.9,
    maxDistanceFromOrigin: 120,
    water: {
      shallowColor: '#2d7a78',
      deepColor: '#0e2c3a',
      absorption: [0.68, 0.24, 0.19],
      scatterColor: '#1f6e72',
      foamColor: '#e8eff0',
      roughness: 0.045,
      reflectionStrength: 0.92,
      reflectionDistortion: 0.022,
      rippleScale: 1.0,
      rippleStrength: 0.22,
      rippleSpeed: 0.65,
      shoreFoamWidth: 0.45,
      causticStrength: 0.72,
      waves: [
        { dirX: 0.82, dirZ: 0.57, wavelength: 14.0, amplitude: 0.065, steepness: 0.22, speed: 1.0 },
        { dirX: -0.35, dirZ: 0.94, wavelength: 9.2, amplitude: 0.042, steepness: 0.2, speed: 1.15 },
        { dirX: 0.48, dirZ: -0.88, wavelength: 5.8, amplitude: 0.024, steepness: 0.16, speed: 1.3 },
        { dirX: -0.91, dirZ: -0.41, wavelength: 3.6, amplitude: 0.014, steepness: 0.12, speed: 1.55 },
      ],
    },
    sky: {
      sunElevationDeg: 17.5,
      sunAzimuthDeg: 242,
      turbidity: 2.3,
      overcast: 0.12,
      zenithColor: '#2c598d',
      horizonColor: '#d9c8b4',
      sunTint: '#ffe3bd',
      cloudColor: '#f8efe4',
      cloudShadowColor: '#8d9fb5',
      cloudCoverage: 0.34,
      cloudSoftness: 0.22,
      cloudSpeed: 0.008,
      fogColor: '#c3c9ce',
      fogDensity: 0.0029,
      ambientSkyColor: '#9ab7db',
      ambientGroundColor: '#4c5244',
      ambientIntensity: 0.85,
      sunIntensity: 3.1,
      exposure: 1.04,
      bloomStrength: 0.11,
      bloomThreshold: 1.55,
      contrast: 1.06,
      saturation: 1.04,
    },
    terrain: {
      bedLow: '#2b3d3a',
      bedHigh: '#7a776b',
      wetShore: '#2a2a26',
      soil: '#4c4637',
      moss: '#36452a',
      rock: '#5f615d',
      scree: '#76756f',
      snow: '#e6ebf0',
      snowElevation: 27.5,
      triplanarScale: 0.07,
      rockSlopeStart: 0.42,
      rockSlopeEnd: 0.68,
      wetBandHeight: 0.55,
    },
    vegetation: {
      treeCount: 620,
      spruceRatio: 0.64,
      pineRatio: 0.32,
      birchRatio: 0.04,
      cypressRatio: 0,
      willowRatio: 0,
      kneeClusters: 0,
      mossCurtainDensity: 0,
      reedClusters: 150,
      lilyPadClusters: 0,
      duckweedPatches: 0,
      boulderCount: 280,
      logCount: 28,
      windStrength: 0.52,
      pollenCount: 140,
      pollenColor: '#fff2dc',
      foliageTintA: '#233b24',
      foliageTintB: '#3e5430',
      backlitColor: '#95ab5e',
      backlitStrength: 0.45,
      mistPlanes: 9,
      mistColor: '#dde5ea',
      mistOpacity: 0.14,
    },
    audio: {
      windFreq: 420,
      windGain: 0.11,
      waterLapGain: 0.15,
      insectGain: 0.0,
      insectFreq: 0,
      birdIntervalSec: [5.5, 13],
      isSwamp: false,
    },
  },
  {
    id: 'misty-cove',
    shortName: 'Misty Cove',
    name: 'Misty Pine Cove',
    biome: 'lake',
    seed: 2917,
    worldSize: 380,
    terrainSegments: 304,
    spawnX: -4,
    spawnZ: 24,
    spawnHeading: 0.18,
    minNavDepth: 0.85,
    maxDistanceFromOrigin: 112,
    water: {
      shallowColor: '#3a595c',
      deepColor: '#132028',
      absorption: [0.85, 0.52, 0.44],
      scatterColor: '#294449',
      foamColor: '#d7dfe2',
      roughness: 0.028,
      reflectionStrength: 0.96,
      reflectionDistortion: 0.014,
      rippleScale: 1.15,
      rippleStrength: 0.13,
      rippleSpeed: 0.42,
      shoreFoamWidth: 0.3,
      causticStrength: 0.25,
      waves: [
        { dirX: 0.72, dirZ: 0.69, wavelength: 16.5, amplitude: 0.028, steepness: 0.1, speed: 0.78 },
        { dirX: -0.58, dirZ: 0.81, wavelength: 10.2, amplitude: 0.018, steepness: 0.09, speed: 0.92 },
        { dirX: 0.28, dirZ: -0.96, wavelength: 6.1, amplitude: 0.01, steepness: 0.07, speed: 1.1 },
        { dirX: -0.89, dirZ: -0.45, wavelength: 3.4, amplitude: 0.006, steepness: 0.05, speed: 1.3 },
      ],
    },
    sky: {
      sunElevationDeg: 28,
      sunAzimuthDeg: 215,
      turbidity: 4.0,
      overcast: 0.78,
      zenithColor: '#5c6f7e',
      horizonColor: '#b7c2c8',
      sunTint: '#e8eef2',
      cloudColor: '#d2dade',
      cloudShadowColor: '#7a8894',
      cloudCoverage: 0.82,
      cloudSoftness: 0.34,
      cloudSpeed: 0.005,
      fogColor: '#aab6bc',
      fogDensity: 0.0068,
      ambientSkyColor: '#9fb0ba',
      ambientGroundColor: '#363d35',
      ambientIntensity: 1.15,
      sunIntensity: 1.45,
      exposure: 1.02,
      bloomStrength: 0.06,
      bloomThreshold: 1.9,
      contrast: 1.04,
      saturation: 0.94,
    },
    terrain: {
      bedLow: '#232e2c',
      bedHigh: '#54554b',
      wetShore: '#21221f',
      soil: '#3c392d',
      moss: '#3a4a2a',
      rock: '#4f5553',
      scree: '#626661',
      snow: '#c9d0d4',
      snowElevation: 60.0,
      triplanarScale: 0.08,
      rockSlopeStart: 0.45,
      rockSlopeEnd: 0.72,
      wetBandHeight: 0.5,
    },
    vegetation: {
      treeCount: 580,
      spruceRatio: 0.48,
      pineRatio: 0.3,
      birchRatio: 0.22,
      cypressRatio: 0,
      willowRatio: 0,
      kneeClusters: 0,
      mossCurtainDensity: 0,
      reedClusters: 240,
      lilyPadClusters: 28,
      duckweedPatches: 0,
      boulderCount: 320,
      logCount: 44,
      windStrength: 0.28,
      pollenCount: 90,
      pollenColor: '#d8e2e6',
      foliageTintA: '#203628',
      foliageTintB: '#44573a',
      backlitColor: '#7b9176',
      backlitStrength: 0.3,
      mistPlanes: 14,
      mistColor: '#c3ced3',
      mistOpacity: 0.22,
    },
    audio: {
      windFreq: 310,
      windGain: 0.08,
      waterLapGain: 0.11,
      insectGain: 0.0,
      insectFreq: 0,
      birdIntervalSec: [7.0, 16],
      isSwamp: false,
    },
  },
  {
    id: 'cypress-bayou',
    shortName: 'Cypress Bayou',
    name: 'Cypress Bayou',
    biome: 'swamp',
    seed: 5183,
    worldSize: 340,
    terrainSegments: 296,
    spawnX: 0,
    spawnZ: 34,
    spawnHeading: 0.0,
    minNavDepth: 0.55,
    maxDistanceFromOrigin: 100,
    water: {
      shallowColor: '#5c4b28',
      deepColor: '#16140c',
      absorption: [1.05, 1.38, 2.35],
      scatterColor: '#483b1d',
      foamColor: '#cec5aa',
      roughness: 0.036,
      reflectionStrength: 0.94,
      reflectionDistortion: 0.015,
      rippleScale: 1.25,
      rippleStrength: 0.12,
      rippleSpeed: 0.35,
      shoreFoamWidth: 0.26,
      causticStrength: 0.32,
      waves: [
        { dirX: 0.61, dirZ: 0.79, wavelength: 14.0, amplitude: 0.022, steepness: 0.09, speed: 0.68 },
        { dirX: -0.74, dirZ: 0.67, wavelength: 8.6, amplitude: 0.015, steepness: 0.08, speed: 0.85 },
        { dirX: 0.18, dirZ: -0.98, wavelength: 5.2, amplitude: 0.009, steepness: 0.06, speed: 1.05 },
        { dirX: -0.92, dirZ: -0.39, wavelength: 3.1, amplitude: 0.005, steepness: 0.04, speed: 1.2 },
      ],
    },
    sky: {
      sunElevationDeg: 24,
      sunAzimuthDeg: 186,
      turbidity: 4.8,
      overcast: 0.26,
      zenithColor: '#466a78',
      horizonColor: '#d9c9a2',
      sunTint: '#ffe1a6',
      cloudColor: '#f3e8d2',
      cloudShadowColor: '#8d8c78',
      cloudCoverage: 0.42,
      cloudSoftness: 0.28,
      cloudSpeed: 0.005,
      fogColor: '#aea98b',
      fogDensity: 0.0076,
      ambientSkyColor: '#9fb092',
      ambientGroundColor: '#36321e',
      ambientIntensity: 0.92,
      sunIntensity: 2.85,
      exposure: 1.05,
      bloomStrength: 0.12,
      bloomThreshold: 1.45,
      contrast: 1.07,
      saturation: 1.02,
    },
    terrain: {
      bedLow: '#1b160d',
      bedHigh: '#463820',
      wetShore: '#211c13',
      soil: '#38311f',
      moss: '#465127',
      rock: '#454338',
      scree: '#4f4939',
      snow: '#c9c5b2',
      snowElevation: 90.0,
      triplanarScale: 0.09,
      rockSlopeStart: 0.6,
      rockSlopeEnd: 0.85,
      wetBandHeight: 0.65,
    },
    vegetation: {
      treeCount: 350,
      spruceRatio: 0,
      pineRatio: 0,
      birchRatio: 0,
      cypressRatio: 0.88,
      willowRatio: 0.12,
      kneeClusters: 220,
      mossCurtainDensity: 1.0,
      reedClusters: 360,
      lilyPadClusters: 82,
      duckweedPatches: 64,
      boulderCount: 68,
      logCount: 38,
      windStrength: 0.34,
      pollenCount: 220,
      pollenColor: '#f5e2ad',
      foliageTintA: '#3b4e27',
      foliageTintB: '#626f37',
      backlitColor: '#b5bc5d',
      backlitStrength: 0.65,
      mistPlanes: 13,
      mistColor: '#cfd0ad',
      mistOpacity: 0.2,
    },
    audio: {
      windFreq: 260,
      windGain: 0.055,
      waterLapGain: 0.09,
      insectGain: 0.095,
      insectFreq: 4200,
      birdIntervalSec: [6.0, 12],
      isSwamp: true,
    },
  },
  {
    id: 'reed-slough',
    shortName: 'Reed Slough',
    name: 'Reed Marsh Slough',
    biome: 'swamp',
    seed: 7829,
    worldSize: 340,
    terrainSegments: 304,
    spawnX: 0,
    spawnZ: 36,
    spawnHeading: -0.08,
    minNavDepth: 0.55,
    maxDistanceFromOrigin: 108,
    water: {
      shallowColor: '#565c32',
      deepColor: '#1a2013',
      absorption: [1.18, 0.92, 1.85],
      scatterColor: '#4a5228',
      foamColor: '#d4ceb2',
      roughness: 0.04,
      reflectionStrength: 0.9,
      reflectionDistortion: 0.018,
      rippleScale: 1.35,
      rippleStrength: 0.16,
      rippleSpeed: 0.5,
      shoreFoamWidth: 0.28,
      causticStrength: 0.28,
      waves: [
        { dirX: 0.92, dirZ: 0.39, wavelength: 11.5, amplitude: 0.025, steepness: 0.12, speed: 0.85 },
        { dirX: -0.46, dirZ: 0.89, wavelength: 7.4, amplitude: 0.016, steepness: 0.1, speed: 1.0 },
        { dirX: 0.32, dirZ: -0.95, wavelength: 4.6, amplitude: 0.01, steepness: 0.08, speed: 1.2 },
        { dirX: -0.84, dirZ: -0.54, wavelength: 2.8, amplitude: 0.006, steepness: 0.06, speed: 1.35 },
      ],
    },
    sky: {
      sunElevationDeg: 11.8,
      sunAzimuthDeg: 184,
      turbidity: 5.2,
      overcast: 0.22,
      zenithColor: '#3f5a75',
      horizonColor: '#e5b880',
      sunTint: '#ffd08f',
      cloudColor: '#f7d8b0',
      cloudShadowColor: '#8d7d6e',
      cloudCoverage: 0.38,
      cloudSoftness: 0.25,
      cloudSpeed: 0.009,
      fogColor: '#c4ad86',
      fogDensity: 0.0064,
      ambientSkyColor: '#9c9e8d',
      ambientGroundColor: '#3b341e',
      ambientIntensity: 0.82,
      sunIntensity: 3.25,
      exposure: 1.08,
      bloomStrength: 0.14,
      bloomThreshold: 1.35,
      contrast: 1.08,
      saturation: 1.05,
    },
    terrain: {
      bedLow: '#1b1d12',
      bedHigh: '#47452a',
      wetShore: '#211f14',
      soil: '#3d3622',
      moss: '#4e5428',
      rock: '#4b473a',
      scree: '#5a523c',
      snow: '#cfc5aa',
      snowElevation: 90.0,
      triplanarScale: 0.085,
      rockSlopeStart: 0.58,
      rockSlopeEnd: 0.84,
      wetBandHeight: 0.6,
    },
    vegetation: {
      treeCount: 230,
      spruceRatio: 0,
      pineRatio: 0,
      birchRatio: 0.08,
      cypressRatio: 0.22,
      willowRatio: 0.7,
      kneeClusters: 68,
      mossCurtainDensity: 0.45,
      reedClusters: 760,
      lilyPadClusters: 68,
      duckweedPatches: 72,
      boulderCount: 52,
      logCount: 28,
      windStrength: 0.62,
      pollenCount: 280,
      pollenColor: '#ffdfb0',
      foliageTintA: '#465429',
      foliageTintB: '#7a7536',
      backlitColor: '#d9c666',
      backlitStrength: 0.85,
      mistPlanes: 10,
      mistColor: '#dfc69d',
      mistOpacity: 0.17,
    },
    audio: {
      windFreq: 560,
      windGain: 0.095,
      waterLapGain: 0.11,
      insectGain: 0.11,
      insectFreq: 3850,
      birdIntervalSec: [5.0, 11],
      isSwamp: true,
    },
  },
  {
    id: 'dolomite-fjord',
    shortName: 'Dolomite Fjord',
    name: 'Dolomite Dawn Fjord',
    biome: 'lake',
    seed: 6211,
    worldSize: 460,
    terrainSegments: 320,
    spawnX: 0,
    spawnZ: 30,
    spawnHeading: -0.12,
    minNavDepth: 0.9,
    maxDistanceFromOrigin: 124,
    water: {
      shallowColor: '#4d9a9a',
      deepColor: '#0b2a3d',
      absorption: [0.95, 0.26, 0.22],
      scatterColor: '#2f8a8c',
      foamColor: '#eef4f4',
      roughness: 0.034,
      reflectionStrength: 0.95,
      reflectionDistortion: 0.016,
      rippleScale: 0.9,
      rippleStrength: 0.17,
      rippleSpeed: 0.55,
      shoreFoamWidth: 0.5,
      causticStrength: 0.82,
      waves: [
        { dirX: 0.78, dirZ: 0.63, wavelength: 15.5, amplitude: 0.052, steepness: 0.19, speed: 1.02 },
        { dirX: -0.41, dirZ: 0.91, wavelength: 10.4, amplitude: 0.036, steepness: 0.18, speed: 1.16 },
        { dirX: 0.52, dirZ: -0.85, wavelength: 6.2, amplitude: 0.021, steepness: 0.15, speed: 1.32 },
        { dirX: -0.88, dirZ: -0.47, wavelength: 3.8, amplitude: 0.012, steepness: 0.11, speed: 1.55 },
      ],
    },
    sky: {
      sunElevationDeg: 24.5,
      sunAzimuthDeg: 318,
      turbidity: 2.0,
      overcast: 0.08,
      zenithColor: '#1f4f8f',
      horizonColor: '#dfe4e6',
      sunTint: '#fff0d8',
      cloudColor: '#ffffff',
      cloudShadowColor: '#8ea3ba',
      cloudCoverage: 0.26,
      cloudSoftness: 0.2,
      cloudSpeed: 0.01,
      fogColor: '#c9d7df',
      fogDensity: 0.0022,
      ambientSkyColor: '#a6c4e6',
      ambientGroundColor: '#6b6d5e',
      ambientIntensity: 1.02,
      sunIntensity: 3.95,
      exposure: 1.05,
      bloomStrength: 0.12,
      bloomThreshold: 1.65,
      contrast: 1.08,
      saturation: 1.05,
    },
    terrain: {
      bedLow: '#3e504b',
      bedHigh: '#a59d8c',
      wetShore: '#4a463c',
      soil: '#8a7f6a',
      moss: '#5f6f46',
      rock: '#ded5c2',
      scree: '#e7decb',
      snow: '#f4f7fa',
      snowElevation: 28.0,
      triplanarScale: 0.065,
      rockSlopeStart: 0.36,
      rockSlopeEnd: 0.62,
      wetBandHeight: 0.5,
    },
    vegetation: {
      treeCount: 520,
      spruceRatio: 0.55,
      pineRatio: 0.35,
      birchRatio: 0.1,
      cypressRatio: 0,
      willowRatio: 0,
      kneeClusters: 0,
      mossCurtainDensity: 0,
      reedClusters: 90,
      lilyPadClusters: 0,
      duckweedPatches: 0,
      boulderCount: 360,
      logCount: 22,
      windStrength: 0.62,
      pollenCount: 120,
      pollenColor: '#fff4e2',
      foliageTintA: '#2a4429',
      foliageTintB: '#4c5f36',
      backlitColor: '#a8b96b',
      backlitStrength: 0.5,
      mistPlanes: 7,
      mistColor: '#e2ecf0',
      mistOpacity: 0.1,
    },
    audio: {
      windFreq: 480,
      windGain: 0.13,
      waterLapGain: 0.14,
      insectGain: 0.0,
      insectFreq: 0,
      birdIntervalSec: [5.0, 12],
      isSwamp: false,
    },
  },
  {
    id: 'dusk-lagoon',
    shortName: 'Dusk Lagoon',
    name: 'Dusk Lotus Lagoon',
    biome: 'swamp',
    seed: 9341,
    worldSize: 360,
    terrainSegments: 304,
    spawnX: 0,
    spawnZ: 32,
    spawnHeading: 0.06,
    minNavDepth: 0.55,
    maxDistanceFromOrigin: 106,
    water: {
      shallowColor: '#4a5a3e',
      deepColor: '#121a18',
      absorption: [1.25, 1.05, 1.55],
      scatterColor: '#3f5244',
      foamColor: '#d8d2c4',
      roughness: 0.026,
      reflectionStrength: 0.97,
      reflectionDistortion: 0.012,
      rippleScale: 1.2,
      rippleStrength: 0.09,
      rippleSpeed: 0.3,
      shoreFoamWidth: 0.22,
      causticStrength: 0.2,
      waves: [
        { dirX: 0.66, dirZ: 0.75, wavelength: 15.0, amplitude: 0.018, steepness: 0.08, speed: 0.62 },
        { dirX: -0.71, dirZ: 0.7, wavelength: 9.4, amplitude: 0.012, steepness: 0.07, speed: 0.8 },
        { dirX: 0.22, dirZ: -0.98, wavelength: 5.6, amplitude: 0.007, steepness: 0.05, speed: 1.0 },
        { dirX: -0.9, dirZ: -0.43, wavelength: 3.2, amplitude: 0.004, steepness: 0.04, speed: 1.15 },
      ],
    },
    sky: {
      sunElevationDeg: 6.5,
      sunAzimuthDeg: 250,
      turbidity: 5.5,
      overcast: 0.18,
      zenithColor: '#2b3f68',
      horizonColor: '#e8956a',
      sunTint: '#ffb27a',
      cloudColor: '#ffd2b0',
      cloudShadowColor: '#6f6580',
      cloudCoverage: 0.44,
      cloudSoftness: 0.3,
      cloudSpeed: 0.006,
      fogColor: '#b39486',
      fogDensity: 0.0072,
      ambientSkyColor: '#8e93b5',
      ambientGroundColor: '#3a3330',
      ambientIntensity: 0.72,
      sunIntensity: 2.6,
      exposure: 1.12,
      bloomStrength: 0.18,
      bloomThreshold: 1.3,
      contrast: 1.08,
      saturation: 1.08,
    },
    terrain: {
      bedLow: '#161a14',
      bedHigh: '#4a4a3a',
      wetShore: '#1e1c18',
      soil: '#3a322a',
      moss: '#40502d',
      rock: '#4a4340',
      scree: '#5b5149',
      snow: '#cfc7bd',
      snowElevation: 90.0,
      triplanarScale: 0.09,
      rockSlopeStart: 0.6,
      rockSlopeEnd: 0.86,
      wetBandHeight: 0.62,
    },
    vegetation: {
      treeCount: 300,
      spruceRatio: 0,
      pineRatio: 0,
      birchRatio: 0.06,
      cypressRatio: 0.5,
      willowRatio: 0.44,
      kneeClusters: 130,
      mossCurtainDensity: 0.75,
      reedClusters: 420,
      lilyPadClusters: 120,
      duckweedPatches: 56,
      boulderCount: 60,
      logCount: 32,
      windStrength: 0.3,
      pollenCount: 170,
      pollenColor: '#ffd9a8',
      foliageTintA: '#35482c',
      foliageTintB: '#5d633d',
      backlitColor: '#c9b26a',
      backlitStrength: 0.72,
      mistPlanes: 16,
      mistColor: '#d9b9a6',
      mistOpacity: 0.24,
    },
    audio: {
      windFreq: 220,
      windGain: 0.05,
      waterLapGain: 0.08,
      insectGain: 0.12,
      insectFreq: 4100,
      birdIntervalSec: [6.0, 13],
      isSwamp: true,
    },
  },
  {
    id: 'frostpeak-basin',
    shortName: 'Frostpeak',
    name: 'Frostpeak Snow Basin',
    biome: 'lake',
    seed: 8673,
    worldSize: 480,
    terrainSegments: 320,
    spawnX: 0,
    spawnZ: 34,
    spawnHeading: -0.1,
    minNavDepth: 0.9,
    maxDistanceFromOrigin: 124,
    water: {
      shallowColor: '#5c8f9c',
      deepColor: '#0f2533',
      absorption: [0.78, 0.3, 0.24],
      scatterColor: '#2a6f84',
      foamColor: '#f0f6fa',
      roughness: 0.03,
      reflectionStrength: 0.96,
      reflectionDistortion: 0.015,
      rippleScale: 0.85,
      rippleStrength: 0.15,
      rippleSpeed: 0.5,
      shoreFoamWidth: 0.5,
      causticStrength: 0.34,
      waves: [
        { dirX: 0.74, dirZ: 0.67, wavelength: 15.0, amplitude: 0.048, steepness: 0.18, speed: 1.0 },
        { dirX: -0.44, dirZ: 0.9, wavelength: 9.8, amplitude: 0.032, steepness: 0.16, speed: 1.12 },
        { dirX: 0.55, dirZ: -0.84, wavelength: 5.9, amplitude: 0.018, steepness: 0.13, speed: 1.3 },
        { dirX: -0.87, dirZ: -0.49, wavelength: 3.5, amplitude: 0.01, steepness: 0.1, speed: 1.5 },
      ],
    },
    sky: {
      sunElevationDeg: 15.5,
      sunAzimuthDeg: 205,
      turbidity: 1.7,
      overcast: 0.14,
      zenithColor: '#23508f',
      horizonColor: '#dbe6f0',
      sunTint: '#ffe7c4',
      cloudColor: '#ffffff',
      cloudShadowColor: '#8aa0bc',
      cloudCoverage: 0.3,
      cloudSoftness: 0.22,
      cloudSpeed: 0.009,
      fogColor: '#cfdbe6',
      fogDensity: 0.0029,
      ambientSkyColor: '#a9c1e0',
      ambientGroundColor: '#6e7278',
      ambientIntensity: 0.98,
      sunIntensity: 3.45,
      exposure: 1.02,
      bloomStrength: 0.13,
      bloomThreshold: 1.55,
      contrast: 1.07,
      saturation: 1.02,
    },
    terrain: {
      bedLow: '#243a40',
      bedHigh: '#8b9ba0',
      wetShore: '#4a5257',
      soil: '#8b8f95',
      moss: '#48503e',
      rock: '#8b939c',
      scree: '#a6aeb6',
      snow: '#f7fbff',
      snowElevation: 3.5,
      triplanarScale: 0.07,
      rockSlopeStart: 0.34,
      rockSlopeEnd: 0.6,
      wetBandHeight: 0.45,
    },
    vegetation: {
      treeCount: 470,
      spruceRatio: 0.62,
      pineRatio: 0.34,
      birchRatio: 0.04,
      cypressRatio: 0,
      willowRatio: 0,
      kneeClusters: 0,
      mossCurtainDensity: 0,
      reedClusters: 0,
      lilyPadClusters: 0,
      duckweedPatches: 0,
      boulderCount: 330,
      logCount: 18,
      windStrength: 0.58,
      pollenCount: 260,
      pollenColor: '#f4f8ff',
      foliageTintA: '#2c4034',
      foliageTintB: '#4a5c4d',
      backlitColor: '#b9c9d8',
      backlitStrength: 0.34,
      mistPlanes: 13,
      mistColor: '#e8f0f8',
      mistOpacity: 0.17,
    },
    audio: {
      windFreq: 470,
      windGain: 0.135,
      waterLapGain: 0.12,
      insectGain: 0.0,
      insectFreq: 0,
      birdIntervalSec: [6.0, 13],
      isSwamp: false,
    },
  },
  {
    id: 'eaglehorn-peak',
    shortName: 'Eaglehorn',
    name: 'Eaglehorn Peak',
    biome: 'lake',
    seed: 5521,
    worldSize: 500,
    terrainSegments: 320,
    spawnX: 0,
    spawnZ: 34,
    spawnHeading: -0.08,
    minNavDepth: 0.9,
    maxDistanceFromOrigin: 128,
    water: {
      shallowColor: '#4b8b94',
      deepColor: '#0c2436',
      absorption: [0.82, 0.28, 0.24],
      scatterColor: '#2d7687',
      foamColor: '#edf4f6',
      roughness: 0.03,
      reflectionStrength: 0.96,
      reflectionDistortion: 0.014,
      rippleScale: 0.88,
      rippleStrength: 0.15,
      rippleSpeed: 0.5,
      shoreFoamWidth: 0.45,
      causticStrength: 0.55,
      waves: [
        { dirX: 0.76, dirZ: 0.65, wavelength: 15.2, amplitude: 0.05, steepness: 0.18, speed: 1.0 },
        { dirX: -0.45, dirZ: 0.89, wavelength: 9.8, amplitude: 0.033, steepness: 0.16, speed: 1.13 },
        { dirX: 0.54, dirZ: -0.84, wavelength: 5.9, amplitude: 0.018, steepness: 0.13, speed: 1.3 },
        { dirX: -0.87, dirZ: -0.49, wavelength: 3.5, amplitude: 0.01, steepness: 0.1, speed: 1.5 },
      ],
    },
    sky: {
      sunElevationDeg: 19.5,
      sunAzimuthDeg: 286,
      turbidity: 2.0,
      overcast: 0.1,
      zenithColor: '#22508d',
      horizonColor: '#e2d2bc',
      sunTint: '#ffe0b8',
      cloudColor: '#fff4e6',
      cloudShadowColor: '#8ea3bc',
      cloudCoverage: 0.3,
      cloudSoftness: 0.22,
      cloudSpeed: 0.009,
      fogColor: '#cbd3d9',
      fogDensity: 0.0027,
      ambientSkyColor: '#a6bfdc',
      ambientGroundColor: '#6f6a60',
      ambientIntensity: 0.95,
      sunIntensity: 3.5,
      exposure: 1.02,
      bloomStrength: 0.13,
      bloomThreshold: 1.55,
      contrast: 1.07,
      saturation: 1.03,
    },
    terrain: {
      bedLow: '#2e3f43',
      bedHigh: '#8d968f',
      wetShore: '#43463f',
      soil: '#6f6654',
      moss: '#4a5c38',
      rock: '#a9a89f',
      scree: '#bcb6a9',
      snow: '#f1f5f9',
      snowElevation: 38.0,
      triplanarScale: 0.068,
      rockSlopeStart: 0.34,
      rockSlopeEnd: 0.6,
      wetBandHeight: 0.5,
    },
    vegetation: {
      treeCount: 450,
      spruceRatio: 0.58,
      pineRatio: 0.34,
      birchRatio: 0.08,
      cypressRatio: 0,
      willowRatio: 0,
      kneeClusters: 0,
      mossCurtainDensity: 0,
      reedClusters: 60,
      lilyPadClusters: 0,
      duckweedPatches: 0,
      boulderCount: 340,
      logCount: 20,
      windStrength: 0.58,
      pollenCount: 150,
      pollenColor: '#fff2de',
      foliageTintA: '#2a442f',
      foliageTintB: '#4c5c3a',
      backlitColor: '#b3bd77',
      backlitStrength: 0.42,
      mistPlanes: 10,
      mistColor: '#e2e9ee',
      mistOpacity: 0.13,
    },
    audio: {
      windFreq: 470,
      windGain: 0.13,
      waterLapGain: 0.13,
      insectGain: 0.0,
      insectFreq: 0,
      birdIntervalSec: [5.5, 12],
      isSwamp: false,
    },
  },
  {
    id: 'sunken-caldera',
    shortName: 'Caldera',
    name: 'Sunken Caldera',
    biome: 'lake',
    seed: 3137,
    worldSize: 440,
    terrainSegments: 320,
    spawnX: 0,
    spawnZ: 26,
    spawnHeading: 0.05,
    minNavDepth: 0.9,
    maxDistanceFromOrigin: 120,
    water: {
      shallowColor: '#4a9a8a',
      deepColor: '#0d2230',
      absorption: [0.9, 0.3, 0.28],
      scatterColor: '#2f8078',
      foamColor: '#e8f2f0',
      roughness: 0.032,
      reflectionStrength: 0.95,
      reflectionDistortion: 0.015,
      rippleScale: 0.95,
      rippleStrength: 0.14,
      rippleSpeed: 0.48,
      shoreFoamWidth: 0.36,
      causticStrength: 0.62,
      waves: [
        { dirX: 0.81, dirZ: 0.59, wavelength: 14.5, amplitude: 0.04, steepness: 0.16, speed: 0.95 },
        { dirX: -0.4, dirZ: 0.92, wavelength: 9.0, amplitude: 0.026, steepness: 0.14, speed: 1.08 },
        { dirX: 0.5, dirZ: -0.87, wavelength: 5.6, amplitude: 0.015, steepness: 0.11, speed: 1.24 },
        { dirX: -0.9, dirZ: -0.44, wavelength: 3.4, amplitude: 0.008, steepness: 0.09, speed: 1.4 },
      ],
    },
    sky: {
      sunElevationDeg: 20.5,
      sunAzimuthDeg: 152,
      turbidity: 3.1,
      overcast: 0.16,
      zenithColor: '#355980',
      horizonColor: '#dbc4a6',
      sunTint: '#ffdcb8',
      cloudColor: '#f7ead9',
      cloudShadowColor: '#8a94a4',
      cloudCoverage: 0.36,
      cloudSoftness: 0.27,
      cloudSpeed: 0.006,
      fogColor: '#c8c6b8',
      fogDensity: 0.0042,
      ambientSkyColor: '#a7b5c4',
      ambientGroundColor: '#5a554c',
      ambientIntensity: 0.96,
      sunIntensity: 3.15,
      exposure: 1.04,
      bloomStrength: 0.12,
      bloomThreshold: 1.5,
      contrast: 1.07,
      saturation: 1.02,
    },
    terrain: {
      bedLow: '#232d2e',
      bedHigh: '#6b6a60',
      wetShore: '#35322d',
      soil: '#4f463c',
      moss: '#4a5636',
      rock: '#5c5a5a',
      scree: '#6e6862',
      snow: '#e8edf2',
      snowElevation: 46.0,
      triplanarScale: 0.075,
      rockSlopeStart: 0.38,
      rockSlopeEnd: 0.64,
      wetBandHeight: 0.55,
    },
    vegetation: {
      treeCount: 380,
      spruceRatio: 0.48,
      pineRatio: 0.4,
      birchRatio: 0.12,
      cypressRatio: 0,
      willowRatio: 0,
      kneeClusters: 0,
      mossCurtainDensity: 0,
      reedClusters: 170,
      lilyPadClusters: 22,
      duckweedPatches: 0,
      boulderCount: 320,
      logCount: 32,
      windStrength: 0.36,
      pollenCount: 190,
      pollenColor: '#ffe9c4',
      foliageTintA: '#2b3a2a',
      foliageTintB: '#4a5639',
      backlitColor: '#9eab6e',
      backlitStrength: 0.38,
      mistPlanes: 16,
      mistColor: '#d7ddd8',
      mistOpacity: 0.19,
    },
    audio: {
      windFreq: 320,
      windGain: 0.085,
      waterLapGain: 0.12,
      insectGain: 0.02,
      insectFreq: 3800,
      birdIntervalSec: [6.5, 14],
      isSwamp: false,
    },
  },
  {
    id: 'redstone-gorge',
    shortName: 'Redstone',
    name: 'Redstone Gorge',
    biome: 'lake',
    seed: 2741,
    worldSize: 480,
    terrainSegments: 320,
    spawnX: 0,
    spawnZ: 34,
    spawnHeading: 0.0,
    minNavDepth: 0.85,
    maxDistanceFromOrigin: 118,
    water: {
      shallowColor: '#4c7a6b',
      deepColor: '#142522',
      absorption: [1.0, 0.45, 0.35],
      scatterColor: '#3f6f5d',
      foamColor: '#e6dcc8',
      roughness: 0.036,
      reflectionStrength: 0.93,
      reflectionDistortion: 0.017,
      rippleScale: 1.05,
      rippleStrength: 0.16,
      rippleSpeed: 0.55,
      shoreFoamWidth: 0.32,
      causticStrength: 0.48,
      waves: [
        { dirX: 0.74, dirZ: 0.67, wavelength: 12.8, amplitude: 0.04, steepness: 0.16, speed: 0.92 },
        { dirX: -0.48, dirZ: 0.88, wavelength: 8.2, amplitude: 0.025, steepness: 0.13, speed: 1.05 },
        { dirX: 0.42, dirZ: -0.91, wavelength: 5.1, amplitude: 0.014, steepness: 0.1, speed: 1.22 },
        { dirX: -0.86, dirZ: -0.5, wavelength: 3.2, amplitude: 0.008, steepness: 0.08, speed: 1.38 },
      ],
    },
    sky: {
      sunElevationDeg: 25.5,
      sunAzimuthDeg: 236,
      turbidity: 3.3,
      overcast: 0.08,
      zenithColor: '#385b84',
      horizonColor: '#e6c59a',
      sunTint: '#ffd9a8',
      cloudColor: '#fbe9cf',
      cloudShadowColor: '#8f8f86',
      cloudCoverage: 0.22,
      cloudSoftness: 0.23,
      cloudSpeed: 0.007,
      fogColor: '#cdb99f',
      fogDensity: 0.0034,
      ambientSkyColor: '#a6b4c4',
      ambientGroundColor: '#6a4a36',
      ambientIntensity: 0.94,
      sunIntensity: 3.25,
      exposure: 1.04,
      bloomStrength: 0.12,
      bloomThreshold: 1.5,
      contrast: 1.08,
      saturation: 1.04,
    },
    terrain: {
      bedLow: '#3a2a20',
      bedHigh: '#9a7050',
      wetShore: '#5a3a28',
      soil: '#9a5a3a',
      moss: '#6a5a34',
      rock: '#b5653f',
      scree: '#c07a52',
      snow: '#e6d8c8',
      snowElevation: 90.0,
      triplanarScale: 0.072,
      rockSlopeStart: 0.36,
      rockSlopeEnd: 0.62,
      wetBandHeight: 0.5,
    },
    vegetation: {
      treeCount: 280,
      spruceRatio: 0.1,
      pineRatio: 0.5,
      birchRatio: 0.4,
      cypressRatio: 0,
      willowRatio: 0,
      kneeClusters: 0,
      mossCurtainDensity: 0,
      reedClusters: 140,
      lilyPadClusters: 0,
      duckweedPatches: 0,
      boulderCount: 300,
      logCount: 26,
      windStrength: 0.38,
      pollenCount: 170,
      pollenColor: '#ffe3b8',
      foliageTintA: '#34452a',
      foliageTintB: '#5d6035',
      backlitColor: '#c4b56b',
      backlitStrength: 0.45,
      mistPlanes: 8,
      mistColor: '#e3c8a8',
      mistOpacity: 0.12,
    },
    audio: {
      windFreq: 380,
      windGain: 0.1,
      waterLapGain: 0.12,
      insectGain: 0.02,
      insectFreq: 3900,
      birdIntervalSec: [5.5, 12],
      isSwamp: false,
    },
  },
];

// ---------------------------------------------------------------------------
// Deterministic Seeded Math & Noise (shared by Terrain, Flora, Water, Physics)
// ---------------------------------------------------------------------------

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2(ix: number, iz: number, seed: number): number {
  let h = Math.imul(ix, 374761393) + Math.imul(iz, 668265263) + Math.imul(seed, 1442695041);
  h = (h ^ (h >>> 13)) | 0;
  h = Math.imul(h, 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}

export function noise2D(x: number, z: number, seed: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = smooth(x - ix);
  const fz = smooth(z - iz);
  const a = hash2(ix, iz, seed);
  const b = hash2(ix + 1, iz, seed);
  const c = hash2(ix, iz + 1, seed);
  const d = hash2(ix + 1, iz + 1, seed);
  return a + (b - a) * fx + (c - a) * fz + (a - b - c + d) * fx * fz;
}

export function fbm2D(x: number, z: number, seed: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += (noise2D(x * freq, z * freq, seed + i * 97) * 2 - 1) * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return sum / norm;
}

export function ridged2D(x: number, z: number, seed: number, octaves = 4): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let weight = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    const n = 1 - Math.abs(noise2D(x * freq, z * freq, seed + i * 131) * 2 - 1);
    const r = n * n * weight;
    weight = Math.min(1, Math.max(0.15, r * 1.65));
    sum += r * amp;
    norm += amp;
    amp *= 0.5;
    freq *= 2.07;
  }
  return sum / norm;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

export interface TerrainSampler {
  heightAt: (x: number, z: number) => number;
  slopeAt: (x: number, z: number) => number;
  normalAt: (x: number, z: number) => [number, number, number];
  /** For swamp channels: signed distance to channel center (0 = centerline) */
  channelDistAt: (x: number, z: number) => number;
}

export function createTerrainSampler(loc: LocationConfig): TerrainSampler {
  const s = loc.seed;

  const channelCenterX = (z: number): number => {
    if (loc.id === 'cypress-bayou') {
      return Math.sin(z * 0.028 + 0.3) * 16 + Math.sin(z * 0.062 - 0.8) * 6;
    }
    // reed-slough
    return Math.sin(z * 0.036 - 0.2) * 20 + Math.cos(z * 0.075 + 0.5) * 7;
  };

  const heightAt = (x: number, z: number): number => {
    if (loc.id === 'alpine-lake') {
      const r = Math.hypot(x * 0.92, z * 0.86);
      const ang = Math.atan2(z, x);
      // Organic asymmetric glacial lake basin
      const coastWarp =
        fbm2D(x * 0.011, z * 0.011, s + 11, 3) * 28 +
        Math.sin(ang * 3 + 0.8) * 9 +
        Math.cos(ang * 5 - 1.2) * 6;
      const effR = r + coastWarp;

      // Underwater basin (smooth sandy/pebbly floor dropping to -11m)
      const lakeDepth = -10.5 * (1 - smoothstep(18, 86, effR));
      // Subtle shallow shoal bars near coves
      const shoal = fbm2D(x * 0.035, z * 0.035, s + 33, 3) * 1.4;

      // Rising forested shoreline slopes
      const slopeRise = Math.pow(smoothstep(74, 148, effR), 1.38) * 24;

      // Towering rugged alpine peaks with ridged multifractals around perimeter
      const peakMask = smoothstep(95, 190, effR);
      const ridge = ridged2D(x * 0.0125, z * 0.0125, s + 71, 5);
      const ridgeDetail = ridged2D(x * 0.032, z * 0.032, s + 99, 3) * 4.5;
      // Extra tall dramatic twin mountain amphitheater to the North (-Z) where the boat spawns facing!
      const northBoost = 1.0 + 0.62 * smoothstep(20, -140, z) * (1 - smoothstep(35, 150, Math.abs(x - 10)));
      const twinNotch = 1.0 - 0.24 * Math.exp(-Math.pow((x + 12) / 38, 2)) * smoothstep(-40, -150, z);
      const mountains = peakMask * (ridge * 46 + ridgeDetail) * northBoost * twinNotch;

      const micro = fbm2D(x * 0.075, z * 0.075, s + 157, 3) * 0.65;
      let h = lakeDepth + slopeRise + mountains + micro;
      if (effR > 58 && effR < 94) h += shoal * 0.65;

      // Keep spawn zone reliably deep
      const spawnDist = Math.hypot(x - loc.spawnX, z - loc.spawnZ);
      if (spawnDist < 22) {
        h = Math.min(h, -4.5 - (1 - spawnDist / 22) * 3.5);
      }
      return h;
    }

    if (loc.id === 'misty-cove') {
      const r = Math.hypot(x * 0.96, z * 0.9);
      const ang = Math.atan2(z, x);
      const warp =
        fbm2D(x * 0.016, z * 0.016, s + 17, 4) * 26 +
        Math.sin(ang * 2 - 0.6) * 10 +
        Math.sin(ang * 4 + 1.1) * 7;
      const effR = r + warp;

      const bed = -6.8 * (1 - smoothstep(14, 70, effR));
      const shoal = fbm2D(x * 0.04, z * 0.04, s + 41, 3) * 1.15;

      // Gentle rolling boreal ridges enclosing the cove
      const hillRise = Math.pow(smoothstep(58, 138, effR), 1.32) * 19;
      const hillNoise = (fbm2D(x * 0.015, z * 0.015, s + 83, 4) * 0.5 + 0.5) * 14 * smoothstep(66, 155, effR);
      const farPeak = ridged2D(x * 0.013, z * 0.013, s + 115, 4) * 16 * smoothstep(115, 190, effR);

      // One scenic rocky forested islet off to the right-front of spawn for composition depth
      const isletDist = Math.hypot(x - 24, z + 18);
      const islet = Math.max(0, 1 - isletDist / 17) ** 1.7 * 4.2 + fbm2D(x * 0.12, z * 0.12, s + 201, 2) * 0.45 * smoothstep(18, 6, isletDist);

      // Small moss boulder point off to the left
      const pointDist = Math.hypot(x + 30, z + 6);
      const point = Math.max(0, 1 - pointDist / 18) ** 1.8 * 3.4;

      let h = bed + hillRise + hillNoise + farPeak + islet + point + shoal * 0.55;
      const spawnDist = Math.hypot(x - loc.spawnX, z - loc.spawnZ);
      if (spawnDist < 18) {
        h = Math.min(h, -3.2 - (1 - spawnDist / 18) * 2.5);
      }
      return h;
    }

    if (loc.id === 'eaglehorn-peak') {
      // Dramatic alpine tarn beneath a dominant climbable spire and a secondary shoulder peak
      const r = Math.hypot(x * 0.9, z * 0.85);
      const ang = Math.atan2(z, x);
      const warp =
        fbm2D(x * 0.015, z * 0.015, s + 29, 4) * 20 +
        Math.sin(ang * 3 + 0.7) * 8 +
        Math.cos(ang * 5 - 1.3) * 5;
      const effR = r + warp;
      const lakeDepth = -11 * (1 - smoothstep(18, 80, effR));
      const shoal = fbm2D(x * 0.045, z * 0.045, s + 41, 3) * 1.1;
      const talus = Math.pow(smoothstep(60, 112, effR), 1.28) * 22;
      const rim = ridged2D(x * 0.012, z * 0.012, s + 71, 5) * 34 * smoothstep(86, 170, effR);
      const mountains = smoothstep(75, 185, effR) * ridged2D(x * 0.016, z * 0.016, s + 99, 4) * 20;
      const spikeDist = Math.hypot(x + 18, z + 44);
      const spire =
        Math.pow(Math.max(0, 1 - spikeDist / 42), 1.4) * 52 +
        Math.pow(Math.max(0, 1 - spikeDist / 20), 1.6) * 22;
      const peak2Dist = Math.hypot(x - 44, z + 12);
      const peak2 = Math.pow(Math.max(0, 1 - peak2Dist / 32), 1.5) * 30;
      const micro = fbm2D(x * 0.075, z * 0.075, s + 157, 3) * 0.55;
      let h = lakeDepth + talus + rim + mountains + spire + peak2 + micro;
      if (effR > 45 && effR < 84) h += shoal * 0.45;
      const spawnDist = Math.hypot(x - loc.spawnX, z - loc.spawnZ);
      if (spawnDist < 22) h = Math.min(h, -5.2 - (1 - spawnDist / 22) * 3.8);
      return h;
    }

    if (loc.id === 'sunken-caldera') {
      // Volcanic crater lake ringed by a continuous climbable caldera rim
      const r = Math.hypot(x * 0.95, z * 0.93);
      const ang = Math.atan2(z, x);
      const warp =
        fbm2D(x * 0.018, z * 0.018, s + 31, 4) * 22 +
        Math.sin(ang * 2 + 0.4) * 9 +
        Math.cos(ang * 4 - 0.8) * 6;
      const effR = r + warp;
      const basin = -10.8 * (1 - smoothstep(20, 74, effR));
      const shelf = smoothstep(30, 56, effR) * (1 - smoothstep(56, 76, effR)) * 1.0;
      const innerWall = Math.pow(smoothstep(68, 108, effR), 1.15) * 30;
      const rimNoise = ridged2D(x * 0.02, z * 0.02, s + 73, 4);
      const rim = smoothstep(86, 135, effR) * (18 + rimNoise * 24);
      const outer = smoothstep(112, 190, effR) * (fbm2D(x * 0.014, z * 0.014, s + 97, 4) * 0.5 + 0.5) * 22;
      const micro = fbm2D(x * 0.075, z * 0.075, s + 153, 3) * 0.55;
      let h = basin + shelf + innerWall + rim + outer + micro;
      const spawnDist = Math.hypot(x - loc.spawnX, z - loc.spawnZ);
      if (spawnDist < 20) h = Math.min(h, -5.0 - (1 - spawnDist / 20) * 3.4);
      return h;
    }

    if (loc.id === 'redstone-gorge') {
      // Winding canyon waterway below layered sandstone walls & mesa tops
      const cx = Math.sin(z * 0.035 + 0.4) * 14 + Math.sin(z * 0.07 - 0.7) * 5;
      const d = Math.abs(x - cx);
      const widthNoise = fbm2D(x * 0.03, z * 0.03, s + 37, 3) * 5;
      const effD = d + widthNoise;
      const channel = -8.5 * (1 - smoothstep(12, 44, effD));
      const shelf = smoothstep(20, 38, effD) * (1 - smoothstep(40, 52, effD)) * 1.2;
      const walls =
        Math.pow(smoothstep(36, 64, effD), 1.15) *
        (26 + ridged2D(x * 0.03, z * 0.03, s + 61, 4) * 18);
      const mesa = smoothstep(66, 92, effD) * (8 + fbm2D(x * 0.02, z * 0.02, s + 83, 3) * 4);
      const endBanks = smoothstep(95, 150, Math.abs(z)) * 12;
      const micro = fbm2D(x * 0.08, z * 0.08, s + 127, 3) * 0.4;
      let h = channel + shelf + walls + mesa + endBanks + micro;
      const spawnDist = Math.hypot(x - loc.spawnX, z - loc.spawnZ);
      if (spawnDist < 18) h = Math.min(h, -4.2 - (1 - spawnDist / 18) * 2.4);
      return h;
    }

    if (loc.id === 'frostpeak-basin') {
      // High snowbound cirque: deep cold lake ringed by towering snow-laden peaks
      const r = Math.hypot(x * 0.92, z * 0.88);
      const ang = Math.atan2(z, x);
      const warp =
        fbm2D(x * 0.012, z * 0.012, s + 13, 4) * 26 +
        Math.sin(ang * 3 + 1.2) * 10 +
        Math.cos(ang * 5 - 0.4) * 7;
      const effR = r + warp;
      const lakeDepth = -11.5 * (1 - smoothstep(16, 78, effR));
      const shoal = fbm2D(x * 0.04, z * 0.04, s + 37, 3) * 1.2;
      const talus = Math.pow(smoothstep(62, 128, effR), 1.25) * 26;
      const peakMask = smoothstep(92, 195, effR);
      const ridge = ridged2D(x * 0.0125, z * 0.0125, s + 71, 5);
      const ridgeDetail = ridged2D(x * 0.034, z * 0.034, s + 99, 3) * 5.0;
      const northBoost = 1.0 + 0.55 * smoothstep(20, -150, z) * (1 - smoothstep(40, 160, Math.abs(x + 8)));
      const peaks = peakMask * (ridge * 58 + ridgeDetail) * northBoost;
      const micro = fbm2D(x * 0.075, z * 0.075, s + 157, 3) * 0.6;
      let h = lakeDepth + talus + peaks + micro;
      if (effR > 46 && effR < 88) h += shoal * 0.55;
      const spawnDist = Math.hypot(x - loc.spawnX, z - loc.spawnZ);
      if (spawnDist < 24) {
        h = Math.min(h, -5.5 - (1 - spawnDist / 24) * 4.0);
      }
      return h;
    }

    if (loc.id === 'dolomite-fjord') {
      // Glacial fjord basin walled by sheer pale dolomite cliffs
      const r = Math.hypot(x * 1.18, (z + 16) * 0.74);
      const ang = Math.atan2(z + 16, x);
      const warp =
        fbm2D(x * 0.014, z * 0.014, s + 23, 4) * 20 +
        Math.sin(ang * 2.5 + 0.4) * 8 +
        Math.cos(ang * 5 - 1.0) * 5;
      const effR = r + warp;
      const basin = -13.5 * (1 - smoothstep(22, 88, effR));
      const shelf = smoothstep(28, 62, effR) * (1 - smoothstep(62, 84, effR)) * 1.15;
      const wallMask = smoothstep(68, 104, effR);
      const wallNoise = ridged2D(x * 0.018, z * 0.018, s + 71, 5);
      const wall = Math.pow(wallMask, 1.05) * (34 + wallNoise * 44);
      const peakMask = smoothstep(96, 185, effR);
      const peaks = peakMask * ridged2D(x * 0.011, z * 0.011, s + 99, 5) * 52;
      const micro = fbm2D(x * 0.07, z * 0.07, s + 157, 3) * 0.55;
      let h = basin + shelf + wall + peaks + micro;
      const spawnDist = Math.hypot(x - loc.spawnX, z - loc.spawnZ);
      if (spawnDist < 24) {
        h = Math.min(h, -5.5 - (1 - spawnDist / 24) * 4.0);
      }
      return h;
    }

    if (loc.id === 'dusk-lagoon') {
      // Wide, shallow lotus lagoon dotted with low wooded islets
      const r = Math.hypot(x * 0.95, (z - 4) * 0.88);
      const ang = Math.atan2(z - 4, x);
      const warp =
        fbm2D(x * 0.02, z * 0.02, s + 27, 4) * 24 +
        Math.sin(ang * 3 + 0.5) * 8 +
        Math.cos(ang * 5 - 0.9) * 5;
      const effR = r + warp;
      const basin = -4.6 * (1 - smoothstep(18, 86, effR));
      const shelf = smoothstep(46, 68, effR) * (1 - smoothstep(74, 94, effR)) * 0.65;
      const bank = Math.pow(smoothstep(74, 132, effR), 1.3) * 6.2;
      const hills = (fbm2D(x * 0.015, z * 0.015, s + 83, 4) * 0.5 + 0.5) * 9.5 * smoothstep(88, 168, effR);
      const isletA = Math.max(0, 1 - Math.hypot(x - 26, z + 20) / 9) ** 1.7 * 1.7;
      const isletB = Math.max(0, 1 - Math.hypot(x + 30, z - 8) / 11) ** 1.8 * 2.3;
      const isletC = Math.max(0, 1 - Math.hypot(x - 8, z + 42) / 7.5) ** 1.7 * 1.45;
      const micro = fbm2D(x * 0.08, z * 0.08, s + 123, 3) * 0.3;
      let h = basin + shelf + bank + hills + isletA + isletB + isletC + micro;
      const spawnDist = Math.hypot(x - loc.spawnX, z - loc.spawnZ);
      if (spawnDist < 22) {
        h = Math.min(h, -2.4 - (1 - spawnDist / 22) * 1.6);
      }
      return h;
    }

    if (loc.id === 'cypress-bayou') {
      const cx = channelCenterX(z);
      const dist = Math.abs(x - cx);
      const widthNoise = fbm2D(x * 0.025, z * 0.025, s + 19, 3) * 9;
      const effDist = dist + widthNoise;

      // Flooded bayou floor: deep winding channel (-2.4m), wide shallow cypress flats (-0.35m to -1.1m), gentle low peat hummocks (+0.3m to +2.8m)
      const channel = -2.35 * (1 - smoothstep(6, 28, effDist));
      const floodedFlats = -0.85 * (1 - smoothstep(26, 78, effDist));
      const hummocks = Math.max(0, fbm2D(x * 0.028, z * 0.028, s + 57, 4) - 0.18) * 3.8 * smoothstep(18, 45, effDist);
      const outerBank = smoothstep(58, 128, effDist) * 5.2;
      const micro = fbm2D(x * 0.09, z * 0.09, s + 123, 3) * 0.35;

      // End caps so the bayou doesn't abruptly hit the mesh edge
      const endFade = smoothstep(105, 165, Math.abs(z)) * 4.5;

      let h = channel + floodedFlats + hummocks + outerBank + micro + endFade;
      // Keep main winding channel cleanly navigable
      if (dist < 11.5 && Math.abs(z) < 100) {
        h = Math.min(h, -1.65 - (1 - dist / 11.5) * 0.9);
      }
      return h;
    }

    // reed-slough
    const cx = channelCenterX(z);
    const dist = Math.abs(x - cx);
    const widthNoise = fbm2D(x * 0.032, z * 0.032, s + 23, 3) * 6.5;
    const effDist = dist + widthNoise;

    const channel = -2.2 * (1 - smoothstep(5, 18.5, effDist));
    // Marsh shelf right around waterline (-0.25m to +0.55m) for dense cattails/sawgrass!
    const marshShelf = (smoothstep(10, 24, effDist) - 0.25) * 1.15;
    const marshMounds = fbm2D(x * 0.035, z * 0.035, s + 67, 4) * 1.4 * smoothstep(14, 34, effDist);
    const farBank = smoothstep(42, 125, effDist) * 6.8;
    const gentleHills = (fbm2D(x * 0.015, z * 0.015, s + 109, 3) * 0.5 + 0.5) * 5.5 * smoothstep(75, 150, effDist);
    const endFade = smoothstep(105, 165, Math.abs(z)) * 4.2;

    let h = channel + marshShelf + marshMounds + farBank + gentleHills + endFade;
    if (dist < 9.5 && Math.abs(z) < 100) {
      h = Math.min(h, -1.45 - (1 - dist / 9.5) * 0.85);
    }
    return h;
  };

  const normalAt = (x: number, z: number): [number, number, number] => {
    const eps = 0.65;
    const hL = heightAt(x - eps, z);
    const hR = heightAt(x + eps, z);
    const hD = heightAt(x, z - eps);
    const hU = heightAt(x, z + eps);
    const nx = hL - hR;
    const ny = 2 * eps;
    const nz = hD - hU;
    const inv = 1 / Math.hypot(nx, ny, nz);
    return [nx * inv, ny * inv, nz * inv];
  };

  const slopeAt = (x: number, z: number): number => {
    const n = normalAt(x, z);
    return 1 - n[1];
  };

  const channelDistAt = (x: number, z: number): number => {
    if (loc.biome === 'lake') return 0;
    if (loc.id === 'dusk-lagoon') return 999;
    return Math.abs(x - channelCenterX(z));
  };

  return { heightAt, slopeAt, normalAt, channelDistAt };
}

export function getSunDirection(sky: SkyParams, sunTimeOffset = 0): [number, number, number] {
  const elev = ((sky.sunElevationDeg + sunTimeOffset * 14) * Math.PI) / 180;
  const clampedElev = Math.max(0.06, Math.min(1.25, elev));
  const azim = ((sky.sunAzimuthDeg + sunTimeOffset * 18) * Math.PI) / 180;
  const cosE = Math.cos(clampedElev);
  return [Math.sin(azim) * cosE, Math.sin(clampedElev), Math.cos(azim) * cosE];
}
