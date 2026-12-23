import React, { useEffect, useState } from 'react';
import { LOCATIONS, LocationId } from './locations';
import { PhotoHudState, PlayerHudState } from './main.ts';

export interface BoatUIProps {
  activeLocation: LocationId;
  hudVisible: boolean;
  paused: boolean;
  pointerLocked: boolean;
  playerState: PlayerHudState;
  toast: { heading: string; name: string; subtitle: string; key: number } | null;
  photoState: PhotoHudState;
  onTouchThrottle: (v: number) => void;
  onTouchSteer: (v: number) => void;
}


export const BoatUI: React.FC<BoatUIProps> = ({
  activeLocation,
  hudVisible,
  paused,
  pointerLocked,
  playerState,
  toast,
  photoState,
  onTouchThrottle,
  onTouchSteer,
}) => {
  const [hintsFaded, setHintsFaded] = useState(false);
  const [isTouchDevice, setIsTouchDevice] = useState(false);
  const [locationIntroVisible, setLocationIntroVisible] = useState(true);

  useEffect(() => {
    setIsTouchDevice('ontouchstart' in window || navigator.maxTouchPoints > 0);
    const timer = window.setTimeout(() => setHintsFaded(true), 8000);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    setLocationIntroVisible(true);
    const timer = window.setTimeout(() => setLocationIntroVisible(false), 3600);
    return () => window.clearTimeout(timer);
  }, [activeLocation]);

  const activeLoc = LOCATIONS.find((l) => l.id === activeLocation) ?? LOCATIONS[0];

  // Minimal survival readout only appears when it matters; boat speed stays out of the frame.
  let statusLine = '';
  if (playerState.mode === 'underwater') {
    statusLine = `Depth ${playerState.depthM.toFixed(1)} m   Breath ${Math.round(playerState.breath * 100)}%${
      playerState.stamina < 0.99 ? `   Stamina ${Math.round(playerState.stamina * 100)}%` : ''
    }`;
  } else if (playerState.mode === 'swimming') {
    statusLine = `Swimming${playerState.breath < 0.99 ? `   Breath ${Math.round(playerState.breath * 100)}%` : ''}${
      playerState.stamina < 0.97 ? `   Stamina ${Math.round(playerState.stamina * 100)}%` : ''
    }`;
  } else if (playerState.mode === 'climbing') {
    statusLine = `Climbing${playerState.stamina < 0.97 ? `   Stamina ${Math.round(playerState.stamina * 100)}%` : ''}`;
  } else if (playerState.mode === 'wading') {
    statusLine = `Wading${playerState.stamina < 0.97 ? `   Stamina ${Math.round(playerState.stamina * 100)}%` : ''}`;
  } else if (playerState.mode === 'land' && playerState.stamina < 0.97) {
    statusLine = `Stamina ${Math.round(playerState.stamina * 100)}%`;
  }

  const contextPrompt =
    playerState.mode === 'boat'
      ? playerState.shoreNearby
        ? 'E  Go ashore'
        : ''
      : playerState.canBoard
        ? 'E  Board boat'
        : '';

  return (
    <div
      onMouseDown={(e) => {
        // Keep keyboard shortcuts from re-triggering focused HUD buttons.
        if ((e.target as HTMLElement).closest('button')) e.preventDefault();
      }}
      className={`pointer-events-none fixed inset-0 z-20 transition-opacity duration-700 ${
        hudVisible ? 'opacity-100' : 'opacity-0'
      }`}
    >
      {/* Tiny reticle while the mouse is captured */}
      {pointerLocked && (
        <div className="pointer-events-none fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2">
          <span className="block h-[3px] w-[3px] rounded-full bg-[#f2f0ec]/40 shadow-[0_0_4px_rgba(0,0,0,0.6)]" />
        </div>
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
              FIELD CAMERA 4×
            </div>
            {photoState.framedName ? (
              <div className="mt-2 inline-block border border-[#f2f0ec]/20 bg-[#0c1214]/60 px-4 py-1.5">
                <div className="text-[13px] text-[#f6f4ef]">{photoState.framedName}</div>
                <div className="text-[10px] text-[#e8e5de]/65">{photoState.framedNote}</div>
              </div>
            ) : (
              <div className="mt-2 text-[10.5px] text-[#e8e5de]/55">
                Center a creature in the frame — approach quietly
              </div>
            )}
          </div>
          <div className="absolute bottom-[12%] left-1/2 -translate-x-1/2 font-data text-[10.5px] tracking-[0.12em] text-[#f2f0ec]/75 hud-text-shadow">
            Z close   F {photoState.framedName ? 'capture' : 'shutter'}
          </div>
        </div>
      )}

      {/* Discovery / notice / photograph toast */}
      {toast && (
        <div
          key={toast.key}
          className="toast-in pointer-events-none fixed left-1/2 top-24 z-30 -translate-x-1/2 border border-[#f2f0ec]/14 bg-[#0b1114]/62 px-5 py-2.5 text-center backdrop-blur-sm"
        >
          <div className="text-[9px] uppercase tracking-[0.22em] text-[#e8e5de]/50">
            {toast.heading}
          </div>
          <div className="mt-0.5 text-[14px] tracking-[0.03em] text-[#f6f4ef]">{toast.name}</div>
          <div className="mt-0.5 max-w-[380px] text-[10.5px] tracking-[0.03em] text-[#e8e5de]/55">
            {toast.subtitle}
          </div>
        </div>
      )}

      {/* Cinematic location title card on arrival */}
      <div
        aria-hidden="true"
        className={`pointer-events-none fixed left-1/2 top-[16%] -translate-x-1/2 px-6 text-center transition-all duration-1500 ${
          locationIntroVisible ? 'translate-y-0 opacity-100' : '-translate-y-1 opacity-0'
        }`}
      >
        <div className="hud-text-shadow text-[19px] font-normal tracking-[0.06em] text-[#f6f4ef]/88">
          {activeLoc.name}
        </div>
      </div>

      {/* Mouse capture / pause state hint */}
      {!paused && !pointerLocked && !isTouchDevice && (
        <div className="pointer-events-none fixed bottom-8 left-1/2 z-20 -translate-x-1/2 border border-[#f2f0ec]/12 bg-[#0b1114]/48 px-4 py-1.5 text-center text-[10px] tracking-[0.1em] text-[#e8e5de]/65 backdrop-blur-[2px] hud-text-shadow">
          Click to capture mouse / ESC to pause
        </div>
      )}

      {/* Contextual interaction prompt */}
      {contextPrompt && !paused && (
        <div className="hud-text-shadow pointer-events-none fixed bottom-8 left-1/2 z-20 -translate-x-1/2 text-[11px] tracking-[0.08em] text-[#f6f4ef]/85">
          {contextPrompt}
        </div>
      )}

      {/* Minimal status readout only when relevant */}
      {statusLine && (
        <div className="hud-text-shadow pointer-events-none fixed bottom-6 left-6 z-20 font-data text-[11px] tracking-[0.04em] text-[#f2f0ec]/72">
          {statusLine}
        </div>
      )}

      {/* Discreet touch-only controls */}
      {isTouchDevice && hudVisible && !paused && (
        <div className="pointer-events-auto fixed inset-x-6 bottom-16 flex items-end justify-between">
          <div className="flex gap-2">
            <button
              type="button"
              onPointerDown={() => onTouchSteer(-1)}
              onPointerUp={() => onTouchSteer(0)}
              onPointerLeave={() => onTouchSteer(0)}
              className="h-11 w-11 border border-[#f2f0ec]/18 bg-[#11171a]/40 text-sm text-[#f2f0ec]/75"
              aria-label="Steer port"
            >
              ‹
            </button>
            <button
              type="button"
              onPointerDown={() => onTouchSteer(1)}
              onPointerUp={() => onTouchSteer(0)}
              onPointerLeave={() => onTouchSteer(0)}
              className="h-11 w-11 border border-[#f2f0ec]/18 bg-[#11171a]/40 text-sm text-[#f2f0ec]/75"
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
              className="h-11 w-11 border border-[#f2f0ec]/18 bg-[#11171a]/40 text-sm text-[#f2f0ec]/75"
              aria-label="Throttle forward"
            >
              ▲
            </button>
            <button
              type="button"
              onPointerDown={() => onTouchThrottle(-0.6)}
              onPointerUp={() => onTouchThrottle(0)}
              onPointerLeave={() => onTouchThrottle(0)}
              className="h-11 w-11 border border-[#f2f0ec]/18 bg-[#11171a]/40 text-sm text-[#f2f0ec]/75"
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
