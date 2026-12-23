import * as THREE from 'three/webgpu';
import {
  Fn,
  Loop,
  pass,
  saturation,
  uniform,
  texture,
  pow,
  max,
  min,
  abs,
  sin,
  cos,
  sqrt,
  vec2,
  vec3,
  vec4,
  float,
  clamp,
  dot,
  mix,
  smoothstep,
  fract,
  floor,
  exp,
  screenUV,
  screenCoordinate,
  perspectiveDepthToViewZ,
  renderOutput,
  If,
  mrt,
  output as outputNode,
  velocity as velocityNode,
} from 'three/tsl';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { taau } from 'three/addons/tsl/display/TAAUNode.js';
import { chromaticAberration } from 'three/addons/tsl/display/ChromaticAberrationNode.js';
import { fxaa } from 'three/addons/tsl/display/FXAANode.js';
import { smaa } from 'three/addons/tsl/display/SMAANode.js';
import { sharpen } from 'three/addons/tsl/display/SharpenNode.js';
import {
  AntiAliasingMode,
  AutoQualityController,
  GraphicsPresetId,
  GraphicsSettings,
  HardwareEstimate,
  QualityTier,
  SHADOW_CONFIG,
  clonePreset,
  estimateHardwareProfile,
} from './graphics';
import {
  LOCATIONS,
  LocationConfig,
  LocationId,
  TerrainSampler,
  createTerrainSampler,
  mulberry32,
} from './locations';
import { TextureLibrary, buildTextureLibrary } from './textures';
import { SkySystem, createSkySystem } from './sky';
import { TerrainSystem, createTerrainSystem } from './terrain';
import { WaterSystem, createWaterSystem } from './water';
import { VegetationSystem, createVegetationSystem } from './vegetation';
import { BoatInput, BoatSystem, CameraMode, Obstacle, createBoatSystem } from './boat';
import { SoundscapeEngine } from './audio';
import {
  AtmosphereUniforms,
  createAtmosphereUniforms,
  getAtmospherePreset,
} from './atmosphere';
import { CullingStats, SceneCullingManager, WireframeTargets } from './culling';
import { WildlifeSystem, createWildlifeSystem } from './wildlife';
import { WeatherMode, WeatherSystem, createWeatherSystem } from './weather';
import { GamepadReader, GamepadSnapshot } from './gamepad';
import type { AlbumPhoto } from './album';
import {
  CollectedTrailNote,
  TrailNotesHudState,
  buildTrailNotesState,
  createTrailNoteSpots,
  getTrailNotesForLocation,
  loadCollectedNotes,
  saveCollectedNotes,
} from './notes';
import {
  ExplorationHudState,
  Landmark,
  createLandmarks,
  loadExploredMap,
  saveExploredMap,
} from './exploration';
import {
  PlayerController,
  PlayerInput,
  PlayerMode,
  STEP_ASHORE_DISTANCE,
  TrailheadInfo,
  createPlayerController,
  findShoreExit,
  findTrailhead,
} from './player';
import {
  CAMP_COST,
  ObjectiveDef,
  ObjectivesHudState,
  ResourceKind,
  RESOURCE_LABEL,
  createObjectives,
  evaluateObjectives,
  loadCompletedObjectives,
  saveCompletedObjectives,
} from './objectives';

export type GameMode = 'exploration' | 'objective';

export interface PhotoHudState {
  zoomed: boolean;
  framedName: string;
  framedNote: string;
  framedSpeciesId: string;
}

export interface PlayerHudState {
  mode: PlayerMode;
  speedMs: number;
  depthM: number;
  canBoard: boolean;
  distToBoatM: number;
  submerged: boolean;
  breath: number;
  stamina: number;
  shoreNearby: boolean;
}

export interface GraphicsStatus {
  fps: number;
  activeTier: QualityTier;
  effectiveSettings: GraphicsSettings;
  hardware: HardwareEstimate;
  cullingStats: CullingStats;
  /** Current internal TAAU render scale (1 = full resolution) */
  renderScale: number;
}

export interface EngineCallbacks {
  onReady: (backend: 'WebGPU', hardware: HardwareEstimate, initial: GraphicsStatus) => void;
  onLocationChanged: (id: LocationId) => void;
  onCameraModeChanged: (mode: CameraMode) => void;
  onSpeedChanged: (knots: number) => void;
  onGraphicsStatus: (status: GraphicsStatus) => void;
  onTransitionChange: (fading: boolean) => void;
  onMuteChanged: (muted: boolean) => void;
  onHudToggle: () => void;
  onAutopilotChanged: (enabled: boolean) => void;
  onWeatherChanged: (mode: WeatherMode) => void;
  onPlayerStateChanged: (state: PlayerHudState) => void;
  onExploreUpdate: (state: ExplorationHudState) => void;
  onDiscovery: (name: string, subtitle: string) => void;
  onNotice: (heading: string, title: string, subtitle: string) => void;
  onObjectivesUpdate: (state: ObjectivesHudState) => void;
  onPhotoState: (state: PhotoHudState) => void;
  onPhotoCapture: (photo: AlbumPhoto) => void;
  onToggleAlbum: () => void;
  onNotesUpdate: (state: TrailNotesHudState) => void;
  onNoteCollected: (note: CollectedTrailNote) => void;
  onToggleJournal: () => void;
  onPointerLockChanged: (locked: boolean) => void;
  onPauseChanged: (paused: boolean) => void;
  onGamepadChanged: (connected: boolean, id: string) => void;
  onError: (msg: string) => void;
}

export class StillwaterEngine {
  private container: HTMLElement;
  private cb: EngineCallbacks;
  private renderer!: THREE.WebGPURenderer;
  private scene!: THREE.Scene;
  private camera!: THREE.PerspectiveCamera;
  private pipeline: THREE.RenderPipeline | null = null;
  private bloomNode: ReturnType<typeof bloom> | null = null;
  private scenePass: ReturnType<typeof pass> | null = null;
  private taaNode: ReturnType<typeof taau> | null = null;
  private dynamicResScale = 1.0;
  private dynamicResFrameAvg = 16.67;
  private dynamicResDownTimer = 0;
  private dynamicResUpTimer = 0;
  private dynamicResWarmup = 2.0;
  private uSaturation = uniform(1.04);
  private uContrast = uniform(1.05);
  private uSunScreenPos = uniform(new THREE.Vector2(0.5, 0.3));
  private uSunRayColor = uniform(new THREE.Color('#ffe3bd'));
  private uSunRayStrength = uniform(0.34);
  private uSunRayDensity = uniform(0.92);
  private uSunRayVisible = uniform(0.0);
  private uGodRaysToggle = uniform(1.0);
  private uGodRaysMult = uniform(1.0);
  private uAoToggle = uniform(1.0);
  private uAoStrength = uniform(0.72);
  private uBloomMult = uniform(1.0);
  private uChromaticStrength = uniform(0.12);
  private uSharpenMix = uniform(1.0);
  private uSharpenLobe = uniform(0.72);
  private uFilmGrainToggle = uniform(1.0);
  private uFlareMult = uniform(1.0);
  private uLensDirtStrength = uniform(0.6);
  private uMotionBlurStrength = uniform(0.65);
  private uDofStrength = uniform(0.5);
  private uOnFoot = uniform(0.0);
  private uBlurActive = uniform(1.0);
  private uPrevViewProj = uniform(new THREE.Matrix4());
  private uInvViewProj = uniform(new THREE.Matrix4());
  private uFocusDistance = uniform(8.0);
  private uCamNear = uniform(0.3);
  private uCamFar = uniform(620.0);
  private uInvAspect = uniform(9 / 16);
  private uFilmTime = uniform(0.0);
  private uSubmerged = uniform(0.0);
  private uUnderwaterDepth = uniform(0.0);
  private uLensWetness = uniform(0.0);
  private uWaterDeepCol = uniform(new THREE.Color('#0c3b42'));
  private uWaterShallowCol = uniform(new THREE.Color('#1f6b6e'));
  private uWaterAbsorption = uniform(new THREE.Vector3(0.45, 0.16, 0.12));

  private atmo: AtmosphereUniforms | null = null;
  private textures!: TextureLibrary;
  private sky: SkySystem | null = null;
  private terrain: TerrainSystem | null = null;
  private water: WaterSystem | null = null;
  private vegetation: VegetationSystem | null = null;
  private boat: BoatSystem | null = null;
  private player: PlayerController | null = null;
  private culling = new SceneCullingManager();
  private wildlife: WildlifeSystem | null = null;
  private weather: WeatherSystem | null = null;
  private weatherMode: WeatherMode = 'clear';
  private baseAtmoFogDensity = 0.005;
  private baseAtmoHeightDensity = 0.025;
  private baseRayStrength = 0.34;
  private autopilot = false;
  private autoSteerSmoothed = 0;
  private readonly _boatInputScratch: BoatInput = {
    forward: false,
    backward: false,
    left: false,
    right: false,
    brake: false,
    touchThrottle: 0,
    touchSteer: 0,
  };
  private readonly _playerInputScratch: PlayerInput = {
    forward: false,
    backward: false,
    left: false,
    right: false,
    jump: false,
    dive: false,
    sprint: false,
    touchThrottle: 0,
    touchSteer: 0,
  };
  private gamepadReader = new GamepadReader();
  private gamepadSnapshot: GamepadSnapshot | null = null;
  private gamepadConnected = false;
  private wireframeMode = false;
  private soundscape: SoundscapeEngine;

  // Scratch vectors for zero-GC per-frame sun projection
  private readonly _sunWorldVec = new THREE.Vector3();
  private readonly _sunProjVec = new THREE.Vector3();
  private readonly _camFwdVec = new THREE.Vector3();
  // Camera reprojection history for motion blur + smoothed DoF focus
  private readonly _prevViewProjMat = new THREE.Matrix4();
  private readonly _currViewProjMat = new THREE.Matrix4();
  private _motionHistoryReady = false;
  private _focusDistSmoothed = 8.0;
  private _onFootSmoothed = 0.0;

  private activeLoc: LocationConfig = LOCATIONS[0];
  private sampler: TerrainSampler;
  private obstacles: Obstacle[] = [];

  private input: BoatInput = {
    forward: false,
    backward: false,
    left: false,
    right: false,
    brake: false,
    touchThrottle: 0,
    touchSteer: 0,
  };
  private playerInput: PlayerInput = {
    forward: false,
    backward: false,
    left: false,
    right: false,
    jump: false,
    dive: false,
    sprint: false,
    touchThrottle: 0,
    touchSteer: 0,
  };
  private playerEmitTimer = 0;
  private shoreCheckTimer = 0;
  private shoreNearby = false;
  private landmarks: Landmark[] = [];
  private exploredMap: Record<string, string[]> = loadExploredMap();
  private explorationEmitTimer = 0;

  // Game modes, expedition objectives, field camera and campsite scavenging
  private gameMode: GameMode = 'exploration';
  private objectiveDefs: ObjectiveDef[] = [];
  private objectiveCompletedMap: Record<string, string[]> = loadCompletedObjectives();
  private capturedSpecies = new Set<string>();
  private trackedObjectiveId = '';
  private objectivesEmitTimer = 0;
  private allObjectivesNotifiedLoc = '';
  private fieldCameraZoomed = false;
  private photoState: PhotoHudState = { zoomed: false, framedName: '', framedNote: '', framedSpeciesId: '' };
  private photoStateTimer = 0;
  private pendingPhoto: {
    title: string;
    note: string;
    speciesId: string;
    kind: 'wildlife' | 'landscape';
  } | null = null;
  private campSite: { x: number; y: number; z: number } | null = null;
  private campGroup: THREE.Group | null = null;
  private campResources: Array<{
    kind: ResourceKind;
    x: number;
    y: number;
    z: number;
    mesh: THREE.Object3D;
    collected: boolean;
  }> = [];
  private campCounts: Record<ResourceKind, number> = { wood: 0, stone: 0, tinder: 0 };
  private campBuilt = false;
  private campfireGroup: THREE.Group | null = null;
  private campfireLight: THREE.PointLight | null = null;
  private campfireFlame: THREE.Mesh | null = null;
  // Collectible trail notes
  private trailNoteGroup: THREE.Group | null = null;
  private trailNotes: Array<{
    id: string;
    title: string;
    body: string;
    x: number;
    y: number;
    z: number;
    baseY: number;
    root: THREE.Object3D;
    phase: number;
    collected: boolean;
  }> = [];
  private collectedNotesMap: Record<string, string[]> = loadCollectedNotes();
  private readonly _photoVec = new THREE.Vector3();
  private readonly _savedFogColor = new THREE.Color();
  private readonly _underFogColor = new THREE.Color();

  private hardware: HardwareEstimate = { tier: 'high', gpuLabel: 'Detecting WebGPU…', isLowEnd: false };
  private presetId: GraphicsPresetId = 'auto';
  private activeTier: QualityTier = 'high';
  private graphicsSettings: GraphicsSettings = clonePreset('high');
  private autoController: AutoQualityController = new AutoQualityController('high', 60);
  private pipelineAaMode: AntiAliasingMode = 'smaa';
  private currentAppliedDpr = 1;
  private sunShift = 0;
  private dragging = false;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private resizeObserver: ResizeObserver | null = null;

  private frameId = 0;
  private lastTimestamp = 0;
  private elapsedTime = 0;
  private speedEmitTimer = 0;
  private statusEmitTimer = 0;
  private fpsDisplayMs = 16.67;
  private transitioning = false;
  private disposed = false;
  // Pause / pointer-lock capture state
  private externalPaused = true;
  private lockPaused = false;
  private lastEmittedPaused = true;
  private hadPointerLock = false;
  private suppressNextLockPause = false;

  constructor(
    container: HTMLElement,
    callbacks: EngineCallbacks,
    initialPreset: GraphicsPresetId = 'auto',
    initialSettings?: GraphicsSettings
  ) {
    this.container = container;
    this.cb = callbacks;
    this.presetId = initialPreset;
    if (initialSettings) {
      this.graphicsSettings = { ...initialSettings };
    }
    this.sampler = createTerrainSampler(this.activeLoc);
    this.soundscape = new SoundscapeEngine(this.activeLoc.audio, this.activeLoc.id);
  }

  async init(): Promise<void> {
    if (this.disposed) return;

    try {
      // Stillwater is WebGPU-only: preflight adapter + device so there is never a WebGL fallback.
      if (typeof navigator === 'undefined' || !navigator.gpu) {
        this.cb.onError(
          'Stillwater requires WebGPU, which this browser does not expose. Open the game in a current WebGPU-capable browser or enable WebGPU and reload.'
        );
        return;
      }
      const adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
      if (this.disposed) return;
      if (!adapter) {
        this.cb.onError(
          'No WebGPU-compatible graphics adapter was found. Update your GPU driver or browser and reload.'
        );
        return;
      }

      this.hardware = estimateHardwareProfile(adapter);
      if (this.presetId === 'auto') {
        this.activeTier = this.hardware.tier;
        const base = clonePreset(this.activeTier);
        base.targetFps = this.graphicsSettings.targetFps;
        this.graphicsSettings = base;
        this.autoController = new AutoQualityController(this.activeTier, base.targetFps);
      } else if (this.presetId !== 'custom') {
        this.activeTier = this.presetId;
        const base = clonePreset(this.activeTier);
        base.targetFps = this.graphicsSettings.targetFps;
        this.graphicsSettings = base;
      } else {
        this.activeTier = 'high';
      }

      const baseDpr = Math.min(window.devicePixelRatio || 1, this.graphicsSettings.maxPixelRatio);
      const initScale = Math.max(0.5, Math.min(1.0, this.graphicsSettings.resolutionScale));
      this.currentAppliedDpr = Math.max(0.5, Math.min(2.0, baseDpr * initScale));
      const initSize = this.getSafeCanvasSize(this.currentAppliedDpr, true);

      const device = await adapter.requestDevice();
      if (this.disposed) {
        device.destroy();
        return;
      }

      this.scene = new THREE.Scene();
      this.camera = new THREE.PerspectiveCamera(50, initSize.width / initSize.height, 0.3, 620);

      this.renderer = new THREE.WebGPURenderer({
        // Final presentation goes through our WebGPU RenderPipeline (SMAA/FXAA), so canvas MSAA is unnecessary.
        antialias: false,
        powerPreference: 'high-performance',
        device,
      });
      // Hard-disable Three's internal WebGL fallback path: this engine runs on WebGPU only.
      (this.renderer as unknown as { _getFallback: null })._getFallback = null;

      // Set pixelRatio BEFORE setSize so Math.floor(width * pixelRatio) is always >= 2 pixels
      this.renderer.setPixelRatio(this.currentAppliedDpr);
      this.renderer.setSize(initSize.width, initSize.height);
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = this.activeLoc.sky.exposure;
      this.renderer.outputColorSpace = THREE.SRGBColorSpace;
      this.renderer.shadowMap.enabled = SHADOW_CONFIG[this.graphicsSettings.shadowQuality].enabled;
      this.renderer.shadowMap.type = THREE.PCFShadowMap;

      await this.renderer.init();
      if (this.disposed) {
        this.renderer.dispose();
        return;
      }

      const backend = this.renderer.backend as { isWebGPUBackend?: boolean; device?: GPUDevice };
      if (!backend?.isWebGPUBackend) {
        throw new Error('WebGPU backend failed to initialize. Stillwater no longer supports WebGL.');
      }
      const activeDevice = backend.device ?? device;

      // Listen for unexpected WebGPU device loss cleanly
      if (activeDevice?.lost) {
        activeDevice.lost.then((info) => {
          if (!this.disposed && info.reason !== 'destroyed') {
            this.cb.onError('The WebGPU device was lost. Please reload the page.');
          }
        });
      }

      this.container.appendChild(this.renderer.domElement);

      const maxAniso = this.renderer.getMaxAnisotropy?.() ?? 4;
      this.textures = buildTextureLibrary(maxAniso);

      // Boat & player FX persist across location switches (zero redundant rebuild!)
      this.boat = createBoatSystem(this.activeLoc, this.textures);
      this.scene.add(this.boat.group);
      this.player = createPlayerController();
      this.scene.add(this.player.group);

      // Build initial location scene (Alpine Mirror Lake)
      this.buildLocationScene(this.activeLoc);

      // WebGPU-native RenderPipeline post-processing (configured by active graphics preset / AA mode)
      this.rebuildPipeline(this.graphicsSettings.aaMode);

      this.applyGraphicsToScene();
      this.bindEvents();
      this.cb.onReady('WebGPU', this.hardware, {
        fps: this.graphicsSettings.targetFps,
        activeTier: this.activeTier,
        effectiveSettings: { ...this.graphicsSettings },
        hardware: this.hardware,
        cullingStats: { ...this.culling.getStats() },
        renderScale: this.currentInternalRenderScale(),
      });

      this.lastTimestamp = performance.now();
      this.tick(this.lastTimestamp);
    } catch (err) {
      this.cb.onError(
        err instanceof Error
          ? err.message
          : 'Unable to initialize the WebGPU renderer. Check that WebGPU is enabled and reload.'
      );
    }
  }

  private rebuildPipeline(aaMode: AntiAliasingMode): void {
    if (!this.renderer) return;
    if (this.pipeline) {
      this.pipeline.dispose();
      this.pipeline = null;
      this.bloomNode = null;
    }
    if (this.taaNode) {
      this.taaNode.dispose();
      this.taaNode = null;
    }
    if (this.scenePass) {
      this.scenePass.dispose();
      this.scenePass = null;
    }
    this.pipelineAaMode = aaMode;
    this.dynamicResScale = 1.0;
    this.dynamicResFrameAvg = 1000 / this.graphicsSettings.targetFps;
    this.dynamicResDownTimer = 0;
    this.dynamicResUpTimer = 0;
    this.dynamicResWarmup = 1.6;

    const pipeline = new THREE.RenderPipeline(this.renderer);
    const scenePass = pass(this.scene, this.camera);
    this.scenePass = scenePass;
    const sceneColor = scenePass.getTextureNode('output');
    const sceneDepth = scenePass.getTextureNode('depth');
    let beautyColor = sceneColor;
    if (aaMode === 'taa') {
      // MRT: beauty + per-pixel velocity -> jittered temporal resolve + adaptive-resolution upscale
      scenePass.setMRT(mrt({ output: outputNode, velocity: velocityNode }));
      const sceneVelocity = scenePass.getTextureNode('velocity');
      const taa = taau(sceneColor, sceneDepth, sceneVelocity, this.camera);
      taa.currentFrameWeight = 0.085;
      taa.maxVelocityLength = 48;
      this.taaNode = taa;
      beautyColor = taa.getTextureNode() as unknown as typeof sceneColor;
    }
    scenePass.setResolutionScale(aaMode === 'taa' ? this.dynamicResScale : 1);

    const uSunPos = this.uSunScreenPos;
    const uRayColor = this.uSunRayColor;
    const uRayStrength = this.uSunRayStrength;
    const uRayDensity = this.uSunRayDensity;
    const uRayVisible = this.uSunRayVisible;
    const uRaysToggle = this.uGodRaysToggle;
    const uRaysMult = this.uGodRaysMult;
    const uAoToggle = this.uAoToggle;
    const uAoStrength = this.uAoStrength;
    const uBloomMult = this.uBloomMult;
    const uCamNear = this.uCamNear;
    const uCamFar = this.uCamFar;
    const uInvAspect = this.uInvAspect;
    const uSharpenMix = this.uSharpenMix;
    const uSharpenLobe = this.uSharpenLobe;
    const uFilmGrainToggle = this.uFilmGrainToggle;
    const uFlareMult = this.uFlareMult;
    const uLensDirt = this.uLensDirtStrength;
    const uMotionBlur = this.uMotionBlurStrength;
    const uDof = this.uDofStrength;
    const uOnFoot = this.uOnFoot;
    const uBlurActive = this.uBlurActive;
    const uPrevViewProj = this.uPrevViewProj;
    const uInvViewProj = this.uInvViewProj;
    const uFocusDist = this.uFocusDistance;

    // Pre-filter scene through depth-aware camera motion blur + cinematic depth of field.
    // Single fused gather pass: golden-angle aperture disc swept along the camera reprojection vector.
    // Both current inverse-VP and previous VP come from the exact same JS camera matrices (no idle drift).
    const preFilteredScene = Fn(() => {
      const rawDepth = sceneDepth.sample(screenUV).x;
      const centerDist = perspectiveDepthToViewZ(rawDepth, uCamNear, uCamFar).negate();

      // Reconstruct world position from screenUV + depth (WebGPU: uv y=0 top, depth in [0,1])
      const ndcX = screenUV.x.mul(2.0).sub(1.0);
      const ndcY = float(1.0).sub(screenUV.y.mul(2.0));
      const worldH = uInvViewProj.mul(vec4(ndcX, ndcY, rawDepth, float(1.0)));
      const worldPos = worldH.xyz.div(worldH.w.add(float(0.000001)));
      const prevClip = uPrevViewProj.mul(vec4(worldPos, float(1.0)));
      const prevNdc = prevClip.xy.div(prevClip.w.add(float(0.000001)));
      const prevUv = vec2(prevNdc.x.mul(0.5).add(0.5), float(0.5).sub(prevNdc.y.mul(0.5)));

      const velocityRaw = screenUV.sub(prevUv);
      const vLen = velocityRaw.length();
      // Deadzone kills sub-pixel numerical drift when the camera is stationary
      const vExcess = max(vLen.sub(0.0006), float(0.0));
      const vSafe = max(vLen, float(0.00001));
      const velocity = velocityRaw
        .mul(vExcess.div(vSafe))
        .mul(min(float(1.0), float(0.045).div(vSafe)))
        .mul(uMotionBlur);

      // Restrained cinematic CoC: sharp focal zone around the boat, gentle far-background softness,
      // and only a tiny near blur for very close foreground elements.
      const farCoc = smoothstep(uFocusDist.mul(1.8), uFocusDist.mul(5.5), centerDist);
      // First-person ground, boots, grass and litter within arm's reach stay tack-sharp (no near blur on foot).
      const nearCoc = float(1.0)
        .sub(smoothstep(uFocusDist.mul(0.22), uFocusDist.mul(0.5), centerDist))
        .mul(0.7)
        .mul(float(1.0).sub(uOnFoot.mul(0.92)));
      const coc = clamp(max(farCoc, nearCoc).mul(uDof), float(0.0), float(1.0));
      const discRadius = coc.mul(0.0048);

      const sumCol = beautyColor.sample(screenUV).rgb.toVar();
      const sumW = float(1.0).toVar();

      If(uBlurActive.greaterThan(0.001), () => {
        const ign = fract(
          float(52.9829189).mul(fract(dot(screenCoordinate, vec2(0.06711056, 0.00583715))))
        );
        const rot = ign.mul(6.2831853);
        const idx = float(0.0).toVar();
        // 10-tap golden-angle kernel: inexpensive and smooth with temporal/grain dithering
        Loop(10, () => {
          const ang = rot.add(idx.mul(2.3999632));
          const rad = sqrt(idx.add(0.5).div(10.0));
          const discOffset = vec2(cos(ang).mul(uInvAspect), sin(ang)).mul(discRadius).mul(rad);
          const lineOffset = velocity.mul(idx.div(9.0).sub(0.5));
          const sUV = clamp(screenUV.add(discOffset).add(lineOffset), vec2(0.001, 0.001), vec2(0.999, 0.999));
          sumCol.addAssign(beautyColor.sample(sUV).rgb);
          sumW.addAssign(1.0);
          idx.addAssign(1.0);
        });
      });

      return sumCol.div(sumW);
    })();

    // 20-tap interleaved-gradient-jittered Contact + Horizon AO (inner tight crevices + outer bank grounding)
    const screenSpaceAO = Fn(() => {
      const centerRaw = sceneDepth.sample(screenUV).x;
      const isGeo = float(1.0).sub(smoothstep(float(0.99955), float(0.99992), centerRaw));
      const centerDist = perspectiveDepthToViewZ(centerRaw, uCamNear, uCamFar).negate();
      const distAtten = float(1.0).sub(smoothstep(float(36.0), float(125.0), centerDist));

      const ign = fract(
        float(52.9829189).mul(
          fract(dot(screenCoordinate, vec2(0.06711056, 0.00583715)))
        )
      );
      const baseAngle = ign.mul(6.2831853);
      const worldRadius = float(1.22);
      const uvRadius = clamp(worldRadius.div(max(centerDist, float(0.8))).mul(0.88), float(0.0032), float(0.048));

      const occ = float(0.0).toVar();
      const idx = float(0.0).toVar();

      Loop(20, () => {
        const ang = baseAngle.add(idx.mul(2.3999632));
        const frac = idx.add(0.5).div(20.0);
        // Bias extra samples close to center for razor-crisp hull, boulder & reed contact crevices
        const r = uvRadius.mul(pow(frac, float(0.82)));
        const offset = vec2(cos(ang).mul(uInvAspect), sin(ang)).mul(r);
        const sUV = clamp(screenUV.add(offset), vec2(0.001, 0.001), vec2(0.999, 0.999));
        const sRaw = sceneDepth.sample(sUV).x;
        const sDist = perspectiveDepthToViewZ(sRaw, uCamNear, uCamFar).negate();
        const diff = centerDist.sub(sDist);
        const rangeCheck = float(1.0).sub(smoothstep(worldRadius.mul(0.4), worldRadius.mul(2.35), abs(diff)));
        const hit = smoothstep(float(0.025), float(0.22), diff).mul(rangeCheck);
        occ.addAssign(hit);
        idx.addAssign(1.0);
      });

      const rawAo = clamp(float(1.0).sub(occ.div(20.0).mul(uAoStrength).mul(1.92)), float(0.24), float(1.0));
      return mix(float(1.0), rawAo, isGeo.mul(distAtten).mul(uAoToggle));
    });

    // 28-tap interleaved-gradient-jittered radial occlusion volumetric sun rays
    const volumetricSunRays = Fn(() => {
      const toSun = uSunPos.sub(screenUV);
      const distToSun = toSun.length();
      const radialFade = float(1.0).sub(smoothstep(float(0.02), float(0.96), distToSun));
      const stepVec = toSun.mul(uRayDensity).div(28.0);

      const ign = fract(
        float(52.9829189).mul(
          fract(dot(screenCoordinate, vec2(0.06711056, 0.00583715)))
        )
      );

      const curUV = screenUV.add(stepVec.mul(ign.mul(0.95))).toVar();
      const illumDecay = float(1.0).toVar();
      const accum = float(0.0).toVar();

      Loop(28, () => {
        const sUV = clamp(curUV, vec2(0.001, 0.001), vec2(0.999, 0.999));
        const rawDepth = sceneDepth.sample(sUV).x;
        const skyMask = smoothstep(float(0.9995), float(0.99994), rawDepth);
        const sCol = beautyColor.sample(sUV).rgb;
        const sLum = min(dot(sCol, vec3(0.2126, 0.7152, 0.0722)), float(2.2));
        const brightGate = smoothstep(float(0.32), float(1.25), sLum);
        accum.addAssign(skyMask.mul(brightGate.mul(0.65).add(0.35)).mul(sLum).mul(illumDecay));
        illumDecay.mulAssign(0.942);
        curUV.addAssign(stepVec);
      });

      const rayEnergy = accum.div(28.0).mul(radialFade).mul(uRayStrength).mul(uRaysMult).mul(uRayVisible).mul(uRaysToggle);
      return uRayColor.rgb.mul(min(rayEnergy, float(0.7)));
    });

    // Photographic lens flare: veiling glare, 6-blade aperture starburst, chromatic halo & faint internal ghosts.
    // Gated by true depth occlusion at the sun's screen position so it never bleeds through terrain.
    const lensFlare = Fn(() => {
      const sunUV = clamp(uSunPos, vec2(0.001, 0.001), vec2(0.999, 0.999));
      const depthAtSun = sceneDepth.sample(sunUV).x;
      const depthVisible = smoothstep(float(0.9965), float(0.9999), depthAtSun);
      const vis = uRayVisible.mul(depthVisible).mul(uFlareMult);
      const aspect = float(1.0).div(max(uInvAspect, float(0.0001)));
      const p = screenUV.sub(uSunPos);
      const pa = vec2(p.x.mul(aspect), p.y);
      const r = pa.length();
      const n = pa.div(max(r, float(0.0001)));
      const sunCol = uRayColor.rgb;

      // Warm veiling glare lifting the frame near the sun
      const veil = exp(r.mul(-4.4)).mul(0.13).add(exp(r.mul(-1.7)).mul(0.028));

      // 6-blade aperture starburst from three symmetric blade axes
      const a0 = abs(n.x);
      const a1 = abs(n.x.mul(0.5).add(n.y.mul(0.8660254)));
      const a2 = abs(n.x.mul(-0.5).add(n.y.mul(0.8660254)));
      const blades = max(pow(max(a0, float(0.0001)), float(150.0)), max(pow(max(a1, float(0.0001)), float(150.0)), pow(max(a2, float(0.0001)), float(150.0))));
      const star = blades.mul(exp(r.mul(-11.0))).mul(0.55);

      // Soft atmospheric scatter bloom + subtle cinema-lens anamorphic horizontal streak
      const streak = exp(abs(pa.y).mul(-82.0)).mul(exp(abs(pa.x).mul(-2.5))).mul(0.18);
      const scatter = sunCol.mul(veil.add(star)).add(vec3(0.55, 0.78, 1.0).mul(streak));

      // Faint internal lens ghosts mirrored along the sun-to-center axis
      const g1d = vec2(screenUV.x.sub(uSunPos.x.add(float(0.5).sub(uSunPos.x).mul(0.38))).mul(aspect), screenUV.y.sub(uSunPos.y.add(float(0.5).sub(uSunPos.y).mul(0.38)))).length();
      const g1 = float(1.0).sub(smoothstep(float(0.0), float(0.034), g1d));
      const g2d = vec2(screenUV.x.sub(uSunPos.x.add(float(0.5).sub(uSunPos.x).mul(0.72))).mul(aspect), screenUV.y.sub(uSunPos.y.add(float(0.5).sub(uSunPos.y).mul(0.72)))).length();
      const g2 = float(1.0).sub(smoothstep(float(0.0), float(0.062), g2d));
      const g3d = vec2(screenUV.x.sub(uSunPos.x.add(float(0.5).sub(uSunPos.x).mul(1.18))).mul(aspect), screenUV.y.sub(uSunPos.y.add(float(0.5).sub(uSunPos.y).mul(1.18)))).length();
      const g3 = float(1.0).sub(smoothstep(float(0.0), float(0.085), g3d));
      const g4d = vec2(screenUV.x.sub(uSunPos.x.add(float(0.5).sub(uSunPos.x).mul(1.62))).mul(aspect), screenUV.y.sub(uSunPos.y.add(float(0.5).sub(uSunPos.y).mul(1.62)))).length();
      const g4 = float(1.0).sub(smoothstep(float(0.0), float(0.028), g4d));
      const ghosts = uRayColor.rgb.mul(vec3(1.0, 0.86, 0.68)).mul(g1.mul(0.055))
        .add(uRayColor.rgb.mul(vec3(0.72, 0.9, 1.0)).mul(g2.mul(0.03)))
        .add(uRayColor.rgb.mul(vec3(1.0, 0.78, 0.62)).mul(g3.mul(0.018)))
        .add(uRayColor.rgb.mul(vec3(0.82, 0.95, 1.0)).mul(g4.mul(0.04)));

      const total = scatter.add(ghosts).mul(vis);
      return vec3(min(total.x, float(0.75)), min(total.y, float(0.75)), min(total.z, float(0.75)));
    });

    this.bloomNode = bloom(
      beautyColor,
      this.activeLoc.sky.bloomStrength * (this.graphicsSettings.bloomEnabled ? this.graphicsSettings.bloomStrength : 0.0),
      0.32,
      this.activeLoc.sky.bloomThreshold
    );

    const occluded = preFilteredScene.rgb.mul(screenSpaceAO());
    // Subtle warm photographic halation glow strictly on extreme HDR highlights (solar disk & water sparkles)
    const bloomRgb = this.bloomNode.rgb.mul(uBloomMult);
    const halation = bloomRgb.mul(vec3(1.08, 0.94, 0.82)).mul(smoothstep(float(0.35), float(1.3), dot(bloomRgb, vec3(0.2126, 0.7152, 0.0722)))).mul(0.16);
    const flareColor = lensFlare();
    // Photographic lens dirt: dusty smudges scatter bloom & flare across the front element
    const dirt = texture(this.textures.lensDirt, screenUV).rgb;
    const lensDirtGlow = bloomRgb.mul(dirt).mul(uLensDirt.mul(2.2)).add(flareColor.mul(dirt).mul(uLensDirt.mul(1.5)));
    const combined = occluded.add(bloomRgb).add(halation).add(volumetricSunRays()).add(flareColor).add(lensDirtGlow);

    // Gentle filmic highlight shoulder retains cloud & sun-glint cream detail before ACES
    const rolled = combined.div(combined.mul(0.085).add(1.0));
    const balanced = saturation(rolled, this.uSaturation);
    const contrasted = pow(max(balanced, vec3(0.0001)), vec3(this.uContrast));

    // Cinematic filmic grade: cool breathable shadows, warm sunlit highlights, restrained highlight saturation
    const lum = clamp(dot(contrasted, vec3(0.2126, 0.7152, 0.0722)), float(0.0), float(1.0));
    const shadowWeight = float(1.0).sub(smoothstep(float(0.0), float(0.45), lum));
    const highWeight = smoothstep(float(0.5), float(1.0), lum);
    // Film-like highlight desaturation keeps bright clouds/sun-glint from turning monochrome sepia
    const filmicBase = mix(contrasted, vec3(lum), highWeight.mul(0.16));
    // Subtle cool toe prevents shadowed banks from crushing to harsh digital black
    const velvetBase = filmicBase.add(vec3(0.006, 0.011, 0.015).mul(shadowWeight.mul(0.9)));
    const splitToned = velvetBase
      .mul(mix(vec3(1.0), vec3(0.885, 0.96, 1.115), shadowWeight.mul(0.56)))
      .mul(mix(vec3(1.0), vec3(1.072, 1.016, 0.94), highWeight.mul(0.5)));

    // Delicate optical lens vignette
    const vigCoord = screenUV.sub(vec2(0.5, 0.5)).mul(2.0);
    const vigDist = vigCoord.length();
    const vignette = float(1.0).sub(smoothstep(float(0.75), float(1.62), vigDist).mul(0.095));
    const graded = max(splitToned.mul(vignette), vec3(0.0));

    // Subtle edge-only optical chromatic aberration
    const aberrated = chromaticAberration(
      vec4(graded, 1.0),
      this.uChromaticStrength,
      vec2(0.5, 0.5),
      float(0.72)
    ) as unknown as ReturnType<typeof vec4>;

    const aaOut = (
      aaMode === 'smaa'
        ? smaa(aberrated).getTextureNode()
        : aaMode === 'fxaa'
          ? fxaa(aberrated)
          : aberrated
    ) as unknown as ReturnType<typeof vec4>;

    // AMD FidelityFX RCAS contrast-adaptive sharpen with denoise (smoothly blended by uSharpenMix)
    const crispTex = sharpen(aaOut, uSharpenLobe, true).getTextureNode();
    const sharpened = mix(aaOut.rgb, crispTex.rgb, uSharpenMix);

    // Ultra-fine post-AA monochromatic filmic dither eliminates 8-bit sky/fog banding
    const grainSeed = dot(screenCoordinate.add(vec2(this.uFilmTime.mul(13.7), this.uFilmTime.mul(7.3))), vec2(12.9898, 78.233));
    const grain = fract(sin(grainSeed).mul(43758.5453)).sub(0.5).mul(0.008).mul(uFilmGrainToggle);
    const finishedBase = max(sharpened.add(vec3(grain, grain, grain)), vec3(0.0));

    // Photorealistic Underwater Beer-Lambert Absorption + Caustic Shimmer + Resurface Lens Droplets!
    const uSub = this.uSubmerged;
    const uDepthM = this.uUnderwaterDepth;
    const uWet = this.uLensWetness;
    const uDeepC = this.uWaterDeepCol;
    const uShalC = this.uWaterShallowCol;
    const uAbsorb = this.uWaterAbsorption;
    const uT = this.uFilmTime;

    const underwaterAndWetLens = Fn(() => {
      // Soft liquid refraction ripple when submerged
      const ripX = sin(screenUV.y.mul(22.0).add(uT.mul(2.4))).mul(0.0038).mul(uSub);
      const ripY = cos(screenUV.x.mul(18.0).sub(uT.mul(1.9))).mul(0.0028).mul(uSub);

      // Subtle glistening lens water droplets sliding softly down the glass after surfacing
      const dropGrid = vec2(screenUV.x.mul(11.0), screenUV.y.mul(7.0).sub(uT.mul(0.28)));
      const dCell = floor(dropGrid);
      const dLocal = fract(dropGrid).sub(0.5);
      const dSeed = fract(sin(dot(dCell, vec2(127.1, 311.7))).mul(43758.5453));
      const dActive = smoothstep(float(0.68), float(0.74), dSeed).mul(uWet).mul(float(1.0).sub(uSub));
      const dDist = dLocal.mul(vec2(1.0, 0.78)).length();
      const dRad = float(0.16).add(dSeed.mul(0.08));
      const dLens = smoothstep(dRad, dRad.mul(0.15), dDist).mul(dActive);
      const dRefr = dLocal.mul(dLens.mul(0.022));

      const sUV = clamp(screenUV.add(vec2(ripX, ripY)).add(dRefr), vec2(0.001, 0.001), vec2(0.999, 0.999));
      const rawDepth = sceneDepth.sample(sUV).x;
      const viewDist = perspectiveDepthToViewZ(rawDepth, uCamNear, uCamFar).negate();
      // Sample sceneColor (always a TextureNode across Off/FXAA/SMAA) for refraction wobble & droplets
      const refrSample = sceneColor.sample(sUV).rgb;
      const baseRgb = mix(finishedBase, refrSample, clamp(uSub.mul(0.85).add(dLens.mul(0.95)), float(0.0), float(1.0)));

      // True per-channel Beer-Lambert underwater attenuation (reds vanish rapidly, teal/emerald lingers!)
      const beer = exp(uAbsorb.negate().mul(min(viewDist, float(48.0))).mul(0.19));
      const depthDark = exp(uDepthM.negate().mul(0.085));
      const waterScatter = mix(uDeepC.rgb, uShalC.rgb, clamp(depthDark.mul(0.72), float(0.0), float(1.0)));
      const fogAmount = clamp(float(1.0).sub(exp(viewDist.negate().mul(0.058))), float(0.0), float(0.94));
      const litWater = mix(baseRgb.mul(beer.mul(0.65).add(0.35)), waterScatter.mul(depthDark.mul(0.65).add(0.35)), fogAmount);

      // Animated sun-shaft caustic shimmer streaming down from above
      const caustBand = sin(screenUV.x.mul(16.0).add(screenUV.y.mul(8.0)).add(uT.mul(1.6)))
        .mul(sin(screenUV.x.mul(-11.0).add(screenUV.y.mul(6.0)).sub(uT.mul(1.1))));
      const topGlow = float(1.0).sub(smoothstep(float(0.0), float(0.78), screenUV.y));
      const shafts = max(caustBand, float(0.0)).mul(topGlow).mul(depthDark).mul(0.18).mul(uSub);
      const subResult = litWater.add(uShalC.rgb.add(vec3(0.28, 0.34, 0.32)).mul(shafts));

      // Subtle aquatic vignette + soft bright meniscus rim right at the water line transition
      const dropRim = smoothstep(dRad.mul(0.88), dRad.mul(0.55), dDist).mul(dActive).mul(0.12);
      const meniscus = smoothstep(float(0.1), float(0.45), uSub).mul(float(1.0).sub(smoothstep(float(0.55), float(0.9), uSub)));
      const meniscusGlow = smoothstep(float(0.18), float(0.0), abs(screenUV.y.sub(0.5))).mul(meniscus).mul(0.18);

      return mix(finishedBase, subResult, uSub)
        .add(vec3(0.72, 0.88, 0.92).mul(dropRim.add(meniscusGlow)));
    });

    const finalComposite = underwaterAndWetLens();
    if (aaMode === 'fxaa') {
      // FXAA requires display-referred sRGB input: tone-map + encode first, then bypass the pipeline's own output transform.
      pipeline.outputColorTransform = false;
      pipeline.outputNode = fxaa(
        renderOutput(finalComposite, THREE.ACESFilmicToneMapping, THREE.SRGBColorSpace)
      ) as unknown as ReturnType<typeof vec4>;
    } else {
      pipeline.outputNode = vec4(finalComposite, 1.0);
    }
    this.pipeline = pipeline;
  }

  private buildLocationScene(loc: LocationConfig): void {
    this.activeLoc = loc;
    this.resetCameraFxHistory();
    this.dynamicResWarmup = Math.max(this.dynamicResWarmup, 2.0);
    this.shoreCheckTimer = 0;
    this.shoreNearby = false;
    this.sampler = createTerrainSampler(loc);
    this.renderer.toneMappingExposure = loc.sky.exposure;
    this.uSaturation.value = loc.sky.saturation;
    this.uContrast.value = loc.sky.contrast;

    if (this.bloomNode) {
      this.bloomNode.strength.value =
        this.activeLoc.sky.bloomStrength * (this.graphicsSettings.bloomEnabled ? this.graphicsSettings.bloomStrength : 0.0);
      this.bloomNode.threshold.value = this.activeLoc.sky.bloomThreshold;
    }

    // 1. Sky + sun + hemisphere light + fog + PMREM sky environment reflection
    this.sky = createSkySystem(loc);
    this.sky.updateSun(this.sunShift);
    this.sky.updateShadowFocus(loc.spawnX, loc.spawnZ);
    this.sky.setFogForScene(this.scene);
    this.scene.add(
      this.sky.mesh,
      this.sky.sunLight,
      this.sky.sunLight.target,
      this.sky.fillLight,
      this.sky.fillLight.target,
      this.sky.hemiLight
    );
    this.sky.bakeEnvironment(this.renderer, this.scene);

    // Sync shared analytic volumetric atmosphere & sun-ray uniforms
    const preset = getAtmospherePreset(loc);
    if (!this.atmo) {
      this.atmo = createAtmosphereUniforms(loc, this.sky.sunDirection);
    } else {
      this.atmo.sunDir.value.copy(this.sky.sunDirection);
      this.atmo.sunTint.value.copy(this.sky.sunLight.color);
      this.atmo.fogColor.value.set(loc.sky.fogColor);
      this.atmo.fogDensity.value = loc.sky.fogDensity * 0.65;
      this.atmo.heightDensity.value = preset.heightDensity;
      this.atmo.heightFalloff.value = preset.heightFalloff;
      this.atmo.scatterStrength.value = preset.scatterStrength;
      this.atmo.scatterPower.value = preset.scatterPower;
      this.atmo.rayStrength.value = preset.rayStrength;
      this.atmo.rayDensity.value = preset.rayDensity;
      this.atmo.cloudCoverage.value = loc.sky.cloudCoverage;
      this.atmo.cloudSpeed.value = loc.sky.cloudSpeed;
      this.atmo.cloudOvercast.value = loc.sky.overcast;
    }
    this.baseAtmoFogDensity = loc.sky.fogDensity * 0.65;
    this.baseAtmoHeightDensity = preset.heightDensity;
    this.baseRayStrength = preset.rayStrength;
    this.uSunRayColor.value.copy(this.sky.sunLight.color);
    this.uSunRayStrength.value = preset.rayStrength;
    this.uSunRayDensity.value = preset.rayDensity;

    this.culling.clearScene();
    this.culling.setTerrainSampler(this.sampler);

    // 2. Preview the dry shoreline trailhead so the arrival clearing frames the moored boat cleanly
    const makeTrailClearings = (trail: TrailheadInfo | null) =>
      trail
        ? [
            { x: trail.shoreX, z: trail.shoreZ, radius: 6.4 },
            {
              x: THREE.MathUtils.lerp(trail.shoreX, trail.boatX, 0.48),
              z: THREE.MathUtils.lerp(trail.shoreZ, trail.boatZ, 0.48),
              radius: 4.6,
            },
            { x: trail.boatX, z: trail.boatZ, radius: 3.6 },
          ]
        : undefined;
    const trailPreview = findTrailhead(loc, this.sampler, [], this.elapsedTime);

    // 2a. Terrain heightfield + 16-bit baked depth texture + instanced boulders/driftwood
    const maxAniso = this.renderer.getMaxAnisotropy?.() ?? 4;
    this.terrain = createTerrainSystem(
      loc,
      this.sampler,
      this.textures,
      this.sky.sunDirection,
      this.atmo,
      this.culling,
      makeTrailClearings(trailPreview)
    );
    this.scene.add(this.terrain.group);

    // 2b. Refine the trailhead using the placed boulders/logs, then open reeds & trees around the corridor
    const preTrail = findTrailhead(loc, this.sampler, this.terrain.rockObstacles, this.elapsedTime) ?? trailPreview;
    const trailClearings = makeTrailClearings(preTrail);

    // 3. Vegetation (branching trees, cypress knees, Spanish moss, reeds, lily pads, mist, shafts)
    this.vegetation = createVegetationSystem(
      loc,
      this.sampler,
      this.textures,
      this.sky.sunDirection,
      this.culling,
      this.atmo,
      trailClearings
    );
    this.scene.add(this.vegetation.group);

    // Combine collision obstacle lists for smooth boat deflection
    this.obstacles = [...this.terrain.rockObstacles, ...this.vegetation.treeObstacles];

    // Generate deterministic open-world exploration landmarks for this location
    this.landmarks = createLandmarks(loc, this.sampler, this.obstacles, this.elapsedTime);

    // 4. Water surface (planar reflector + Beer-Lambert + Kelvin wake + volumetric fog)
    this.water = createWaterSystem(
      loc,
      this.terrain.heightmapTexture,
      this.terrain.heightMin,
      this.terrain.heightMax,
      this.sky.sunDirection,
      maxAniso,
      !this.wireframeMode && this.graphicsSettings.reflectionEnabled && this.graphicsSettings.reflectionScale >= 0.75,
      this.atmo
    );
    this.scene.add(this.water.mesh);

    // Sync biome underwater Beer-Lambert color uniforms
    this.uWaterDeepCol.value.set(loc.water.deepColor);
    this.uWaterShallowCol.value.set(loc.water.shallowColor);
    this.uWaterAbsorption.value.set(loc.water.absorption[0], loc.water.absorption[1], loc.water.absorption[2]);

    // 4b. Procedural living wildlife (fireflies, dragonflies, waterfowl, soaring birds, sound-synced fish rises)
    this.soundscape.setExternalFishSync(true);
    this.wildlife = createWildlifeSystem(
      loc,
      this.sampler,
      this.activeTier,
      (pan, distNorm) => {
        this.soundscape.playFishRiseAt(pan, distNorm);
      },
      (pan, distNorm) => {
        this.soundscape.playDuckStartle(pan, distNorm);
      }
    );
    this.wildlife.setWeather(this.weatherMode);
    this.scene.add(this.wildlife.group);

    // 4c. Dynamic weather system (Clear / Fog / Rain streaks + surface splash rings)
    this.weather = createWeatherSystem(loc, this.activeTier);
    this.weather.setMode(this.weatherMode);
    this.scene.add(this.weather.group);

    // 5. Place boat near a scenic trailhead and start on foot to explore (boat moored nearby to board anytime)
    this.player?.returnToBoat();
    let trail: TrailheadInfo | null = preTrail;
    if (this.boat) {
      this.boat.resetForLocation(loc);
      trail = findTrailhead(loc, this.sampler, this.obstacles, this.elapsedTime) ?? preTrail;
      if (trail) {
        this.boat.setAnchor(trail.boatX, trail.boatZ, trail.heading);
      }
      this.boat.update(0.016, this.elapsedTime, loc, this.sampler, this.obstacles, this.input, this.camera, true);
      if (trail && this.player) {
        this.player.enterOnFoot(
          trail.shoreX,
          trail.shoreZ,
          trail.yaw,
          this.sampler,
          loc,
          this.elapsedTime,
          this.boat.position
        );
        this.resetCameraFxHistory();
      }
    }

    // 5b. Camp clearing, scavengeable resources and expedition objectives for this location
    this.setupCamp(loc, trail);
    const camp = this.campSite ?? { x: loc.spawnX, y: 1, z: loc.spawnZ };
    this.objectiveDefs = createObjectives(loc, this.landmarks, camp.x, camp.y, camp.z);
    this.trackedObjectiveId =
      this.objectiveDefs.find(
        (d) => !(this.objectiveCompletedMap[loc.id] ?? []).includes(d.id)
      )?.id ?? this.objectiveDefs[0]?.id ?? '';
    this.allObjectivesNotifiedLoc = '';
    this.objectivesEmitTimer = 0;
    this.fieldCameraZoomed = false;
    this.pendingPhoto = null;
    this.photoState = { zoomed: false, framedName: '', framedNote: '', framedSpeciesId: '' };
    this.cb.onPhotoState(this.photoState);
    this.emitObjectivesState();
    this.emitPlayerState();
    this.setupTrailNotes(loc);

    this.applyGraphicsToScene();
    if (this.wireframeMode) {
      this.culling.setWireframeMode(true, this.getWireframeTargets());
    }
    this.culling.update(this.camera);
    this.soundscape.setLocation(loc.id, loc.audio);
    this.cb.onLocationChanged(loc.id);
    this.cb.onExploreUpdate(this.getExplorationState());
  }

  private getExplorationState(): ExplorationHudState {
    const explored = new Set(this.exploredMap[this.activeLoc.id] ?? []);
    let discovered = 0;
    let nearest: Landmark | null = null;
    let best = Infinity;
    const viewerX = this.player?.active ? this.player.position.x : (this.boat?.position.x ?? 0);
    const viewerZ = this.player?.active ? this.player.position.z : (this.boat?.position.z ?? 0);

    for (const lm of this.landmarks) {
      if (explored.has(lm.id)) {
        discovered++;
        continue;
      }
      const d = Math.hypot(lm.x - viewerX, lm.z - viewerZ);
      if (d < best) {
        best = d;
        nearest = lm;
      }
    }

    let bearing = 0;
    if (nearest) {
      const poiAngle = Math.atan2(nearest.x - viewerX, -(nearest.z - viewerZ));
      this.camera.getWorldDirection(this._camFwdVec);
      const fwdAngle = Math.atan2(this._camFwdVec.x, -this._camFwdVec.z);
      bearing = Math.atan2(Math.sin(poiAngle - fwdAngle), Math.cos(poiAngle - fwdAngle));
    }

    return {
      discovered,
      total: this.landmarks.length,
      nearestName: nearest?.name ?? '',
      nearestDist: nearest ? best : 0,
      nearestKind: nearest?.kind ?? '',
      nearestBearing: bearing,
    };
  }

  private updateExploration(dt: number): void {
    const viewerX = this.player?.active ? this.player.position.x : this.boat?.position.x;
    const viewerZ = this.player?.active ? this.player.position.z : this.boat?.position.z;
    if (viewerX === undefined || viewerZ === undefined) return;

    const explored = new Set(this.exploredMap[this.activeLoc.id] ?? []);
    let changed = false;
    for (const lm of this.landmarks) {
      if (explored.has(lm.id)) continue;
      if (Math.hypot(lm.x - viewerX, lm.z - viewerZ) < lm.radius) {
        explored.add(lm.id);
        this.exploredMap[this.activeLoc.id] = Array.from(explored);
        saveExploredMap(this.exploredMap);
        this.cb.onDiscovery(lm.name, lm.subtitle);
        changed = true;
      }
    }
    this.explorationEmitTimer -= dt;
    if (changed || this.explorationEmitTimer <= 0) {
      this.explorationEmitTimer = 0.35;
      this.cb.onExploreUpdate(this.getExplorationState());
    }
  }

  private setupTrailNotes(loc: LocationConfig): void {
    this.disposeTrailNotes();
    const defs = getTrailNotesForLocation(loc.id);
    const spots = createTrailNoteSpots(loc, this.sampler, this.landmarks, this.obstacles);
    if (defs.length === 0 || spots.length === 0) {
      this.emitNotesState();
      return;
    }

    const group = new THREE.Group();
    group.name = 'trail_notes';
    const collected = new Set(this.collectedNotesMap[loc.id] ?? []);

    const paperMat = new THREE.MeshStandardNodeMaterial();
    paperMat.color = new THREE.Color('#f3e5c5');
    paperMat.roughness = 0.7;
    paperMat.emissive = new THREE.Color('#ffce86');
    paperMat.emissiveIntensity = 0.7;

    const beamMat = new THREE.MeshBasicNodeMaterial();
    beamMat.color = new THREE.Color('#ffe0a3');
    beamMat.transparent = true;
    beamMat.opacity = 0.15;
    beamMat.blending = THREE.AdditiveBlending;
    beamMat.depthWrite = false;
    beamMat.side = THREE.DoubleSide;

    const paperGeo = new THREE.BoxGeometry(0.3, 0.4, 0.055);
    const beamGeo = new THREE.CylinderGeometry(0.07, 0.32, 1.9, 10, 1, true);

    for (let i = 0; i < spots.length; i++) {
      const spot = spots[i];
      const def = defs.find((d) => d.id === spot.noteId);
      if (!def) continue;
      const root = new THREE.Group();
      const paper = new THREE.Mesh(paperGeo, paperMat);
      paper.rotation.z = 0.12;
      paper.castShadow = true;
      const beam = new THREE.Mesh(beamGeo, beamMat);
      beam.position.y = -0.5;
      root.add(paper, beam);
      const baseY = spot.y + 0.95;
      root.position.set(spot.x, baseY, spot.z);
      const isCollected = collected.has(def.id);
      root.visible = !isCollected;
      group.add(root);
      this.trailNotes.push({
        id: def.id,
        title: def.title,
        body: def.body,
        x: spot.x,
        y: spot.y,
        z: spot.z,
        baseY,
        root,
        phase: i * 1.73 + loc.seed * 0.01,
        collected: isCollected,
      });
    }

    this.scene.add(group);
    this.trailNoteGroup = group;
    this.emitNotesState();
  }

  private disposeTrailNotes(): void {
    if (this.trailNoteGroup) {
      this.scene?.remove(this.trailNoteGroup);
      this.trailNoteGroup.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const mat = (mesh as unknown as { material?: THREE.Material | THREE.Material[] }).material;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else mat?.dispose();
      });
    }
    this.trailNoteGroup = null;
    this.trailNotes = [];
  }

  private emitNotesState(): void {
    this.cb.onNotesUpdate(buildTrailNotesState(this.activeLoc.id, this.collectedNotesMap));
  }

  private updateTrailNotes(dt: number): void {
    if (this.trailNotes.length === 0) return;
    const viewerX = this.player?.active ? this.player.position.x : (this.boat?.position.x ?? 0);
    const viewerY = this.player?.active ? this.player.position.y : 0;
    const viewerZ = this.player?.active ? this.player.position.z : (this.boat?.position.z ?? 0);
    let changed = false;
    const t = this.elapsedTime;
    for (const note of this.trailNotes) {
      if (note.collected) continue;
      note.root.position.y = note.baseY + Math.sin(t * 1.7 + note.phase) * 0.11;
      note.root.rotation.y = t * 0.8 + note.phase;
      if (this.transitioning) continue;
      const horizontal = Math.hypot(note.x - viewerX, note.z - viewerZ);
      if (horizontal < 3.4 && Math.abs(viewerY - note.y) < 6.5) {
        note.collected = true;
        note.root.visible = false;
        const set = new Set(this.collectedNotesMap[this.activeLoc.id] ?? []);
        set.add(note.id);
        this.collectedNotesMap[this.activeLoc.id] = Array.from(set);
        saveCollectedNotes(this.collectedNotesMap);
        this.cb.onNoteCollected({
          id: note.id,
          title: note.title,
          body: note.body,
          locationName: this.activeLoc.name,
        });
        changed = true;
      }
    }
    if (changed) this.emitNotesState();
  }

  private getWireframeTargets(): WireframeTargets {
    const hidden: THREE.Object3D[] = [...(this.vegetation?.atmosphericObjects ?? [])];
    if (this.wildlife) hidden.push(this.wildlife.group);
    if (this.weather) hidden.push(this.weather.group);
    return {
      scene: this.scene,
      terrainMesh: this.terrain?.terrainMesh ?? null,
      waterMesh: this.water?.mesh ?? null,
      boatGroup: this.boat?.group ?? null,
      skyMesh: this.sky?.mesh ?? null,
      hiddenInWireframe: hidden,
    };
  }

  private disposeLocationScene(): void {
    this.culling.clearScene();
    this.disposeCampScene();
    this.disposeTrailNotes();
    if (this.weather) {
      this.scene.remove(this.weather.group);
      this.weather.dispose();
      this.weather = null;
    }
    if (this.wildlife) {
      this.scene.remove(this.wildlife.group);
      this.wildlife.dispose();
      this.wildlife = null;
    }
    if (this.water) {
      this.scene.remove(this.water.mesh);
      this.water.dispose();
      this.water = null;
    }
    if (this.vegetation) {
      this.scene.remove(this.vegetation.group);
      this.vegetation.dispose();
      this.vegetation = null;
    }
    if (this.terrain) {
      this.scene.remove(this.terrain.group);
      this.terrain.dispose();
      this.terrain = null;
    }
    if (this.sky) {
      this.scene.remove(
        this.sky.mesh,
        this.sky.sunLight,
        this.sky.sunLight.target,
        this.sky.fillLight,
        this.sky.fillLight.target,
        this.sky.hemiLight
      );
      this.sky.dispose();
      this.sky = null;
    }
    this.obstacles = [];
  }

  /** Pause input + simulation when a UI modal (mode select, settings, journal, album) is open. */
  setExternalPaused(paused: boolean): void {
    if (this.externalPaused === paused) return;
    this.externalPaused = paused;
    this.syncPausedState();
  }

  isPaused(): boolean {
    return this.externalPaused || this.lockPaused;
  }

  private clearHeldInputs(): void {
    this.input.forward = false;
    this.input.backward = false;
    this.input.left = false;
    this.input.right = false;
    this.input.brake = false;
    this.input.touchThrottle = 0;
    this.input.touchSteer = 0;
    this.playerInput.forward = false;
    this.playerInput.backward = false;
    this.playerInput.left = false;
    this.playerInput.right = false;
    this.playerInput.jump = false;
    this.playerInput.dive = false;
    this.playerInput.sprint = false;
    this.playerInput.touchThrottle = 0;
    this.playerInput.touchSteer = 0;
  }

  private syncPausedState(): void {
    const paused = this.isPaused();
    if (paused) this.clearHeldInputs();
    this.lastTimestamp = performance.now();
    if (paused !== this.lastEmittedPaused) {
      this.lastEmittedPaused = paused;
      this.cb.onPauseChanged(paused);
    }
  }

  /** Opens the pause menu (used by ESC, Start, and the Photographs/Journal shortcuts). */
  openPauseMenu(): void {
    if (this.disposed || this.isPaused()) return;
    this.soundscape.unlock();
    this.lockPaused = true;
    if (this.isPointerLocked()) {
      this.suppressNextLockPause = true;
      document.exitPointerLock();
    }
    this.syncPausedState();
  }

  /** Clears a pointer-lock pause and asks the browser to re-capture the mouse (call from a user gesture). */
  resumeFromPause(): void {
    this.soundscape.unlock();
    if (this.lockPaused) {
      this.lockPaused = false;
      this.syncPausedState();
    }
    this.requestPointerLock();
  }

  private isUiTarget(target: EventTarget | null): boolean {
    const el = target as HTMLElement | null;
    if (!el || typeof el.closest !== 'function') return false;
    return Boolean(el.closest('input, textarea, select, button, a, [contenteditable="true"]'));
  }

  switchLocation(id: LocationId): void {
    if (this.transitioning || id === this.activeLoc.id || this.disposed) return;
    const target = LOCATIONS.find((l) => l.id === id);
    if (!target) return;

    this.soundscape.unlock();
    this.transitioning = true;
    this.cb.onTransitionChange(true);

    window.setTimeout(() => {
      if (this.disposed) return;
      this.disposeLocationScene();
      this.buildLocationScene(target);
      window.setTimeout(() => {
        if (this.disposed) return;
        this.transitioning = false;
        this.cb.onTransitionChange(false);
      }, 60);
    }, 240);
  }

  /** Reprojects the current camera for depth-aware motion blur and keeps DoF focus tracking the subject. */
  private updateCameraFx(dt: number): void {
    if (!this.camera) return;
    this.camera.updateMatrixWorld();
    this.camera.matrixWorldInverse.copy(this.camera.matrixWorld).invert();
    this._currViewProjMat.multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    if (!this._motionHistoryReady) {
      this._prevViewProjMat.copy(this._currViewProjMat);
      this._motionHistoryReady = true;
    }
    this.uPrevViewProj.value.copy(this._prevViewProjMat);
    this.uInvViewProj.value.copy(this._currViewProjMat).invert();
    this._prevViewProjMat.copy(this._currViewProjMat);

    let focus = 12.0;
    if (this.player?.active) {
      focus = 8.5;
    } else if (this.boat) {
      focus = this.boat.cameraMode === 'helm'
        ? 18.0
        : Math.max(3.0, this.camera.position.distanceTo(this.boat.position));
    }
    this._focusDistSmoothed += (focus - this._focusDistSmoothed) * Math.min(1, dt * 4.5);
    this.uFocusDistance.value = this._focusDistSmoothed;
  }

  private resetCameraFxHistory(): void {
    this._motionHistoryReady = false;
  }

  cycleCamera(): void {
    if (!this.boat || this.player?.active) return;
    this.soundscape.unlock();
    const mode = this.boat.cycleCameraMode();
    this.resetCameraFxHistory();
    this.cb.onCameraModeChanged(mode);
  }

  toggleExitBoat(): void {
    if (!this.boat || !this.player) return;
    this.soundscape.unlock();
    if (this.player.active) {
      this.player.returnToBoat();
      this.boat.snapCameraToCurrent();
      this.water?.setUnderwaterMode(0);
      this.uSubmerged.value = 0;
      this.uUnderwaterDepth.value = 0;
      this.uLensWetness.value = 0;
      this.resetCameraFxHistory();
      this.shoreCheckTimer = 0;
      this.soundscape.setPlayerAcousticState(0, true);
      this.emitPlayerState();
    } else {
      // Turn off cruise autopilot when hopping out of the boat!
      if (this.autopilot) this.setAutopilot(false);
      const res = this.player.enterFromBoat(
        this.boat.position,
        this.boat.heading,
        this.sampler,
        this.obstacles,
        this.activeLoc,
        this.elapsedTime
      );
      this.resetCameraFxHistory();
      if (res.splashed) {
        this.soundscape.playSplash(0.95);
        this.wildlife?.spawnSplash(this.player.position.x, res.waveY, this.player.position.z, 1.15);
      } else {
        this.soundscape.playFootstep('gravel', 0.75, false, 0);
      }
      this.emitPlayerState();
    }
  }

  setGameMode(mode: GameMode): void {
    this.gameMode = mode;
    if (this.campGroup) this.campGroup.visible = mode === 'objective' && !this.campBuilt;
    if (mode === 'objective') {
      this.objectivesEmitTimer = 0;
      const state = this.evaluateObjectivesState(true);
      this.cb.onObjectivesUpdate(state);
    } else {
      this.cb.onObjectivesUpdate(this.evaluateObjectivesState(false));
    }
  }

  setTrackedObjective(id: string): void {
    this.trackedObjectiveId = id;
    this.cb.onObjectivesUpdate(this.evaluateObjectivesState(false));
  }

  toggleFieldCamera(): void {
    if (!this.wildlife) return;
    this.fieldCameraZoomed = !this.fieldCameraZoomed;
    this.photoStateTimer = 0;
    if (!this.fieldCameraZoomed) {
      this.photoState = { zoomed: false, framedName: '', framedNote: '', framedSpeciesId: '' };
      this.cb.onPhotoState(this.photoState);
    } else {
      this.updatePhotoState(1);
    }
  }

  private setupCamp(loc: LocationConfig, trail: TrailheadInfo | null): void {
    this.disposeCampScene();
    this.capturedSpecies.clear();
    this.campCounts = { wood: 0, stone: 0, tinder: 0 };
    this.campBuilt = false;

    const shoreLm = this.landmarks.find((l) => l.kind === 'shore');
    const baseX = trail?.shoreX ?? shoreLm?.x ?? loc.spawnX;
    const baseZ = trail?.shoreZ ?? shoreLm?.z ?? loc.spawnZ;
    const baseY = this.sampler.heightAt(baseX, baseZ);
    this.campSite = { x: baseX, y: baseY, z: baseZ };

    const group = new THREE.Group();
    group.name = 'camp_resources';
    const rand = mulberry32(loc.seed + 7711);
    const kinds: ResourceKind[] = ['wood', 'wood', 'wood', 'stone', 'stone', 'tinder'];
    const woodMat = new THREE.MeshStandardNodeMaterial();
    woodMat.color = new THREE.Color('#6b4a2f');
    woodMat.roughness = 0.9;
    const stoneMat = new THREE.MeshStandardNodeMaterial();
    stoneMat.color = new THREE.Color('#7d7a74');
    stoneMat.roughness = 0.88;
    const tinderMat = new THREE.MeshStandardNodeMaterial();
    tinderMat.color = new THREE.Color('#c8a45b');
    tinderMat.roughness = 0.92;

    for (const kind of kinds) {
      let px = baseX + (rand() * 2 - 1) * 12;
      let pz = baseZ + (rand() * 2 - 1) * 12;
      let ph = 0;
      for (let attempt = 0; attempt < 160; attempt++) {
        const ang = rand() * Math.PI * 2;
        const dist = 6.5 + rand() * 15.5;
        const x = baseX + Math.cos(ang) * dist;
        const z = baseZ + Math.sin(ang) * dist;
        const h = this.sampler.heightAt(x, z);
        if (h < 0.22 || h > (loc.biome === 'swamp' ? 2.8 : 9)) continue;
        if (this.sampler.slopeAt(x, z) > 0.5) continue;
        if (Math.hypot(x, z) > loc.maxDistanceFromOrigin + 28) continue;
        let blocked = false;
        for (const ob of this.obstacles) {
          const ox = x - ob.x;
          const oz = z - ob.z;
          const rr = ob.radius + 0.9;
          if (ox * ox + oz * oz < rr * rr) {
            blocked = true;
            break;
          }
        }
        if (blocked) continue;
        px = x;
        pz = z;
        ph = h;
        break;
      }

      const root = new THREE.Group();
      if (kind === 'wood') {
        const g1 = new THREE.CylinderGeometry(0.055, 0.075, 0.82, 6);
        const g2 = new THREE.CylinderGeometry(0.045, 0.06, 0.62, 6);
        const log1 = new THREE.Mesh(g1, woodMat);
        log1.rotation.set(Math.PI * 0.5, 0, 0.25);
        log1.position.y = 0.08;
        log1.castShadow = true;
        const log2 = new THREE.Mesh(g2, woodMat);
        log2.rotation.set(Math.PI * 0.5, 0, -0.55);
        log2.position.set(0.08, 0.12, 0.05);
        log2.castShadow = true;
        root.add(log1, log2);
      } else if (kind === 'stone') {
        const geo = new THREE.DodecahedronGeometry(0.2, 0);
        const stone = new THREE.Mesh(geo, stoneMat);
        stone.position.y = 0.14;
        stone.scale.set(1.15, 0.72, 0.95);
        stone.castShadow = true;
        root.add(stone);
      } else {
        const g = new THREE.ConeGeometry(0.16, 0.34, 7);
        const tinder = new THREE.Mesh(g, tinderMat);
        tinder.position.y = 0.17;
        tinder.castShadow = true;
        root.add(tinder);
        const g2 = new THREE.ConeGeometry(0.1, 0.24, 5);
        const t2 = new THREE.Mesh(g2, tinderMat);
        t2.position.set(0.13, 0.12, 0.06);
        t2.rotation.z = 0.35;
        root.add(t2);
      }
      root.position.set(px, ph + 0.03, pz);
      root.rotation.y = rand() * Math.PI * 2;
      group.add(root);
      this.campResources.push({ kind, x: px, y: ph + 0.2, z: pz, mesh: root, collected: false });
    }

    group.visible = this.gameMode === 'objective';
    this.scene.add(group);
    this.campGroup = group;
  }

  private disposeCampScene(): void {
    const disposeGroup = (g: THREE.Group | null) => {
      if (!g) return;
      this.scene?.remove(g);
      g.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const mat = (mesh as unknown as { material?: THREE.Material | THREE.Material[] }).material;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else mat?.dispose();
      });
    };
    disposeGroup(this.campGroup);
    disposeGroup(this.campfireGroup);
    this.campGroup = null;
    this.campfireGroup = null;
    this.campfireLight = null;
    this.campfireFlame = null;
    this.campResources = [];
    this.campSite = null;
  }

  private createCampfire(): void {
    if (!this.campSite) return;
    const g = new THREE.Group();
    g.name = 'campfire';
    const ground = this.sampler.heightAt(this.campSite.x, this.campSite.z);
    g.position.set(this.campSite.x, ground, this.campSite.z);

    const stoneMat = new THREE.MeshStandardNodeMaterial();
    stoneMat.color = new THREE.Color('#5d5a54');
    stoneMat.roughness = 0.92;
    const ringGeo = new THREE.DodecahedronGeometry(0.11, 0);
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      const s = new THREE.Mesh(ringGeo, stoneMat);
      s.position.set(Math.cos(a) * 0.48, 0.06, Math.sin(a) * 0.48);
      s.scale.set(1.15, 0.7, 0.95);
      s.rotation.y = a;
      s.castShadow = true;
      g.add(s);
    }

    const logMat = new THREE.MeshStandardNodeMaterial();
    logMat.color = new THREE.Color('#4c3524');
    logMat.roughness = 0.9;
    const logGeo = new THREE.CylinderGeometry(0.055, 0.07, 0.72, 6);
    for (let i = 0; i < 3; i++) {
      const log = new THREE.Mesh(logGeo, logMat);
      const a = (i / 3) * Math.PI * 2 + 0.4;
      log.position.set(Math.cos(a) * 0.16, 0.16, Math.sin(a) * 0.16);
      log.rotation.set(Math.PI * 0.38, a, 0.2);
      g.add(log);
    }

    const flameMat = new THREE.MeshBasicNodeMaterial();
    flameMat.color = new THREE.Color('#ffb347');
    flameMat.transparent = true;
    flameMat.opacity = 0.9;
    flameMat.blending = THREE.AdditiveBlending;
    flameMat.depthWrite = false;
    const flameGeo = new THREE.ConeGeometry(0.22, 0.62, 8);
    const flame = new THREE.Mesh(flameGeo, flameMat);
    flame.position.y = 0.46;
    g.add(flame);

    const innerMat = new THREE.MeshBasicNodeMaterial();
    innerMat.color = new THREE.Color('#fff0b8');
    innerMat.transparent = true;
    innerMat.opacity = 0.95;
    innerMat.blending = THREE.AdditiveBlending;
    innerMat.depthWrite = false;
    const innerGeo = new THREE.ConeGeometry(0.11, 0.36, 7);
    const inner = new THREE.Mesh(innerGeo, innerMat);
    inner.position.y = 0.36;
    g.add(inner);

    const light = new THREE.PointLight(new THREE.Color('#ffb168'), 9, 22, 2);
    light.position.set(0, 0.9, 0);
    g.add(light);

    this.campfireLight = light;
    this.campfireFlame = flame;
    this.campfireGroup = g;
    this.scene.add(g);
  }

  private tryBuildCamp(): void {
    if (this.gameMode !== 'objective' || !this.campSite || !this.player?.active) return;
    const p = this.player.position;
    const dist = Math.hypot(p.x - this.campSite.x, p.z - this.campSite.z);
    if (dist > 10.0) {
      this.cb.onNotice('Make camp', 'Camp clearing is elsewhere', 'Follow the camp waypoint back to the trailhead clearing.');
      return;
    }
    if (this.campBuilt) {
      this.player.restAtCamp();
      this.cb.onNotice('Resting by the fire', 'Stamina and breath restored', 'Warm embers crackle in the quiet.');
      return;
    }
    const missing =
      this.campCounts.wood < CAMP_COST.wood ||
      this.campCounts.stone < CAMP_COST.stone ||
      this.campCounts.tinder < CAMP_COST.tinder;
    if (missing) {
      this.cb.onNotice(
        'Make camp',
        'Need more camp materials',
        `Wood ${this.campCounts.wood}/${CAMP_COST.wood}   Stone ${this.campCounts.stone}/${CAMP_COST.stone}   Tinder ${this.campCounts.tinder}/${CAMP_COST.tinder}`
      );
      return;
    }
    this.campBuilt = true;
    this.createCampfire();
    this.player.restAtCamp();
    if (this.campGroup) this.campGroup.visible = false;
    this.cb.onNotice('Camp established', 'Fire lit at the trailhead', 'Stamina and breath restored. Press B again to rest.');
    this.objectivesEmitTimer = 0;
    this.updateObjectives(1);
  }

  private updateCamp(dt: number): void {
    if (this.campGroup) {
      this.campGroup.visible = this.gameMode === 'objective' && !this.campBuilt;
    }
    if (this.campfireLight && this.campfireFlame) {
      const t = this.elapsedTime;
      const flicker =
        0.8 + 0.2 * Math.sin(t * 11.3) + 0.1 * Math.sin(t * 23.7 + 1.2) + 0.06 * Math.sin(t * 37.1);
      this.campfireLight.intensity = 9.5 * flicker;
      this.campfireFlame.scale.set(
        0.92 + 0.1 * Math.sin(t * 13.1),
        0.86 + 0.26 * flicker,
        0.92 + 0.1 * Math.cos(t * 9.4)
      );
    }
    if (this.gameMode !== 'objective' || !this.player?.active || this.campBuilt) return;
    const p = this.player.position;
    for (const res of this.campResources) {
      if (res.collected) continue;
      if (Math.hypot(p.x - res.x, p.z - res.z) < 2.3 && Math.abs(p.y - res.y) < 3.2) {
        res.collected = true;
        res.mesh.visible = false;
        this.campCounts[res.kind] += 1;
        this.cb.onNotice(
          'Gathered',
          `${RESOURCE_LABEL[res.kind]} (${this.campCounts[res.kind]}/${CAMP_COST[res.kind]})`,
          'Scavenged for your camp.'
        );
        this.objectivesEmitTimer = 0;
      }
    }
  }

  private evaluateObjectivesState(allowComplete: boolean): ObjectivesHudState {
    const locId = this.activeLoc.id;
    const completedSet = new Set(this.objectiveCompletedMap[locId] ?? []);
    const playerActive = Boolean(this.player?.active);
    const viewerX = playerActive && this.player ? this.player.position.x : (this.boat?.position.x ?? 0);
    const viewerY = playerActive && this.player ? this.player.position.y : 0;
    const viewerZ = playerActive && this.player ? this.player.position.z : (this.boat?.position.z ?? 0);
    const observables = this.wildlife?.getObservables() ?? [];
    const discovered = new Set(this.exploredMap[locId] ?? []);

    const evaluated = evaluateObjectives(locId, this.objectiveDefs, completedSet, {
      capturedSpecies: this.capturedSpecies,
      campBuilt: this.campBuilt,
      resources: this.campCounts,
      discoveredLandmarks: discovered,
      totalLandmarks: this.landmarks.length,
      playerActive,
      viewerX,
      viewerY,
      viewerZ,
      observables,
    });

    let anyNew = false;
    if (allowComplete) {
      for (const o of evaluated) {
        if (o.justCompleted) {
          completedSet.add(o.id);
          anyNew = true;
          this.cb.onNotice('Objective complete', o.title, 'Logged in your expedition journal.');
        }
      }
      if (anyNew) {
        this.objectiveCompletedMap[locId] = Array.from(completedSet);
        saveCompletedObjectives(this.objectiveCompletedMap);
      }
    }

    let tracked = evaluated.find((o) => o.id === this.trackedObjectiveId);
    if (!tracked || tracked.completed) {
      const nextIncomplete = evaluated.find((o) => !o.completed);
      if (nextIncomplete) {
        tracked = nextIncomplete;
        this.trackedObjectiveId = nextIncomplete.id;
      }
    }

    let dist = 0;
    let bearing = 0;
    if (tracked && tracked.targetX !== undefined && tracked.targetZ !== undefined) {
      const dx = tracked.targetX - viewerX;
      const dz = tracked.targetZ - viewerZ;
      dist = Math.hypot(dx, dz);
      const poiAngle = Math.atan2(dx, -dz);
      this.camera.getWorldDirection(this._camFwdVec);
      const fwdAngle = Math.atan2(this._camFwdVec.x, -this._camFwdVec.z);
      bearing = Math.atan2(Math.sin(poiAngle - fwdAngle), Math.cos(poiAngle - fwdAngle));
    }

    const completedCount = evaluated.filter((o) => o.completed).length;
    if (
      allowComplete &&
      evaluated.length > 0 &&
      completedCount === evaluated.length &&
      this.allObjectivesNotifiedLoc !== locId
    ) {
      this.allObjectivesNotifiedLoc = locId;
      this.cb.onNotice(
        'Expedition complete',
        `${this.activeLoc.name} mastered`,
        'Every objective in this area is complete.'
      );
    }

    return {
      objectives: evaluated.map(({ justCompleted: _jc, ...o }) => o),
      trackedId: tracked?.id ?? '',
      trackedName: tracked?.title ?? '',
      trackedProgressText: tracked?.progressText ?? '',
      trackedDist: dist,
      trackedBearing: bearing,
      completedCount,
      totalCount: evaluated.length,
    };
  }

  private emitObjectivesState(): void {
    if (this.objectiveDefs.length === 0) return;
    this.cb.onObjectivesUpdate(this.evaluateObjectivesState(false));
  }

  private updateObjectives(dt: number): void {
    if (this.gameMode !== 'objective' || this.objectiveDefs.length === 0) return;
    this.objectivesEmitTimer -= dt;
    if (this.objectivesEmitTimer > 0) return;
    this.objectivesEmitTimer = 0.22;
    this.cb.onObjectivesUpdate(this.evaluateObjectivesState(true));
  }

  private findFramedWildlife(): {
    speciesId: string;
    name: string;
    note: string;
    x: number;
    y: number;
    z: number;
  } | null {
    if (!this.wildlife || !this.camera) return null;
    const obs = this.wildlife.getObservables();
    const cam = this.camera;
    cam.updateMatrixWorld();
    cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
    cam.getWorldDirection(this._camFwdVec);
    const maxDist = this.fieldCameraZoomed ? 95 : 27;
    const cone = this.fieldCameraZoomed ? 0.44 : 0.25;
    const eye = cam.position;
    let best: { speciesId: string; name: string; note: string; x: number; y: number; z: number } | null = null;
    let bestScore = Infinity;
    for (const ob of obs) {
      const dx = ob.x - eye.x;
      const dy = ob.y - eye.y;
      const dz = ob.z - eye.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist < 0.8 || dist > maxDist) continue;
      const fwdDot = dx * this._camFwdVec.x + dy * this._camFwdVec.y + dz * this._camFwdVec.z;
      if (fwdDot < 1.2) continue;
      this._photoVec.set(ob.x, ob.y, ob.z).project(cam);
      if (this._photoVec.z > 1.0 || this._photoVec.z < -1.0) continue;
      if (Math.abs(this._photoVec.x) > cone || Math.abs(this._photoVec.y) > cone) continue;
      let blocked = false;
      for (let s = 1; s <= 5; s++) {
        const tt = s / 6;
        const lx = eye.x + dx * tt;
        const ly = eye.y + dy * tt;
        const lz = eye.z + dz * tt;
        if (this.sampler.heightAt(lx, lz) > ly + 0.35) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;
      const centerOff = Math.hypot(this._photoVec.x, this._photoVec.y);
      const score = centerOff * 100 + dist * 0.02 - ob.radius * 0.8;
      if (score < bestScore) {
        bestScore = score;
        best = { speciesId: ob.speciesId, name: ob.name, note: ob.note, x: ob.x, y: ob.y, z: ob.z };
      }
    }
    return best;
  }

  private updatePhotoState(dt: number): void {
    this.photoStateTimer -= dt;
    if (this.photoStateTimer > 0) return;
    this.photoStateTimer = 0.12;
    if (!this.fieldCameraZoomed) {
      if (this.photoState.zoomed) {
        this.photoState = { zoomed: false, framedName: '', framedNote: '', framedSpeciesId: '' };
        this.cb.onPhotoState(this.photoState);
      }
      return;
    }
    const framed = this.findFramedWildlife();
    const next: PhotoHudState = {
      zoomed: true,
      framedName: framed?.name ?? '',
      framedNote: framed?.note ?? '',
      framedSpeciesId: framed?.speciesId ?? '',
    };
    if (
      next.framedName !== this.photoState.framedName ||
      next.framedNote !== this.photoState.framedNote ||
      next.framedSpeciesId !== this.photoState.framedSpeciesId ||
      !this.photoState.zoomed
    ) {
      this.photoState = next;
      this.cb.onPhotoState(next);
    }
  }

  private capturePhoto(): void {
    if (!this.wildlife || this.transitioning) return;
    const framed = this.findFramedWildlife();
    if (framed) {
      this.pendingPhoto = {
        title: framed.name,
        note: framed.note,
        speciesId: framed.speciesId,
        kind: 'wildlife',
      };
      if (this.gameMode === 'objective' && !this.capturedSpecies.has(framed.speciesId)) {
        this.capturedSpecies.add(framed.speciesId);
        this.objectivesEmitTimer = 0;
        this.updateObjectives(1);
      }
    } else {
      // Allow scenic landscape photographs even without wildlife in the frame.
      this.pendingPhoto = {
        title: this.activeLoc.name,
        note: 'Wilderness landscape',
        speciesId: '',
        kind: 'landscape',
      };
    }
  }

  private grabFrameDataUrl(): string {
    const dom = this.renderer?.domElement;
    if (!dom || dom.width < 16 || dom.height < 16) return '';
    try {
      const maxWidth = 640;
      const scale = Math.min(1, maxWidth / dom.width);
      const width = Math.max(1, Math.round(dom.width * scale));
      const height = Math.max(1, Math.round(dom.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return '';
      // Re-render in the same task so the canvas backing texture is still readable.
      this.renderOnce();
      ctx.drawImage(dom, 0, 0, width, height);
      const url = canvas.toDataURL('image/jpeg', 0.78);
      return url.startsWith('data:image/') ? url : '';
    } catch {
      return '';
    }
  }

  private flushPendingPhoto(): void {
    const pending = this.pendingPhoto;
    if (!pending) return;
    this.pendingPhoto = null;
    const image = this.grabFrameDataUrl();
    const photo: AlbumPhoto = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      image,
      title: pending.title,
      note: pending.note,
      speciesId: pending.speciesId,
      locationId: this.activeLoc.id,
      locationName: this.activeLoc.name,
      timestamp: Date.now(),
      kind: pending.kind,
    };
    this.cb.onPhotoCapture(photo);
  }

  private emitPlayerState(): void {
    if (!this.player) return;
    this.cb.onPlayerStateChanged({
      mode: this.player.mode,
      speedMs: this.player.speed,
      depthM: this.player.underwaterDepth,
      canBoard: this.player.canBoardBoat,
      distToBoatM: this.player.distToBoat,
      submerged: this.player.isSubmerged,
      breath: this.player.breath,
      stamina: this.player.stamina,
      shoreNearby: this.shoreNearby,
    });
  }

  private updateShorePrompt(dt: number): void {
    this.shoreCheckTimer -= dt;
    if (this.shoreCheckTimer > 0) return;
    this.shoreCheckTimer = 0.3;
    if (!this.boat || this.player?.active || this.transitioning) {
      this.shoreNearby = false;
      return;
    }
    const sh = findShoreExit(
      this.boat.position,
      this.sampler,
      this.obstacles,
      this.activeLoc,
      this.elapsedTime,
      STEP_ASHORE_DISTANCE,
      28,
      0.65
    );
    this.shoreNearby = sh.available;
  }

  toggleMute(): void {
    this.soundscape.unlock();
    const next = !this.soundscape.isMuted();
    this.soundscape.setMuted(next);
    this.cb.onMuteChanged(next);
  }

  setSunShift(shift: number): void {
    this.sunShift = shift;
    if (!this.sky) return;
    this.sky.updateSun(shift);
    this.terrain?.updateSun(this.sky.sunDirection);
    if (this.atmo) {
      this.atmo.sunDir.value.copy(this.sky.sunDirection);
      this.atmo.sunTint.value.copy(this.sky.sunLight.color);
    }
    this.uSunRayColor.value.copy(this.sky.sunLight.color);
    this.sky.bakeEnvironment(this.renderer, this.scene);
  }

  setWeatherMode(mode: WeatherMode): void {
    this.weatherMode = mode;
    this.weather?.setMode(mode);
    this.wildlife?.setWeather(mode);
    this.cb.onWeatherChanged(mode);
  }

  setAutopilot(enabled: boolean): void {
    this.autopilot = enabled;
    if (!enabled) this.autoSteerSmoothed = 0;
    this.cb.onAutopilotChanged(enabled);
  }

  toggleAutopilot(): void {
    this.setAutopilot(!this.autopilot);
  }

  private computeAutopilotSteer(dt: number): number {
    if (!this.boat) return 0;
    const bx = this.boat.position.x;
    const bz = this.boat.position.z;
    const hdg = this.boat.heading;

    // Sample 5 forward feeler angles to choose deep, obstacle-free, scenic cruising water
    const offsets = [-0.88, -0.44, 0, 0.44, 0.88];
    let bestOffset = 0;
    let bestScore = -Infinity;
    const wander = Math.sin(this.elapsedTime * 0.12) * 0.28;

    for (let i = 0; i < offsets.length; i++) {
      const off = offsets[i];
      const ang = hdg + off;
      const sx = Math.sin(ang);
      const cz = Math.cos(ang);

      let score = -Math.abs(off - wander) * 0.9;
      for (const dist of [8, 15, 22]) {
        const px = bx + sx * dist;
        const pz = bz + cz * dist;
        const h = this.sampler.heightAt(px, pz);
        if (h > -0.6) {
          score -= (h + 1.2) * (dist === 8 ? 14 : 5.5);
        } else {
          score += Math.min(2.5, -h) * 0.35;
        }
        // Gently bias inward when straying far from open center basin
        const centerDist = Math.hypot(px - this.activeLoc.spawnX, pz - this.activeLoc.spawnZ);
        if (centerDist > 68) {
          score -= (centerDist - 68) * 0.14;
        }
      }

      // Check solid obstacle avoidance along feeler corridor
      for (let oi = 0; oi < this.obstacles.length; oi++) {
        const o = this.obstacles[oi];
        const dx = o.x - bx;
        const dz = o.z - bz;
        const proj = dx * sx + dz * cz;
        if (proj > 0 && proj < 20) {
          const perp = Math.abs(dx * cz - dz * sx);
          const clear = o.radius + 3.2;
          if (perp < clear) {
            score -= (clear - perp) * 3.8;
          }
        }
      }

      if (score > bestScore) {
        bestScore = score;
        bestOffset = off;
      }
    }

    const targetSteer = THREE.MathUtils.clamp(bestOffset * 1.0, -0.68, 0.68);
    this.autoSteerSmoothed += (targetSteer - this.autoSteerSmoothed) * Math.min(1, dt * 1.75);
    return this.autoSteerSmoothed;
  }

  setGraphicsPreset(preset: GraphicsPresetId, customSettings?: GraphicsSettings): void {
    this.presetId = preset;

    if (preset === 'auto') {
      const target = customSettings?.targetFps ?? this.graphicsSettings.targetFps;
      this.activeTier = this.hardware.tier;
      this.autoController.reset(this.activeTier, target);
      const base = clonePreset(this.activeTier);
      base.targetFps = target;
      this.graphicsSettings = base;
    } else if (preset === 'custom' && customSettings) {
      this.graphicsSettings = { ...customSettings };
    } else if (preset !== 'custom') {
      this.activeTier = preset;
      const base = clonePreset(preset);
      base.targetFps = this.graphicsSettings.targetFps;
      this.graphicsSettings = base;
    }

    this.applyGraphicsToScene();
    this.emitGraphicsStatus();
  }

  updateCustomGraphics(settings: GraphicsSettings): void {
    this.presetId = 'custom';
    this.graphicsSettings = {
      ...settings,
      resolutionScale: Math.max(0.5, Math.min(1.0, settings.resolutionScale)),
    };
    this.autoController.setTargetFps(this.graphicsSettings.targetFps);
    this.applyGraphicsToScene();
    this.emitGraphicsStatus();
  }

  setTargetFps(fps: 30 | 45 | 60): void {
    this.graphicsSettings = { ...this.graphicsSettings, targetFps: fps };
    this.autoController.setTargetFps(fps);
    this.emitGraphicsStatus();
  }

  setWireframeMode(enabled: boolean): void {
    this.wireframeMode = enabled;
    this.culling.setWireframeMode(enabled, this.getWireframeTargets());
    this.applyGraphicsToScene();
    this.culling.update(this.camera);
    this.emitGraphicsStatus();
  }

  private applySharpenUniforms(): void {
    const s = this.graphicsSettings;
    this.uSharpenMix.value = s.sharpenEnabled ? 1.0 : 0.0;
    // Compensate TAAU dynamic-resolution upscaling with a gentle extra RCAS sharpen boost
    const dynamicBoost =
      s.aaMode === 'taa' && s.dynamicResolutionEnabled
        ? Math.max(0, 1 - this.dynamicResScale) * 0.22
        : 0;
    const strength = Math.max(0, Math.min(1, s.sharpenStrength + dynamicBoost));
    // Map user-friendly 0..1 strength to AMD FidelityFX RCAS lobe (2.0 = off, 0.25 = sharp)
    this.uSharpenLobe.value = 1.85 - strength * 1.55;
  }

  private applyGraphicsToScene(): void {
    const s = this.graphicsSettings;

    // 1. Pixel ratio & render resolution scale (skip redundant or zero-size swapchain resize!)
    if (this.renderer && this.container) {
      const baseDpr = Math.min(window.devicePixelRatio || 1, s.maxPixelRatio);
      const clampedResScale = Math.max(0.5, Math.min(1.0, s.resolutionScale));
      const targetDpr = Math.max(0.5, Math.min(2.0, baseDpr * clampedResScale));
      if (Math.abs(targetDpr - this.currentAppliedDpr) > 0.015) {
        const size = this.getSafeCanvasSize(targetDpr, false);
        if (size.valid) {
          this.currentAppliedDpr = targetDpr;
          this.renderer.setPixelRatio(targetDpr);
          this.renderer.setSize(size.width, size.height);
        }
      }
    }

    // 2. Shadows (directional sun map size + vegetation shadow casting)
    const sh = SHADOW_CONFIG[s.shadowQuality];
    if (this.renderer) {
      this.renderer.shadowMap.enabled = !this.wireframeMode && sh.enabled;
    }
    this.sky?.setShadowQuality(!this.wireframeMode && sh.enabled, sh.mapSize, sh.radius);
    this.vegetation?.setShadowCasting(!this.wireframeMode && sh.enabled && s.shadowCastFoliage);

    // 3. Culling & Level-of-Detail configuration
    this.culling.configure({
      lodQuality: s.lodQuality,
      frustumCulling: s.frustumCulling,
      occlusionCulling: s.occlusionCulling,
      shadowMarginEnabled: sh.enabled && s.shadowCastFoliage,
    });

    // 4. Water planar reflections & shallow caustics (disabled in Wireframe mode to avoid double draw)
    this.water?.applySettings(
      !this.wireframeMode && s.reflectionEnabled,
      s.reflectionScale,
      s.waterCausticsEnabled
    );

    // 4b. Match wildlife, weather, sky & shader micro-realism smoothly across Low → Ultra
    const realismMap: Record<QualityTier, { realism: number; cloudShadow: number }> = {
      low: { realism: 0.42, cloudShadow: 0.45 },
      medium: { realism: 0.68, cloudShadow: 0.7 },
      high: { realism: 0.88, cloudShadow: 0.88 },
      ultra: { realism: 1.0, cloudShadow: 1.0 },
    };
    const rm = realismMap[this.activeTier] ?? realismMap.high;
    if (this.atmo) {
      this.atmo.realismFactor.value = this.wireframeMode ? 0.0 : rm.realism;
      this.atmo.cloudShadowStrength.value = this.wireframeMode ? 0.0 : rm.cloudShadow;
    }
    this.sky?.setRealismFactor(this.wireframeMode ? 0.0 : rm.realism);
    this.wildlife?.setQualityTier(this.activeTier);
    this.weather?.setQualityTier(this.activeTier);

    // 5. Live post-processing uniforms
    this.uAoToggle.value = s.aoEnabled ? 1.0 : 0.0;
    this.uAoStrength.value = s.aoStrength;
    this.uGodRaysToggle.value = s.godRaysEnabled ? 1.0 : 0.0;
    this.uGodRaysMult.value = s.godRaysStrength;
    this.uBloomMult.value = s.bloomEnabled ? 1.0 : 0.0;
    if (this.bloomNode) {
      this.bloomNode.strength.value = this.activeLoc.sky.bloomStrength * (s.bloomEnabled ? s.bloomStrength : 0.0);
    }
    this.uChromaticStrength.value = s.chromaticEnabled ? s.chromaticStrength : 0.0;
    this.applySharpenUniforms();
    this.uFilmGrainToggle.value = s.filmGrainEnabled ? 1.0 : 0.0;
    // Motion-blur history is handled per-frame in tick() via updateCameraHistory()
    this.uFlareMult.value =
      s.lensFlareEnabled && !this.wireframeMode ? 0.4 + rm.realism * 0.6 : 0.0;
    this.uLensDirtStrength.value =
      s.lensDirtEnabled && !this.wireframeMode ? s.lensDirtStrength * (0.45 + rm.realism * 0.55) : 0.0;
    this.uMotionBlurStrength.value =
      s.motionBlurEnabled && !this.wireframeMode ? s.motionBlurStrength * (0.55 + rm.realism * 0.45) : 0.0;
    this.uDofStrength.value =
      s.dofEnabled && !this.wireframeMode ? s.dofStrength * (0.5 + rm.realism * 0.5) : 0.0;
    this.uBlurActive.value =
      this.uMotionBlurStrength.value > 0.001 || this.uDofStrength.value > 0.001 ? 1.0 : 0.0;

    // 6. Rebuild RenderPipeline only when AA mode topology changes
    if (this.pipelineAaMode !== s.aaMode) {
      this.rebuildPipeline(s.aaMode);
    }
  }

  private emitGraphicsStatus(): void {
    this.cb.onGraphicsStatus({
      fps: this.presetId === 'auto'
        ? this.autoController.fps
        : Math.round(Math.max(1, Math.min(240, 1000 / Math.max(1, this.fpsDisplayMs)))),
      activeTier: this.activeTier,
      effectiveSettings: { ...this.graphicsSettings },
      hardware: this.hardware,
      cullingStats: { ...this.culling.getStats() },
      renderScale: this.currentInternalRenderScale(),
    });
  }

  private currentInternalRenderScale(): number {
    const s = this.graphicsSettings;
    return s.aaMode === 'taa' && s.dynamicResolutionEnabled ? this.dynamicResScale : 1;
  }

  setTouchThrottle(v: number): void {
    this.soundscape.unlock();
    this.input.touchThrottle = v;
    this.playerInput.touchThrottle = v;
  }

  setTouchSteer(v: number): void {
    this.soundscape.unlock();
    this.input.touchSteer = v;
    this.playerInput.touchSteer = v;
  }

  private shouldBypassPipeline(): boolean {
    if (this.wireframeMode || !this.pipeline) return true;
    const s = this.graphicsSettings;
    return (
      s.aaMode === 'off' &&
      !s.aoEnabled &&
      !s.godRaysEnabled &&
      !s.bloomEnabled &&
      !s.chromaticEnabled &&
      !s.sharpenEnabled &&
      !s.filmGrainEnabled &&
      !s.lensFlareEnabled &&
      !s.lensDirtEnabled &&
      !s.motionBlurEnabled &&
      !s.dofEnabled
    );
  }

  private getSafeCanvasSize(
    dpr: number,
    allowWindowFallback: boolean
  ): { width: number; height: number; valid: boolean } {
    const rawW = this.container.clientWidth;
    const rawH = this.container.clientHeight;
    const minCss = Math.max(16, Math.ceil(16 / Math.max(0.25, dpr)));
    const valid = rawW >= minCss && rawH >= minCss;
    if (valid) {
      return { width: rawW, height: rawH, valid: true };
    }
    if (allowWindowFallback) {
      return {
        width: Math.max(minCss, window.innerWidth || 1280),
        height: Math.max(minCss, window.innerHeight || 720),
        valid: true,
      };
    }
    return { width: Math.max(minCss, rawW), height: Math.max(minCss, rawH), valid: false };
  }

  private updateDynamicResolution(rawFrameMs: number): void {
    if (!this.scenePass) return;
    const s = this.graphicsSettings;
    if (s.aaMode !== 'taa' || !s.dynamicResolutionEnabled || this.wireframeMode || this.transitioning) {
      if (this.dynamicResScale !== 1) {
        this.dynamicResScale = 1;
        this.scenePass.setResolutionScale(1);
        this.applySharpenUniforms();
      }
      this.dynamicResDownTimer = 0;
      this.dynamicResUpTimer = 0;
      return;
    }
    if (rawFrameMs > 140) return; // ignore shader-compile / GC hitches
    const dt = rawFrameMs * 0.001;
    if (this.dynamicResWarmup > 0) {
      this.dynamicResWarmup -= dt;
      this.dynamicResFrameAvg = rawFrameMs;
      return;
    }
    this.dynamicResFrameAvg += (rawFrameMs - this.dynamicResFrameAvg) * 0.07;
    const targetMs = 1000 / s.targetFps;
    const avg = this.dynamicResFrameAvg;
    // Wide hysteresis band avoids resolution oscillation around the target frame rate
    if (avg > targetMs * 1.2) {
      this.dynamicResDownTimer += dt;
      this.dynamicResUpTimer = 0;
      if (this.dynamicResDownTimer > 0.9) {
        this.dynamicResDownTimer = 0;
        const next = Math.max(0.54, Math.round((this.dynamicResScale - 0.05) * 100) / 100);
        if (next < this.dynamicResScale) {
          this.dynamicResScale = next;
          this.scenePass.setResolutionScale(next);
          this.applySharpenUniforms();
        }
      }
    } else if (avg < targetMs * 1.1) {
      this.dynamicResUpTimer += dt;
      this.dynamicResDownTimer = 0;
      if (this.dynamicResUpTimer > 2.6) {
        this.dynamicResUpTimer = 0;
        const next = Math.min(1.0, Math.round((this.dynamicResScale + 0.04) * 100) / 100);
        if (next > this.dynamicResScale) {
          this.dynamicResScale = next;
          this.scenePass.setResolutionScale(next);
          this.applySharpenUniforms();
        }
      }
    } else {
      this.dynamicResDownTimer = Math.max(0, this.dynamicResDownTimer - dt * 0.5);
      this.dynamicResUpTimer = Math.max(0, this.dynamicResUpTimer - dt * 0.5);
    }
  }

  private renderOnce(): void {
    if (!this.renderer || document.hidden) return;
    const dom = this.renderer.domElement;
    if (!dom || dom.width < 16 || dom.height < 16) return;
    if (this.container.clientWidth < 16 || this.container.clientHeight < 16) return;

    if (!this.shouldBypassPipeline() && this.pipeline) {
      this.pipeline.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  }

  private pollGamepad(dt: number, allowActions: boolean): void {
    const res = this.gamepadReader.poll();
    if (res.connectionChanged) {
      this.gamepadConnected = res.connected;
      this.cb.onGamepadChanged(res.connected, res.id);
    }
    const gp = res.snapshot;
    if (!gp) {
      this.gamepadSnapshot = null;
      return;
    }

    if (gp.pausePressed) {
      if (this.isPaused()) {
        this.resumeFromPause();
      } else {
        this.lockPaused = true;
        if (this.isPointerLocked()) {
          this.suppressNextLockPause = true;
          document.exitPointerLock();
        }
        this.syncPausedState();
      }
    }

    if (!allowActions || this.isPaused()) {
      this.gamepadSnapshot = null;
      return;
    }

    if (gp.interactPressed) this.toggleExitBoat();
    if (gp.zoomPressed) this.toggleFieldCamera();
    if (gp.photoPressed) this.capturePhoto();
    if (gp.cameraPressed) this.cycleCamera();
    if (gp.lookX !== 0 || gp.lookY !== 0) {
      this.applyLookDelta(gp.lookX * 480 * dt, gp.lookY * 480 * dt);
    }
    this.gamepadSnapshot = gp;
  }

  private tick = (now: number): void => {
    if (this.disposed) return;

    if (this.isPaused()) {
      this.lastTimestamp = now;
      this.pollGamepad(0, false);
      if (this.scene && this.camera) this.renderOnce();
      this.frameId = requestAnimationFrame(this.tick);
      return;
    }

    const rawFrameMs = Math.max(4, Math.min(250, now - this.lastTimestamp || 16.67));
    const dt = Math.min(0.05, Math.max(0.001, rawFrameMs * 0.001));
    this.lastTimestamp = now;

    this.pollGamepad(dt, true);
    if (this.lockPaused) {
      if (this.scene && this.camera) this.renderOnce();
      this.frameId = requestAnimationFrame(this.tick);
      return;
    }

    this.elapsedTime += dt;

    if (this.boat && this.sky && this.water && this.vegetation) {
      const inPlayerMode = Boolean(this.player?.active);
      const gp = this.gamepadSnapshot;
      const gpThrottle = gp
        ? THREE.MathUtils.clamp(-gp.moveY + gp.triggerForward - gp.triggerBack, -1, 1)
        : 0;
      const gpSteer = gp ? gp.moveX : 0;
      const gpJump = gp?.jumpHeld ?? false;
      const gpDive = gp?.diveHeld ?? false;
      const gpSprint = gp?.sprintHeld ?? false;
      let activeInput: BoatInput;

      if (inPlayerMode) {
        // Unmanned boat keeps drifting gently with waves & zero throttle
        this._boatInputScratch.forward = false;
        this._boatInputScratch.backward = false;
        this._boatInputScratch.left = false;
        this._boatInputScratch.right = false;
        this._boatInputScratch.brake = false;
        this._boatInputScratch.touchThrottle = 0;
        this._boatInputScratch.touchSteer = 0;
        activeInput = this._boatInputScratch;
      } else {
        const manualActive =
          this.input.forward ||
          this.input.backward ||
          this.input.left ||
          this.input.right ||
          this.input.brake ||
          Math.abs(this.input.touchThrottle) > 0.05 ||
          Math.abs(this.input.touchSteer) > 0.05 ||
          Math.abs(gpThrottle) > 0.05 ||
          Math.abs(gpSteer) > 0.05 ||
          gpJump;
        if (this.autopilot && manualActive) {
          this.setAutopilot(false);
        }
        if (this.autopilot) {
          this._boatInputScratch.forward = false;
          this._boatInputScratch.backward = false;
          this._boatInputScratch.left = false;
          this._boatInputScratch.right = false;
          this._boatInputScratch.brake = false;
          this._boatInputScratch.touchThrottle = 0.36;
          this._boatInputScratch.touchSteer = this.computeAutopilotSteer(dt);
        } else {
          this._boatInputScratch.forward = this.input.forward;
          this._boatInputScratch.backward = this.input.backward;
          this._boatInputScratch.left = this.input.left;
          this._boatInputScratch.right = this.input.right;
          this._boatInputScratch.brake = this.input.brake || gpJump;
          this._boatInputScratch.touchThrottle = THREE.MathUtils.clamp(
            this.input.touchThrottle + gpThrottle,
            -1,
            1
          );
          this._boatInputScratch.touchSteer = THREE.MathUtils.clamp(
            this.input.touchSteer + gpSteer,
            -1,
            1
          );
        }
        activeInput = this._boatInputScratch;
      }

      // Merge keyboard/touch/gamepad into the player input scratch
      this._playerInputScratch.forward = this.playerInput.forward;
      this._playerInputScratch.backward = this.playerInput.backward;
      this._playerInputScratch.left = this.playerInput.left;
      this._playerInputScratch.right = this.playerInput.right;
      this._playerInputScratch.jump = this.playerInput.jump || gpJump;
      this._playerInputScratch.dive = this.playerInput.dive || gpDive;
      this._playerInputScratch.sprint = this.playerInput.sprint || gpSprint;
      this._playerInputScratch.touchThrottle = THREE.MathUtils.clamp(
        this.playerInput.touchThrottle + gpThrottle,
        -1,
        1
      );
      this._playerInputScratch.touchSteer = THREE.MathUtils.clamp(
        this.playerInput.touchSteer + gpSteer,
        -1,
        1
      );

      const viewerX = inPlayerMode && this.player ? this.player.eyePosition.x : this.boat.position.x;
      const viewerZ = inPlayerMode && this.player ? this.player.eyePosition.z : this.boat.position.z;
      const viewerHeading = inPlayerMode && this.player ? this.player.yaw : this.boat.heading;

      this.boat.update(
        dt,
        this.elapsedTime,
        this.activeLoc,
        this.sampler,
        this.obstacles,
        activeInput,
        this.camera,
        !inPlayerMode,
        this.wildlife
          ? (bx, bz, br, vx, vz) => {
              const wf = this.wildlife!.resolveWaterfowlCollision(bx, bz, br, viewerX, viewerZ, viewerHeading, vx, vz);
              return { x: wf.x, z: wf.z, hit: wf.hit };
            }
          : undefined,
        (intensity) => this.soundscape.playHullBump(intensity)
      );

      if (inPlayerMode && this.player) {
        this.player.update(
          dt,
          this.elapsedTime,
          this.activeLoc,
          this.sampler,
          this.obstacles,
          this.boat.position,
          this.boat.heading,
          this._playerInputScratch,
          this.camera,
          {
            onFootstep: (step) => {
              if (step.mode === 'climbing') {
                this.soundscape.playClimbGrip(step.intensity);
              } else {
                this.soundscape.playFootstep(step.surface, step.intensity, step.sprinting, step.side);
              }
            },
            onJump: (_surface, wading) => this.soundscape.playJump(wading),
            onLand: (surface, intensity) => this.soundscape.playLanding(surface, intensity),
            onSplash: (sx, sy, sz, intensity) => {
              this.soundscape.playSplash(Math.min(1.4, intensity));
              this.wildlife?.spawnSplash(sx, sy, sz, intensity);
            },
            onSwimStroke: (underwater, intensity) => this.soundscape.playSwimStroke(underwater, intensity),
            onSubmergeChange: (sub) => {
              if (sub) this.soundscape.playSplash(0.58);
              this.emitPlayerState();
            },
            onBoatNudge: (dx, dz, rollImpulse) => this.boat?.nudge(dx, dz, rollImpulse),
            onWaterfowlCollide: this.wildlife
              ? (px, pz, pr, vx, vz) => {
                  const wf = this.wildlife!.resolveWaterfowlCollision(px, pz, pr, px, pz, this.player!.yaw, vx, vz);
                  return { x: wf.x, z: wf.z, hit: wf.hit };
                }
              : undefined,
          }
        );

        this.soundscape.setMovementState({
          active: this.player.active,
          speed: this.player.speed,
          maxSpeed: 5.9,
          mode: this.player.mode,
          sprinting: this._playerInputScratch.sprint,
          stamina: this.player.stamina,
        });

        if (this.player.mode === 'swimming' || this.player.mode === 'wading') {
          this.water.stampSwimmer(this.player.position.x, this.player.position.z, this.player.speed, dt);
        }
      } else {
        this.soundscape.setMovementState({
          active: false,
          speed: 0,
          maxSpeed: 5.9,
          mode: 'boat',
          sprinting: false,
          stamina: 1,
        });
      }

      this._onFootSmoothed += ((inPlayerMode ? 1.0 : 0.0) - this._onFootSmoothed) * Math.min(1, dt * 4.0);
      this.uOnFoot.value = this._onFootSmoothed;
      const subFactor = inPlayerMode && this.player ? this.player.submergedFactor : 0;
      const swimWet = inPlayerMode && this.player ? this.player.lensWetness : 0;
      // Rain beads lightly across the lens front element while the weather mood is active.
      const rainBead = this.weather ? this.weather.rainFactor * 0.2 * (1 - subFactor) : 0;
      const wetFactor = Math.max(swimWet, rainBead);
      const underDepth = inPlayerMode && this.player ? this.player.underwaterDepth : 0;
      this.uSubmerged.value = subFactor;
      this.uUnderwaterDepth.value = underDepth;
      this.uLensWetness.value = wetFactor;
      this.water.setUnderwaterMode(subFactor);
      this.soundscape.setPlayerAcousticState(subFactor, !inPlayerMode);

      this.uFilmTime.value = this.elapsedTime % 60;
      this.uCamNear.value = this.camera.near;
      this.uCamFar.value = this.camera.far;
      this.uInvAspect.value = 1 / Math.max(0.1, this.camera.aspect);
      this.sky.mesh.position.copy(this.camera.position);

      const focusX = inPlayerMode && this.player ? this.player.position.x : this.boat.position.x;
      const focusZ = inPlayerMode && this.player ? this.player.position.z : this.boat.position.z;
      this.sky.updateShadowFocus(focusX, focusZ);

      // Field camera zoom overrides the lens FOV while framing wildlife
      if (this.fieldCameraZoomed) {
        this.camera.fov = THREE.MathUtils.damp(this.camera.fov, 24, 9, dt);
        this.camera.updateProjectionMatrix();
      }
      this.updateCamp(dt);
      this.updateObjectives(dt);
      this.updateTrailNotes(dt);
      this.updatePhotoState(dt);

      // Update dynamic weather transitions (Fog / Rain overcast, fog density, calm cinema grade, rain streaks & splashes)
      if (this.weather && !this.wireframeMode) {
        this.weather.update(dt, this.elapsedTime, this.camera, focusX, focusZ);
        const rf = this.weather.rainFactor;
        const ff = this.weather.fogFactor;
        this.sky.setWeatherMood(rf, ff, this.scene);
        this.water.setWeatherFactors(rf, ff);

        // Smoothly hide rain particle streaks when underwater so it never rains below the surface!
        this.weather.group.visible = subFactor < 0.7;

        if (this.atmo) {
          if (subFactor > 0.02) {
            this._savedFogColor.copy(
              this.scene.background instanceof THREE.Color ? this.scene.background : this.atmo.fogColor.value
            );
            this._underFogColor.set(this.activeLoc.water.deepColor).lerp(
              new THREE.Color(this.activeLoc.water.shallowColor),
              0.38
            );
            this._savedFogColor.lerp(this._underFogColor, subFactor);
            this.atmo.fogColor.value.copy(this._savedFogColor);
            if (this.scene.background instanceof THREE.Color) {
              this.scene.background.copy(this._savedFogColor);
            }
            if (this.scene.fog && 'color' in this.scene.fog && this.scene.fog.color instanceof THREE.Color) {
              this.scene.fog.color.copy(this._savedFogColor);
            }
            this.atmo.fogDensity.value = THREE.MathUtils.lerp(
              this.baseAtmoFogDensity * (1 + ff * 1.45 + rf * 0.58),
              0.088,
              subFactor
            );
            this.atmo.heightDensity.value = THREE.MathUtils.lerp(
              this.baseAtmoHeightDensity * (1 + ff * 1.9 + rf * 0.35),
              0.04,
              subFactor
            );
          } else {
            this.atmo.fogDensity.value = this.baseAtmoFogDensity * (1 + ff * 1.45 + rf * 0.58);
            this.atmo.heightDensity.value = this.baseAtmoHeightDensity * (1 + ff * 1.9 + rf * 0.35);
            this.atmo.fogColor.value.copy(
              this.scene.background instanceof THREE.Color ? this.scene.background : this.atmo.fogColor.value
            );
          }
          const cp = this.sky.getCloudParams();
          this.atmo.cloudCoverage.value = cp.coverage;
          this.atmo.cloudOvercast.value = cp.overcast;
        }
        // Softly relax saturation & contrast during rain/fog for a tranquil overcast film look
        this.uSaturation.value = Math.max(0.75, this.activeLoc.sky.saturation - rf * 0.14 - ff * 0.08);
        this.uContrast.value = Math.max(0.92, this.activeLoc.sky.contrast - rf * 0.06 - ff * 0.035);
        this.uSunRayStrength.value = this.baseRayStrength * Math.max(0.14, 1 - rf * 0.72 + ff * 0.22);
        this.soundscape.setWeatherFactors(rf, ff);
      }

      // Project sun direction to WebGPU-standard screenUV (y=0 top, y=1 bottom) for volumetric god rays
      this.camera.getWorldDirection(this._camFwdVec);
      const sunDotFwd = this._camFwdVec.dot(this.sky.sunDirection);
      const elevFade = THREE.MathUtils.clamp((this.sky.sunDirection.y + 0.02) * 5.0, 0, 1);
      const fwdFade = THREE.MathUtils.smoothstep(sunDotFwd, 0.08, 0.45);

      if (sunDotFwd > 0.02 && subFactor < 0.85) {
        this._sunWorldVec.copy(this.camera.position).addScaledVector(this.sky.sunDirection, 420);
        this._sunProjVec.copy(this._sunWorldVec).project(this.camera);
        // Match ScreenNode UV convention: WebGPU y=0 top, y=1 bottom
        const sx = this._sunProjVec.x * 0.5 + 0.5;
        const sy = 0.5 - this._sunProjVec.y * 0.5;
        this.uSunScreenPos.value.set(sx, sy);

        const edgeDist = Math.max(Math.abs(sx - 0.5) - 0.5, Math.abs(sy - 0.5) - 0.5, 0);
        const edgeFade = THREE.MathUtils.clamp(1.0 - edgeDist * 1.4, 0, 1);
        this.uSunRayVisible.value = fwdFade * elevFade * edgeFade * (1 - subFactor);
      } else {
        this.uSunRayVisible.value = 0.0;
      }

      this.water.update(
        dt,
        this.elapsedTime,
        this.boat.position.x,
        this.boat.position.z,
        this.boat.heading,
        this.boat.speed,
        this.boat.throttle,
        this.sky.sunDirection,
        this.sky.sunLight.color
      );
      this.vegetation.update(this.elapsedTime, this.sky.sunDirection);
      if (this.wildlife && !this.wireframeMode) {
        this.wildlife.update(
          dt,
          this.elapsedTime,
          focusX,
          focusZ,
          viewerHeading,
          this.sky.sunDirection.y,
          focusX,
          focusZ,
          inPlayerMode
        );
      }
      const bedHeight = this.sampler.heightAt(focusX, focusZ);
      const nearShore = THREE.MathUtils.clamp((bedHeight + 2.6) / 2.6, 0, 1);
      this.updateShorePrompt(dt);
      this.soundscape.update(dt, this.elapsedTime, this.boat.speed, inPlayerMode ? 0 : this.boat.throttle, nearShore);

      this.speedEmitTimer += dt;
      if (this.speedEmitTimer > 0.12) {
        this.speedEmitTimer = 0;
        const knots = Math.abs(this.boat.speed) * 1.94384;
        this.cb.onSpeedChanged(knots);
      }

      if (inPlayerMode) {
        this.playerEmitTimer += dt;
        if (this.playerEmitTimer > 0.12) {
          this.playerEmitTimer = 0;
          this.emitPlayerState();
        }
      }
    }

    this.fpsDisplayMs += (rawFrameMs - this.fpsDisplayMs) * Math.min(0.16, dt * 2.2);

    this.updateExploration(dt);
    this.updateCameraFx(dt);
    this.culling.update(this.camera);
    this.renderOnce();
    this.flushPendingPhoto();

    this.updateDynamicResolution(rawFrameMs);

    // Smart FPS-driven Auto quality adjuster (skips tab hidden & transition frames)
    if (this.presetId === 'auto' && !this.transitioning && !document.hidden) {
      const res = this.autoController.tick(rawFrameMs);
      if (res.changed && res.settings) {
        this.activeTier = res.tier;
        this.graphicsSettings = res.settings;
        this.applyGraphicsToScene();
        this.emitGraphicsStatus();
      }
    }

    this.statusEmitTimer += dt;
    const emitInterval = this.wireframeMode ? 0.16 : 0.75;
    if (this.statusEmitTimer >= emitInterval) {
      this.statusEmitTimer = 0;
      this.emitGraphicsStatus();
    }

    this.frameId = requestAnimationFrame(this.tick);
  };

  private handleResize = (): void => {
    if (this.disposed || !this.renderer) return;
    const size = this.getSafeCanvasSize(this.currentAppliedDpr, false);
    if (!size.valid) return;
    this.camera.aspect = size.width / size.height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(size.width, size.height);
  };

  private handleKeyDown = (e: KeyboardEvent): void => {
    if (this.isPaused() || this.isUiTarget(e.target)) return;
    this.soundscape.unlock();
    if (e.code === 'Escape') {
      // While pointer-locked the browser exits pointer lock itself (handled in pointerlockchange).
      if (!this.isPointerLocked()) {
        e.preventDefault();
        this.lockPaused = !this.lockPaused;
        this.syncPausedState();
      }
      return;
    }
    const digitMatch = /^Digit([1-9])$/.exec(e.code);
    if (digitMatch) {
      const idx = Number(digitMatch[1]) - 1;
      if (idx >= 0 && idx < LOCATIONS.length) {
        this.switchLocation(LOCATIONS[idx].id);
      }
      return;
    }
    switch (e.code) {
      case 'KeyW':
      case 'ArrowUp':
        this.input.forward = true;
        this.playerInput.forward = true;
        break;
      case 'KeyS':
      case 'ArrowDown':
        this.input.backward = true;
        this.playerInput.backward = true;
        break;
      case 'KeyA':
      case 'ArrowLeft':
        this.input.left = true;
        this.playerInput.left = true;
        break;
      case 'KeyD':
      case 'ArrowRight':
        this.input.right = true;
        this.playerInput.right = true;
        break;
      case 'Space':
        e.preventDefault();
        this.input.brake = true;
        this.playerInput.jump = true;
        break;
      case 'ShiftLeft':
      case 'ShiftRight':
        this.playerInput.sprint = true;
        break;
      case 'ControlLeft':
      case 'ControlRight':
      case 'KeyQ':
        this.playerInput.dive = true;
        break;
      case 'KeyE':
        this.toggleExitBoat();
        break;
      case 'KeyC':
        this.cycleCamera();
        break;
      case 'KeyM':
        this.toggleMute();
        break;
      case 'KeyP':
        this.toggleAutopilot();
        break;
      case 'KeyH':
        this.cb.onHudToggle();
        break;
      case 'KeyL':
        e.preventDefault();
        this.togglePointerLock();
        break;
      case 'KeyZ':
        e.preventDefault();
        this.toggleFieldCamera();
        break;
      case 'KeyF':
        this.capturePhoto();
        break;
      case 'KeyV':
        this.cb.onToggleAlbum();
        break;
      case 'KeyN':
        this.cb.onToggleJournal();
        break;
      case 'KeyB':
        this.tryBuildCamp();
        break;
    }
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    switch (e.code) {
      case 'KeyW':
      case 'ArrowUp':
        this.input.forward = false;
        this.playerInput.forward = false;
        break;
      case 'KeyS':
      case 'ArrowDown':
        this.input.backward = false;
        this.playerInput.backward = false;
        break;
      case 'KeyA':
      case 'ArrowLeft':
        this.input.left = false;
        this.playerInput.left = false;
        break;
      case 'KeyD':
      case 'ArrowRight':
        this.input.right = false;
        this.playerInput.right = false;
        break;
      case 'Space':
        this.input.brake = false;
        this.playerInput.jump = false;
        break;
      case 'ShiftLeft':
      case 'ShiftRight':
        this.playerInput.sprint = false;
        break;
      case 'ControlLeft':
      case 'ControlRight':
      case 'KeyQ':
        this.playerInput.dive = false;
        break;
    }
  };

  private isPointerLocked(): boolean {
    return Boolean(this.renderer?.domElement && document.pointerLockElement === this.renderer.domElement);
  }

  requestPointerLock(): void {
    const dom = this.renderer?.domElement;
    if (!dom || typeof dom.requestPointerLock !== 'function' || this.isPointerLocked()) return;
    this.soundscape.unlock();
    try {
      const res = dom.requestPointerLock() as unknown as Promise<void> | void;
      if (res && typeof (res as Promise<void>).catch === 'function') {
        (res as Promise<void>).catch(() => {
          // Browser denied pointer lock — drag-to-look fallback stays available
        });
      }
    } catch {
      // Ignore and fall back to drag look
    }
  }

  private togglePointerLock(): void {
    if (this.isPointerLocked()) {
      // L is an intentional cursor release (not ESC pause): keep the world running with drag look.
      this.suppressNextLockPause = true;
      document.exitPointerLock();
    } else {
      this.soundscape.unlock();
      this.lockPaused = false;
      this.syncPausedState();
      this.requestPointerLock();
    }
  }

  private handlePointerLockChange = (): void => {
    const locked = this.isPointerLocked();
    this.dragging = false;
    if (locked) {
      this.hadPointerLock = true;
      this.suppressNextLockPause = false;
      if (this.lockPaused) {
        this.lockPaused = false;
        this.syncPausedState();
      }
    } else if (this.suppressNextLockPause) {
      this.suppressNextLockPause = false;
    } else if (this.hadPointerLock && !this.transitioning && !this.externalPaused) {
      // ESC (or losing capture) pauses the simulation and shows the resume overlay.
      this.lockPaused = true;
      this.syncPausedState();
    }
    this.cb.onPointerLockChanged(locked);
  };

  private applyLookDelta(dx: number, dy: number): void {
    if (dx === 0 && dy === 0) return;
    if (this.player?.active) {
      this.player.addLook(dx, dy);
    } else if (this.boat) {
      this.boat.addCameraOrbit(dx, dy);
    }
  }

  private handlePointerDown = (e: PointerEvent): void => {
    this.soundscape.unlock();
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body) active.blur();
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    // Mouse click on the 3D view captures the cursor; touch devices keep drag-to-look
    if (e.pointerType === 'mouse' && !this.isPointerLocked()) {
      this.requestPointerLock();
    }
    this.dragging = true;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
  };

  private handlePointerMove = (e: PointerEvent): void => {
    if (this.isPointerLocked()) {
      // Clamp occasional huge pointer-lock jumps from the OS/browser
      const dx = THREE.MathUtils.clamp(e.movementX || 0, -180, 180);
      const dy = THREE.MathUtils.clamp(e.movementY || 0, -180, 180);
      this.applyLookDelta(dx, dy);
      return;
    }
    if (!this.dragging) return;
    const dx = e.clientX - this.lastPointerX;
    const dy = e.clientY - this.lastPointerY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    this.applyLookDelta(dx, dy);
  };

  private handlePointerUp = (): void => {
    this.dragging = false;
  };

  private handleWheel = (e: WheelEvent): void => {
    if (!this.player?.active) {
      this.boat?.addCameraZoom(e.deltaY);
    }
  };

  private bindEvents(): void {
    const dom = this.renderer.domElement;
    window.addEventListener('resize', this.handleResize);
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.handleResize());
      this.resizeObserver.observe(this.container);
    }
    window.addEventListener('keydown', this.handleKeyDown);
    window.addEventListener('keyup', this.handleKeyUp);
    dom.addEventListener('pointerdown', this.handlePointerDown);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    dom.addEventListener('wheel', this.handleWheel, { passive: true });
    document.addEventListener('pointerlockchange', this.handlePointerLockChange);
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);

    this.resizeObserver?.disconnect();
    this.resizeObserver = null;
    window.removeEventListener('resize', this.handleResize);
    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    document.removeEventListener('pointerlockchange', this.handlePointerLockChange);
    if (document.pointerLockElement && document.pointerLockElement === this.renderer?.domElement) {
      document.exitPointerLock();
    }

    if (this.renderer?.domElement) {
      this.renderer.domElement.removeEventListener('pointerdown', this.handlePointerDown);
      this.renderer.domElement.removeEventListener('wheel', this.handleWheel);
      if (this.renderer.domElement.parentElement === this.container) {
        this.container.removeChild(this.renderer.domElement);
      }
    }

    this.culling.dispose();
    this.disposeLocationScene();
    this.player?.dispose();
    this.boat?.dispose();
    this.textures?.dispose();
    this.soundscape.dispose();
    this.taaNode?.dispose();
    this.scenePass?.dispose();
    this.pipeline?.dispose();
    this.renderer?.dispose();
  }
}
