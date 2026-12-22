/**
 * Graphics presets, low-end hardware optimization mode, hardware estimation,
 * and smart real-time FPS-based Auto quality adjuster.
 */

export type GraphicsPresetId =
  | 'auto'
  | 'low'
  | 'medium'
  | 'high'
  | 'ultra'
  | 'custom';

export type QualityTier = 'low' | 'medium' | 'high' | 'ultra';

export type ShadowQuality = 'off' | 'low' | 'medium' | 'high' | 'ultra';

export type AntiAliasingMode = 'off' | 'fxaa' | 'smaa' | 'taa';

export type LodQuality = 'off' | 'low' | 'medium' | 'high' | 'ultra';

export interface GraphicsSettings {
  resolutionScale: number; // 0.5 .. 1.0
  maxPixelRatio: number; // 1.0 .. 2.0
  reflectionEnabled: boolean;
  reflectionScale: number; // 0.25 .. 1.25
  shadowQuality: ShadowQuality;
  shadowCastFoliage: boolean;
  aaMode: AntiAliasingMode;
  /** Enable TAAU dynamic internal resolution when aaMode === 'taa' */
  dynamicResolutionEnabled: boolean;
  sharpenEnabled: boolean;
  sharpenStrength: number; // 0.0 .. 1.0 (user-facing 0%..100%)
  aoEnabled: boolean;
  aoStrength: number; // 0.0 .. 1.2
  godRaysEnabled: boolean;
  godRaysStrength: number; // 0.0 .. 1.5 multiplier
  bloomEnabled: boolean;
  bloomStrength: number; // 0.0 .. 1.8 multiplier
  chromaticEnabled: boolean;
  chromaticStrength: number; // 0.0 .. 0.3
  filmGrainEnabled: boolean;
  lensFlareEnabled: boolean;
  lensDirtEnabled: boolean;
  lensDirtStrength: number; // 0.0 .. 1.0
  motionBlurEnabled: boolean;
  motionBlurStrength: number; // 0.0 .. 1.2
  dofEnabled: boolean;
  dofStrength: number; // 0.0 .. 1.0
  waterCausticsEnabled: boolean;
  lodQuality: LodQuality;
  frustumCulling: boolean;
  occlusionCulling: boolean;
  targetFps: 30 | 45 | 60;
}

export interface HardwareEstimate {
  tier: QualityTier;
  gpuLabel: string;
  isLowEnd: boolean;
}

export const TIER_ORDER: readonly QualityTier[] = [
  'low',
  'medium',
  'high',
  'ultra',
];

export const PRESET_LABELS: Record<GraphicsPresetId, string> = {
  auto: 'Auto',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  ultra: 'Ultra',
  custom: 'Custom',
};

export const SHADOW_CONFIG: Record<
  ShadowQuality,
  { enabled: boolean; mapSize: number; radius: number }
> = {
  off: { enabled: false, mapSize: 512, radius: 1.0 },
  low: { enabled: true, mapSize: 1024, radius: 1.8 },
  medium: { enabled: true, mapSize: 1024, radius: 2.1 },
  high: { enabled: true, mapSize: 2048, radius: 2.4 },
  ultra: { enabled: true, mapSize: 4096, radius: 2.8 },
};

export const GRAPHICS_PRESETS: Record<QualityTier, GraphicsSettings> = {
  low: {
    resolutionScale: 0.85,
    maxPixelRatio: 1.25,
    reflectionEnabled: true,
    reflectionScale: 0.55,
    shadowQuality: 'low',
    shadowCastFoliage: true,
    aaMode: 'fxaa',
    dynamicResolutionEnabled: false,
    sharpenEnabled: true,
    sharpenStrength: 0.34,
    aoEnabled: true,
    aoStrength: 0.42,
    godRaysEnabled: true,
    godRaysStrength: 0.62,
    bloomEnabled: true,
    bloomStrength: 0.74,
    chromaticEnabled: false,
    chromaticStrength: 0.06,
    filmGrainEnabled: true,
    lensFlareEnabled: true,
    lensDirtEnabled: false,
    lensDirtStrength: 0.45,
    motionBlurEnabled: false,
    motionBlurStrength: 0.35,
    dofEnabled: false,
    dofStrength: 0.35,
    waterCausticsEnabled: true,
    lodQuality: 'low',
    frustumCulling: true,
    occlusionCulling: true,
    targetFps: 30,
  },
  medium: {
    resolutionScale: 0.94,
    maxPixelRatio: 1.5,
    reflectionEnabled: true,
    reflectionScale: 0.78,
    shadowQuality: 'medium',
    shadowCastFoliage: true,
    aaMode: 'fxaa',
    dynamicResolutionEnabled: false,
    sharpenEnabled: true,
    sharpenStrength: 0.46,
    aoEnabled: true,
    aoStrength: 0.6,
    godRaysEnabled: true,
    godRaysStrength: 0.82,
    bloomEnabled: true,
    bloomStrength: 0.9,
    chromaticEnabled: true,
    chromaticStrength: 0.08,
    filmGrainEnabled: true,
    lensFlareEnabled: true,
    lensDirtEnabled: true,
    lensDirtStrength: 0.35,
    motionBlurEnabled: true,
    motionBlurStrength: 0.45,
    dofEnabled: false,
    dofStrength: 0.4,
    waterCausticsEnabled: true,
    lodQuality: 'medium',
    frustumCulling: true,
    occlusionCulling: true,
    targetFps: 45,
  },
  high: {
    resolutionScale: 1.0,
    maxPixelRatio: 1.75,
    reflectionEnabled: true,
    reflectionScale: 0.92,
    shadowQuality: 'high',
    shadowCastFoliage: true,
    aaMode: 'taa',
    dynamicResolutionEnabled: true,
    sharpenEnabled: true,
    sharpenStrength: 0.58,
    aoEnabled: true,
    aoStrength: 0.78,
    godRaysEnabled: true,
    godRaysStrength: 1.0,
    bloomEnabled: true,
    bloomStrength: 1.02,
    chromaticEnabled: true,
    chromaticStrength: 0.11,
    filmGrainEnabled: true,
    lensFlareEnabled: true,
    lensDirtEnabled: true,
    lensDirtStrength: 0.6,
    motionBlurEnabled: true,
    motionBlurStrength: 0.65,
    dofEnabled: true,
    dofStrength: 0.5,
    waterCausticsEnabled: true,
    lodQuality: 'high',
    frustumCulling: true,
    occlusionCulling: true,
    targetFps: 60,
  },
  ultra: {
    resolutionScale: 1.0,
    maxPixelRatio: 2.0,
    reflectionEnabled: true,
    reflectionScale: 1.0,
    shadowQuality: 'ultra',
    shadowCastFoliage: true,
    aaMode: 'taa',
    dynamicResolutionEnabled: true,
    sharpenEnabled: true,
    sharpenStrength: 0.66,
    aoEnabled: true,
    aoStrength: 0.96,
    godRaysEnabled: true,
    godRaysStrength: 1.18,
    bloomEnabled: true,
    bloomStrength: 1.15,
    chromaticEnabled: true,
    chromaticStrength: 0.1,
    filmGrainEnabled: true,
    lensFlareEnabled: true,
    lensDirtEnabled: true,
    lensDirtStrength: 0.85,
    motionBlurEnabled: true,
    motionBlurStrength: 0.85,
    dofEnabled: true,
    dofStrength: 0.7,
    waterCausticsEnabled: true,
    lodQuality: 'ultra',
    frustumCulling: true,
    occlusionCulling: true,
    targetFps: 60,
  },
};

export function clonePreset(tier: QualityTier): GraphicsSettings {
  return { ...GRAPHICS_PRESETS[tier] };
}

/**
 * Estimates the starting quality tier from the active WebGPU adapter and browser hints.
 * The game is WebGPU-only, so no WebGL context or renderer string is ever queried here.
 */
export function estimateHardwareProfile(adapter: GPUAdapter | null): HardwareEstimate {
  let gpuLabel = 'WebGPU adapter';
  let gpuScore = 2;

  try {
    if (!adapter) {
      return { tier: 'low', gpuLabel: 'WebGPU unavailable', isLowEnd: true };
    }
    const info = (adapter as GPUAdapter & {
      info?: { vendor?: string; architecture?: string; device?: string; description?: string };
    }).info;
    const vendor = (info?.vendor || '').trim();
    const architecture = (info?.architecture || '').trim();
    const description = (info?.description || info?.device || '').trim();
    const rawGpu = [description, architecture, vendor].filter(Boolean).join(' ');

    // Software WebGPU adapters (SwiftShader / llvmpipe) still run, but start at the low tier.
    if (/swiftshader|llvmpipe|softpipe|software|basic render/i.test(rawGpu)) {
      return { tier: 'low', gpuLabel: 'Software WebGPU', isLowEnd: true };
    }

    if (description) {
      gpuLabel = description.length > 34 ? `${description.slice(0, 32)}…` : description;
    } else if (architecture || vendor) {
      const label = [vendor, architecture].filter(Boolean).join(' · ');
      gpuLabel = label.length > 34 ? `${label.slice(0, 32)}…` : label;
    }

    // Rough GPU class heuristics combining adapter description with architecture / vendor hints
    if (/(RTX\s*(40|30|50)|RX\s*(79|78|69|68)|Apple M[2-4]\s*(Pro|Max|Ultra))/i.test(rawGpu)) {
      gpuScore = 4;
    } else if (/(RTX\s*20|GTX\s*(1660|1070|1080|1650)|RX\s*(66|67|56|57|58|59)|Arc A[57]|Apple M[1-4])/i.test(rawGpu)) {
      gpuScore = 3;
    } else if (/(GTX\s*(1050|1060|960|970|980)|RX\s*(55|46|47|48)|Iris Xe|Radeon\s*680M|Radeon\s*780M)/i.test(rawGpu)) {
      gpuScore = 2;
    } else if (/(Intel|UHD|HD Graphics|Vega\s*[3-8]|Radeon\(TM\)\s*Graphics|GeForce MX|Adreno|Mali|PowerVR)/i.test(rawGpu)) {
      gpuScore = 1;
    } else if (/nvidia/i.test(vendor) && /turing/i.test(architecture)) {
      // Turing covers GTX 16-series and RTX 20-series cards
      gpuScore = 3;
    } else if (/nvidia/i.test(vendor) && /(ampere|ada|blackwell)/i.test(architecture)) {
      gpuScore = 4;
    } else {
      gpuScore = 2;
    }
  } catch {
    gpuScore = 2;
  }

  const cores = navigator.hardwareConcurrency || 4;
  const memGb = (navigator as unknown as { deviceMemory?: number }).deviceMemory || 8;
  const isMobile = /Mobi|Android|iPhone|iPad/i.test(navigator.userAgent || '');

  let score = gpuScore;
  if (cores <= 2) score -= 1.2;
  else if (cores <= 4) score -= 0.4;
  else if (cores >= 8) score += 0.4;

  if (memGb <= 2) score -= 1.2;
  else if (memGb <= 4) score -= 0.6;
  if (isMobile) score -= 0.8;

  let tier: QualityTier = 'high';
  if (score < 1.65) tier = 'low';
  else if (score < 2.6) tier = 'medium';
  else if (score < 3.7) tier = 'high';
  else tier = 'ultra';

  return {
    tier,
    gpuLabel,
    isLowEnd: tier === 'low',
  };
}

/**
 * Hysteresis-stabilized real-time FPS adjuster for the "Auto" preset.
 * Gently adapts resolution scale and discrete quality tiers without thrashing.
 */
export class AutoQualityController {
  private currentTier: QualityTier;
  private currentResScale: number;
  private targetFps: 30 | 45 | 60;
  private avgFrameMs = 16.67;
  private sampleCount = 0;
  private warmupSec = 2.4;
  private cooldownSec = 0;
  private headroomSec = 0;
  private pressureSec = 0;
  private lastDropTier: QualityTier | null = null;
  private retryLockSec = 0;

  constructor(initialTier: QualityTier, targetFps: 30 | 45 | 60 = 60) {
    this.currentTier = initialTier;
    this.currentResScale = Math.min(1.0, GRAPHICS_PRESETS[initialTier].resolutionScale);
    this.targetFps = targetFps;
  }

  reset(tier: QualityTier, targetFps: 30 | 45 | 60): void {
    this.currentTier = tier;
    this.currentResScale = Math.min(1.0, GRAPHICS_PRESETS[tier].resolutionScale);
    this.targetFps = targetFps;
    this.avgFrameMs = 1000 / targetFps;
    this.sampleCount = 0;
    this.warmupSec = 2.0;
    this.cooldownSec = 1.5;
    this.headroomSec = 0;
    this.pressureSec = 0;
    this.lastDropTier = null;
    this.retryLockSec = 0;
  }

  setTargetFps(fps: 30 | 45 | 60): void {
    this.targetFps = fps;
    this.headroomSec = 0;
    this.pressureSec = 0;
  }

  get tier(): QualityTier {
    return this.currentTier;
  }

  get resolutionScale(): number {
    return this.currentResScale;
  }

  get fps(): number {
    return Math.round(Math.max(1, Math.min(240, 1000 / Math.max(1, this.avgFrameMs))));
  }

  /**
   * Call once per rendered frame. Returns a new settings object only when
   * an adjustment is genuinely needed.
   */
  tick(
    frameMs: number
  ): { changed: boolean; tier: QualityTier; settings?: GraphicsSettings } {
    // Ignore huge outlier stalls (tab switch, GC spike, scene transition)
    const clampedMs = Math.max(4, Math.min(250, frameMs));
    const dt = clampedMs * 0.001;

    if (this.sampleCount === 0) {
      this.avgFrameMs = clampedMs;
    } else {
      // Smooth exponential average (~0.6s response)
      const alpha = Math.min(0.18, dt * 1.9);
      this.avgFrameMs += (clampedMs - this.avgFrameMs) * alpha;
    }
    this.sampleCount++;

    if (this.warmupSec > 0) {
      this.warmupSec -= dt;
      return { changed: false, tier: this.currentTier };
    }
    if (this.cooldownSec > 0) {
      this.cooldownSec -= dt;
    }
    if (this.retryLockSec > 0) {
      this.retryLockSec -= dt;
      if (this.retryLockSec <= 0) this.lastDropTier = null;
    }

    const fps = 1000 / Math.max(1, this.avgFrameMs);
    const downThreshold = this.targetFps * 0.84;
    const upThreshold = this.targetFps * 0.96;

    if (fps < downThreshold) {
      this.pressureSec += dt;
      this.headroomSec = Math.max(0, this.headroomSec - dt * 1.5);
    } else if (fps > upThreshold) {
      this.headroomSec += dt;
      this.pressureSec = Math.max(0, this.pressureSec - dt * 1.5);
    } else {
      this.pressureSec = Math.max(0, this.pressureSec - dt * 0.6);
      this.headroomSec = Math.max(0, this.headroomSec - dt * 0.6);
    }

    if (this.cooldownSec > 0) {
      return { changed: false, tier: this.currentTier };
    }

    const idx = TIER_ORDER.indexOf(this.currentTier);
    const maxIdx = TIER_ORDER.length - 1;

    // Step DOWN: first trim resolution slightly if above tier minimum, otherwise step tier down
    if (this.pressureSec >= 2.2) {
      this.pressureSec = 0;
      const tierMinRes = Math.max(0.55, GRAPHICS_PRESETS[this.currentTier].resolutionScale - 0.14);
      if (this.currentResScale > tierMinRes + 0.03) {
        this.currentResScale = Math.max(tierMinRes, Math.round((this.currentResScale - 0.08) * 100) / 100);
        this.cooldownSec = 2.8;
        const base = clonePreset(this.currentTier);
        base.resolutionScale = this.currentResScale;
        base.targetFps = this.targetFps;
        return { changed: true, tier: this.currentTier, settings: base };
      }
      if (idx > 0) {
        this.lastDropTier = this.currentTier;
        this.retryLockSec = 22.0; // avoid ping-ponging back up quickly
        this.currentTier = TIER_ORDER[idx - 1];
        this.currentResScale = GRAPHICS_PRESETS[this.currentTier].resolutionScale;
        this.cooldownSec = 3.8;
        const base = clonePreset(this.currentTier);
        base.targetFps = this.targetFps;
        return { changed: true, tier: this.currentTier, settings: base };
      }
    }

    // Step UP: recover resolution first, then climb a tier if sustained headroom
    if (this.headroomSec >= 5.2) {
      this.headroomSec = 0;
      const tierRes = Math.min(1.0, GRAPHICS_PRESETS[this.currentTier].resolutionScale);
      if (this.currentResScale < tierRes - 0.02) {
        this.currentResScale = Math.min(tierRes, Math.round((this.currentResScale + 0.06) * 100) / 100);
        this.cooldownSec = 3.2;
        const base = clonePreset(this.currentTier);
        base.resolutionScale = this.currentResScale;
        base.targetFps = this.targetFps;
        return { changed: true, tier: this.currentTier, settings: base };
      }
      if (idx < maxIdx) {
        const nextTier = TIER_ORDER[idx + 1];
        if (nextTier !== this.lastDropTier) {
          this.currentTier = nextTier;
          this.currentResScale = Math.min(1.0, GRAPHICS_PRESETS[nextTier].resolutionScale);
          this.cooldownSec = 4.6;
          const base = clonePreset(nextTier);
          base.resolutionScale = this.currentResScale;
          base.targetFps = this.targetFps;
          return { changed: true, tier: this.currentTier, settings: base };
        }
      }
    }

    return { changed: false, tier: this.currentTier };
  }
}

export interface PersistedGraphicsState {
  preset: GraphicsPresetId;
  customSettings: GraphicsSettings;
  targetFps: 30 | 45 | 60;
}

const STORAGE_KEY = 'stillwater_graphics_v1';

export function loadGraphicsState(): PersistedGraphicsState {
  const fallback: PersistedGraphicsState = {
    preset: 'auto',
    customSettings: clonePreset('high'),
    targetFps: 60,
  };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<PersistedGraphicsState>;
    const validPresets: GraphicsPresetId[] = [
      'auto',
      'low',
      'medium',
      'high',
      'ultra',
      'custom',
    ];
    const rawPreset = String(parsed.preset || 'auto');
    const migratedPreset = rawPreset === 'very-low' ? 'low' : rawPreset;
    const preset: GraphicsPresetId = validPresets.includes(migratedPreset as GraphicsPresetId)
      ? (migratedPreset as GraphicsPresetId)
      : 'auto';
    const targetFps: 30 | 45 | 60 =
      parsed.targetFps === 30 || parsed.targetFps === 45 || parsed.targetFps === 60
        ? parsed.targetFps
        : 60;
    const validLod: LodQuality[] = ['off', 'low', 'medium', 'high', 'ultra'];
    const rawLod = parsed.customSettings?.lodQuality;
    const lodQuality: LodQuality = rawLod && validLod.includes(rawLod) ? rawLod : 'high';
    const validAA: AntiAliasingMode[] = ['off', 'fxaa', 'smaa', 'taa'];
    const rawAA = parsed.customSettings?.aaMode;
    const aaMode: AntiAliasingMode = rawAA && validAA.includes(rawAA) ? rawAA : clonePreset('high').aaMode;
    const rawRes = Number(parsed.customSettings?.resolutionScale);
    const clampedRes = Number.isFinite(rawRes) ? Math.max(0.5, Math.min(1.0, rawRes)) : 1.0;
    const customSettings: GraphicsSettings = {
      ...clonePreset('high'),
      ...(parsed.customSettings || {}),
      resolutionScale: clampedRes,
      aaMode,
      dynamicResolutionEnabled:
        parsed.customSettings?.dynamicResolutionEnabled !== undefined
          ? Boolean(parsed.customSettings.dynamicResolutionEnabled)
          : true,
      lodQuality,
      frustumCulling:
        parsed.customSettings?.frustumCulling !== undefined
          ? Boolean(parsed.customSettings.frustumCulling)
          : true,
      occlusionCulling:
        parsed.customSettings?.occlusionCulling !== undefined
          ? Boolean(parsed.customSettings.occlusionCulling)
          : true,
      targetFps,
    };
    return {
      preset,
      customSettings,
      targetFps,
    };
  } catch {
    return fallback;
  }
}

export function saveGraphicsState(state: PersistedGraphicsState): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors
  }
}
