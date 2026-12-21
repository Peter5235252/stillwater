import { useEffect, useRef, useState } from 'react';
import { PlayerHudState, StillwaterEngine } from './main.ts';
import { LOCATIONS, LocationId } from './locations';
import { CameraMode } from './boat';
import { BoatUI } from './ui';
import {
  GraphicsPresetId,
  GraphicsSettings,
  HardwareEstimate,
  QualityTier,
  clonePreset,
  loadGraphicsState,
  saveGraphicsState,
} from './graphics';
import { CullingStats } from './culling';
import { WeatherMode } from './weather';
import { ExplorationHudState } from './exploration';

const EMPTY_CULL_STATS: CullingStats = {
  total: 0,
  visible: 0,
  lod0: 0,
  lod1: 0,
  lod2: 0,
  frustumCulled: 0,
  occlusionCulled: 0,
  distanceCulled: 0,
};

export default function App() {
  const mountRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<StillwaterEngine | null>(null);

  const initialRef = useRef(loadGraphicsState());

  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeLocation, setActiveLocation] = useState<LocationId>(LOCATIONS[0].id);
  const [speedKnots, setSpeedKnots] = useState(0);
  const [cameraMode, setCameraMode] = useState<CameraMode>('chase');
  const [muted, setMuted] = useState(false);
  const [rendererBackend, setRendererBackend] = useState<'WebGPU' | 'WebGL2'>('WebGPU');
  const [sunShift, setSunShift] = useState(0);
  const [weatherMode, setWeatherMode] = useState<WeatherMode>('clear');
  const [autopilot, setAutopilot] = useState(false);
  const [playerState, setPlayerState] = useState<PlayerHudState>({
    mode: 'boat',
    speedMs: 0,
    depthM: 0,
    canBoard: false,
    distToBoatM: 0,
    submerged: false,
    breath: 1,
    stamina: 1,
    shoreNearby: false,
  });

  const [graphicsPreset, setGraphicsPreset] = useState<GraphicsPresetId>(initialRef.current.preset);
  const [activeTier, setActiveTier] = useState<QualityTier>('high');
  const [currentFps, setCurrentFps] = useState<number>(60);
  const [hardware, setHardware] = useState<HardwareEstimate>({
    tier: 'high',
    gpuLabel: 'Detecting…',
    isLowEnd: false,
    isSoftware: false,
  });
  const [effectiveSettings, setEffectiveSettings] = useState<GraphicsSettings>(
    initialRef.current.preset === 'custom'
      ? initialRef.current.customSettings
      : clonePreset('high')
  );
  const [wireframeMode, setWireframeMode] = useState(false);
  const [cullingStats, setCullingStats] = useState<CullingStats>(EMPTY_CULL_STATS);

  const [hudVisible, setHudVisible] = useState(true);
  const [fading, setFading] = useState(false);
  const [pointerLocked, setPointerLocked] = useState(false);
  const [exploration, setExploration] = useState<ExplorationHudState>({
    discovered: 0,
    total: 0,
    nearestName: '',
    nearestDist: 0,
    nearestKind: '',
    nearestBearing: 0,
  });
  const [discoveryToast, setDiscoveryToast] = useState<{ name: string; subtitle: string; key: number } | null>(null);

  useEffect(() => {
    if (!discoveryToast) return;
    const timer = window.setTimeout(() => setDiscoveryToast(null), 4300);
    return () => window.clearTimeout(timer);
  }, [discoveryToast]);

  // Persist user preset and custom overrides locally
  useEffect(() => {
    saveGraphicsState({
      preset: graphicsPreset,
      customSettings: effectiveSettings,
      targetFps: effectiveSettings.targetFps,
    });
  }, [graphicsPreset, effectiveSettings]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const initial = initialRef.current;
    const engine = new StillwaterEngine(
      container,
      {
        onReady: (backend, hw, status) => {
          setRendererBackend(backend);
          setHardware(hw);
          setActiveTier(status.activeTier);
          setCurrentFps(status.fps);
          setEffectiveSettings(status.effectiveSettings);
          setCullingStats(status.cullingStats);
          setReady(true);
        },
        onLocationChanged: (id) => setActiveLocation(id),
        onCameraModeChanged: (mode) => setCameraMode(mode),
        onSpeedChanged: (knots) => setSpeedKnots(knots),
        onGraphicsStatus: (status) => {
          setCurrentFps(status.fps);
          setActiveTier(status.activeTier);
          setEffectiveSettings(status.effectiveSettings);
          setCullingStats(status.cullingStats);
        },
        onTransitionChange: (isFading) => setFading(isFading),
        onMuteChanged: (isMuted) => setMuted(isMuted),
        onHudToggle: () => setHudVisible((prev) => !prev),
        onAutopilotChanged: (enabled) => setAutopilot(enabled),
        onWeatherChanged: (mode) => setWeatherMode(mode),
        onPlayerStateChanged: (state) => setPlayerState(state),
        onExploreUpdate: (state) => setExploration(state),
        onDiscovery: (name, subtitle) => setDiscoveryToast({ name, subtitle, key: Date.now() }),
        onPointerLockChanged: (locked) => setPointerLocked(locked),
        onError: (msg) => setError(msg),
      },
      initial.preset,
      initial.customSettings
    );

    engineRef.current = engine;
    void engine.init();

    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const handleSelectPreset = (preset: GraphicsPresetId) => {
    setGraphicsPreset(preset);
    if (preset === 'auto') {
      engineRef.current?.setGraphicsPreset('auto', effectiveSettings);
    } else if (preset !== 'custom') {
      setActiveTier(preset);
      const next = clonePreset(preset);
      next.targetFps = effectiveSettings.targetFps;
      setEffectiveSettings(next);
      engineRef.current?.setGraphicsPreset(preset, next);
    }
  };

  const handleChangeSettings = (patch: Partial<GraphicsSettings>) => {
    const next: GraphicsSettings = { ...effectiveSettings, ...patch };
    setGraphicsPreset('custom');
    setEffectiveSettings(next);
    engineRef.current?.updateCustomGraphics(next);
  };

  const handleChangeTargetFps = (fps: 30 | 45 | 60) => {
    setEffectiveSettings((prev) => ({ ...prev, targetFps: fps }));
    engineRef.current?.setTargetFps(fps);
  };

  const handleToggleWireframe = (enabled: boolean) => {
    setWireframeMode(enabled);
    engineRef.current?.setWireframeMode(enabled);
  };

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#0d1214]">
      {/* Isolated full-bleed 3D canvas host */}
      <div ref={mountRef} className="w-full h-full" />

      {/* Quiet smooth transition veil for seamless location switches */}
      <div
        className={`pointer-events-none fixed inset-0 z-10 bg-[#0c1113] transition-opacity duration-300 ${
          !ready || fading ? 'opacity-100' : 'opacity-0'
        }`}
      />

      {/* Quiet loading state while the WebGPU scene compiles */}
      {!ready && !error && (
        <div className="pointer-events-none fixed inset-0 z-20 flex flex-col items-center justify-center gap-3">
          <div className="text-[15px] font-medium tracking-[0.32em] text-[#f2f0ec]/80 uppercase">
            Stillwater
          </div>
          <div className="text-[10.5px] tracking-[0.16em] text-[#e8e5de]/45 uppercase">
            Preparing the water
          </div>
        </div>
      )}

      {/* Error fallback (only shown if GPU initialization fails) */}
      {error && (
        <div className="fixed inset-0 z-30 flex items-center justify-center bg-[#0d1214] px-6 text-center">
          <div className="max-w-md">
            <p className="text-sm text-[#e8e5de]/85">{error}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 border border-[#f2f0ec]/25 px-4 py-1.5 text-[11px] tracking-[0.08em] text-[#f2f0ec]/85 hover:text-[#ffffff] hover:border-[#f2f0ec]/55 cursor-pointer transition-colors"
            >
              Reload
            </button>
          </div>
        </div>
      )}

      {/* Strictly minimalist overlay */}
      {ready && !error && (
        <BoatUI
          activeLocation={activeLocation}
          onSelectLocation={(id) => engineRef.current?.switchLocation(id)}
          speedKnots={speedKnots}
          cameraMode={cameraMode}
          onCycleCamera={() => engineRef.current?.cycleCamera()}
          muted={muted}
          onToggleMute={() => engineRef.current?.toggleMute()}
          rendererBackend={rendererBackend}
          sunShift={sunShift}
          onChangeSunShift={(v) => {
            setSunShift(v);
            engineRef.current?.setSunShift(v);
          }}
          weatherMode={weatherMode}
          onChangeWeather={(mode) => engineRef.current?.setWeatherMode(mode)}
          autopilot={autopilot}
          onToggleAutopilot={() => engineRef.current?.toggleAutopilot()}
          playerState={playerState}
          onToggleExitBoat={() => engineRef.current?.toggleExitBoat()}
          graphicsPreset={graphicsPreset}
          activeTier={activeTier}
          currentFps={currentFps}
          hardware={hardware}
          effectiveSettings={effectiveSettings}
          onSelectPreset={handleSelectPreset}
          onChangeSettings={handleChangeSettings}
          onChangeTargetFps={handleChangeTargetFps}
          wireframeMode={wireframeMode}
          onToggleWireframe={handleToggleWireframe}
          cullingStats={cullingStats}
          hudVisible={hudVisible}
          onTouchThrottle={(v) => engineRef.current?.setTouchThrottle(v)}
          onTouchSteer={(v) => engineRef.current?.setTouchSteer(v)}
          exploration={exploration}
          discoveryToast={discoveryToast}
          pointerLocked={pointerLocked}
        />
      )}
    </div>
  );
}
