import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Camera,
  Compass,
  Download,
  Gamepad2,
  Images,
  Play,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
  Volume2,
  VolumeX,
  Waves,
  X,
} from 'lucide-react';
import { LOCATIONS, LocationId } from './locations';
import { CameraMode } from './boat';
import { GameMode, PlayerHudState } from './main.ts';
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

export type PauseMenuTab = 'settings' | 'journal' | 'photos' | 'places' | 'guide';

export interface PauseMenuProps {
  activeTab: PauseMenuTab;
  onChangeTab: (tab: PauseMenuTab) => void;
  onResume: () => void;
  activeLocation: LocationId;
  onSelectLocation: (id: LocationId) => void;
  gameMode: GameMode;
  onChangeMode: () => void;
  exploration: ExplorationHudState;
  objectives: ObjectivesHudState;
  onTrackObjective: (id: string) => void;
  notesState: TrailNotesHudState;
  onReadNote: (note: CollectedTrailNote) => void;
  albumPhotos: AlbumPhoto[];
  onRemoveAlbumPhoto: (id: string) => void;
  onClearAlbum: () => void;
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
  sunShift: number;
  onChangeSunShift: (val: number) => void;
  weatherMode: WeatherMode;
  onChangeWeather: (mode: WeatherMode) => void;
  liveWeatherEnabled: boolean;
  liveWeather: LiveWeatherState;
  onToggleLiveWeather: () => void;
  onRefreshLiveWeather: () => void;
  muted: boolean;
  onToggleMute: () => void;
  autopilot: boolean;
  onToggleAutopilot: () => void;
  cameraMode: CameraMode;
  onCycleCamera: () => void;
  playerState: PlayerHudState;
  gamepad: { connected: boolean; id: string };
  rendererBackend: 'WebGPU';
}

const CAMERA_LABEL: Record<CameraMode, string> = {
  helm: 'First person',
  chase: 'Chase',
  free: 'Free',
};

const PRESET_CHOICES: GraphicsPresetId[] = ['auto', 'low', 'medium', 'high', 'ultra'];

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
  'alpine-lake': 'Mirror-calm granite basin',
  'misty-cove': 'Pine-scented fog and dark water',
  'dolomite-fjord': 'Pale limestone walls and turquoise dawn',
  'cypress-bayou': 'Spanish moss and cypress knees',
  'reed-slough': 'Low golden sun over endless reeds',
  'dusk-lagoon': 'Lotus pads and fireflies at violet dusk',
  'frostpeak-basin': 'Snowbound peaks and drifting flurries',
  'eaglehorn-peak': 'Alpine tarn beneath a climbable granite spire',
  'sunken-caldera': 'Volcanic crater lake ringed by a misty rim',
  'redstone-gorge': 'Red sandstone canyon with hidden mesa overlooks',
};

const TABS: Array<{ id: PauseMenuTab; label: string; icon: React.FC<{ className?: string }> }> = [
  { id: 'settings', label: 'Settings', icon: SlidersHorizontal },
  { id: 'journal', label: 'Journal', icon: BookOpen },
  { id: 'photos', label: 'Photographs', icon: Images },
  { id: 'places', label: 'Places', icon: Compass },
  { id: 'guide', label: 'Guide', icon: Gamepad2 },
];

const SectionLabel: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="pb-1 pt-3 text-[9.5px] uppercase tracking-[0.16em] text-[#ebe8e1]/38">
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
    className="group flex w-full cursor-pointer items-center justify-between py-1.5"
  >
    <span className="text-[#ebe8e1]/76 transition-colors group-hover:text-[#f6f4ef]">{label}</span>
    <span className="flex items-center gap-2 font-data text-[10.5px]">
      <span
        className={`inline-block h-1.5 w-1.5 transition-colors ${
          enabled ? 'bg-[#f6f4ef]' : 'bg-[#ebe8e1]/22'
        }`}
      />
      <span className={enabled ? 'text-[#f6f4ef]' : 'text-[#ebe8e1]/42'}>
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
      <span className="shrink-0 text-[#ebe8e1]/76">{label}</span>
      <div className="flex items-center gap-2.5">
        {options.map((opt) => (
          <button
            key={String(opt.id)}
            type="button"
            onClick={() => onChange(opt.id)}
            className={`cursor-pointer text-[10.5px] transition-colors ${
              value === opt.id
                ? 'text-[#f6f4ef] underline underline-offset-4'
                : 'text-[#ebe8e1]/44 hover:text-[#ebe8e1]/85'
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
    <div className="mb-1.5 flex items-center justify-between">
      <span className="text-[#ebe8e1]/76">{label}</span>
      <span className="font-data text-[10.5px] text-[#ebe8e1]/52">{valueText}</span>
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

const PanelHeading: React.FC<{ title: string; subtitle?: string }> = ({ title, subtitle }) => (
  <div className="mb-4 border-b border-[#f2f0ec]/10 pb-3">
    <h2 className="text-[18px] font-normal tracking-[0.03em] text-[#f6f4ef]">{title}</h2>
    {subtitle && <div className="mt-1 text-[11px] text-[#e8e5de]/48">{subtitle}</div>}
  </div>
);

const SettingsTab: React.FC<PauseMenuProps> = ({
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
  sunShift,
  onChangeSunShift,
  weatherMode,
  onChangeWeather,
  liveWeatherEnabled,
  liveWeather,
  onToggleLiveWeather,
  onRefreshLiveWeather,
  rendererBackend,
}) => (
  <div>
    <PanelHeading title="Settings" subtitle="Rendering, weather, quality and performance." />
    <div className="grid gap-x-8 gap-y-1 md:grid-cols-2">
      <div>
        <SectionLabel>Quality</SectionLabel>
        <div className="pb-2">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-[11.5px] font-medium tracking-[0.01em] text-[#ebe8e1]/90">Preset</span>
            <div className="flex items-center gap-2.5 font-data text-[10.5px] text-[#ebe8e1]/50">
              <span>{currentFps} fps</span>
              {graphicsPreset === 'custom' && (
                <button
                  type="button"
                  onClick={() => onSelectPreset('auto')}
                  className="cursor-pointer font-sans text-[#ebe8e1]/65 underline underline-offset-4 hover:text-[#f6f4ef]"
                >
                  Reset
                </button>
              )}
            </div>
          </div>
          <div className="grid grid-cols-5 gap-2">
            {PRESET_CHOICES.map((preset) => {
              const selected = graphicsPreset === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={() => onSelectPreset(preset)}
                  className={`cursor-pointer py-0.5 text-left text-[11px] transition-colors ${
                    selected
                      ? 'font-medium text-[#f6f4ef] underline underline-offset-4'
                      : 'text-[#ebe8e1]/46 hover:text-[#ebe8e1]/85'
                  }`}
                >
                  {PRESET_LABELS[preset]}
                </button>
              );
            })}
          </div>
          <div className="mt-1.5 flex items-center gap-3 font-data text-[10px] text-[#ebe8e1]/42">
            <span>
              {graphicsPreset === 'auto'
                ? `Auto: ${PRESET_LABELS[activeTier]}`
                : graphicsPreset === 'custom'
                  ? 'Custom'
                  : PRESET_LABELS[graphicsPreset]}
            </span>
            {effectiveSettings.aaMode === 'taa' && (
              <span>TAA {Math.round(renderScale * 100)}%</span>
            )}
          </div>
        </div>

        <SectionLabel>World &amp; Atmosphere</SectionLabel>
        <ToggleRow
          label="Real-time weather"
          enabled={liveWeatherEnabled}
          onChange={onToggleLiveWeather}
        />
        {liveWeatherEnabled && (
          <div className="py-1.5">
            <div className="mb-1 flex items-center justify-between">
              <span className="text-[#ebe8e1]/76">Live weather</span>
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
                <div className="mt-0.5 text-[10px] text-[#e8e5de]/50">{liveWeather.data.placeName}</div>
                <div className="mt-0.5 text-[9.5px] text-[#e8e5de]/35">
                  Updated{' '}
                  {new Date(liveWeather.data.fetchedAt).toLocaleTimeString([], {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}{' '}
                  from Open-Meteo
                </div>
              </div>
            ) : liveWeather.status === 'loading' ? (
              <div className="text-[10.5px] text-[#e8e5de]/50">Fetching live conditions…</div>
            ) : liveWeather.status === 'error' ? (
              <div className="text-[10.5px] leading-relaxed text-[#e8b0a0]/75">
                {liveWeather.error}. Using manual weather below.
              </div>
            ) : (
              <div className="text-[10.5px] text-[#e8e5de]/50">Waiting for live conditions…</div>
            )}
          </div>
        )}
        {(!liveWeatherEnabled || liveWeather.status !== 'ready') && (
          <div className="py-1.5">
            <div className="mb-1 text-[#ebe8e1]/76">Weather</div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {WEATHER_CHOICES.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChangeWeather(opt.id)}
                  className={`cursor-pointer text-[10.5px] transition-colors ${
                    weatherMode === opt.id
                      ? 'text-[#f6f4ef] underline underline-offset-4'
                      : 'text-[#ebe8e1]/44 hover:text-[#ebe8e1]/85'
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
        <ToggleRow label="Wireframe" enabled={wireframeMode} onChange={onToggleWireframe} />
        {wireframeMode && (
          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 border border-[#f2f0ec]/10 bg-black/20 px-2.5 py-2 font-data text-[9.5px] text-[#e5e2db]/70">
            <span>LOD0 {cullingStats.lod0}</span>
            <span>LOD1 {cullingStats.lod1}</span>
            <span>LOD2 {cullingStats.lod2}</span>
            <span>Frustum {cullingStats.frustumCulled}</span>
            <span>Occluded {cullingStats.occlusionCulled}</span>
            <span>
              Visible {cullingStats.visible}/{cullingStats.total}
            </span>
          </div>
        )}

        <SectionLabel>Lighting &amp; Water</SectionLabel>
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
      </div>

      <div>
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

        <SectionLabel>Lens &amp; Optics</SectionLabel>
        <ToggleRow
          label="Ambient occlusion"
          enabled={effectiveSettings.aoEnabled}
          onChange={(v) => onChangeSettings({ aoEnabled: v })}
        />
        {effectiveSettings.aoEnabled && (
          <SliderRow
            label="AO strength"
            valueText={`${Math.round(effectiveSettings.aoStrength * 100)}%`}
            min={0.1}
            max={1.2}
            step={0.05}
            value={effectiveSettings.aoStrength}
            onChange={(v) => onChangeSettings({ aoStrength: v })}
          />
        )}
        <ToggleRow
          label="Sun rays"
          enabled={effectiveSettings.godRaysEnabled}
          onChange={(v) => onChangeSettings({ godRaysEnabled: v })}
        />
        {effectiveSettings.godRaysEnabled && (
          <SliderRow
            label="Sun ray intensity"
            valueText={`${Math.round(effectiveSettings.godRaysStrength * 100)}%`}
            min={0.1}
            max={1.5}
            step={0.05}
            value={effectiveSettings.godRaysStrength}
            onChange={(v) => onChangeSettings({ godRaysStrength: v })}
          />
        )}
        <ToggleRow
          label="Bloom"
          enabled={effectiveSettings.bloomEnabled}
          onChange={(v) => onChangeSettings({ bloomEnabled: v })}
        />
        {effectiveSettings.bloomEnabled && (
          <SliderRow
            label="Bloom intensity"
            valueText={`${Math.round(effectiveSettings.bloomStrength * 100)}%`}
            min={0.1}
            max={1.8}
            step={0.05}
            value={effectiveSettings.bloomStrength}
            onChange={(v) => onChangeSettings({ bloomStrength: v })}
          />
        )}
        <ToggleRow
          label="Sharpening"
          enabled={effectiveSettings.sharpenEnabled}
          onChange={(v) => onChangeSettings({ sharpenEnabled: v })}
        />
        {effectiveSettings.sharpenEnabled && (
          <SliderRow
            label="Sharpen strength"
            valueText={`${Math.round(effectiveSettings.sharpenStrength * 100)}%`}
            min={0}
            max={1}
            step={0.05}
            value={effectiveSettings.sharpenStrength}
            onChange={(v) => onChangeSettings({ sharpenStrength: v })}
          />
        )}
        <ToggleRow
          label="Lens fringe"
          enabled={effectiveSettings.chromaticEnabled}
          onChange={(v) => onChangeSettings({ chromaticEnabled: v })}
        />
        {effectiveSettings.chromaticEnabled && (
          <SliderRow
            label="Fringe amount"
            valueText={`${Math.round(effectiveSettings.chromaticStrength * 100)}%`}
            min={0.02}
            max={0.3}
            step={0.02}
            value={effectiveSettings.chromaticStrength}
            onChange={(v) => onChangeSettings({ chromaticStrength: v })}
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

        <div className="mt-4 border-t border-[#f2f0ec]/10 pt-3 text-[9.5px] leading-relaxed text-[#ebe8e1]/34">
          <div className="flex items-center justify-between gap-3">
            <span className="font-data">{rendererBackend}</span>
            <span className="truncate font-data" title={hardware.gpuLabel}>
              {hardware.gpuLabel.replace(/\s*·\s*/g, ' / ')}
            </span>
          </div>
        </div>
      </div>
    </div>
  </div>
);

const JournalTab: React.FC<PauseMenuProps> = ({
  activeLocation,
  gameMode,
  exploration,
  objectives,
  onTrackObjective,
  notesState,
  onReadNote,
}) => {
  const activeLoc = LOCATIONS.find((l) => l.id === activeLocation) ?? LOCATIONS[0];
  return (
    <div>
      <PanelHeading title="Journey journal" subtitle={activeLoc.name} />
      <div className="grid gap-x-8 gap-y-6 md:grid-cols-2">
        <div>
          <SectionLabel>Expedition</SectionLabel>
          {gameMode === 'objective' && objectives.totalCount > 0 ? (
            <div>
              <div className="mb-2 flex items-center justify-between text-[11px] text-[#e8e5de]/55">
                <span className="uppercase tracking-[0.14em]">Objectives</span>
                <span className="font-data">
                  {objectives.completedCount}/{objectives.totalCount}
                </span>
              </div>
              {objectives.trackedName && (
                <div className="mb-3 border border-[#f2f0ec]/10 bg-[#f2f0ec]/[0.03] px-3 py-2.5">
                  <div className="flex items-center justify-between gap-2 text-[12px] text-[#f2f0ec]/88">
                    <span className="truncate">{objectives.trackedName}</span>
                    {objectives.trackedDist > 0 && (
                      <span className="flex shrink-0 items-center gap-1 font-data text-[10.5px] text-[#e8e5de]/55">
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
                  {objectives.trackedProgressText && (
                    <div className="mt-0.5 text-[10.5px] text-[#e8e5de]/52">
                      {objectives.trackedProgressText}
                    </div>
                  )}
                </div>
              )}
              <div className="space-y-1">
                {objectives.objectives.map((o) => {
                  const active = o.id === objectives.trackedId;
                  return (
                    <button
                      key={o.id}
                      type="button"
                      onClick={() => onTrackObjective(o.id)}
                      title={o.description}
                      className={`flex w-full cursor-pointer items-start gap-2.5 px-2 py-2 text-left transition-colors ${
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
                              ? 'text-[#e8e5de]/45 line-through'
                              : active
                                ? 'text-[#f6f4ef]'
                                : 'text-[#e8e5de]/76'
                          }`}
                        >
                          {o.title}
                        </span>
                        <span
                          className={`block truncate text-[10px] ${
                            o.completed ? 'text-[#e8e5de]/32' : 'text-[#e8e5de]/44'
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
            <div className="text-[11px] leading-relaxed text-[#e8e5de]/48">
              Free-roam exploration mode. Discover named landmarks around {activeLoc.name} at your own pace.
            </div>
          )}

          <div className="mt-4 border-t border-[#f2f0ec]/10 pt-3">
            <SectionLabel>Landmarks</SectionLabel>
            {exploration.total > 0 ? (
              <div>
                <div className="font-data text-[11px] uppercase tracking-[0.14em] text-[#e8e5de]/55">
                  Explored {exploration.discovered}/{exploration.total}
                </div>
                {exploration.nearestName && (
                  <div className="mt-1.5 flex items-center gap-1.5 text-[11.5px] text-[#f2f0ec]/80">
                    <span
                      className="inline-block text-[10px] leading-none text-[#d8e7dd]/85"
                      style={{ transform: `rotate(${exploration.nearestBearing}rad)` }}
                      aria-hidden="true"
                    >
                      ▲
                    </span>
                    <span>{exploration.nearestName}</span>
                    <span className="font-data text-[10.5px] text-[#e8e5de]/50">
                      {Math.round(exploration.nearestDist)} m
                    </span>
                  </div>
                )}
              </div>
            ) : (
              <div className="text-[11px] text-[#e8e5de]/45">No landmark data for this area.</div>
            )}
          </div>
        </div>

        <div>
          <SectionLabel>Trail notes</SectionLabel>
          <div className="mb-2 flex items-center justify-between gap-3 text-[11px] text-[#e8e5de]/55">
            <span className="uppercase tracking-[0.14em]">Collected</span>
            <span className="flex items-center gap-3 font-data">
              <span>{notesState.collected}/{notesState.total}</span>
              <span className="text-[#e8e5de]/35">
                All areas {notesState.collectedAll}/{notesState.totalAll}
              </span>
            </span>
          </div>
          <div className="space-y-2">
            {notesState.notes.map((note, index) =>
              note.collected ? (
                <button
                  key={note.id}
                  type="button"
                  onClick={() => onReadNote({ ...note, locationName: activeLoc.name })}
                  className="block w-full cursor-pointer border border-[#f2f0ec]/12 bg-[#f2f0ec]/[0.03] px-3.5 py-2.5 text-left transition-colors hover:border-[#f2f0ec]/35 hover:bg-[#f2f0ec]/[0.06]"
                >
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="text-[12px] text-[#f6f4ef]">{note.title}</span>
                    <span className="font-data text-[9.5px] text-[#e8e5de]/35">0{index + 1}</span>
                  </div>
                  <div className="mt-1 line-clamp-1 text-[10.5px] text-[#e8e5de]/46">{note.body}</div>
                </button>
              ) : (
                <div
                  key={note.id}
                  className="border border-dashed border-[#f2f0ec]/10 px-3.5 py-2.5 text-[#e8e5de]/32"
                >
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="text-[11.5px] tracking-[0.02em]">Undiscovered trail note</span>
                    <span className="font-data text-[9.5px]">0{index + 1}</span>
                  </div>
                  <div className="mt-1 text-[10px]">
                    Look near the shoreline, the grove and the high ground.
                  </div>
                </div>
              )
            )}
            {notesState.notes.length === 0 && (
              <div className="py-6 text-center text-[11.5px] text-[#e8e5de]/45">
                No trail notes recorded for this area yet.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

const PhotosTab: React.FC<PauseMenuProps> = ({
  albumPhotos,
  onRemoveAlbumPhoto,
  onClearAlbum,
}) => {
  const [selectedPhotoId, setSelectedPhotoId] = useState<string | null>(null);
  const selectedPhoto = albumPhotos.find((p) => p.id === selectedPhotoId) ?? null;

  useEffect(() => {
    if (!albumPhotos.some((p) => p.id === selectedPhotoId)) setSelectedPhotoId(null);
  }, [albumPhotos, selectedPhotoId]);

  return (
    <div>
      <PanelHeading
        title="Photographs"
        subtitle={`${albumPhotos.length} of 12 saved locally`}
      />
      {selectedPhoto ? (
        <div className="flex flex-col gap-5 md:flex-row">
          <div className="flex min-w-0 flex-1 items-center justify-center bg-black/40 p-2">
            <img
              src={selectedPhoto.image}
              alt={selectedPhoto.title}
              className="max-h-[60vh] w-auto max-w-full object-contain"
            />
          </div>
          <div className="flex w-full shrink-0 flex-col justify-between gap-4 md:w-60">
            <div>
              <button
                type="button"
                onClick={() => setSelectedPhotoId(null)}
                className="mb-3 inline-flex cursor-pointer items-center gap-1.5 text-[10px] uppercase tracking-[0.14em] text-[#e8e5de]/55 hover:text-[#f6f4ef]"
              >
                <ArrowLeft className="h-3.5 w-3.5" /> All photographs
              </button>
              <div className="text-[15px] tracking-[0.02em] text-[#f6f4ef]">{selectedPhoto.title}</div>
              <div className="mt-1 text-[11.5px] leading-relaxed text-[#e8e5de]/60">
                {selectedPhoto.note}
              </div>
              <div className="mt-3 space-y-1 font-data text-[10px] text-[#e8e5de]/42">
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
                className="inline-flex items-center gap-1.5 border border-[#f2f0ec]/22 px-3 py-1.5 text-[10.5px] text-[#f2f0ec]/85 transition-colors hover:border-[#f2f0ec]/50 hover:text-[#ffffff]"
              >
                <Download className="h-3.5 w-3.5" /> Download
              </a>
              <button
                type="button"
                onClick={() => {
                  onRemoveAlbumPhoto(selectedPhoto.id);
                  setSelectedPhotoId(null);
                }}
                className="inline-flex cursor-pointer items-center gap-1.5 px-1 py-1.5 text-[10.5px] text-[#e8a0a0]/80 transition-colors hover:text-[#ffb4b4]"
              >
                <Trash2 className="h-3.5 w-3.5" /> Delete
              </button>
            </div>
          </div>
        </div>
      ) : albumPhotos.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 py-16 text-center">
          <Images className="h-6 w-6 stroke-[1.2] text-[#e8e5de]/30" />
          <div className="text-[13px] text-[#e8e5de]/65">No photographs yet</div>
          <div className="max-w-sm text-[11px] leading-relaxed text-[#e8e5de]/42">
            Press Z to raise the field camera, frame wildlife and press F to capture it, or press F
            anywhere for a landscape shot.
          </div>
        </div>
      ) : (
        <>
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
                  <div className="truncate text-[10px] text-[#e8e5de]/42">{photo.locationName}</div>
                </div>
              </button>
            ))}
          </div>
          <div className="mt-4 flex justify-end border-t border-[#f2f0ec]/10 pt-3">
            <button
              type="button"
              onClick={() => {
                if (window.confirm('Delete every saved photograph?')) {
                  onClearAlbum();
                  setSelectedPhotoId(null);
                }
              }}
              className="cursor-pointer text-[10.5px] text-[#e8a0a0]/70 transition-colors hover:text-[#ffb4b4]"
            >
              Clear album
            </button>
          </div>
        </>
      )}
    </div>
  );
};

const PlacesTab: React.FC<PauseMenuProps> = ({
  activeLocation,
  onSelectLocation,
  exploration,
  notesState,
}) => (
  <div>
    <PanelHeading title="Places" subtitle="Ten selectable wilderness locations." />
    <div className="grid gap-2.5 sm:grid-cols-2">
      {LOCATIONS.map((loc, index) => {
        const active = loc.id === activeLocation;
        return (
          <button
            key={loc.id}
            type="button"
            onClick={() => onSelectLocation(loc.id)}
            className={`cursor-pointer border px-4 py-3 text-left transition-colors ${
              active
                ? 'border-[#f2f0ec]/40 bg-[#f2f0ec]/[0.07]'
                : 'border-[#f2f0ec]/12 bg-[#f2f0ec]/[0.02] hover:border-[#f2f0ec]/30 hover:bg-[#f2f0ec]/[0.05]'
            }`}
          >
            <div className="flex items-baseline justify-between gap-3">
              <span className={`text-[12.5px] ${active ? 'text-[#f6f4ef]' : 'text-[#f2f0ec]/86'}`}>
                {loc.name}
              </span>
              <span className="font-data text-[9.5px] text-[#e8e5de]/32">0{index + 1}</span>
            </div>
            <div className="mt-1 text-[10.5px] text-[#e8e5de]/45">{LOCATION_BLURBS[loc.id]}</div>
            {active && (
              <div className="mt-2 flex gap-4 font-data text-[9.5px] uppercase tracking-[0.12em] text-[#e8e5de]/40">
                <span>
                  Landmarks {exploration.discovered}/{exploration.total}
                </span>
                <span>
                  Notes {notesState.collected}/{notesState.total}
                </span>
              </div>
            )}
          </button>
        );
      })}
    </div>
  </div>
);

const GuideTab: React.FC<{ gamepad: { connected: boolean; id: string } }> = ({ gamepad }) => {
  const padRows: Array<[string, string]> = [
    ['Left stick / D-pad', 'Move or steer'],
    ['Right stick', 'Look'],
    ['RT / LT', 'Throttle'],
    ['A', 'Jump or brake'],
    ['B', 'Dive'],
    ['X', 'Go ashore or board boat'],
    ['Y', 'Field camera'],
    ['RB', 'Photograph'],
    ['LB', 'Sprint or fast climb'],
    ['Back', 'Cycle camera'],
    ['Start', 'Pause menu'],
  ];
  const rows: Array<[string, string, string]> = [
    ['W A S D / arrows', 'Throttle, reverse, steer', 'Walk / climb / swim'],
    ['Mouse', 'Look (click canvas to capture, L toggles cursor)', 'Look'],
    ['Z / F / V', 'Zoom, photograph, album', 'Zoom, photograph, album'],
    ['N', 'Trail notes journal', 'Trail notes journal'],
    ['B', '—', 'Build/rest at camp (Objective mode)'],
    ['Space', 'Brake', 'Jump / pull up / swim up'],
    ['Ctrl / Q', '—', 'Dive underwater'],
    ['Shift', '—', 'Sprint / quick-climb / fast swim'],
    ['C', 'Cycle camera', '—'],
    ['E', 'Go ashore / swim', 'Board boat when close'],
    ['P', 'Autopilot cruise', '—'],
    ['M / H', 'Mute / toggle HUD', 'Mute / toggle HUD'],
    ['1–9', 'Switch location', 'Switch location'],
    ['Esc', 'Pause menu', 'Pause menu'],
  ];
  return (
    <div>
      <PanelHeading
        title="Guide"
        subtitle={gamepad.connected ? 'Controls, field craft and accessibility. Gamepad connected.' : 'Controls, field craft and accessibility.'}
      />
      <div className="grid gap-x-8 gap-y-6 md:grid-cols-2">
        <div>
          <SectionLabel>Keyboard &amp; mouse</SectionLabel>
          <div className="space-y-1">
            {rows.map(([keys, boat, foot]) => (
              <div
                key={keys}
                className="grid grid-cols-[7.5rem_1fr] gap-3 border-b border-[#f2f0ec]/[0.06] py-1.5 text-[10.5px]"
              >
                <span className="font-data text-[#f2f0ec]/85">{keys}</span>
                <span className="text-[#e8e5de]/58">
                  {boat === foot ? (
                    boat
                  ) : (
                    <>
                      {boat}
                      <span className="block text-[#e8e5de]/38">{foot}</span>
                    </>
                  )}
                </span>
              </div>
            ))}
          </div>
        </div>
        <div>
          <SectionLabel>Gamepad</SectionLabel>
          <div className="space-y-1">
            {padRows.map(([key, action]) => (
              <div
                key={key}
                className="grid grid-cols-[7.5rem_1fr] gap-3 border-b border-[#f2f0ec]/[0.06] py-1.5 text-[10.5px]"
              >
                <span className="font-data text-[#f2f0ec]/85">{key}</span>
                <span className="text-[#e8e5de]/58">{action}</span>
              </div>
            ))}
          </div>
          <SectionLabel>Field craft</SectionLabel>
          <div className="space-y-2 text-[10.5px] leading-relaxed text-[#e8e5de]/55">
            <p>
              Click the scene to capture the mouse. Press Esc at any time to open this pause menu; the
              simulation freezes while it is open.
            </p>
            <p>
              Use the field camera (Z) to frame wildlife and press F to photograph it. Landscape shots
              work too. Photos show up in Photographs.
            </p>
            <p>
              Glowing pages near shorelines, groves and high ground are trail notes; walk close to
              collect them and read them in the Journal.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};

export const PauseMenu: React.FC<PauseMenuProps> = (props) => {
  const {
    activeTab,
    onChangeTab,
    onResume,
    activeLocation,
    onChangeMode,
    muted,
    onToggleMute,
    autopilot,
    onToggleAutopilot,
    cameraMode,
    onCycleCamera,
    playerState,
  } = props;
  const activeLoc = LOCATIONS.find((l) => l.id === activeLocation) ?? LOCATIONS[0];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        e.preventDefault();
        onResume();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onResume]);

  return (
    <div
      className="pointer-events-auto fixed inset-0 z-40 flex items-center justify-center bg-[#070b0d]/78 px-3 py-3 backdrop-blur-md sm:px-8 sm:py-8"
      role="dialog"
      aria-modal="true"
      aria-label="Pause menu"
    >
      <div className="flex max-h-[92vh] w-full max-w-6xl overflow-hidden border border-[#f2f0ec]/14 bg-[#0d1316]/92 text-[#ebe8e1] shadow-2xl">
        <aside className="flex w-52 shrink-0 flex-col justify-between border-r border-[#f2f0ec]/10 bg-[#090e11]/75 px-4 py-5 sm:w-56">
          <div>
            <div className="text-[9.5px] uppercase tracking-[0.32em] text-[#e8e5de]/42">
              Stillwater
            </div>
            <div className="mt-1.5 text-[15px] tracking-[0.03em] text-[#f6f4ef]">{activeLoc.name}</div>

            <button
              type="button"
              onClick={onResume}
              className="mt-6 flex w-full cursor-pointer items-center gap-2 border border-[#f2f0ec]/22 bg-[#f2f0ec]/[0.06] px-3 py-2 text-left text-[12px] tracking-[0.02em] text-[#f6f4ef] transition-colors hover:border-[#f2f0ec]/45 hover:bg-[#f2f0ec]/[0.1]"
            >
              <Play className="h-3.5 w-3.5 stroke-[1.6]" />
              Resume
              <span className="ml-auto font-data text-[9px] text-[#e8e5de]/38">Esc</span>
            </button>

            <nav className="mt-4 space-y-1" aria-label="Pause menu sections">
              {TABS.map((tab) => {
                const Icon = tab.icon;
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => onChangeTab(tab.id)}
                    className={`flex w-full cursor-pointer items-center gap-2.5 px-2.5 py-2 text-left text-[11.5px] transition-colors ${
                      active
                        ? 'bg-[#f2f0ec]/[0.08] text-[#f6f4ef]'
                        : 'text-[#e8e5de]/58 hover:bg-[#f2f0ec]/[0.04] hover:text-[#f2f0ec]/90'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5 stroke-[1.5]" />
                    {tab.label}
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="space-y-3">
            <div className="flex items-center gap-4 text-[#f2f0ec]/72">
              {playerState.mode === 'boat' && (
                <>
                  <button
                    type="button"
                    onClick={onCycleCamera}
                    title="Cycle camera (C)"
                    className="flex cursor-pointer items-center gap-1.5 text-[10.5px] transition-colors hover:text-white"
                  >
                    <Camera className="h-3.5 w-3.5 stroke-[1.6]" />
                    {CAMERA_LABEL[cameraMode]}
                  </button>
                  <button
                    type="button"
                    onClick={onToggleAutopilot}
                    title="Autopilot cruise (P)"
                    aria-pressed={autopilot}
                    className={`flex cursor-pointer items-center gap-1 text-[10.5px] transition-colors hover:text-white ${
                      autopilot ? 'text-white underline underline-offset-4' : ''
                    }`}
                  >
                    <Waves className="h-3.5 w-3.5 stroke-[1.6]" />
                    Cruise
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={onToggleMute}
                aria-label={muted ? 'Unmute audio' : 'Mute audio'}
                title={muted ? 'Unmute audio (M)' : 'Mute audio (M)'}
                className="ml-auto cursor-pointer transition-colors hover:text-white"
              >
                {muted ? (
                  <VolumeX className="h-4 w-4 stroke-[1.6]" />
                ) : (
                  <Volume2 className="h-4 w-4 stroke-[1.6]" />
                )}
              </button>
            </div>

            <button
              type="button"
              onClick={onChangeMode}
              className="w-full cursor-pointer border border-[#f2f0ec]/12 px-2.5 py-2 text-left text-[10.5px] text-[#e8e5de]/58 transition-colors hover:border-[#f2f0ec]/30 hover:text-[#f2f4ef]"
            >
              Change journey mode
            </button>


          </div>
        </aside>

        <main className="pause-scroll min-w-0 flex-1 overflow-y-auto px-5 py-5 text-[11.5px] sm:px-8 sm:py-6">
          {activeTab === 'settings' && <SettingsTab {...props} />}
          {activeTab === 'journal' && <JournalTab {...props} />}
          {activeTab === 'photos' && <PhotosTab {...props} />}
          {activeTab === 'places' && <PlacesTab {...props} />}
          {activeTab === 'guide' && <GuideTab gamepad={props.gamepad} />}
        </main>
      </div>
    </div>
  );
};

export const NoteReader: React.FC<{ note: CollectedTrailNote; onClose: () => void }> = ({
  note,
  onClose,
}) => {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="pointer-events-auto fixed inset-0 z-50 flex items-center justify-center bg-[#090e10]/72 px-4 py-6 backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Trail note"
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
          <span>{note.locationName}</span>
        </div>
        <h2 className="mt-4 text-[20px] font-medium tracking-[0.01em] text-[#2a2419]">{note.title}</h2>
        <div className="my-4 h-px w-12 bg-[#6b5a3c]/35" />
        <p className="text-[13.5px] leading-[1.75] text-[#3b3324]">{note.body}</p>
        <div className="mt-7 flex items-center justify-between">
          <span className="font-data text-[10px] text-[#5e5138]/55">Added to your journal</span>
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer border border-[#3b3324]/25 px-4 py-1.5 text-[10.5px] uppercase tracking-[0.14em] text-[#2f2a20]/85 transition-colors hover:border-[#3b3324]/60 hover:text-[#1e1a12]"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
