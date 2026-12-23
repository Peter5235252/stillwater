# Stillwater

A photorealistic open-world exploration game across selectable alpine lakes, snowy mountains, and southern swamps — hike, climb, swim, and cruise by boat — built with Three.js (`three/webgpu` + TSL), React 19, Tailwind CSS 4, and Vite.

## Highlights

- **WebGPU-only renderer (no WebGL backend)**, ACES filmic tone mapping, and a custom TSL post-processing pipeline: **TAAU temporal anti-aliasing with adaptive dynamic resolution**, bloom + halation, volumetric sun rays, 20-tap contact/horizon AO, depth-aware camera motion blur, cinematic near/far depth of field (with tack-sharp first-person near field), procedural lens dirt, rain beads, lens flare with anamorphic streak, **filmic cool-shadow / warm-highlight split-toning**, vignette, chromatic aberration, SMAA/FXAA, RCAS sharpening, and film grain. High/Ultra default to TAA with dynamic resolution (0.54–1.0× internal scale) and the full camera FX stack; each effect has a toggle and strength slider in the Advanced settings panel. Ultra uses a 4K shadow map and 16× anisotropic terrain textures.
- **Upgraded lighting & environmental realism**: a cool anti-solar sky-fill light separates shadow detail from the warm sun key, overcast/rain weather raises ambient fill naturally, 40 procedural botanical cards (spruce, pine, birch, cypress, willow, Spanish moss, grass) use **1024px foliage atlases with derived tangent-space normal maps**, micro wind flutter and backlit translucency for richer close-up canopies and grass, while water reflections use distance/grazing/roughness-driven **mip-blurred planar reflections**, micro-ripple normal octaves, stronger sun-glitter paths, depth in-scatter and multi-band foam lace.
- **Physically based water**: Gerstner swell, mip-blurred planar reflections with wind-slick distortion, Beer-Lambert depth absorption with volumetric in-scatter, subsurface crest scattering, caustics, multi-band shoreline foam lace, rain ripples, Kelvin boat wake, Snell's window, and underwater post-processing.
- **Procedural nature & grounded ground detail**: heightfield terrain with dual-octave triplanar soil/rock relief, warm leaf-litter duff shading, textured moss cushions, fallen logs and boulders, forest-floor scatter (curled fallen leaves, pine-needle clusters, forked twigs and river pebbles aligned to the terrain normal), forests, cypress knees, Spanish moss, reeds, lily pads, wildlife, weather moods, and a fully procedural soundscape.
- **Ten locations**: Alpine Mirror Lake, Misty Pine Cove, Dolomite Dawn Fjord, Cypress Bayou, Reed Marsh Slough, Dusk Lotus Lagoon, Frostpeak Snow Basin, **Eaglehorn Peak** (climbable granite spire), **Sunken Caldera** (volcanic crater lake), and **Redstone Gorge** (red sandstone canyon).
- **Two game modes selected at the start**:
  - **Exploration** — pure free-roam with landmark discovery and wildlife watching.
  - **Objective** — an **Expedition Journal** with six objectives per environment: climb the summit, photograph local wildlife, chart the deep water, find the grove, chart every landmark, and **make camp** by scavenging 3 driftwood, 2 camp stones and 1 dry tinder around the trailhead, then pressing `B` at the camp clearing to build a flickering campfire (press `B` again to rest and restore stamina/breath).
- **Field camera & wildlife**: zoom with `Z` for a 4× viewfinder, frame wildlife and press `F` to photograph it. Expanded wildlife includes **White-tailed Deer**, **Mountain Goats**, **Great Blue Herons**, **Great Egrets**, loons, mallards, hawks, dragonflies and fireflies; land animals graze and flee when approached.
- **Photo album** (`V`): every capture — framed wildlife or a landscape shot — is saved to a persistent local album (up to 12 JPEG thumbnails in `localStorage`), with a full-size viewer, download, delete and clear controls.
- **Collectible trail notes** (`N`): 40 hand-written notes (4 per location) appear as glowing pages near shorelines, groves and high ground. Walk close to collect one, read it in the paper-style reader, and revisit collected notes in the journal.
- **Real-time weather**: optional live conditions from Open-Meteo for each location's real-world reference coordinates, refreshed every 10 minutes, mapped onto the renderer's weather moods (clear, overcast, fog, rain, snow) and shown with temperature, wind and cloud cover. Falls back to manual weather controls when offline or disabled.
- **Cinematic minimal HUD & ESC pause menu**: in-game HUD is reduced to a tiny reticle, contextual interaction prompts, transient discovery toasts, the field-camera viewfinder and relevance-only breath/stamina readouts. Pressing `Esc` (or `V`/`N`) opens a full pause menu with **Settings** (quality, display, weather, lighting, lens effects, culling), **Journal** (objectives, landmarks, trail notes), **Photographs**, **Places** and **Guide** tabs. Standard-mapping gamepad support is included (sticks, triggers, face buttons, Start to pause).
- **Open-world on-foot exploration**: every location starts on **dry ground at a cleared scenic shoreline trailhead**, with the boat moored a few steps offshore ready to board and an unobstructed view across the water. Walk along banks, through forests and up mountains; the HUD tracks **landmarks** (summit, deep basin, shoreline, grove) with a compass waypoint and discovery toasts saved between sessions.
- **Grounded movement & surface-aware footsteps**: stride-synced head bob and lateral weight shift; layered procedural footsteps for **grass, soil, gravel, rock, snow, mud, shallow water and timber** (weight thud + surface texture + stereo left/right alternation); heavier landings with gear rattle, jump push-off scuffs, granite climbing grips, quiet exertion breathing, and continuous jacket rustle, wading wash and swim-drag beds.
- **Mountain climbing & stamina**: hiking uphill slows with slope; steep rock faces automatically switch into a dedicated **Climbing** mode with hand-over-hand sway and pull-ups. Sprinting, fast swimming and climbing drain a stamina meter, which recovers while resting or walking.
- **Go ashore & explore on foot**: near a bank the boat exit action becomes **Go ashore**; in open water it becomes **Swim** and slips you into the water at the surface. Walking into deep water starts swimming, and wading back into the shallows stands you back up.
- **Realistic swimming**: buoyant wave-following surface swim with stroke roll/bob, wading transitions, Ctrl to dive, Space to swim up, Shift to sprint, and a breath-hold meter that forces a natural ascent when depleted (refills at the surface).
- **Adaptive performance**: hardware tier detection, Auto quality controller targeting 30/45/60 fps, quality presets, live culling/LOD stats, and a detailed Advanced panel.

## Requirements

- [Bun](https://bun.sh/) (recommended; the repo ships `bun.lock`) or Node.js 20+
- A **WebGPU-capable browser** — **Helium** is recommended and tested. WebGL2 is not supported and there is no fallback backend. On Linux, if WebGPU does not activate by default, launch Helium with `--enable-unsafe-webgpu` or enable it in `chrome://flags`.
- Internet access is optional: real-time weather uses the keyless Open-Meteo API (`https://api.open-meteo.com`) and the game falls back to manual weather controls if the request fails. Photos, trail notes, landmarks, objectives and graphics settings are stored locally in your browser.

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
bun run test         # Bun unit tests (gamepad, live weather, trail notes, graphics presets)
bun run build        # production build in dist/
bun run preview      # serve the production build on port 4173
```

## Controls

| Input | Boat | On foot / swimming |
| --- | --- | --- |
| `W A S D` / arrows | Throttle, reverse, steer | Walk / climb / swim |
| Mouse | Look (click canvas to capture, `L` releases/relocks, `Esc` pauses) | Same |
| `Z` / `F` / `V` | Field camera zoom, photograph wildlife (or a landscape), open photo album | Same |
| `N` | Open trail-notes journal | Open trail-notes journal |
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

**Gamepad (standard mapping):** left stick / D-pad move or steer, right stick look, `RT`/`LT` throttle, `A` jump or brake, `B` dive, `X` go ashore / board boat, `Y` field camera zoom, `RB` photograph, `LB` sprint / fast climb, `Back` cycle camera, `Start` pause/resume. On the start overlay, gamepad `A` chooses Exploration and `B` chooses Objective.

Additional controls (real-time weather toggle, manual weather moods, sun angle, quality, anti-aliasing / TAA dynamic resolution, lens flare toggle, etc.) live in the settings panel at the bottom-right. The quality line shows the live internal TAA render scale (for example `High · TAA 100%`).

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
  gamepad.ts       standard-mapping gamepad reader, deadzone and button-edge mapping
  album.ts         persistent photo album storage helpers
  notes.ts         40 collectible trail notes, progress state and deterministic placement
  liveWeather.ts   Open-Meteo live weather fetch and WMO code → weather mood mapping
  __tests__/       Bun unit tests for gamepad, live weather mapping and trail notes
```

## Adding a location

Locations are declarative entries in `LOCATIONS` in `src/locations.ts` (water, sky, terrain palette, vegetation recipe, audio profile). Add the id to `LocationId`, give it an atmosphere preset in `src/atmosphere.ts` and an audio mix in `src/audio.ts`; the number-key shortcuts and navigation update automatically from the `LOCATIONS` array.
