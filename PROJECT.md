# Patna Simulation contributor guide

Patna Simulation lets a player drive, leave a vehicle, and explore Patna on foot. Marine Drive follows the J.P. Ganga Path corridor. Patna Junction models the station, forecourt, platforms, trains and surrounding streets. Marine Drive and Patna Junction are starting points in one streamed city. Compact is a shorter, separately authored world. A fix to a shared material may affect all three; a change to the station platform belongs to Junction.

## First ten minutes

1. From the directory containing `index.html`, run `python3 -m http.server 5330 --bind 127.0.0.1`. Open [the game](http://localhost:5330/). If the port is already serving this checkout, use the existing server. If another application owns it, choose another port.
2. Choose Marine Drive. After loading, use **W** to accelerate, **A/D** to steer, **F** to get out or in, **M** for the map and **Esc** for settings. For a repeatable lightweight visit, open [Compact Low](http://localhost:5330/?map=compact&q=low&start=drive). The [README](README.md) lists gamepad, keyboard and touch controls.
3. Pick one item in the [checklist](CHECKLIST.md). Record what you did, what you saw and what should happen. For a first code change, the vehicle test labels are a small, self-contained task.
4. Follow the module map below. Reload after changing browser code. Append `debug` to the query (for example `?loc=marine-drive&debug`) to expose the game state as `window.__game` and show diagnostic messages. Record the first console error and failing request if the load screen stops.

## How a visit becomes a playable world

1. **Page and choice.** `index.html` provides the canvas, overlays, import map and failure UI. `src/main.js` reads the query and saved settings, chooses the location and graphics profile, then constructs the renderer. In the unified city the picker selects a spawn without a second navigation.
2. **Data and scene.** The Marine Drive builder assembles the shared city. The Junction district streams station landmarks, surfaces, trains and people as the player approaches. Marine Drive starts in the car. Junction starts on foot in the forecourt. Compact uses its own builder. See the [world architecture](README.md#architecture) and the [world contract](src/locations/index.js).
3. **Streaming.** Driving or moving the drone changes which chunks should be resident. The chunk manager predicts what needs uploading. The street system fetches baked districts and builds geometry in a worker; the cold store can compact distant geometry. The state store retains entity state across chunk unloads within the session. A tile being visible, loaded or ready for collision are different conditions. Start with [the streaming contract](src/stream/api.js).
4. **Simulation and display.** Keyboard, gamepad and touch feed the same actions. Fixed simulation steps move the car and walker, resolve collisions, and advance traffic, people, weather and interactions. The render loop blends poses, updates the camera and scenery, and runs lighting and post-processing. Pause and the pre-start gate suppress normal gameplay draws. Startup can still draw to prepare the scene.
5. **Sound and HUD.** Vehicle state and nearby events feed engine, impact, footstep and environment sounds. Audio activation also depends on user interaction and settings. HUD, full-map and pause-menu behavior are wired in the entry point. A capture-mode test can pass while an ordinary click, touch or audio gesture still needs testing.

## Where a change belongs

| Area | Files or directories | Typical change |
|---|---|---|
| Marine Drive and Compact | [Marine Drive](src/locations/marine-drive/world.js), [real-map builders](src/realmap), [Compact](src/world.js) | Road seams, bridges, river, signs, trees, houses, footpaths. Check walkers and cars at the same elevation. |
| Patna Junction | [Station modules](src/locations/patna-junction) | Forecourt, landmarks, crowd, rail geometry and textures, trains and platform collisions. Marine Drive's J.P. Setu train lives in `src/realmap/jp-rail.js`. |
| Vehicle and player | [Player](src/player.js), [traffic](src/traffic.js), [interactions](src/interactions.js), [home](src/player-home.js) | Vehicle physics, player spawn, AI traffic, door access and seat transfers. Door hinges, interiors, lamps, reflections and shadows have separate vehicle modules. Police dispatch uses the Compact path. |
| People and motion | [Motion notes](tools/MOTION.md), `src/people.js`, `people-far.js`, `crowd.js`, `rig.js`, `retarget.js` | Near and far avatars, gait, hand and foot placement. Verify rider or driver identity when an occupant transfers to the crowd. |
| Graphics and assets | [Asset cache](src/asset-cache.js), [model preparation](src/assets.js), [screen effects](src/screen-effects.js) | Shared loads and disposal, model variants, level of detail, terrain/building materials, sky, water, shadows, bloom and ambient occlusion. KTX2 is an existing texture path with a manifest and image fallback. |
| Environment and audio | [Environment](src/env), [weather](src/weather.js), [audio entry](src/audio.js), [engine and foley modules](src/audio) | Live versus custom weather, sun, wetness, spatial audio and engine synthesis. Compare at a fixed time/weather; check mute, pause and resume. |
| Interface and devices | [Page shell](index.html), [touch](src/touch.js), [viewport](src/game-viewport.js), [settings](src/settings.js) | Safe touch coordinates, stored quality, picker, HUD, map and menus. Test keyboard and touch entry and exit. |
| Content pipeline | [OSM tools](tools/osm), [asset tools](tools/assets), [Blender workflow](tools/blender/README.md) | Map fetch/bake, district partitioning, station art, rigged doors, packed motion and texture conversion. The game reads shipped outputs from `assets/`. Source art lives under `tools/sources/`; pinned runtime libraries and decoders live under `lib/`. |
| Hosting and attribution | [_headers](_headers), [Vercel config](vercel.json), [asset credits](CREDITS.md), [third-party notices](THIRD_PARTY_NOTICES.md) | Keep cache rules consistent across hosts. Some packaged gzip files are decompressed by the game itself. Check the actual response headers after changing delivery. |

## Common contribution paths

For the core driving loop and the proposed chai trip, read the [game design](docs/game-design.md). The [experience design guide](docs/experience-design.md) covers visual cues, sound, controls and phone playtests.

For route design, camera and vehicle streaming priorities, and physical-phone performance targets, see [Open world design for Patna Simulation](docs/open-world-design.md).

For player feedback, the proposed Sunset Chai Run, playtest targets and browser portal benchmarks, see [Player research and launch strategy](docs/player-research-and-launch.md).

**Change a road or add a location.** Trace the geometry from its bake to its loader before editing vertices. Marine Drive's baked map lives in [assets/osm](assets/osm); Junction has its own [location bundle](assets/locations/patna-junction). For a Marine Drive street-surface change, rebuild the street mesh with `node tools/osm/streetmesh.mjs`, then rebuild the districts with `node tools/osm/bake-districts.mjs`. The latter uses Chromium and writes tile payloads and their index. Review the generated diff together and run the district stress test. Junction uses `node tools/osm/streetmesh.mjs --loc patna-junction` for its street surface; its [rail bake](tools/osm/rail-patna-junction.mjs) is separate. Ordinary gameplay changes use the checked-in assets directly.

To extend the city, follow the Junction district pattern, register the district with the Marine Drive builder, and connect its roads to the city street bake. Verify driving in from the neighbouring area, leaving, and returning. A district offered as a starting place also needs a picker entry and a tested spawn. See [adding a new place](README.md#adding-a-new-place).

**Change a car or character.** Trace the variant through [asset preparation](src/assets.js), [vehicle dimensions and types](src/vehicles.js), [player behavior](src/player.js) and [entry or exit](src/interactions.js). Some variants come from the shared traffic GLB; others have individual base and close-up models. Preserve the named wheel, hinge, handle and seat conventions used by that variant. Check both distances and watch a driver leave the car and join the crowd. For animation sources, exports and contact checks, follow [the motion workflow](tools/MOTION.md). For new art, record provenance in [credits](CREDITS.md).

**Debug a slow visit.** Use the same URL, viewport, preset, route and time of day for both runs. Inspect `window.__boot` for downloaded, built, attached, prewarmed and ready timestamps. Use `?debug` to inspect normal play; `?capture` exposes deterministic stepping and suppresses the normal frame loop. Capture mode is useful for reproducibility, while normal play is where input latency and audio should be checked.

Use the checked-in [route profiler](tools/stream-profile.mjs) for streaming captures and [district gameplay profiler](tools/district-gameplay-profile.mjs) for comparisons at both city spawns. Report JS heap separately from process memory. For host metrics, note whether CPU and GPU readings cover the game tab, browser process tree or whole system.

**Publish or diagnose a broken build.** Serve the repository root as static files. Vercel excludes development tools and reference images through [.vercelignore](.vercelignore); the test and bake pages are local development entry points. Verify a normal visit and a warm-cache revisit after a release. Check that JS modules arrive as JavaScript, WASM decoders load, and files the game gunzips arrive as gzip bytes. A missing district payload or stale JS export can surface as a generic loading error. Use the first failed request or exception to identify the layer. A fresh browser profile is a useful control.

## Install and run development checks

Use Node and npm for the test tools. From the repository root:

```sh
cd tools
npm ci
npx playwright-core install chromium
cd ..
node tools/checks.mjs door
```

The browser harness serves checkout files to Chromium itself. Its current launch configuration requests Metal. If it fails to initialize WebGL, capture the browser error and renderer information before diagnosing a gameplay failure.

| What changed | Verification from the root |
|---|---|
| Interaction or gameplay | `node tools/checks.mjs` runs the listed scenarios. Narrow with `node tools/checks.mjs takeover`. Inspect the named scenarios in [the interactive test page](tools/interaction-test.html). |
| Motion or camera | `node tools/motion-test.mjs` checks interpolation across synthetic display rates. Play the same scene normally to assess visible stalls. |
| Districts or chunk lifecycle | `node tools/district-stress.mjs` separates camera and player positions and injects a slow or failed district request. |
| Startup or render performance | `node tools/netlog.mjs 'q=low&live=0&time=day' --files` groups requested file bytes. `node tools/stream-profile.mjs . /tmp/patna-route high` writes route captures and a profile. Use a fresh output directory for each comparison. |
| Art, level of detail or materials | Use `node tools/capture.mjs /tmp/patna-shots` and inspect the same camera before and after. For animation and rigs, also see the avatar, rider and GLB viewer pages in `tools/`. |

For a useful bug report, include the commit, local edits affecting the test, URL, location, quality, browser/device, input sequence and first error. For speed or memory results, include route, viewport, cache state and whether the page was loading, driving, paused or hidden. Browser-process memory, JS heap and estimated GPU bytes describe different things.
