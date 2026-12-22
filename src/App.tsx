import { useEffect, useRef, useState } from 'react';
import { GameMode, PhotoHudState, PlayerHudState, StillwaterEngine } from './main.ts';
import { ObjectivesHudState } from './objectives';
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
import {
  AlbumPhoto,
  addAlbumPhoto,
  clearAlbumPhotos,
  loadAlbumPhotos,
  removeAlbumPhoto,
} from './album';
import { CollectedTrailNote, TrailNotesHudState } from './notes';
import {
  LiveWeatherState,
  fetchLiveWeather,
} from './liveWeather';

const LIVE_WEATHER_KEY = 'stillwater_live_weather_v1';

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
  const rendererBackend = 'WebGPU' as const;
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
  const [renderScale, setRenderScale] = useState<number>(1);
  const [hardware, setHardware] = useState<HardwareEstimate>({
    tier: 'high',
    gpuLabel: 'Detecting WebGPU…',
    isLowEnd: false,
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
  const [paused, setPaused] = useState(false);
  const [uiModalOpen, setUiModalOpen] = useState(false);
  const [gamepad, setGamepad] = useState<{ connected: boolean; id: string }>({ connected: false, id: '' });
  const [exploration, setExploration] = useState<ExplorationHudState>({
    discovered: 0,
    total: 0,
    nearestName: '',
    nearestDist: 0,
    nearestKind: '',
    nearestBearing: 0,
  });
  const [gameMode, setGameMode] = useState<GameMode | null>(null);
  const [toast, setToast] = useState<{ heading: string; name: string; subtitle: string; key: number } | null>(null);
  const [objectives, setObjectives] = useState<ObjectivesHudState>({
    objectives: [],
    trackedId: '',
    trackedName: '',
    trackedProgressText: '',
    trackedDist: 0,
    trackedBearing: 0,
    completedCount: 0,
    totalCount: 0,
  });
  const [photoState, setPhotoState] = useState<PhotoHudState>({
    zoomed: false,
    framedName: '',
    framedNote: '',
    framedSpeciesId: '',
  });
  const [photoFlashKey, setPhotoFlashKey] = useState(0);
  const [albumPhotos, setAlbumPhotos] = useState<AlbumPhoto[]>(() => loadAlbumPhotos());
  const [albumOpen, setAlbumOpen] = useState(false);
  const [journalOpen, setJournalOpen] = useState(false);
  const [notesState, setNotesState] = useState<TrailNotesHudState>({
    collected: 0,
    total: 0,
    notes: [],
    collectedAll: 0,
    totalAll: 0,
  });
  const [readingNote, setReadingNote] = useState<CollectedTrailNote | null>(null);
  const [liveWeatherEnabled, setLiveWeatherEnabled] = useState<boolean>(() => {
    try {
      const raw = window.localStorage.getItem(LIVE_WEATHER_KEY);
      return raw === null ? true : raw === '1';
    } catch {
      return true;
    }
  });
  const [liveWeather, setLiveWeather] = useState<LiveWeatherState>({
    status: 'idle',
    data: null,
    error: '',
  });
  const [liveWeatherRefresh, setLiveWeatherRefresh] = useState(0);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 4300);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const beginMode = (mode: GameMode) => {
    engineRef.current?.setGameMode(mode);
    setGameMode(mode);
  };

  useEffect(() => {
    if (gameMode !== null || !ready || error) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Digit1' || e.code === 'Numpad1') {
        e.preventDefault();
        engineRef.current?.setGameMode('exploration');
        setGameMode('exploration');
      } else if (e.code === 'Digit2' || e.code === 'Numpad2') {
        e.preventDefault();
        engineRef.current?.setGameMode('objective');
        setGameMode('objective');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [gameMode, ready, error]);

  // Gamepad mode selection on the start overlay (A = Exploration, B = Objective)
  useEffect(() => {
    if (gameMode !== null || !ready || error) return;
    let raf = 0;
    let prevDown: boolean[] = [];
    const poll = () => {
      const pads = typeof navigator.getGamepads === 'function' ? navigator.getGamepads() : [];
      let pad: Gamepad | null = null;
      for (const candidate of pads) {
        if (candidate && candidate.connected) {
          pad = candidate;
          break;
        }
      }
      if (pad) {
        const down = pad.buttons.map((b) => Boolean(b && (b.pressed || (typeof b.value === 'number' && b.value > 0.5))));
        if (down[0] && !prevDown[0]) {
          engineRef.current?.setGameMode('exploration');
          setGameMode('exploration');
        } else if (down[1] && !prevDown[1]) {
          engineRef.current?.setGameMode('objective');
          setGameMode('objective');
        }
        prevDown = down;
      } else {
        prevDown = [];
      }
      raf = requestAnimationFrame(poll);
    };
    raf = requestAnimationFrame(poll);
    return () => cancelAnimationFrame(raf);
  }, [gameMode, ready, error]);

  // Persist user preset and custom overrides locally
  useEffect(() => {
    saveGraphicsState({
      preset: graphicsPreset,
      customSettings: effectiveSettings,
      targetFps: effectiveSettings.targetFps,
    });
  }, [graphicsPreset, effectiveSettings]);

  // Pause simulation while the start overlay or any UI modal (settings, journal, album) is open
  useEffect(() => {
    engineRef.current?.setExternalPaused(gameMode === null || uiModalOpen);
  }, [gameMode, uiModalOpen, ready]);

  // Persist real-time weather toggle
  useEffect(() => {
    try {
      window.localStorage.setItem(LIVE_WEATHER_KEY, liveWeatherEnabled ? '1' : '0');
    } catch {
      // Ignore storage errors
    }
  }, [liveWeatherEnabled]);

  // Fetch live Open-Meteo weather for the active location (refresh every 10 minutes)
  useEffect(() => {
    if (!liveWeatherEnabled) {
      setLiveWeather({ status: 'idle', data: null, error: '' });
      return;
    }
    if (!ready || error) return;

    const controller = new AbortController();
    let timedOut = false;
    setLiveWeather({ status: 'loading', data: null, error: '' });
    const timeout = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 12000);

    fetchLiveWeather(activeLocation, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        setLiveWeather({ status: 'ready', data, error: '' });
        engineRef.current?.setWeatherMode(data.mode);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted && !timedOut) return;
        setLiveWeather({
          status: 'error',
          data: null,
          error: timedOut
            ? 'Live weather timed out'
            : err instanceof Error
              ? err.message
              : 'Live weather unavailable',
        });
      })
      .finally(() => window.clearTimeout(timeout));

    const refreshTimer = window.setInterval(() => {
      setLiveWeatherRefresh((n) => n + 1);
    }, 10 * 60 * 1000);
    return () => {
      controller.abort();
      window.clearInterval(timeout);
      window.clearInterval(refreshTimer);
    };
  }, [liveWeatherEnabled, activeLocation, ready, error, liveWeatherRefresh]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const initial = initialRef.current;
    const engine = new StillwaterEngine(
      container,
      {
        onReady: (_backend, hw, status) => {
          setHardware(hw);
          setActiveTier(status.activeTier);
          setCurrentFps(status.fps);
          setEffectiveSettings(status.effectiveSettings);
          setCullingStats(status.cullingStats);
          setRenderScale(status.renderScale);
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
          setRenderScale(status.renderScale);
        },
        onTransitionChange: (isFading) => setFading(isFading),
        onMuteChanged: (isMuted) => setMuted(isMuted),
        onHudToggle: () => setHudVisible((prev) => !prev),
        onAutopilotChanged: (enabled) => setAutopilot(enabled),
        onWeatherChanged: (mode) => setWeatherMode(mode),
        onPlayerStateChanged: (state) => setPlayerState(state),
        onExploreUpdate: (state) => setExploration(state),
        onDiscovery: (name, subtitle) =>
          setToast({ heading: 'Landmark discovered', name, subtitle, key: Date.now() }),
        onNotice: (heading, name, subtitle) =>
          setToast({ heading, name, subtitle, key: Date.now() }),
        onObjectivesUpdate: (state) => setObjectives(state),
        onPhotoState: (state) => setPhotoState(state),
        onPhotoCapture: (photo) => {
          setPhotoFlashKey(Date.now());
          setToast({
            heading: photo.kind === 'wildlife' ? 'Field photograph' : 'Landscape photograph',
            name: photo.title,
            subtitle: photo.image ? photo.note : 'Saved to album (preview unavailable)',
            key: Date.now(),
          });
          if (photo.image) {
            setAlbumPhotos((prev) => addAlbumPhoto(prev, photo));
          }
        },
        onToggleAlbum: () => setAlbumOpen((prev) => !prev),
        onNotesUpdate: (state) => setNotesState(state),
        onNoteCollected: (note) => setReadingNote(note),
        onToggleJournal: () => setJournalOpen((prev) => !prev),
        onPointerLockChanged: (locked) => setPointerLocked(locked),
        onPauseChanged: (isPaused) => setPaused(isPaused),
        onGamepadChanged: (connected, id) => setGamepad({ connected, id }),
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

      {/* Start-of-game mode selection overlay */}
      {ready && !error && gameMode === null && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#090e10]/86 px-6 backdrop-blur-md">
          <div className="w-full max-w-2xl text-center">
            <div className="text-[11px] uppercase tracking-[0.34em] text-[#e8e5de]/55">Stillwater</div>
            <h1 className="mt-2 text-[26px] font-normal tracking-[0.03em] text-[#f6f4ef]">
              Choose your journey
            </h1>
            <p className="mt-1.5 text-[12px] tracking-[0.02em] text-[#e8e5de]/60">
              A quiet wilderness awaits — roam freely or take on an expedition journal.
            </p>
            <div className="mt-7 grid grid-cols-1 gap-4 text-left sm:grid-cols-2">
              <button
                type="button"
                onClick={() => beginMode('exploration')}
                onMouseDown={(e) => e.preventDefault()}
                className="group cursor-pointer border border-[#f2f0ec]/16 bg-[#101619]/70 px-5 py-4 text-left transition-colors hover:border-[#f2f0ec]/45 hover:bg-[#151d20]/80"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-medium tracking-[0.03em] text-[#f6f4ef]">
                    Exploration
                  </span>
                  <span className="font-data text-[10px] text-[#e8e5de]/45">1</span>
                </div>
                <p className="mt-2 text-[11.5px] leading-relaxed text-[#e8e5de]/62">
                  Free-roam the wilderness. Hike, climb, swim and cruise at your own pace while
                  discovering named landmarks and local wildlife.
                </p>
              </button>
              <button
                type="button"
                onClick={() => beginMode('objective')}
                onMouseDown={(e) => e.preventDefault()}
                className="group cursor-pointer border border-[#f2f0ec]/16 bg-[#101619]/70 px-5 py-4 text-left transition-colors hover:border-[#f2f0ec]/45 hover:bg-[#151d20]/80"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-medium tracking-[0.03em] text-[#f6f4ef]">
                    Objective
                  </span>
                  <span className="font-data text-[10px] text-[#e8e5de]/45">2</span>
                </div>
                <p className="mt-2 text-[11.5px] leading-relaxed text-[#e8e5de]/62">
                  Take on the local expedition journal: scale the summit, photograph wildlife,
                  chart deep waters, find hidden groves and scavenge to make camp.
                </p>
              </button>
            </div>
            <div className="mt-5 text-[10px] tracking-[0.06em] text-[#e8e5de]/38">
              Press 1 or 2 · Gamepad A Exploration / B Objective · Click to capture the mouse after starting
            </div>
          </div>
        </div>
      )}

      {/* ESC / pointer-lock pause overlay */}
      {ready && !error && gameMode !== null && paused && !uiModalOpen && (
        <button
          type="button"
          onClick={() => engineRef.current?.resumeFromPause()}
          className="fixed inset-0 z-30 flex w-full cursor-pointer flex-col items-center justify-center gap-2 bg-[#090e10]/58 px-6 text-center backdrop-blur-[2px]"
        >
          <span className="text-[11px] uppercase tracking-[0.34em] text-[#e8e5de]/55">Stillwater</span>
          <span className="text-[24px] font-normal tracking-[0.04em] text-[#f6f4ef]">Paused</span>
          <span className="mt-1 text-[11.5px] tracking-[0.04em] text-[#e8e5de]/62">
            Click anywhere to resume · ESC pauses
          </span>
          <span className="mt-4 border border-[#f2f0ec]/25 px-4 py-1.5 text-[10.5px] uppercase tracking-[0.16em] text-[#f2f0ec]/85">
            Resume
          </span>
        </button>
      )}

      {photoFlashKey > 0 && (
        <div
          key={photoFlashKey}
          className="photo-flash pointer-events-none fixed inset-0 z-40 bg-white"
        />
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
          renderScale={renderScale}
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
          toast={toast}
          pointerLocked={pointerLocked}
          gameMode={gameMode ?? 'exploration'}
          objectives={objectives}
          onTrackObjective={(id) => engineRef.current?.setTrackedObjective(id)}
          onChangeMode={() => {
            engineRef.current?.setGameMode('exploration');
            setGameMode(null);
          }}
          photoState={photoState}
          paused={paused}
          onUiModalChange={setUiModalOpen}
          gamepad={gamepad}
          albumPhotos={albumPhotos}
          albumOpen={albumOpen}
          onAlbumOpenChange={setAlbumOpen}
          onRemoveAlbumPhoto={(id) => setAlbumPhotos((prev) => removeAlbumPhoto(prev, id))}
          onClearAlbum={() => setAlbumPhotos(clearAlbumPhotos())}
          notesState={notesState}
          journalOpen={journalOpen}
          onJournalOpenChange={setJournalOpen}
          readingNote={readingNote}
          onReadNote={setReadingNote}
          onCloseNote={() => setReadingNote(null)}
          liveWeatherEnabled={liveWeatherEnabled}
          liveWeather={liveWeather}
          onToggleLiveWeather={() => setLiveWeatherEnabled((prev) => !prev)}
          onRefreshLiveWeather={() => setLiveWeatherRefresh((n) => n + 1)}
        />
      )}
    </div>
  );
}
