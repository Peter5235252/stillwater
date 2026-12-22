import React, { useEffect, useState } from 'react';
import { Volume2, VolumeX, SlidersHorizontal, Camera, ChevronDown, Compass, Waves, Anchor, Footprints, Images, Download, Trash2, X, ArrowLeft, BookOpen, RefreshCw } from 'lucide-react';
import { LOCATIONS, LocationId } from './locations';
import { CameraMode } from './boat';
import { GameMode, PhotoHudState, PlayerHudState } from './main.ts';
import { ObjectivesHudState } from './objectives';
import {
  AntiAliasingMode,
  GraphicsPresetId,
  GraphicsSettings,
  HardwareEstimate,
  LodQuality,
  PRESET_LABELS,
  QualityTier,
  ShadowQuality,
} from './graphics';
import { CullingStats } from './culling';
import { WeatherMode } from './weather';
import { ExplorationHudState } from './exploration';
import { AlbumPhoto } from './album';
import { CollectedTrailNote, TrailNotesHudState } from './notes';
import { LiveWeatherState } from './liveWeather';

export interface BoatUIProps {
  activeLocation: LocationId;
  onSelectLocation: (id: LocationId) => void;
  speedKnots: number;
  cameraMode: CameraMode;
  onCycleCamera: () => void;
  muted: boolean;
  onToggleMute: () => void;
  rendererBackend: 'WebGPU';
  sunShift: number;
  onChangeSunShift: (val: number) => void;
  weatherMode: WeatherMode;
  onChangeWeather: (mode: WeatherMode) => void;
  autopilot: boolean;
  onToggleAutopilot: () => void;
  playerState: PlayerHudState;
  onToggleExitBoat: () => void;
  graphicsPreset: GraphicsPresetId;
  activeTier: QualityTier;
  currentFps: number;
  renderScale: number;
  hardware: HardwareEstimate;
  effectiveSettings: GraphicsSettings;
  onSelectPreset: (preset: GraphicsPresetId) => void;
  onChangeSettings: (patch: Partial<GraphicsSettings>) => void;
  onChangeTargetFps: (fps: 30 | 45 | 60) => void;
  wireframeMode: boolean;
  onToggleWireframe: (enabled: boolean) => void;
  cullingStats: CullingStats;
  hudVisible: boolean;
  onTouchThrottle: (v: number) => void;
  onTouchSteer: (v: number) => void;
  exploration: ExplorationHudState;
  toast: { heading: string; name: string; subtitle: string; key: number } | null;
  pointerLocked: boolean;
  gameMode: GameMode;
  objectives: ObjectivesHudState;
  onTrackObjective: (id: string) => void;
  onChangeMode: () => void;
  photoState: PhotoHudState;
  paused: boolean;
  onUiModalChange: (open: boolean) => void;
  gamepad: { connected: boolean; id: string };
  albumPhotos: AlbumPhoto[];
  albumOpen: boolean;
  onAlbumOpenChange: (open: boolean) => void;
  onRemoveAlbumPhoto: (id: string) => void;
  onClearAlbum: () => void;
  notesState: TrailNotesHudState;
  journalOpen: boolean;
  onJournalOpenChange: (open: boolean) => void;
  readingNote: CollectedTrailNote | null;
  onReadNote: (note: CollectedTrailNote) => void;
  onCloseNote: () => void;
  liveWeatherEnabled: boolean;
  liveWeather: LiveWeatherState;
  onToggleLiveWeather: () => void;
  onRefreshLiveWeather: () => void;
}

const CAMERA_LABEL: Record<CameraMode, string> = {
  helm: '1st Person',
  chase: 'Chase',
  free: 'Free',
};

const PRESET_CHOICES: GraphicsPresetId[] = [
  'auto',
  'low',
  'medium',
  'high',
  'ultra',
];

const SHADOW_CHOICES: Array<{ id: ShadowQuality; label: string }> = [
  { id: 'off', label: 'Off' },
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Med' },
  { id: 'high', label: 'High' },
  { id: 'ultra', label: 'Ultra' },
];

const AA_CHOICES: Array<{ id: AntiAliasingMode; label: string }> = [
  { id: 'off', label: 'Off' },
  { id: 'fxaa', label: 'FXAA' },
  { id: 'smaa', label: 'SMAA' },
  { id: 'taa', label: 'TAA' },
];

const LOD_CHOICES: Array<{ id: LodQuality; label: string }> = [
  { id: 'off', label: 'Off' },
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Med' },
  { id: 'high', label: 'High' },
  { id: 'ultra', label: 'Ultra' },
];

const WEATHER_CHOICES: Array<{ id: WeatherMode; label: string }> = [
  { id: 'clear', label: 'Clear' },
  { id: 'overcast', label: 'Cloudy' },
  { id: 'fog', label: 'Fog' },
  { id: 'rain', label: 'Rain' },
  { id: 'snow', label: 'Snow' },
];

const LOCATION_BLURBS: Record<LocationId, string> = {
  'alpine-lake': 'Mirror-calm granite basin · golden afternoon',
  'misty-cove': 'Pine-scented fog · still dark water',
  'dolomite-fjord': 'Pale limestone walls · glacial turquoise dawn',
  'cypress-bayou': 'Spanish moss and cypress knees · warm haze',
  'reed-slough': 'Low golden sun over endless reeds',
  'dusk-lagoon': 'Lotus pads and fireflies · violet dusk',
  'frostpeak-basin': 'Snowbound peaks · icy calm and drifting flurries',
  'eaglehorn-peak': 'Alpine tarn beneath a climbable granite spire',
  'sunken-caldera': 'Volcanic crater lake ringed by a misty rim',
  'redstone-gorge': 'Red sandstone canyon · hidden mesa overlooks',
};

const SectionLabel: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="pt-2.5 pb-1 text-[10px] uppercase tracking-[0.09em] text-[#ebe8e1]/42">
    {children}
  </div>
);

const ToggleRow: React.FC<{
  label: string;
  enabled: boolean;
  onChange: (val: boolean) => void;
}> = ({ label, enabled, onChange }) => (
  <button
    type="button"
    onClick={() => onChange(!enabled)}
    aria-pressed={enabled}
    className="w-full flex items-center justify-between py-1.5 cursor-pointer group"
  >
    <span className="text-[#ebe8e1]/78 group-hover:text-[#f6f4ef] transition-colors">
      {label}
    </span>
    <span className="flex items-center gap-2 text-[11px] font-data">
      <span
        className={`inline-block w-1.5 h-1.5 transition-colors ${
          enabled ? 'bg-[#f6f4ef]' : 'bg-[#ebe8e1]/22'
        }`}
      />
      <span className={enabled ? 'text-[#f6f4ef]' : 'text-[#ebe8e1]/44'}>
        {enabled ? 'On' : 'Off'}
      </span>
    </span>
  </button>
);

const SegmentedRow = <T extends string | number>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: Array<{ id: T; label: string }>;
  value: T;
  onChange: (id: T) => void;
}) => (
  <div className="py-1.5">
    <div className="flex items-center justify-between gap-3">
      <span className="text-[#ebe8e1]/78 shrink-0">{label}</span>
      <div className="flex items-center gap-2.5">
        {options.map((opt) => (
          <button
            key={String(opt.id)}
            type="button"
            onClick={() => onChange(opt.id)}
            className={`cursor-pointer text-[11px] transition-colors ${
              value === opt.id
                ? 'text-[#f6f4ef] underline underline-offset-4'
                : 'text-[#ebe8e1]/46 hover:text-[#ebe8e1]/85'
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>
    </div>
  </div>
);

const SliderRow: React.FC<{
  label: string;
  valueText: string;
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (val: number) => void;
  ariaLabel?: string;
}> = ({ label, valueText, min, max, step, value, onChange, ariaLabel }) => (
  <div className="py-1.5">
    <div className="flex items-center justify-between mb-1.5">
      <span className="text-[#ebe8e1]/78">{label}</span>
      <span className="font-data text-[11px] text-[#ebe8e1]/55">{valueText}</span>
    </div>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(parseFloat(e.target.value))}
      className="minimal-slider"
      aria-label={ariaLabel || label}
    />
  </div>
);

export const BoatUI: React.FC<BoatUIProps> = ({
  activeLocation,
  onSelectLocation,
  speedKnots,
  cameraMode,
  onCycleCamera,
  muted,
  onToggleMute,
  rendererBackend,
  sunShift,
  onChangeSunShift,
  weatherMode,
  onChangeWeather,
  autopilot,
  onToggleAutopilot,
  playerState,
  onToggleExitBoat,
  graphicsPreset,
  activeTier,
  currentFps,
  renderScale,
  hardware,
  effectiveSettings,
  onSelectPreset,
  onChangeSettings,
  onChangeTargetFps,
  wireframeMode,
  onToggleWireframe,
  cullingStats,
  hudVisible,
  onTouchThrottle,
  onTouchSteer,
  exploration,
  toast,
  pointerLocked,
  gameMode,
  objectives,
  onTrackObjective,
  onChangeMode,
  photoState,
  paused,
  onUiModalChange,
  gamepad,
  albumPhotos,
  albumOpen,
  onAlbumOpenChange,
  onRemoveAlbumPhoto,
  onClearAlbum,
  notesState,
  journalOpen,
  onJournalOpenChange,
  readingNote,
  onReadNote,
  onCloseNote,
  liveWeatherEnabled,
  liveWeather,
  onToggleLiveWeather,
  onRefreshLiveWeather,
}) => {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [hintsFaded, setHintsFaded] = useState(false);
  const [isTouchDevice, setIsTouchDevice] = useState(false);
  const [locationIntroVisible, setLocationIntroVisible] = useState(true);
  const [selectedPhotoId, setSelectedPhotoId] = useState<string | null>(null);

  useEffect(() => {
    setIsTouchDevice('ontouchstart' in window || navigator.maxTouchPoints > 0);
    const timer = window.setTimeout(() => setHintsFaded(true), 7000);
    return () => window.clearTimeout(timer);
  }, []);

  const modalOpen = settingsOpen || albumOpen || journalOpen || readingNote !== null;

  useEffect(() => {
    onUiModalChange(modalOpen);
  }, [modalOpen, onUiModalChange]);

  useEffect(() => {
    return () => onUiModalChange(false);
  }, [onUiModalChange]);

  useEffect(() => {
    if (!albumOpen) setSelectedPhotoId(null);
  }, [albumOpen]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'Escape') return;
      if (readingNote) {
        e.preventDefault();
        onCloseNote();
      } else if (journalOpen) {
        e.preventDefault();
        onJournalOpenChange(false);
      } else if (albumOpen) {
        e.preventDefault();
        if (selectedPhotoId) setSelectedPhotoId(null);
        else onAlbumOpenChange(false);
      } else if (settingsOpen) {
        e.preventDefault();
        setSettingsOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [albumOpen, settingsOpen, selectedPhotoId, onAlbumOpenChange, journalOpen, onJournalOpenChange, readingNote, onCloseNote]);

  const selectedPhoto = albumPhotos.find((p) => p.id === selectedPhotoId) ?? null;

  useEffect(() => {
    setLocationIntroVisible(true);
    const timer = window.setTimeout(() => setLocationIntroVisible(false), 3400);
    return () => window.clearTimeout(timer);
  }, [activeLocation]);

  const activeLoc = LOCATIONS.find((l) => l.id === activeLocation) ?? LOCATIONS[0];

  return (
    <div
      onMouseDown={(e) => {
        // Keep keyboard shortcuts (Space jump/brake) from re-triggering a focused HUD button.
        if ((e.target as HTMLElement).closest('button')) e.preventDefault();
      }}
      className={`pointer-events-none fixed inset-0 z-20 transition-opacity duration-500 ${
        hudVisible || modalOpen ? 'opacity-100' : 'opacity-0'
      }`}
    >
      {/* Top-Left: Whisper-quiet minimalist location selector (no pills, hairline active underline) */}
      <nav
        aria-label="Locations"
        style={{
          maxWidth:
            gameMode === 'objective' && objectives.totalCount > 0
              ? 'calc(100vw - 22rem)'
              : 'calc(100vw - 3rem)',
        }}
        className="pointer-events-auto fixed left-6 top-5 flex items-center gap-5 overflow-x-auto pb-0.5"
      >
        {LOCATIONS.map((loc, index) => {
          const active = loc.id === activeLocation;
          return (
            <button
              key={loc.id}
              type="button"
              onClick={() => onSelectLocation(loc.id)}
              title={`${loc.name} (${index + 1})`}
              className={`hud-text-shadow relative py-1 text-[13px] tracking-[0.015em] whitespace-nowrap shrink-0 cursor-pointer transition-colors duration-200 ${
                active
                  ? 'text-[#f6f4ef] font-medium'
                  : 'text-[#e8e5de]/62 hover:text-[#f6f4ef]/90 font-normal'
              }`}
            >
              {loc.shortName}
              <span
                className={`absolute left-0 right-0 -bottom-0.5 h-[1px] bg-[#f6f4ef] transition-transform duration-200 origin-left ${
                  active ? 'scale-x-100 opacity-90' : 'scale-x-0 opacity-0'
                }`}
              />
            </button>
          );
        })}
      </nav>

      {/* Subtle center reticle while the cursor is captured */}
      {pointerLocked && (
        <div className="pointer-events-none fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
          <span className="block w-[3px] h-[3px] rounded-full bg-[#f2f0ec]/45 shadow-[0_0_4px_rgba(0,0,0,0.6)]" />
        </div>
      )}

      {/* Top-Right: objective journal in Objective mode, landmark tracker in Exploration mode */}
      {gameMode === 'objective' && objectives.totalCount > 0 ? (
        <div className="pointer-events-auto fixed right-6 top-14 w-[300px] max-w-[calc(100vw-3rem)] border border-[#f2f0ec]/14 bg-[#101619]/62 px-3.5 py-3 backdrop-blur-[2px] hud-text-shadow">
          <div className="flex items-center justify-between text-[10px] uppercase tracking-[0.16em] text-[#e8e5de]/55">
            <span>Expedition journal</span>
            <span className="font-data">
              {objectives.completedCount}/{objectives.totalCount}
            </span>
          </div>
          {objectives.trackedName && (
            <div className="mt-1.5 flex items-center justify-between gap-2 text-[12px] text-[#f2f0ec]/88">
              <span className="truncate">{objectives.trackedName}</span>
              {objectives.trackedDist > 0 && (
                <span className="flex shrink-0 items-center gap-1 font-data text-[11px] text-[#e8e5de]/60">
                  <span
                    className="inline-block text-[9px] leading-none"
                    style={{ transform: `rotate(${objectives.trackedBearing}rad)` }}
                    aria-hidden="true"
                  >
                    ▲
                  </span>
                  {Math.round(objectives.trackedDist)} m
                </span>
              )}
            </div>
          )}
          {objectives.trackedProgressText && (
            <div className="mt-0.5 text-[10.5px] text-[#e8e5de]/58">
              {objectives.trackedProgressText}
            </div>
          )}
          {notesState.total > 0 && (
            <div className="mt-1 flex items-center justify-between font-data text-[10px] uppercase tracking-[0.14em] text-[#e8e5de]/45">
              <span>Trail notes</span>
              <span>{notesState.collected}/{notesState.total}</span>
            </div>
          )}
          <div className="mt-2 max-h-[46vh] space-y-0.5 overflow-y-auto pr-1">
            {objectives.objectives.map((o) => {
              const active = o.id === objectives.trackedId;
              return (
                <button
                  key={o.id}
                  type="button"
                  onClick={() => onTrackObjective(o.id)}
                  title={o.description}
                  className={`flex w-full cursor-pointer items-start gap-2 px-1.5 py-1.5 text-left transition-colors ${
                    active ? 'bg-[#f2f0ec]/[0.07]' : 'hover:bg-[#f2f0ec]/[0.04]'
                  }`}
                >
                  <span
                    className={`mt-[1px] flex h-3.5 w-3.5 shrink-0 items-center justify-center border text-[9px] ${
                      o.completed
                        ? 'border-[#c9e6d8]/70 text-[#c9e6d8]'
                        : active
                          ? 'border-[#f2f0ec]/65 text-transparent'
                          : 'border-[#f2f0ec]/25 text-transparent'
                    }`}
                  >
                    {o.completed ? '✓' : ''}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span
                      className={`block truncate text-[11.5px] ${
                        o.completed
                          ? 'text-[#e8e5de]/48 line-through'
                          : active
                            ? 'text-[#f6f4ef]'
                            : 'text-[#e8e5de]/78'
                      }`}
                    >
                      {o.title}
                    </span>
                    <span
                      className={`block truncate text-[10px] ${
                        o.completed ? 'text-[#e8e5de]/34' : 'text-[#e8e5de]/46'
                      }`}
                    >
                      {o.progressText}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        exploration.total > 0 && (
          <div className="pointer-events-none fixed right-6 top-14 text-right hud-text-shadow">
            <div className="text-[10px] uppercase tracking-[0.16em] text-[#e8e5de]/55">
              Explored · {exploration.discovered}/{exploration.total}
            </div>
            {exploration.nearestName && (
              <div className="mt-1 flex items-center justify-end gap-1.5 text-[12px] tracking-[0.015em] text-[#f2f0ec]/82">
                <span
                  className="inline-block text-[10px] leading-none text-[#d8e7dd]/85"
                  style={{ transform: `rotate(${exploration.nearestBearing}rad)` }}
                  aria-hidden="true"
                >
                  ▲
                </span>
                <span>{exploration.nearestName}</span>
                <span className="font-data text-[11px] text-[#e8e5de]/55">
                  {Math.round(exploration.nearestDist)} m
                </span>
              </div>
            )}
            {notesState.total > 0 && (
              <div className="mt-1 font-data text-[10px] uppercase tracking-[0.14em] text-[#e8e5de]/45">
                Trail notes · {notesState.collected}/{notesState.total}
              </div>
            )}
          </div>
        )
      )}

      {/* Field camera viewfinder overlay */}
      {photoState.zoomed && (
        <div className="pointer-events-none fixed inset-0 z-20">
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_52%,rgba(2,6,8,0.55)_100%)]" />
          <div className="absolute left-1/2 top-1/2 h-[54vh] w-[58vw] max-w-[900px] -translate-x-1/2 -translate-y-1/2">
            <span className="absolute left-0 top-0 h-7 w-7 border-l border-t border-[#f2f0ec]/60" />
            <span className="absolute right-0 top-0 h-7 w-7 border-r border-t border-[#f2f0ec]/60" />
            <span className="absolute bottom-0 left-0 h-7 w-7 border-b border-l border-[#f2f0ec]/60" />
            <span className="absolute bottom-0 right-0 h-7 w-7 border-b border-r border-[#f2f0ec]/60" />
            <span className="absolute left-1/2 top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border border-[#f2f0ec]/55" />
            <span className="absolute left-1/2 top-1/2 h-[1px] w-6 -translate-x-1/2 bg-[#f2f0ec]/35" />
            <span className="absolute left-1/2 top-1/2 h-6 w-[1px] -translate-y-1/2 bg-[#f2f0ec]/35" />
          </div>
          <div className="absolute left-1/2 top-[12%] -translate-x-1/2 text-center hud-text-shadow">
            <div className="font-data text-[10px] tracking-[0.22em] text-[#f2f0ec]/70">
              FIELD CAMERA · 4×
            </div>
            {photoState.framedName ? (
              <div className="mt-2 inline-block border border-[#f2f0ec]/20 bg-[#0c1214]/60 px-4 py-1.5">
                <div className="text-[13px] text-[#f6f4ef]">{photoState.framedName}</div>
                <div className="text-[10px] text-[#e8e5de]/65">{photoState.framedNote}</div>
              </div>
            ) : (
              <div className="mt-2 text-[10.5px] text-[#e8e5de]/55">
                Center a creature in the frame · approach quietly
              </div>
            )}
          </div>
          <div className="absolute bottom-[12%] left-1/2 -translate-x-1/2 font-data text-[10.5px] tracking-[0.12em] text-[#f2f0ec]/75 hud-text-shadow">
            Z close · F {photoState.framedName ? 'capture' : 'shutter'} · V album
          </div>
        </div>
      )}

      {/* Discovery / notice / photograph toast */}
      {toast && (
        <div
          key={toast.key}
          className="toast-in pointer-events-none fixed left-1/2 top-28 z-30 -translate-x-1/2 border border-[#f2f0ec]/18 bg-[#101619]/78 px-5 py-2.5 text-center backdrop-blur-sm"
        >
          <div className="text-[9.5px] uppercase tracking-[0.2em] text-[#e8e5de]/55">
            {toast.heading}
          </div>
          <div className="mt-0.5 text-[14px] tracking-[0.03em] text-[#f6f4ef]">
            {toast.name}
          </div>
          <div className="mt-0.5 max-w-[380px] text-[10.5px] tracking-[0.03em] text-[#e8e5de]/60">
            {toast.subtitle}
          </div>
        </div>
      )}

      {/* Whisper-quiet location title card that gently appears when arriving somewhere new */}
      <div
        aria-hidden="true"
        className={`pointer-events-none fixed left-1/2 top-16 -translate-x-1/2 text-center px-6 transition-all duration-1000 ${
          locationIntroVisible ? 'opacity-100 translate-y-0' : 'opacity-0 -translate-y-1'
        }`}
      >
        <div className="hud-text-shadow text-[17px] font-normal tracking-[0.04em] text-[#f6f4ef]/92">
          {activeLoc.name}
        </div>
        <div className="hud-text-shadow mt-0.5 text-[11px] tracking-[0.06em] text-[#e8e5de]/64">
          {LOCATION_BLURBS[activeLocation]}
        </div>
      </div>

      {/* Mouse capture / pause state hint */}
      {!paused && !pointerLocked && !isTouchDevice && !modalOpen && (
        <div className="pointer-events-none fixed bottom-20 left-1/2 z-20 -translate-x-1/2 border border-[#f2f0ec]/14 bg-[#101619]/58 px-4 py-1.5 text-center text-[10.5px] tracking-[0.08em] text-[#e8e5de]/72 backdrop-blur-[2px] hud-text-shadow">
          Click to capture mouse · ESC to pause
        </div>
      )}

      {/* Bottom-Left: Discreet tabular speed / swimming / depth readout & fading key hint */}
      <div className="fixed bottom-5 left-6 flex flex-col gap-1">
        <div className="hud-text-shadow font-data text-[13px] tracking-[0.02em] text-[#f2f0ec]/90">
          {playerState.mode === 'boat' ? (
            `${speedKnots.toFixed(1)} kn`
          ) : playerState.mode === 'underwater' ? (
            `Underwater · ${playerState.depthM.toFixed(1)}m · Breath ${Math.round(playerState.breath * 100)}%${playerState.stamina < 0.99 ? ` · Stamina ${Math.round(playerState.stamina * 100)}%` : ''}`
          ) : playerState.mode === 'swimming' ? (
            `Swimming · ${playerState.speedMs.toFixed(1)} m/s${playerState.breath < 0.99 ? ` · Breath ${Math.round(playerState.breath * 100)}%` : ''}${playerState.stamina < 0.97 ? ` · Stamina ${Math.round(playerState.stamina * 100)}%` : ''}`
          ) : playerState.mode === 'climbing' ? (
            `Climbing · ${playerState.speedMs.toFixed(1)} m/s · Stamina ${Math.round(playerState.stamina * 100)}%`
          ) : playerState.mode === 'wading' ? (
            `Wading · ${playerState.speedMs.toFixed(1)} m/s${playerState.stamina < 0.97 ? ` · Stamina ${Math.round(playerState.stamina * 100)}%` : ''}`
          ) : (
            `On foot · ${playerState.speedMs.toFixed(1)} m/s${playerState.stamina < 0.97 ? ` · Stamina ${Math.round(playerState.stamina * 100)}%` : ''}`
          )}
        </div>
        <div
          className={`hud-text-shadow text-[11px] tracking-[0.04em] text-[#e5e2db]/70 transition-opacity duration-1000 ${
            hintsFaded ? 'opacity-25' : 'opacity-80'
          }`}
        >
          {`${pointerLocked ? 'L free cursor' : 'Click / L mouse look'}${gamepad.connected ? ' · Gamepad' : ''} · ${
            playerState.mode === 'boat'
              ? `WASD · C view · E ${playerState.shoreNearby ? 'go ashore' : 'swim'} · P cruise · N notes · V album · H`
              : playerState.mode === 'climbing'
              ? 'WASD climb · Space pull up · Shift quick-climb · Z camera · F photo · E board near boat'
              : playerState.mode === 'land' || playerState.mode === 'wading'
              ? 'WASD walk · Shift run · Space jump · Z camera · F photo · B camp · N notes · V album'
              : 'WASD swim · Space up · Ctrl dive · Shift sprint · E board near boat'
          }`}
        </div>
      </div>

      {/* Whisper-quiet center prompt when swimming/walking close to the boat */}
      {playerState.mode !== 'boat' && playerState.canBoard && (
        <div className="hud-text-shadow fixed bottom-6 left-1/2 -translate-x-1/2 text-[11.5px] tracking-[0.05em] text-[#f6f4ef]/88">
          E · Board boat
        </div>
      )}

      {/* Photo album overlay */}
      {albumOpen && (
        <div
          className="pointer-events-auto fixed inset-0 z-30 flex items-center justify-center bg-[#090e10]/72 px-4 py-6 backdrop-blur-sm"
          onClick={() => onAlbumOpenChange(false)}
        >
          <div
            className="flex max-h-[84vh] w-full max-w-4xl flex-col border border-[#f2f0ec]/16 bg-[#101619]/96 text-[#ebe8e1] shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#f2f0ec]/12 px-5 py-3">
              <div className="flex items-center gap-2.5">
                <Images className="h-4 w-4 stroke-[1.5] text-[#e8e5de]/75" />
                <span className="text-[13px] tracking-[0.03em] text-[#f6f4ef]">Photo album</span>
                <span className="font-data text-[10.5px] text-[#e8e5de]/50">
                  {albumPhotos.length}/12
                </span>
              </div>
              <button
                type="button"
                onClick={() => onAlbumOpenChange(false)}
                aria-label="Close photo album"
                className="cursor-pointer text-[#e8e5de]/60 transition-colors hover:text-[#ffffff]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {selectedPhoto ? (
              <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-5 md:flex-row">
                <div className="flex min-w-0 flex-1 items-center justify-center bg-black/40">
                  <img
                    src={selectedPhoto.image}
                    alt={selectedPhoto.title}
                    className="max-h-[54vh] w-auto max-w-full object-contain"
                  />
                </div>
                <div className="flex w-full shrink-0 flex-col justify-between gap-4 md:w-64">
                  <div>
                    <button
                      type="button"
                      onClick={() => setSelectedPhotoId(null)}
                      className="mb-3 inline-flex cursor-pointer items-center gap-1.5 text-[10.5px] uppercase tracking-[0.12em] text-[#e8e5de]/55 hover:text-[#f6f4ef]"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" /> All photos
                    </button>
                    <div className="text-[15px] tracking-[0.02em] text-[#f6f4ef]">{selectedPhoto.title}</div>
                    <div className="mt-1 text-[11.5px] leading-relaxed text-[#e8e5de]/62">
                      {selectedPhoto.note}
                    </div>
                    <div className="mt-3 space-y-1 font-data text-[10.5px] text-[#e8e5de]/45">
                      <div>{selectedPhoto.locationName}</div>
                      <div>{new Date(selectedPhoto.timestamp).toLocaleString()}</div>
                      <div className="uppercase tracking-[0.1em]">
                        {selectedPhoto.kind === 'wildlife' ? 'Wildlife' : 'Landscape'}
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    <a
                      href={selectedPhoto.image}
                      download={`stillwater-${selectedPhoto.kind}-${selectedPhoto.timestamp}.jpg`}
                      className="inline-flex items-center gap-1.5 border border-[#f2f0ec]/22 px-3 py-1.5 text-[11px] text-[#f2f0ec]/85 transition-colors hover:border-[#f2f0ec]/50 hover:text-[#ffffff]"
                    >
                      <Download className="h-3.5 w-3.5" /> Download
                    </a>
                    <button
                      type="button"
                      onClick={() => {
                        onRemoveAlbumPhoto(selectedPhoto.id);
                        setSelectedPhotoId(null);
                      }}
                      className="inline-flex cursor-pointer items-center gap-1.5 px-1 py-1.5 text-[11px] text-[#e8a0a0]/80 transition-colors hover:text-[#ffb4b4]"
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Delete
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="min-h-0 flex-1 overflow-y-auto p-5">
                {albumPhotos.length === 0 ? (
                  <div className="flex flex-col items-center justify-center gap-2 py-14 text-center">
                    <Images className="h-6 w-6 stroke-[1.2] text-[#e8e5de]/35" />
                    <div className="text-[13px] text-[#e8e5de]/70">No photographs yet</div>
                    <div className="max-w-sm text-[11px] leading-relaxed text-[#e8e5de]/45">
                      Press Z to raise the field camera, frame wildlife and press F to capture it, or press F
                      anywhere for a landscape shot. Photos are kept locally in your browser.
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    {albumPhotos.map((photo) => (
                      <button
                        key={photo.id}
                        type="button"
                        onClick={() => setSelectedPhotoId(photo.id)}
                        className="group relative cursor-pointer overflow-hidden border border-[#f2f0ec]/12 bg-black/35 text-left transition-colors hover:border-[#f2f0ec]/40"
                      >
                        <img
                          src={photo.image}
                          alt={photo.title}
                          className="aspect-video w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                        />
                        <div className="px-2.5 py-2">
                          <div className="truncate text-[11.5px] text-[#f6f4ef]/90">{photo.title}</div>
                          <div className="truncate text-[10px] text-[#e8e5de]/45">{photo.locationName}</div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {albumPhotos.length > 0 && (
              <div className="flex items-center justify-between border-t border-[#f2f0ec]/12 px-5 py-2.5 text-[10.5px] text-[#e8e5de]/45">
                <span>Click a photograph to view, download or delete it.</span>
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm('Delete every saved photograph?')) {
                      onClearAlbum();
                      setSelectedPhotoId(null);
                    }
                  }}
                  className="cursor-pointer text-[#e8a0a0]/70 transition-colors hover:text-[#ffb4b4]"
                >
                  Clear album
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Trail notes journal overlay */}
      {journalOpen && (
        <div
          className="pointer-events-auto fixed inset-0 z-30 flex items-center justify-center bg-[#090e10]/72 px-4 py-6 backdrop-blur-sm"
          onClick={() => onJournalOpenChange(false)}
        >
          <div
            className="flex max-h-[84vh] w-full max-w-xl flex-col border border-[#f2f0ec]/16 bg-[#101619]/96 text-[#ebe8e1] shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#f2f0ec]/12 px-5 py-3">
              <div className="flex items-center gap-2.5">
                <BookOpen className="h-4 w-4 stroke-[1.5] text-[#e8e5de]/75" />
                <span className="text-[13px] tracking-[0.03em] text-[#f6f4ef]">Trail notes</span>
                <span className="font-data text-[10.5px] text-[#e8e5de]/50">
                  {notesState.collected}/{notesState.total} · {activeLoc.name}
                </span>
              </div>
              <button
                type="button"
                onClick={() => onJournalOpenChange(false)}
                aria-label="Close trail notes"
                className="cursor-pointer text-[#e8e5de]/60 transition-colors hover:text-[#ffffff]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-5">
              {notesState.notes.map((note, index) =>
                note.collected ? (
                  <button
                    key={note.id}
                    type="button"
                    onClick={() => onReadNote({ ...note, locationName: activeLoc.name })}
                    className="block w-full cursor-pointer border border-[#f2f0ec]/12 bg-[#f2f0ec]/[0.03] px-4 py-3 text-left transition-colors hover:border-[#f2f0ec]/35 hover:bg-[#f2f0ec]/[0.06]"
                  >
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="text-[12.5px] text-[#f6f4ef]">{note.title}</span>
                      <span className="font-data text-[9.5px] text-[#e8e5de]/35">0{index + 1}</span>
                    </div>
                    <div className="mt-1 line-clamp-1 text-[10.5px] text-[#e8e5de]/48">{note.body}</div>
                  </button>
                ) : (
                  <div
                    key={note.id}
                    className="border border-dashed border-[#f2f0ec]/10 px-4 py-3 text-[#e8e5de]/32"
                  >
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="text-[12px] tracking-[0.02em]">Undiscovered trail note</span>
                      <span className="font-data text-[9.5px]">0{index + 1}</span>
                    </div>
                    <div className="mt-1 text-[10.5px]">
                      Look near the shoreline, the grove and the high ground.
                    </div>
                  </div>
                )
              )}
              {notesState.notes.length === 0 && (
                <div className="py-10 text-center text-[12px] text-[#e8e5de]/50">
                  No trail notes are recorded for this area yet.
                </div>
              )}
            </div>
            <div className="flex items-center justify-between border-t border-[#f2f0ec]/12 px-5 py-2.5 text-[10.5px] text-[#e8e5de]/45">
              <span>Walk close to a glowing page to collect and read it.</span>
              <span className="font-data">
                All areas {notesState.collectedAll}/{notesState.totalAll}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Trail note reader */}
      {readingNote && (
        <div
          className="pointer-events-auto fixed inset-0 z-40 flex items-center justify-center bg-[#090e10]/72 px-4 py-6 backdrop-blur-sm"
          onClick={onCloseNote}
        >
          <div
            className="w-full max-w-lg border border-[#e8d7b4]/30 px-8 py-8 text-[#2f2a20] shadow-2xl"
            style={{
              backgroundImage:
                'linear-gradient(135deg, rgba(255,255,255,0.35), rgba(255,255,255,0) 45%), linear-gradient(180deg, #f4ead2, #e9dcc0)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between text-[9.5px] uppercase tracking-[0.2em] text-[#5e5138]/70">
              <span>Trail note</span>
              <span>{readingNote.locationName}</span>
            </div>
            <h2 className="mt-4 text-[20px] font-medium tracking-[0.01em] text-[#2a2419]">
              {readingNote.title}
            </h2>
            <div className="my-4 h-px w-12 bg-[#6b5a3c]/35" />
            <p className="text-[13.5px] leading-[1.75] text-[#3b3324]">{readingNote.body}</p>
            <div className="mt-7 flex items-center justify-between">
              <span className="font-data text-[10px] text-[#5e5138]/55">Added to your journal</span>
              <button
                type="button"
                onClick={onCloseNote}
                className="cursor-pointer border border-[#3b3324]/25 px-4 py-1.5 text-[10.5px] uppercase tracking-[0.14em] text-[#2f2a20]/85 transition-colors hover:border-[#3b3324]/60 hover:text-[#1e1a12]"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bottom-Right: Three minimal controls (Camera / Audio / Settings) */}
      <div className="pointer-events-auto fixed bottom-5 right-6 flex flex-col items-end gap-2.5">
        {settingsOpen && (
          <div className="w-[18.5rem] max-h-[76vh] overflow-y-auto bg-[#101619]/92 border border-[#f2f0ec]/16 px-4 py-3 text-[12px] text-[#ebe8e1] shadow-sm">
            {/* Current game mode */}
            <div className="mb-2.5 flex items-center justify-between border-b border-[#f2f0ec]/12 pb-2 text-[11px]">
              <span className="text-[#ebe8e1]/78">
                Mode · {gameMode === 'objective' ? 'Objective' : 'Exploration'}
              </span>
              <button
                type="button"
                onClick={onChangeMode}
                className="cursor-pointer text-[#ebe8e1]/62 underline underline-offset-4 hover:text-[#f6f4ef]"
              >
                Change
              </button>
            </div>
            {/* Quality Presets */}
            <div className="pb-2.5">
              <div className="flex items-center justify-between mb-2">
                <span className="text-[#ebe8e1]/90 font-medium tracking-[0.01em]">Quality</span>
                <div className="flex items-center gap-2.5 text-[11px] font-data text-[#ebe8e1]/50">
                  <span>{currentFps} fps</span>
                  {graphicsPreset === 'custom' && (
                    <button
                      type="button"
                      onClick={() => onSelectPreset('auto')}
                      className="cursor-pointer font-sans text-[#ebe8e1]/65 hover:text-[#f6f4ef] underline underline-offset-4"
                    >
                      Reset
                    </button>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-x-2 gap-y-1.5">
                {PRESET_CHOICES.map((preset) => {
                  const selected = graphicsPreset === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => onSelectPreset(preset)}
                      className={`text-left py-0.5 cursor-pointer text-[11px] transition-colors whitespace-nowrap ${
                        selected
                          ? 'text-[#f6f4ef] font-medium underline underline-offset-4'
                          : 'text-[#ebe8e1]/48 hover:text-[#ebe8e1]/85'
                      }`}
                    >
                      {PRESET_LABELS[preset]}
                    </button>
                  );
                })}
              </div>

              <div className="mt-1.5 text-[10.5px] text-[#ebe8e1]/44 font-data">
                {graphicsPreset === 'auto'
                  ? `Auto · ${PRESET_LABELS[activeTier]}`
                  : graphicsPreset === 'custom'
                  ? 'Custom'
                  : PRESET_LABELS[graphicsPreset]}
                {effectiveSettings.aaMode === 'taa'
                  ? ` · TAA ${Math.round(renderScale * 100)}%`
                  : ''}
              </div>
            </div>

            {/* Primary controls: weather mood, sun angle & wireframe mode */}
            <div className="border-t border-[#f2f0ec]/12 py-1.5">
              <ToggleRow
                label="Real-time weather"
                enabled={liveWeatherEnabled}
                onChange={onToggleLiveWeather}
              />
              {liveWeatherEnabled ? (
                <div className="py-1.5">
                  <div className="mb-1 flex items-center justify-between">
                    <span className="text-[#ebe8e1]/78">Live weather</span>
                    <button
                      type="button"
                      onClick={onRefreshLiveWeather}
                      title="Refresh live weather"
                      aria-label="Refresh live weather"
                      className="cursor-pointer text-[#ebe8e1]/55 transition-colors hover:text-[#f6f4ef]"
                    >
                      <RefreshCw
                        className={`h-3 w-3 ${liveWeather.status === 'loading' ? 'animate-spin' : ''}`}
                      />
                    </button>
                  </div>
                  {liveWeather.status === 'ready' && liveWeather.data ? (
                    <div>
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-[11.5px] text-[#f6f4ef]">
                          {liveWeather.data.conditionLabel}
                        </span>
                        <span className="font-data text-[11px] text-[#e8e5de]/65">
                          {Math.round(liveWeather.data.temperatureC)}°C
                        </span>
                      </div>
                      <div className="mt-0.5 text-[10px] text-[#e8e5de]/50">
                        {liveWeather.data.placeName}
                      </div>
                      <div className="mt-0.5 font-data text-[10px] text-[#e8e5de]/42">
                        Wind {Math.round(liveWeather.data.windKmh)} km/h · Cloud{' '}
                        {Math.round(liveWeather.data.cloudCover)}% · {liveWeather.data.isDay ? 'day' : 'night'}
                      </div>
                      <div className="mt-0.5 text-[9.5px] text-[#e8e5de]/35">
                        Open-Meteo · updated{' '}
                        {new Date(liveWeather.data.fetchedAt).toLocaleTimeString([], {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </div>
                    </div>
                  ) : liveWeather.status === 'loading' ? (
                    <div className="text-[10.5px] text-[#e8e5de]/50">
                      Fetching live conditions…
                    </div>
                  ) : liveWeather.status === 'error' ? (
                    <div className="text-[10.5px] leading-relaxed text-[#e8b0a0]/75">
                      {liveWeather.error}. Using manual weather below.
                    </div>
                  ) : (
                    <div className="text-[10.5px] text-[#e8e5de]/50">Waiting for live conditions…</div>
                  )}
                </div>
              ) : null}
              {(!liveWeatherEnabled || liveWeather.status !== 'ready') && (
                <div className="py-1.5">
                  <div className="mb-1 text-[#ebe8e1]/78">Weather</div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    {WEATHER_CHOICES.map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => onChangeWeather(opt.id)}
                        className={`cursor-pointer text-[11px] transition-colors ${
                          weatherMode === opt.id
                            ? 'text-[#f6f4ef] underline underline-offset-4'
                            : 'text-[#ebe8e1]/46 hover:text-[#ebe8e1]/85'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <SliderRow
                label="Sun angle"
                valueText={`${sunShift >= 0 ? '+' : ''}${(sunShift * 14).toFixed(0)}°`}
                min={-0.7}
                max={0.9}
                step={0.05}
                value={sunShift}
                onChange={onChangeSunShift}
                ariaLabel="Sun angle shift"
              />
              <ToggleRow
                label="Wireframe"
                enabled={wireframeMode}
                onChange={onToggleWireframe}
              />
            </div>

            {/* Collapsible unified Advanced controls */}
            <div className="border-t border-[#f2f0ec]/12 pt-1.5">
              <button
                type="button"
                onClick={() => setAdvancedOpen((prev) => !prev)}
                className="w-full flex items-center justify-between py-1 text-[11px] tracking-[0.02em] text-[#ebe8e1]/72 hover:text-[#f6f4ef] cursor-pointer transition-colors"
              >
                <span>Advanced</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform duration-200 ${
                    advancedOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>

              {advancedOpen && (
                <div className="pb-1 text-[11.5px]">
                  <SectionLabel>Display</SectionLabel>
                  <SegmentedRow
                    label="Target FPS"
                    options={[
                      { id: 30 as const, label: '30' },
                      { id: 45 as const, label: '45' },
                      { id: 60 as const, label: '60' },
                    ]}
                    value={effectiveSettings.targetFps}
                    onChange={onChangeTargetFps}
                  />
                  <SliderRow
                    label="Render scale"
                    valueText={`${Math.round(Math.min(1.0, effectiveSettings.resolutionScale) * 100)}%`}
                    min={0.5}
                    max={1.0}
                    step={0.05}
                    value={Math.min(1.0, effectiveSettings.resolutionScale)}
                    onChange={(v) => onChangeSettings({ resolutionScale: Math.min(1.0, v) })}
                  />
                  <SegmentedRow
                    label="LoD"
                    options={LOD_CHOICES}
                    value={effectiveSettings.lodQuality}
                    onChange={(v) => onChangeSettings({ lodQuality: v })}
                  />
                  <SegmentedRow
                    label="Anti-aliasing"
                    options={AA_CHOICES}
                    value={effectiveSettings.aaMode}
                    onChange={(v) => onChangeSettings({ aaMode: v })}
                  />
                  {effectiveSettings.aaMode === 'taa' && (
                    <ToggleRow
                      label="Dynamic resolution"
                      enabled={effectiveSettings.dynamicResolutionEnabled}
                      onChange={(v) => onChangeSettings({ dynamicResolutionEnabled: v })}
                    />
                  )}

                  <SectionLabel>Lighting & Water</SectionLabel>
                  <SegmentedRow
                    label="Shadows"
                    options={SHADOW_CHOICES}
                    value={effectiveSettings.shadowQuality}
                    onChange={(v) => onChangeSettings({ shadowQuality: v })}
                  />
                  <ToggleRow
                    label="Foliage shadows"
                    enabled={effectiveSettings.shadowCastFoliage}
                    onChange={(v) => onChangeSettings({ shadowCastFoliage: v })}
                  />
                  <ToggleRow
                    label="Reflections"
                    enabled={effectiveSettings.reflectionEnabled}
                    onChange={(v) => onChangeSettings({ reflectionEnabled: v })}
                  />
                  {effectiveSettings.reflectionEnabled && (
                    <SliderRow
                      label="Reflection scale"
                      valueText={`${Math.round(effectiveSettings.reflectionScale * 100)}%`}
                      min={0.25}
                      max={1.25}
                      step={0.05}
                      value={effectiveSettings.reflectionScale}
                      onChange={(v) => onChangeSettings({ reflectionScale: v })}
                    />
                  )}
                  <ToggleRow
                    label="Caustics"
                    enabled={effectiveSettings.waterCausticsEnabled}
                    onChange={(v) => onChangeSettings({ waterCausticsEnabled: v })}
                  />

                  <SectionLabel>Effects</SectionLabel>
                  <ToggleRow
                    label="Ambient occlusion"
                    enabled={effectiveSettings.aoEnabled}
                    onChange={(v) => onChangeSettings({ aoEnabled: v })}
                  />
                  {effectiveSettings.aoEnabled && (
                    <SliderRow
                      label="Strength"
                      valueText={`${Math.round(effectiveSettings.aoStrength * 100)}%`}
                      min={0.1}
                      max={1.2}
                      step={0.05}
                      value={effectiveSettings.aoStrength}
                      onChange={(v) => onChangeSettings({ aoStrength: v })}
                      ariaLabel="AO strength"
                    />
                  )}
                  <ToggleRow
                    label="Sun rays"
                    enabled={effectiveSettings.godRaysEnabled}
                    onChange={(v) => onChangeSettings({ godRaysEnabled: v })}
                  />
                  {effectiveSettings.godRaysEnabled && (
                    <SliderRow
                      label="Intensity"
                      valueText={`${Math.round(effectiveSettings.godRaysStrength * 100)}%`}
                      min={0.1}
                      max={1.5}
                      step={0.05}
                      value={effectiveSettings.godRaysStrength}
                      onChange={(v) => onChangeSettings({ godRaysStrength: v })}
                      ariaLabel="Sun ray intensity"
                    />
                  )}
                  <ToggleRow
                    label="Bloom"
                    enabled={effectiveSettings.bloomEnabled}
                    onChange={(v) => onChangeSettings({ bloomEnabled: v })}
                  />
                  {effectiveSettings.bloomEnabled && (
                    <SliderRow
                      label="Intensity"
                      valueText={`${Math.round(effectiveSettings.bloomStrength * 100)}%`}
                      min={0.1}
                      max={1.8}
                      step={0.05}
                      value={effectiveSettings.bloomStrength}
                      onChange={(v) => onChangeSettings({ bloomStrength: v })}
                      ariaLabel="Bloom intensity"
                    />
                  )}
                  <ToggleRow
                    label="Sharpening"
                    enabled={effectiveSettings.sharpenEnabled}
                    onChange={(v) => onChangeSettings({ sharpenEnabled: v })}
                  />
                  {effectiveSettings.sharpenEnabled && (
                    <SliderRow
                      label="Strength"
                      valueText={`${Math.round(effectiveSettings.sharpenStrength * 100)}%`}
                      min={0}
                      max={1}
                      step={0.05}
                      value={effectiveSettings.sharpenStrength}
                      onChange={(v) => onChangeSettings({ sharpenStrength: v })}
                      ariaLabel="Sharpening strength"
                    />
                  )}
                  <ToggleRow
                    label="Lens fringe"
                    enabled={effectiveSettings.chromaticEnabled}
                    onChange={(v) => onChangeSettings({ chromaticEnabled: v })}
                  />
                  {effectiveSettings.chromaticEnabled && (
                    <SliderRow
                      label="Amount"
                      valueText={`${Math.round(effectiveSettings.chromaticStrength * 100)}%`}
                      min={0.02}
                      max={0.3}
                      step={0.02}
                      value={effectiveSettings.chromaticStrength}
                      onChange={(v) => onChangeSettings({ chromaticStrength: v })}
                      ariaLabel="Lens fringe amount"
                    />
                  )}
                  <ToggleRow
                    label="Film grain"
                    enabled={effectiveSettings.filmGrainEnabled}
                    onChange={(v) => onChangeSettings({ filmGrainEnabled: v })}
                  />
                  <ToggleRow
                    label="Lens flare"
                    enabled={effectiveSettings.lensFlareEnabled}
                    onChange={(v) => onChangeSettings({ lensFlareEnabled: v })}
                  />
                  <ToggleRow
                    label="Lens dirt"
                    enabled={effectiveSettings.lensDirtEnabled}
                    onChange={(v) => onChangeSettings({ lensDirtEnabled: v })}
                  />
                  {effectiveSettings.lensDirtEnabled && (
                    <SliderRow
                      label="Dirt amount"
                      valueText={`${Math.round(effectiveSettings.lensDirtStrength * 100)}%`}
                      min={0}
                      max={1}
                      step={0.05}
                      value={effectiveSettings.lensDirtStrength}
                      onChange={(v) => onChangeSettings({ lensDirtStrength: v })}
                      ariaLabel="Lens dirt amount"
                    />
                  )}
                  <ToggleRow
                    label="Motion blur"
                    enabled={effectiveSettings.motionBlurEnabled}
                    onChange={(v) => onChangeSettings({ motionBlurEnabled: v })}
                  />
                  {effectiveSettings.motionBlurEnabled && (
                    <SliderRow
                      label="Blur amount"
                      valueText={`${Math.round(effectiveSettings.motionBlurStrength * 100)}%`}
                      min={0}
                      max={1.2}
                      step={0.05}
                      value={effectiveSettings.motionBlurStrength}
                      onChange={(v) => onChangeSettings({ motionBlurStrength: v })}
                      ariaLabel="Motion blur amount"
                    />
                  )}
                  <ToggleRow
                    label="Depth of field"
                    enabled={effectiveSettings.dofEnabled}
                    onChange={(v) => onChangeSettings({ dofEnabled: v })}
                  />
                  {effectiveSettings.dofEnabled && (
                    <SliderRow
                      label="Aperture blur"
                      valueText={`${Math.round(effectiveSettings.dofStrength * 100)}%`}
                      min={0}
                      max={1}
                      step={0.05}
                      value={effectiveSettings.dofStrength}
                      onChange={(v) => onChangeSettings({ dofStrength: v })}
                      ariaLabel="Depth of field amount"
                    />
                  )}

                  <SectionLabel>Culling</SectionLabel>
                  <ToggleRow
                    label="Frustum culling"
                    enabled={effectiveSettings.frustumCulling}
                    onChange={(v) => onChangeSettings({ frustumCulling: v })}
                  />
                  <ToggleRow
                    label="Occlusion culling"
                    enabled={effectiveSettings.occlusionCulling}
                    onChange={(v) => onChangeSettings({ occlusionCulling: v })}
                  />
                </div>
              )}
            </div>

            {/* Quiet footer */}
            <div className="border-t border-[#f2f0ec]/12 pt-2 mt-1 text-[10.5px] text-[#ebe8e1]/44 flex items-center justify-between gap-3">
              <span className="font-data shrink-0">{rendererBackend}</span>
              <span className="font-data truncate" title={hardware.gpuLabel}>
                {hardware.gpuLabel}
              </span>
            </div>
            <div className="mt-1 flex items-center justify-between gap-3 text-[10.5px] text-[#ebe8e1]/44">
              <span>Gamepad</span>
              <span
                className={`font-data truncate ${gamepad.connected ? 'text-[#c9e6d8]/80' : ''}`}
                title={gamepad.connected ? gamepad.id : 'No gamepad detected'}
              >
                {gamepad.connected ? gamepad.id : 'Not connected'}
              </span>
            </div>
          </div>
        )}

        <div className="flex items-center gap-5 hud-text-shadow">
          <button
            type="button"
            onClick={onToggleExitBoat}
            title={
              playerState.mode === 'boat'
                ? playerState.shoreNearby
                  ? 'Step ashore and explore on foot (E)'
                  : 'Jump in for a swim (E)'
                : 'Return to boat (E)'
            }
            className="flex items-center gap-1.5 text-[12px] tracking-[0.02em] text-[#f2f0ec]/82 hover:text-[#ffffff] cursor-pointer transition-colors"
          >
            {playerState.mode === 'boat' ? (
              playerState.shoreNearby ? (
                <>
                  <Footprints className="w-3.5 h-3.5 stroke-[1.6]" />
                  <span className="whitespace-nowrap">Go ashore</span>
                </>
              ) : (
                <>
                  <Waves className="w-3.5 h-3.5 stroke-[1.6]" />
                  <span className="whitespace-nowrap">Swim</span>
                </>
              )
            ) : (
              <>
                <Anchor className="w-3.5 h-3.5 stroke-[1.6]" />
                <span className="whitespace-nowrap">
                  {playerState.canBoard ? 'Board boat' : `Boat · ${Math.round(playerState.distToBoatM)}m`}
                </span>
              </>
            )}
          </button>

          {playerState.mode === 'boat' && (
            <button
              type="button"
              onClick={onToggleAutopilot}
              title="Toggle autopilot cruise (P)"
              aria-pressed={autopilot}
              className={`flex items-center gap-1.5 text-[12px] tracking-[0.02em] cursor-pointer transition-colors ${
                autopilot ? 'text-[#ffffff]' : 'text-[#f2f0ec]/72 hover:text-[#ffffff]'
              }`}
            >
              <Compass className={`w-3.5 h-3.5 stroke-[1.6] ${autopilot ? 'text-[#c9e6d8]' : ''}`} />
              <span className={`whitespace-nowrap ${autopilot ? 'underline underline-offset-4' : ''}`}>Cruise</span>
            </button>
          )}

          {playerState.mode === 'boat' && (
            <button
              type="button"
              onClick={onCycleCamera}
              title="Cycle perspective (C)"
              className="flex items-center gap-1.5 text-[12px] tracking-[0.02em] text-[#f2f0ec]/82 hover:text-[#ffffff] cursor-pointer transition-colors"
            >
              <Camera className="w-3.5 h-3.5 stroke-[1.6]" />
              <span className="whitespace-nowrap">{CAMERA_LABEL[cameraMode]}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => onJournalOpenChange(!journalOpen)}
            title="Trail notes journal (N)"
            aria-label="Open trail notes journal"
            className="relative flex items-center gap-1 text-[#f2f0ec]/82 hover:text-[#ffffff] cursor-pointer transition-colors"
          >
            <BookOpen className="w-4 h-4 stroke-[1.6]" />
            {notesState.total > 0 && (
              <span className="font-data text-[10px] text-[#e8e5de]/60">
                {notesState.collected}/{notesState.total}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => onAlbumOpenChange(!albumOpen)}
            title="Photo album (V)"
            aria-label="Open photo album"
            className="relative flex items-center gap-1 text-[#f2f0ec]/82 hover:text-[#ffffff] cursor-pointer transition-colors"
          >
            <Images className="w-4 h-4 stroke-[1.6]" />
            {albumPhotos.length > 0 && (
              <span className="font-data text-[10px] text-[#e8e5de]/60">{albumPhotos.length}</span>
            )}
          </button>

          <button
            type="button"
            onClick={onToggleMute}
            title={muted ? 'Unmute audio (M)' : 'Mute audio (M)'}
            aria-label={muted ? 'Unmute audio' : 'Mute audio'}
            className="text-[#f2f0ec]/82 hover:text-[#ffffff] cursor-pointer transition-colors"
          >
            {muted ? <VolumeX className="w-4 h-4 stroke-[1.6]" /> : <Volume2 className="w-4 h-4 stroke-[1.6]" />}
          </button>

          <button
            type="button"
            onClick={() => setSettingsOpen((prev) => !prev)}
            title="Settings"
            aria-label="Toggle settings"
            className={`cursor-pointer transition-colors ${
              settingsOpen ? 'text-[#ffffff]' : 'text-[#f2f0ec]/82 hover:text-[#ffffff]'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5 stroke-[1.6]" />
          </button>
        </div>
      </div>

      {/* Minimal real-time culling & LoD readout (ONLY shown during Wireframe mode) */}
      {wireframeMode && hudVisible && (
        <div className="fixed bottom-5 left-1/2 -translate-x-1/2 bg-[#0a1014]/92 border border-[#f2f0ec]/18 px-3.5 py-2 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[10.5px] font-data text-[#e5e2db]/82 max-w-[92vw]">
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-2 h-2 bg-[#3ee69a]" />
            LOD0 {cullingStats.lod0}
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-2 h-2 bg-[#f2b84b]" />
            LOD1 {cullingStats.lod1}
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block w-2 h-2 bg-[#b48cff]" />
            LOD2 {cullingStats.lod2}
          </span>
          <span className="text-[#ebe8e1]/35">|</span>
          <span>Frustum {cullingStats.frustumCulled}</span>
          <span>Occluded {cullingStats.occlusionCulled}</span>
          {cullingStats.distanceCulled > 0 && <span>Dist {cullingStats.distanceCulled}</span>}
          <span className="text-[#f6f4ef]">
            {cullingStats.visible}/{cullingStats.total}{' '}
            ({cullingStats.total > 0 ? Math.round(((cullingStats.total - cullingStats.visible) / cullingStats.total) * 100) : 0}% culled)
          </span>
        </div>
      )}

      {/* Discreet touch-only controls */}
      {isTouchDevice && hudVisible && (
        <div className="pointer-events-auto fixed bottom-16 inset-x-6 flex items-end justify-between">
          <div className="flex gap-2">
            <button
              type="button"
              onPointerDown={() => onTouchSteer(-1)}
              onPointerUp={() => onTouchSteer(0)}
              onPointerLeave={() => onTouchSteer(0)}
              className="w-11 h-11 bg-[#11171a]/45 border border-[#f2f0ec]/20 text-[#f2f0ec]/80 text-sm"
              aria-label="Steer port"
            >
              ‹
            </button>
            <button
              type="button"
              onPointerDown={() => onTouchSteer(1)}
              onPointerUp={() => onTouchSteer(0)}
              onPointerLeave={() => onTouchSteer(0)}
              className="w-11 h-11 bg-[#11171a]/45 border border-[#f2f0ec]/20 text-[#f2f0ec]/80 text-sm"
              aria-label="Steer starboard"
            >
              ›
            </button>
          </div>
          <div className="flex flex-col gap-2">
            <button
              type="button"
              onPointerDown={() => onTouchThrottle(1)}
              onPointerUp={() => onTouchThrottle(0)}
              onPointerLeave={() => onTouchThrottle(0)}
              className="w-11 h-11 bg-[#11171a]/45 border border-[#f2f0ec]/20 text-[#f2f0ec]/80 text-sm"
              aria-label="Throttle forward"
            >
              ▲
            </button>
            <button
              type="button"
              onPointerDown={() => onTouchThrottle(-0.6)}
              onPointerUp={() => onTouchThrottle(0)}
              onPointerLeave={() => onTouchThrottle(0)}
              className="w-11 h-11 bg-[#11171a]/45 border border-[#f2f0ec]/20 text-[#f2f0ec]/80 text-sm"
              aria-label="Throttle reverse"
            >
              ▼
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
