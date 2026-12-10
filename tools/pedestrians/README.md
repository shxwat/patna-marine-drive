# Patna pedestrian overhaul

This worktree starts from the committed simulator at `4ce462a`. The test scene runs the real city, traffic, car, walker and camera. The scenario module adds a few fixed pedestrians for repeatable shots and crossing checks.

## Audit

| Area | Committed baseline | Feature branch |
| --- | --- | --- |
| Cast | Eight skinned Indian pedestrians with repeated clothing and faces | Fifteen individually shaped MakeHuman/MPFB rigs, each with two wardrobe palettes. The eight original models continue to supply local wardrobe and vehicle occupants. |
| Animation | Retargeted motion, distance-driven gaits and foot IK | Shared Mixamo-style hierarchy, anatomical palm alignment for the new cast, separate skin and eye materials, facial morphs, phone meshes and shoe-specific sole sampling. |
| Routes | The real-map layout populated the promenade, ghats, stalls and beaches. Defined crossing fixtures were on the compact map. | City agents spawn on sampled raised footpaths. Side-street crossings require a walkable landing, a level match and a clear vehicle arrival window. Shopfronts, schools, offices and police stations influence the local cast. |
| Rendering | Full rigs close to the camera, vertex-animation textures farther out, cards at the outer distance | Skinned near rigs share textures and pose data. Distant instances sample shared half-float bone rows and use the same gait choice and stride phase. Far cards reuse the existing atlas. |
| Load | Distance and weather already adjusted the crowd budget | The extra city cells stream by distance. The main quality budget shortens the expensive pose tiers and reduces city streaming reach under load. |

The [photogrammetry review](scans/README.md) documents the five licensed scan assets and their separate visual verification scene.

## Running and reproducing

Serve this worktree on its own port.

```sh
python3 -m http.server 5397 --bind 127.0.0.1
```

Open [the test scenes](http://localhost:5397/tools/pedestrians/scenario.html). The Gandhi Maidan bookmark is on a city footpath near a side-street crossing. The Ganga Path bookmark puts the driver beside the Collectorate promenade. The normal first-person camera and controls remain available in both scenes. The `npc=legacy` flag skips the additional cast while retaining the branch's navigation and render code.

With the existing tool dependencies and Playwright Chromium installed, run:

```sh
node tools/pedestrians/verify.mjs .captures/pedestrian-qa all high
node tools/checks.mjs
```

The pedestrian verifier records first-person movement, frame timing, process RSS, JS heap, scene complexity and crowd counts. It also checks that a pedestrian waits for an approaching vehicle and crosses after the lane clears. RSS is process-resident memory on a unified-memory machine and can include shared pages. The reported frame rate is the cadence observed by Playwright Chromium at 1280 × 720 after a warm-up.

## Local verification

High preset, 1280 × 720, Apple M4 with 16 GB, Chrome/ANGLE Metal on WebGL 2. Each sample covers 8.5 seconds after warm-up.

| First-person scene | Mean FPS | P95 frame interval | Peak visible pedestrians | JS heap | Browser renderer RSS |
| --- | ---: | ---: | ---: | ---: | ---: |
| Gandhi Maidan sidewalk | 120.0 | 9.2 ms | 9 | 305 MiB | 1,915 MiB |
| Ganga Path from the Fortuner | 118.1 | 10.0 ms | 37 | 319 MiB | 1,625 MiB |

The measured 5.17 m side-street crossing waited for an approaching vehicle, ignored traffic at another elevation and completed when the lane cleared. Across 207 planted-foot samples in that crossing, the 95th-percentile sole height error was 1.75 cm and the 95th-percentile ankle offset from its lock point was 2.77 cm. The driving capture observed three horn reactions. All 15 existing simulator regression scenarios passed.

## Asset sources and regeneration

- The new GLBs use MPFB's MakeHuman base geometry, Mixamo-style rig, face targets, and CC0 system skins, eyes, eyebrows, hairstyles, fabric textures and garment meshes. Each profile specifies age, height, mass, nose and jaw shape, hair, outfit and palette. The cap geometry, skin microdetail maps, wardrobe adjustments and contact logic were authored on this branch. [MPFB asset license](https://github.com/makehumancommunity/mpfb2/blob/master/LICENSE.ASSETS.md) · [MakeHuman system asset inventory](https://static.makehumancommunity.org/assets/assetpacks/makehuman_system_assets.html)
- The original `ar.jethin` Indian models and their licenses are listed in [project credits](../../CREDITS.md). They continue to provide kurta, saree and other local wardrobe silhouettes. Production redistribution still needs the existing license review for the three Sketchfab Free Standard assets. No new verified Indian photogrammetry scan was added.
- The motion bundle retargets the project's existing credited Xbot, CC BY 4.0 motion sources and CC0 Quaternius clips. Street crossing uses the normal authored walk plus a separate traffic check and head turn. Phone and conversational facial movement are lightweight procedural layers. [Motion provenance](../../CREDITS.md#mocap-animations-sketchfab-cc-by-40)
- The city route index reads the checked-in OpenStreetMap-derived street and POI data and compares sample points with the simulator's pavement height query. It infers crossings over minor side-street mouths. Coverage follows the shipped sidewalk data. [OpenStreetMap attribution](https://www.openstreetmap.org/copyright)

Rebuild with Blender 5.2.0 and the MPFB source at `3dd4b202ab5c2f1ac47e391d89302e0258ca3803`. Download and extract the CC0 MakeHuman system assets outside the repository. The source ZIP and uncompressed Blender exports are build inputs.

```sh
blender -b -t 3 --factory-startup --python-exit-code 1 -P tools/pedestrians/build.py -- /path/to/mpfb2/src /path/to/system-assets /tmp/patna-npc-raw
node tools/pedestrians/pack.mjs /tmp/patna-npc-raw
node tools/pedestrians/bake-motion.mjs
```

## Integration with gfx/next

- `gfx/next` reorganised `src/assets.js` into `src/core/assets.js` and `src/crowd.js`, `src/people.js`, `src/people-far.js` and `src/retarget.js` under `src/people/`. Reapply the asset, gait, pose and instancing hooks against those destination paths and adjust the imports for `src/pedestrians/`. The motion bake page also has import changes from that reorganisation.
- Both branches edit `src/realmap/life.js`. Retain its existing promenade, weather, stalls, structures and streaming hooks. Add the city sidewalk delegate to its crowd layout, give city pedestrians a distinct chunk key, and use the destination world's level-aware `walkAt` contract for root and foot contacts. Recheck the Gandhi Maidan and Collectorate bookmarks against the destination map before using them for QA.
- The new roster and motion pack load through the existing Draco loader and the compressed motion decoder. Missing assets use the base cast. Actor template indices for the player, drivers, passengers and vehicle transfers stay independent of pedestrian appearance overrides.
- The current product renderer is Three.js r170 WebGL 2. The far tier uses a WebGL material hook. A WebGPU migration needs a TSL vertex node or equivalent storage-backed skinning path, and validation against the shared renderer and post-processing. The skin shader here approximates diffuse wrap in direct lighting.
- Close-ups show improved silhouettes and more varied material detail. They still show stylised face shading, hair cards, shared wardrobe shapes and pose issues. AAA photorealism, fully eliminated foot slip and a native WebGPU crowd remain open.
