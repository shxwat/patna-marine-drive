# Patna Simulation

An open-world simulation of Patna that runs in the browser. You can drive, walk or fly the full 21 km of J.P. Ganga Path (Marine Drive) and continue into the city to Patna Junction and Mahavir Mandir in a single session, with no reloads or teleports. Roads, buildings, bridges, ghats and the railway come from OpenStreetMap. The game also simulates traffic, crowds, trains, weather and time of day.

**Play:** [patnasimulation.site](https://patnasimulation.site)

It is built with Three.js and plain ES modules. There is no build step, it needs no server-side code, and it is hosted as static files on Vercel.

---

## Contents

1. [Run it locally](#run-it-locally)
2. [Playing](#playing)
3. [The world](#the-world)
4. [How a visit works](#how-a-visit-works)
5. [Architecture](#architecture)
6. [Source map](#source-map)
7. [Data pipeline](#data-pipeline)
8. [Adding a new place](#adding-a-new-place)
9. [Testing and benchmarks](#testing-and-benchmarks)
10. [Performance](#performance)
11. [Deployment](#deployment)
12. [URL parameters](#url-parameters)
13. [Known issues](#known-issues)
14. [Credits and license](#credits-and-license)

---

## Run it locally

You need a recent browser with WebGL 2, import maps and module workers (current Chrome, Edge, Safari or Firefox). Serve this folder over HTTP:

```sh
python3 -m http.server 5330
```

Then open <http://localhost:5330/>. Opening `index.html` directly from disk does not work: browsers block module imports and workers from `file://` pages.

The game itself has no dependencies to install. Only the offline tools in `tools/` use npm (see [Testing and benchmarks](#testing-and-benchmarks)).

---

## Playing

When the page opens, choose where to start:

- **Marine Drive** starts you in the driver's seat of a Toyota Fortuner on Ganga Path.
- **Patna Junction** starts you on foot in the station forecourt.

Both choices load the **same world**. The choice only decides where you start, and you can drive or walk from one to the other. The game enters as soon as your starting area is ready, without a second click.

| | Keyboard and mouse | Gamepad | Touch |
|---|---|---|---|
| Drive | **W** / **S**, **A** / **D**, **Space** handbrake | triggers, left stick | left thumb steers; Gas, Brake, Handbrake |
| On foot | **W A S D**, **Shift** sprint, **Space** jump, **E** punch | left stick | left thumb walks; Jump, Punch, Crouch |
| Get in or out | **F** | X | In · Out |
| Camera | mouse, **C** cycles views, **V** first person | | drag to look, Cam |
| Map, horn | **M**, **H** | | Map, Horn |
| Pause and settings | **Esc** | Start | II |

- **T** cycles afternoon, sunset and night. **Y** cycles clear, monsoon and fog. **G** opens the environment panel (live Patna weather, custom time, time-lapse).
- **Tab** lists every key. **F3** shows the movement inspector.
- The pause menu holds the graphics preset (**Low**, **Balanced**, **High**, **Ultra**, or **Auto** to pick for the device) plus ambient occlusion, bloom, film grain, camera motion, look sensitivity and volume. Settings are saved in the browser.

---

## The world

| Area | What is there | Source |
|---|---|---|
| **J.P. Ganga Path (Marine Drive)** | Both carriageways for the full 21.6 km from Digha to Didarganj, the median, parapets, ghats, promenade, chowpati food street, police checkpoints, the riverbank and diara, boats on the Ganga | OSM road, landcover and waterways; hand-built riverside |
| **City streets** | 360 baked street tiles linking Ganga Path to the station, with flyovers and ramps at their mapped heights | OSM ways with shared node IDs, `tools/osm/city-streets.mjs` |
| **Buildings** | About 43,000 footprints dressed as Patna houses, streamed in 500 m districts | OSM and Microsoft footprints |
| **Bridges** | J.P. Setu, Gandhi Setu, Atal Path, with drivable decks | `assets/osm/bridges.json` and generated geometry |
| **Patna Junction (PNBE)** | Station building, forecourt, prepaid auto stand, platforms, overhead wiring, signals, timetabled trains, Mahavir Mandir, porters and passengers | OSM rail layout plus authored landmark models |

Everything uses one coordinate frame: metres from a fixed geographic origin, x north, z east, y up (`src/locations/geography.js`). Marine Drive and the station's local assets are placed into that frame, which is why the station appears at its real position relative to the river.

The road network between the two areas follows real OSM connectivity, so one-way streets give different routes out and back. The tested routes (`assets/osm/city/routes.json`) are:

| Route | Length |
|---|---|
| Drive, Ganga Path to station | 9.30 km |
| Drive, station to Ganga Path | 9.24 km |
| Walk, either direction | 8.74 km |

---

## How a visit works

1. **`index.html`** checks for WebGL 2 and import maps, shows the loading screen, and loads `src/main.js`. Any startup error shows a "Something went wrong" panel instead of a frozen screen.
2. **Location picker** (`src/ui/location-picker.js`): your choice becomes a *spawn point* (`marine-drive` or `patna-junction`), not a separate map.
3. **Load in parallel**: the sky and its lighting, the baked OSM corridor (`src/realmap/data.js`), vehicle, people and animation assets (`src/core/assets.js`).
4. **Build the world** (`src/locations/marine-drive/world.js`): terrain, river, road, bridges, the city side, trees and streamed scenery. In the unified city it also registers the **junction district** (`src/locations/junction-district.js`).
5. **Attach life**: traffic lanes, the crowd and roadside life (`src/realmap/life.js`).
6. **Spawn**: Marine Drive puts you in the car on Ganga Path. Patna Junction first loads the station district and the street tiles under the spawn, then places you on foot.
7. **Prewarm** (`main.js` `prewarm()`): compiles every shader and uploads geometry before the first frame, so the first seconds of play don't stutter.
8. **Play**: the frame loop starts, and the loading screen fades out after the first gameplay frame has rendered.

### The frame loop

- **Simulation** runs at a fixed **60 Hz** (`advanceSimulation` in `main.js`). Rendering interpolates between ticks (`src/core/interp.js`), so motion is smooth at 60, 120 or 144 Hz.
- **Adaptive quality**: when frames miss their deadline over a 1–2 s window, `quality.budget` rises. That lowers render resolution, spaces out shadow and reflection updates, trims the pedestrian rig pool and reduces streaming pressure. It recovers once frames are healthy again. A display faster than the machine can feed is driven at half its refresh rate, evenly.
- Errors inside a frame are caught and logged. A frame that keeps failing shows the error screen instead of freezing.

---

## Architecture

### Streaming

The world is far larger than what should be in memory at once, so three layers stream it, all driven by the player's position, the camera, and predicted movement:

| Layer | File | What it streams |
|---|---|---|
| **ChunkManager** | `src/stream/chunks.js` | GPU residency of 500 m scenery chunks. Preloads along the vehicle's velocity (further at speed, wider in drone mode, everything near the target after a jump) and uploads a few chunks per frame within a budget |
| **StreetTiles** | `src/stream/street-tiles.js`, `street-worker.js` | City street surfaces and building districts. A Web Worker fetches and drapes each tile onto the terrain off the main thread |
| **Junction district** | `src/locations/junction-district.js` | The whole station (landmarks, rail, trains, forecourt, colliders, crowd). Loads within about 1.25 km and unloads past 1.6 km; the gap stops it flickering at the boundary |

Supporting pieces:

- **ColdStore** (`src/stream/cold.js`, `cold-worker.js`): a released tile's geometry is compacted in a worker, so coming back is quick without holding full arrays.
- **StateStore** (`src/stream/state.js`): remembers what happened to entities across unload and reload, such as a parked car you took or an injured pedestrian.
- **AssetCache** (`src/core/asset-cache.js`): reference-counted shared models and textures, disposed when nothing uses them.
- **Contracts**: `src/stream/api.js` documents the interfaces. A new region adds items to the same grid rather than a new manager.

Physics and gameplay don't depend on what is drawn: road heights, walk surfaces and collisions come from baked data, so they stay continuous even while visual detail is still loading.

### Rendering

- `src/render/screen-effects.js`: one multisampled HDR render, then ambient occlusion, bloom, tone mapping and grain, depending on the preset.
- `src/realmap/batch.js` (`Tiles`): static geometry is merged per 500 m tile and material, so a whole tile of road or buildings is one draw call. Once copied to GPU buffers, the JavaScript-side arrays are released.
- `src/people/people-far.js`: people past about 35 m are drawn from baked vertex-animation textures instead of skinned rigs.
- `src/realmap/tree-impostor.js`: distant trees are octahedral impostors.
- `src/render/car-reflections.js`: a live reflection probe on the car you drive.
- Textures are KTX2 (Basis decoder in `lib/basis/`), WebP and JPEG. Models are Draco-compressed (`lib/draco/`).

### Simulation

| System | File | Notes |
|---|---|---|
| Player on foot / car physics | `src/gameplay/player.js` | Walking, sprinting, jumping, vehicle dynamics and collisions. A crowd steps aside when you push through |
| Traffic | `src/vehicles/traffic.js`, `src/realmap/lanes.js`, `traffic-bridge.js` | Lane following, overtaking, junction priority, a stuck-vehicle watchdog. On bends, obstacles are measured along the lane, so parked cars beside the road don't block it |
| Crowd | `src/people/crowd.js`, `src/people/people.js` | Agents stand, walk, shelter from rain, react to cars and fights. Full rigs close to the camera, cheaper animation further out |
| Station life | `src/locations/patna-junction/life.js` | Forecourt, platform and temple crowds streamed by area, porters with luggage |
| Trains | `src/locations/patna-junction/rail-trains.js` | A WAP-7 locomotive and coaches on the real track layout, with signals. The timetable continues across district reloads |
| Interactions | `src/gameplay/interactions.js`, `src/vehicles/door.js`, `src/vehicles/cabin-entry.js` | Doors, getting in and out, carjacking parked or traffic vehicles |
| Police | `src/gameplay/police.js` | Wanted levels, dispatch and pursuit. Checkpoint barriers are placed by `src/realmap/life.js` |

### Environment

- `src/env/env.js` holds `ENV`, the single source of truth for time, weather and lighting. Every other system reads from it.
- `src/env/core.js` fills `ENV` each frame: sun and moon (`astro.js`), weather, wetness, the Ganga's seasonal level, and how many people and vehicles are out. Heavy rain deliberately thins the crowd.
- `src/env/live.js` can follow live Patna weather from Open-Meteo (free, no key, never blocks a frame).
- `src/env/weather.js`, `src/env/wet.js`, `src/env/sky.js` draw rain, puddles, spray, the sky and its reflections.

### Audio

- `src/audio/index.js` mixes everything and listens from the player's head.
- `src/audio/fortuner-engine.js` and `engine-worklet.js` play recorded Fortuner diesel samples, phase-locked across RPM and load, on the audio thread.
- `src/audio/foley.js`: footsteps and impacts. `src/audio/ambience.js`: rain, birds, insects, traffic and crowd beds.
- `src/audio/spatial.js` checks walls and decks between you and each sound.

---

## Source map

```
index.html                 entry: loading screen, location picker, error screen, import map
src/main.js                boot sequence, frame loop, adaptive quality, input, HUD wiring
src/locations/             places and the shared coordinate frame
  index.js                 location registry and module contract
  geography.js             lat/lon to metres; isUnifiedCity()
  junction-district.js     streams Patna Junction into the shared world
  marine-drive/            the 21 km Ganga Path world builder
  patna-junction/          station, rail, trains, forecourt, landmarks, station life
src/core/                  shared primitives: config, settings, geometry, textures, asset loading, collision
src/render/                post-processing, car reflections, ground and house PBR, scene detail
src/env/                   time, weather, sky and clouds, sunlight, wet surfaces, city life by hour
src/audio/                 the mixer (index.js), engines, foley, ambience and synthesis
src/vehicles/              player and traffic vehicles, lamps, shadows, plates, cabin and doors
src/people/                pedestrians, crowd, rigs, retargeting, far-LOD people
src/gameplay/              the player (car and on foot), interactions, inspection, police, player home
src/ui/                    HUD, pause menu, full map, location picker, touch controls, loading screen
src/world/                 shared Patna set pieces (props, river surface, city houses);
  compact/                 the light 3 km drive (?map=compact, the iPhone fallback)
src/realmap/               OSM-driven world: road, bridges, city, houses, trees, river, lanes, life
src/stream/                chunk manager, street tiles, workers, cold storage, entity state
lib/                       three.js (vendored), Draco and Basis decoders, three.js add-ons
assets/                    models, textures, animations, HDRIs, fonts, baked map data
tools/                     offline tooling (not deployed)
```

---

## Data pipeline

All map data is baked offline. The game reads only the results in `assets/`.

| Step | Command | Output |
|---|---|---|
| Fetch OSM for a bounding box | `node tools/osm/fetch.mjs`, `fetch-location.mjs` | raw extracts (cached in `tools/osm/cache/`) |
| Build the corridor | `node tools/osm/build.mjs` | `assets/osm/*.json` (road, streets, buildings, land, waterways, bridges) |
| Union the street surface | `node tools/osm/streetmesh.mjs` | `assets/osm/streetmesh.bin.gz` |
| Bake building districts | `node tools/osm/bake-districts.mjs` | `assets/osm/chunks/` |
| City streets and buildings | `node tools/osm/city-streets.mjs`, `city-buildings.mjs` | `assets/osm/city/` (360 street tiles, building districts) |
| City road network audit | `node tools/osm/city-network.mjs` | shared nodes, duplicate segments, connectivity report |
| Directed test routes | `python3 tools/osm/city-routes.py EXTRACT_DIR OUT.json` | `assets/osm/city/routes.json` |
| Station rail layout | `node tools/osm/rail-patna-junction.mjs` | `assets/locations/patna-junction/rail.json` |
| Compress models and textures | `node tools/assets/optimize.mjs` (`--dry` previews) | Draco GLB, WebP and KTX2 |
| Crowd animation bake | `tools/bake-crowd-motion.html`, `node tools/assets/pack-motion.mjs` | `assets/anims/crowd-motion.bin.gz` |

Blender scripts for vehicles, doors and interiors are in `tools/blender/`. Source-only files (animation sources, the street kit, studio HDRI) are in `tools/sources/`.

---

## Adding a new place

Gandhi Maidan, Golghar, Atal Path and Boring Road were planned with this in mind. The pattern is the one Patna Junction uses:

1. **Bake its data** for its bounding box with `tools/osm/` (add the box to `tools/osm/locations.mjs`).
2. **Write a district module** like `src/locations/junction-district.js`. It needs:
   - `update(camera, dt, actor)`: decide whether it's wanted (with a load/unload gap) and build or release it.
   - `walkSurface`, `deckAt`, `contact`: its floors, decks and colliders, so physics works there.
   - `simulate(dt, time)`: anything it animates.
   - `zoneAt(x, z)`: the HUD place name.
   - `prepareSpawn()`: if it can be a starting point.
   - A `release()` that disposes its own geometry, materials and textures but never shared ones.
3. **Register it** in `src/locations/marine-drive/world.js` next to the junction district, chaining its `zoneAt`, `walkAt`, `bounds` and `update` the same way.
4. **Add a spawn card** in `src/ui/location-picker.js` and a spawn pose in `main.js`.
5. **Connect its roads** by including its streets in the city street bake, so the network stays continuous. Don't add artificial connecting roads.
6. **Test it** with a route in `routes.json` and the round-trip, surface and spawn tools below.

---

## Testing and benchmarks

Install the tool dependencies once:

```sh
cd tools && npm install && npx playwright-core install chromium
```

The tools serve the checkout from disk to a headless GPU-backed Chromium, so no local server is needed.

| Command | What it checks |
|---|---|
| `node tools/checks.mjs` | The 15 gameplay scenarios on the [simulator test page](tools/interaction-test.html): doors, takeover, Fortuner, bikes, rickshaw, walking, weather, traffic, rail, junction, police |
| `node tools/city-roundtrip.mjs [--fast] [low balanced high ultra] [--drive\|--walk]` | Drives and walks the full route to Patna Junction and back with real controls, traffic, crowds and rain. Fails on any stall, collision or leaving the road |
| `node tools/city-surface-check.mjs` | Scans every route and both 21 km carriageways for missing road, height steps and steep grades |
| `node tools/city-spawn-check.mjs [--slow]` | Both start-menu choices enter the shared world in one click, with no page navigation. `--slow` delays street downloads by 5 s |
| `node tools/district-gameplay-profile.mjs` | FPS, 1% lows, p95/p99 frame time, draw calls, heap and load time at both spawns on every preset |
| `node tools/district-stress.mjs` | Street streaming with stalled and failing downloads |
| `node tools/motion-test.mjs` | Frame pacing of camera and car at 30–144 Hz |
| `node tools/capture.mjs <dir>` | Screenshots of fixed views with load and frame metrics (`--ref` adds OSM and satellite references) |
| `node tools/netlog.mjs [query] [--files]` | Everything downloaded before the game is playable |
| `node tools/stream-profile.mjs` | Streaming behaviour along a route |

Results from the city tools are written to `tools/results/`.

---

## Performance

Measured on an Apple M4 at 1280×720 in headless Chromium, monsoon rain at 15:00, 360 frames while moving, with traffic, pedestrians and physics active (`tools/district-gameplay-profile.mjs`).

| Preset | Spawn | Load | Avg FPS | 1% low | p95 frame | p99 frame | Draw calls | JS heap | People within 120 m |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Low | Marine Drive | 7.9 s | 119 | 46 | 11.0 ms | 16.0 ms | 703 | 137 MB | 72 |
| Low | Patna Junction | 7.4 s | 119 | 52 | 11.3 ms | 16.0 ms | 389 | 160 MB | 285 |
| Balanced | Marine Drive | 6.0 s | 105 | 16 | 13.6 ms | 25.0 ms | 858 | 198 MB | 135 |
| Balanced | Patna Junction | 6.5 s | 105 | 15 | 14.1 ms | 25.8 ms | 520 | 178 MB | 575 |
| High | Marine Drive | 6.2 s | 92 | 14 | 17.5 ms | 41.6 ms | 905 | 233 MB | 135 |
| High | Patna Junction | 6.8 s | 99 | 27 | 16.5 ms | 27.7 ms | 570 | 244 MB | 561 |
| Ultra | Marine Drive | 6.3 s | 77 | 13 | 20.8 ms | 43.3 ms | 976 | 250 MB | 135 |
| Ultra | Patna Junction | 6.8 s | 84 | 22 | 19.0 ms | 37.1 ms | 623 | 283 MB | 710 |

The 1% lows and p99 times include the first seconds after load, while nearby streaming and shader warm-up are still settling. These are single runs, and the busiest frames vary by a few milliseconds from run to run.

Memory: geometry builders used to keep every vertex in plain JavaScript arrays after the GPU already had its own copy. Releasing them cut the JavaScript heap during play by about half: 273 → 137 MB at Marine Drive and 479 → 160 MB at Patna Junction on Low. Right after load, with garbage collected, the heap is about 115–120 MB at either spawn, down from about 330 MB.

What costs the most, in order:

1. **Drawing the station crowd**: 500–700 people in the forecourt and on the platforms on High and Ultra.
2. **Crowd simulation and posing**: about 2–3 ms per frame at the station.
3. **First-use shader compilation and texture uploads**: mostly absorbed by the prewarm.

Downloads before play: about 53 MB on High. The largest items are car models (7.6 MB), ground and road textures (12.8 MB) and the crowd animation bake (4.2 MB).

---

## Deployment

Production is a static Vercel project. `vercel.json` sets the caching headers: `src/` and `index.html` revalidate on every visit, `lib/` is cached as immutable, and `assets/` is cached for a week with stale-while-revalidate. `.vercelignore` keeps `tools/` and `ref/` out of the upload.

Deploy only what is committed, so untracked local files never ship:

```sh
git push origin HEAD:main
dir=$(mktemp -d) && git archive HEAD | tar -x -C "$dir" && cd "$dir" \
  && vercel link --yes --project ganga-path && vercel --prod --yes --archive=tgz
```

Then confirm that production serves the new code, for example by comparing a changed file:

```sh
curl -fsS https://patnasimulation.site/src/main.js | shasum
```

---

## URL parameters

| Parameter | Effect |
|---|---|
| `?loc=marine-drive` / `?loc=patna-junction` | Start at that spawn and skip the picker |
| `?q=low\|balanced\|high\|ultra` | Force a graphics preset for this visit |
| `?mode=custom&hour=15&weather=monsoon` | Fixed time and weather |
| `?map=compact` | The small authored 3 km drive instead of the city |
| `?legacyLocations` | The old separate Marine Drive and Patna Junction maps |
| `?stream=0\|1`, `?streamMB=<n>` | Force chunk streaming off or on, or set its memory budget |
| `?debug` | Exposes `window.__game` for inspection |
| `?autostart`, `?capture` | Used by the test tools: start without the picker, or drive frames manually |

---

## Known issues

- **High and Ultra miss a steady 60 FPS** (16.7 ms per frame) in the busiest moments: p95 is 16.5–20.8 ms and p99 is up to about 43 ms. Low and Balanced stay under 16.7 ms p95. The main costs are the station crowd (500–700 people) and drawing the Marine Drive scenery at these presets.
- **A few roadside parked cars on one curving stretch of Ganga Path sit on the central median.** Traffic no longer stops for them, but they should be moved onto the shoulder.
- **iPhone and iPad** now load the full unified city. They used to get the compact world. This hasn't been tested on an actual iOS device.
- The JavaScript heap rises by about 4 MB on each trip between the station and Marine Drive. GPU memory stays flat. This is most likely caches filling, but it hasn't been confirmed to level off.

---

## Credits and license

Original code is under the [MIT license](LICENSE). Three.js, Draco, Basis, SunCalc-derived code and all third-party art and map data keep their own terms: see [third-party notices](THIRD_PARTY_NOTICES.md) and [asset credits](CREDITS.md). Map data © OpenStreetMap contributors (ODbL).
