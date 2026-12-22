# Stillwater

A photorealistic open-world exploration game across selectable alpine lakes, snowy mountains, and southern swamps — hike, climb, swim, and cruise by boat — built with Three.js (`three/webgpu` + TSL), React 19, Tailwind CSS 4, and Vite.

## Highlights

- **WebGPU-only renderer (no WebGL backend)**, ACES filmic tone mapping, and a custom TSL post-processing pipeline: bloom + halation, volumetric sun rays, 20-tap contact/horizon AO, depth-aware camera motion blur, cinematic near/far depth of field (with tack-sharp first-person near field), procedural lens dirt, rain beads, lens flare with anamorphic streak, split-toning, vignette, chromatic aberration, SMAA/FXAA, RCAS sharpening, and film grain. High/Ultra enable the full camera FX stack; each effect has a toggle and strength slider in the Advanced settings panel. Ultra uses a 4K shadow map and 16× anisotropic terrain textures.
- **Physically based water**: Gerstner swell, planar reflections with wind-slick distortion, Beer-Lambert depth absorption, subsurface crest scattering, caustics, shoreline foam lace, rain ripples, Kelvin boat wake, Snell's window, and underwater post-processing.
- **Procedural nature & grounded ground detail**: heightfield terrain with dual-octave triplanar soil/rock relief, warm leaf-litter duff shading, textured moss cushions, fallen logs and boulders, forest-floor scatter (curled fallen leaves, pine-needle clusters, forked twigs and river pebbles aligned to the terrain normal), forests, cypress knees, Spanish moss, reeds, lily pads, wildlife, weather moods, and a fully procedural soundscape.
- **Ten locations**: Alpine Mirror Lake, Misty Pine Cove, Dolomite Dawn Fjord, Cypress Bayou, Reed Marsh Slough, Dusk Lotus Lagoon, Frostpeak Snow Basin, **Eaglehorn Peak** (climbable granite spire), **Sunken Caldera** (volcanic crater lake), and **Redstone Gorge** (red sandstone canyon).
- **Two game modes selected at the start**:
  - **Exploration** — pure free-roam with landmark discovery and wildlife watching.
  - **Objective** — an **Expedition Journal** with six objectives per environment: climb the summit, photograph local wildlife, chart the deep water, find the grove, chart every landmark, and **make camp** by scavenging 3 driftwood, 2 camp stones and 1 dry tinder around the trailhead, then pressing `B` at the camp clearing to build a flickering campfire (press `B` again to rest and restore stamina/breath).
- **Field camera & wildlife**: zoom with `Z` for a 4× viewfinder, frame wildlife and press `F` to photograph it. Expanded wildlife includes **White-tailed Deer**, **Mountain Goats**, **Great Blue Herons**, **Great Egrets**, loons, mallards, hawks, dragonflies and fireflies; land animals graze and flee when approached.
- **Open-world on-foot exploration**: every location starts on **dry ground at a cleared scenic shoreline trailhead**, with the boat moored a few steps offshore ready to board and an unobstructed view across the water. Walk along banks, through forests and up mountains; the HUD tracks **landmarks** (summit, deep basin, shoreline, grove) with a compass waypoint and discovery toasts saved between sessions.
- **Grounded movement & surface-aware footsteps**: stride-synced head bob and lateral weight shift; layered procedural footsteps for **grass, soil, gravel, rock, snow, mud, shallow water and timber** (weight thud + surface texture + stereo left/right alternation); heavier landings with gear rattle, jump push-off scuffs, granite climbing grips, quiet exertion breathing, and continuous jacket rustle, wading wash and swim-drag beds.
- **Mountain climbing & stamina**: hiking uphill slows with slope; steep rock faces automatically switch into a dedicated **Climbing** mode with hand-over-hand sway and pull-ups. Sprinting, fast swimming and climbing drain a stamina meter, which recovers while resting or walking.
- **Go ashore & explore on foot**: near a bank the boat exit action becomes **Go ashore**; in open water it becomes **Swim** and slips you into the water at the surface. Walking into deep water starts swimming, and wading back into the shallows stands you back up.
- **Realistic swimming**: buoyant wave-following surface swim with stroke roll/bob, wading transitions, Ctrl to dive, Space to swim up, Shift to sprint, and a breath-hold meter that forces a natural ascent when depleted (refills at the surface).
- **Adaptive performance**: hardware tier detection, Auto quality controller targeting 30/45/60 fps, quality presets, live culling/LOD stats, and a detailed Advanced panel.

## Requirements

- [Bun](https://bun.sh/) (recommended; the repo ships `bun.lock`) or Node.js 20+
- A **WebGPU-capable browser** — **Helium** is recommended and tested. WebGL2 is not supported and there is no fallback backend. On Linux, if WebGPU does not activate by default, launch Helium with `--enable-unsafe-webgpu` or enable it in `chrome://flags`.

## Getting started

```sh
bun install
bun run dev          # http://localhost:3000
# or let Vite open Helium automatically:
bun run dev:helium
```

Then open <http://localhost:3000> in Helium. If WebGPU is unavailable, Stillwater shows a clear WebGPU-required message instead of silently falling back to WebGL.

```sh
bun run lint         # TypeScript check (tsc --noEmit)
bun run build        # production build in dist/
bun run preview      # serve the production build on port 4173
```

## Controls

| Input | Boat | On foot / swimming |
| --- | --- | --- |
| `W A S D` / arrows | Throttle, reverse, steer | Walk / climb / swim |
| Mouse | Look (click canvas to capture, `L` releases/relocks, `Esc` pauses) | Same |
| `Z` / `F` / `V` | Field camera zoom, photograph framed wildlife, open photo album | Same |
| `N` / `G` | Open trail-notes journal / photo album | Same |
| `B` | — | Build/rest at camp in Objective mode |
| `Space` | Brake | Jump on land / pull up while climbing / swim up underwater |
| `Ctrl` / `Q` | — | Dive underwater |
| `Shift` | — | Sprint / quick-climb / fast swim |
| `C` | Cycle camera (first-person / chase / free) | — |
| `E` | Go ashore near a bank, otherwise Swim | Board boat when close |
| `P` | Autopilot cruise | — |
| `M` | Mute | Mute |
| `H` | Toggle HUD | Toggle HUD |
| `1`–`9` | Switch location | Switch location |
| `Esc` | Pause / resume (click to recapture the mouse) | Same |

**Gamepad (standard mapping):** left stick / D-pad move or steer, right stick look, `RT`/`LT` throttle, `A` jump or brake, `B` dive, `X` go ashore / board boat, `Y` field camera zoom, `RB` photograph, `LB` sprint / fast climb, `Back` cycle camera, `Start` pause/resume.

Additional controls (weather, real-time weather toggle, sun angle, quality, lens flare toggle, etc.) live in the settings panel at the bottom-right.

## Project layout

```
src/
  main.ts          renderer, render pipeline, input, engine loop
  App.tsx          React shell
  ui.tsx           HUD and settings panel
  locations.ts     declarative location definitions (terrain, water, sky, flora, audio)
  water.ts         water geometry, TSL water optics, wake simulator, planar reflection
  sky.ts           procedural sky dome, clouds, sun, shadows, PMREM environment
  atmosphere.ts    volumetric height fog, Mie scattering, cloud shadows
  terrain.ts       terrain heightfield, materials, boulders, driftwood
  vegetation.ts    trees, reeds, lily pads, moss, mist
  textures.ts      procedural texture library
  wildlife.ts      birds, waterfowl, fireflies, fish
  weather.ts       fog / rain system
  audio.ts         procedural WebAudio soundscape, surface-aware footsteps & movement layers
  boat.ts          boat physics, model, camera modes
  player.ts        on-foot / swimming / diving / climbing controller and surface detection
  graphics.ts      presets, WebGPU adapter tier detection, Auto quality controller
  culling.ts       frustum / occlusion culling and LOD management
```

## Adding a location

Locations are declarative entries in `LOCATIONS` in `src/locations.ts` (water, sky, terrain palette, vegetation recipe, audio profile). Add the id to `LocationId`, give it an atmosphere preset in `src/atmosphere.ts` and an audio mix in `src/audio.ts`; the number-key shortcuts and navigation update automatically from the `LOCATIONS` array.
