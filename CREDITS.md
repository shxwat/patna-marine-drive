# Asset credits

## Vehicles
- "Bus Simulator India - Traffic Cars" by vj32621 (Sketchfab, CC BY 4.0). Buses, trucks, autos, bikes and cars, re-exported as `assets/models/traffic.glb`.
- The scooter (`assets/models/cars/Motorbike_02.glb` and its `hi/` copy) is original to this project, modelled by `tools/blender/build_scooter.py` with its HSRP number-plate texture `tools/blender/scooter_plate.png`. Its rider, the woman in the peach saree and red helmet, is the one from vj32621's pack above (CC BY 4.0), refitted to the new seat, floorboard and grips.
- Indian cars from Sketchfab, all CC BY 4.0. Wheels are split into spinning and steering parts, and lamps are separated. Each car has a full-detail copy in `assets/models/cars/hi/` (the car you drive) and a lighter version in `assets/models/cars/` (traffic):
  - "THAR 4X4" by MB_Mahesh
  - "2020 Toyota Fortuner Legender" by David_Holiday
  - "2023 Hyundai Creta" by tangwang920
  - "2022 Mahindra Scorpio-N" by BHP3D
  - "2022 Maruti Suzuki Baleno" by BHP3D
  - "2022 Maruti Suzuki Swift Dzire" by BHP3D (used in the 'Swift' slot)
  - Mahindra Bolero by Waseem_Kadri (older model, still in use)
  - Toyota Innova by taruncnair2022
  - Maruti Suzuki Alto 800 by BHP3D
  - Maruti Suzuki Ertiga by BHP3D
  - Maruti Suzuki Brezza by BHP3D
  - Ashok Leyland truck by asrafullislamsiam
  - Indian blue city bus by SuitableEar8187

  - Mahindra Scorpio Classic S11 (Stealth Black) is an editable Blender model made for this project, exported at two detail levels. The [Mahindra Scorpio Classic brochure](https://auto.mahindra.com/on/demandware.static/-/Sites-amc-Library/default/dw560e60c0/SCRC/Scorpio-Classic-Brochure_SV.pdf) and [S11 exterior photos](https://www.carwale.com/mahindra-cars/scorpio/images/scorpio-classic-left-rear-three-quarter-423783/) were visual references. The registration number is fictional.

  The Scorpio Classic and Fortuner front-door assemblies, inner pulls, hinge pivots and grip anchors were prepared in Blender with the scripts in `tools/blender/`. The Fortuner edits retain David_Holiday’s original asset attribution and CC BY 4.0 terms.

  The auto-rickshaw (Auto) and e-rickshaw (Erick) are original models built in Blender for this project. The JP Setu, Atal Path, Gandhi Setu and train are built in code.

  The player's Fortuner cabin (dashboard, instrument cluster, screen, steering wheel, seats, door trims, console, headliner and mirror) is built in code in `src/vehicles/car-interior.js` and fitted inside David_Holiday's shell; no third-party interior asset is used.

  The vehicle shadow meshes are simplified silhouettes of the credited vehicle models. Tyre components on the Thar, Scorpio, Fortuner and truck have been regrouped around their authored wheel centres.

  These are real car designs and brands, which is a trademark question even when the model licence allows reuse.

## People (Sketchfab, by ar.jethin)
- Indian Man In Tshirt, CC BY 4.0
- indian man in pattern shirt, CC BY 4.0
- Indian Office Woman, CC BY 4.0
- Indian Man, CC BY 4.0
- Indian Teenager, CC BY 4.0
- Indian Man In Kurta, Sketchfab Free Standard licence
- Indian Man In Kurta (2), Sketchfab Free Standard licence
- Indian Woman in Saree, Sketchfab Free Standard licence

The player (`assets/models/crowd/hero.glb`, built by `tools/assets/make-hero.mjs`) is "indian man in pattern shirt" (body, rig and wardrobe) wearing the face and hair texture of "Indian Man", both CC BY 4.0 by ar.jethin; the shirt is recoloured to a plain one and the skin roughness changed.

All of these are decimated, and their animations are retargeted from the three.js Xbot (Mixamo clips). The runtime crowd meshes atlas the original wardrobe, skin and normal maps. The distant crowd atlas contains renders of these same avatars.

## Mocap animations (Sketchfab, CC BY 4.0)
These are retargeted onto the avatars above; only the skeleton motion is used, re-exported to `tools/sources/anims/` (the game loads the baked `assets/anims/crowd-motion.bin.gz`).
- "Mr Man Talking hard", "Mr Man Talking On A Cell Phone", "Mr Man Talking Phone Pacing" and "Mr Man Walking" by instideal2019
- "ExoGray SittingLaughing" by 624230018
- "Kip Ridel - Sitting Idle" by pengudeus
- "man sitting" by Ace-of_spades

## Quaternius Universal Animation Library (CC0)
`tools/sources/anims/ual1.glb` and `ual2.glb` are trimmed from it (Universal Animation Library 1 and 2, Standard, by Quaternius, CC0 1.0): rail lean, fold arms, eating, crouch, seated talk, formal walk, yes/no, phone idle, second idle loop (Idle_Loop), punches (Punch_Jab, Punch_Cross, Melee_Hook), hit reactions (Hit_Chest, Hit_Head), knock-back and fall (Hit_Knockback, Death01), get-up (LayToIdle), and the dive-roll used to dodge cars (Roll; Jump_Start and Jump_Land are baked as well), and the men's locomotion: the walk of every male crowd template and the player (Walk_Loop) and their sprint (Sprint_Loop). Women keep the Xbot walk. Fight footwork, the stance, lunges and the guard are procedural IK layered on these clips.

## Poly Haven (CC0)
- Tree: tree_small_02 by Rico Cilliers (thinned LOD1)
- Textures: asphalt_02, brick_pavement_02, concrete_pavers_02, brushed_concrete, coast_sand_01, grass_ground, concrete_wall_001, beige_wall_001
- City-side mud (`assets/tex/city/`, 1k diffuse): dry_mud_field_001 (Rob Tuytel, Rico Cilliers), dry_ground_01 (Rob Tuytel), brown_mud_02 (Rob Tuytel)
- HDRIs: qwantani_afternoon_puresky (https://polyhaven.com/a/qwantani_afternoon_puresky, CC0) is the day sky: `assets/hdri/day-sky.webp` is its upper hemisphere, rotated so its sun matches the in-game sun, with the camera's lens flare removed. The day reflection/irradiance atlas is baked at load time from that sky. kloppenheim_02_puresky and kloppenheim_06_puresky give the dusk and night skies; their reflection atlases combine their lighting with a capture of the local 3D street. The roadside tree LOD and foliage cards derive from tree_small_02.

Before publishing, check the Free Standard licence terms for the three avatars that use it.

## Procedural JP Ganga Path kit

The Draco road, riverbank, thela and vehicle interpretation assets are generated by `tools/blender/generate_pmg_assets.py`. They use original procedural textures and meshes. The browser uses the Three.js r170 Draco loader and the local Draco decoder. See `lib/draco/LICENSE`.

The geographic reconstruction follows the [BSRDCL JP Ganga Path feasibility report](https://bsrdcl.bihar.gov.in/Document/ProjectFeasibilityReport_Vol_III_Stretch_A_B_C01.pdf), the [elevated road drawings](https://bsrdcl.bihar.gov.in/Document/Drawing_Volume_III_Part1_Stretch_A_B_C.pdf) and the [BISCOMAUN location and tower description](https://ncui.coop/storage/notification/ANNUAL%20REPORT%202025%20English%20-C.pdf#page=115). The game uses a compressed route and authored interpretations of buildings, public spaces and several vehicle models.

## Marine Drive chowpati (src/realmap/chowpati.js)

The stalls, carts, canopies, hand-painted boards, plastic chairs, kids' rides, bins and the selfie point are built in code for this project, with no outside assets. The layout follows Patna press coverage of the JP Ganga Path vendors: carts and tea stalls along the drive in the evening, litti-chokha and tadka chai, and the lit selfie point near Digha Golambar.

## OpenStreetMap (real-scale map, `?map=real`)

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), available under the [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/). The files in `assets/osm/` are a derived database: the JP Ganga Path carriageways, building footprints and tags, streets, named shops and amenities, ghats, places, bridges, landcover and waterways (nalas, drains and canals, `waterways.json` from `tools/osm/waterways.mjs`), projected to local metres by `tools/osm/build.mjs` from data downloaded through the Overpass API by `tools/osm/fetch.mjs`. That derived data is under the ODbL too. The J.P. Setu railway uses ten connected OSM ways for the two track alignments and their approaches. Building footprints where OSM has none come from the [Microsoft Global ML Building Footprints](https://github.com/microsoft/GlobalMLBuildingFootprints) (© Microsoft, ODbL 1.0), fetched by `tools/osm/fetch-msb.mjs`; an OSM footprint always takes precedence where both exist. Building heights without a height or `building:levels` tag (and Microsoft footprints without a height estimate), the procedural infill (only used with `?fill=1` or when no footprint data is present) buildings along the real street grid, and shop facades for POIs without a mapped footprint are estimates made by the game. They are not OSM data.


### Streamed city: building footprints, heights and street widths (`assets/osm/city/`)

- **Footprints.** Each district keeps its OSM and Microsoft footprints. Where neither has a building, a footprint from the [Overture Maps Foundation](https://overturemaps.org) buildings theme (release 2026-11-18.0, [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/)) is added. Its sources are [Google Open Buildings](https://sites.research.google/open-buildings/) (CC BY 4.0 / ODbL), Microsoft ML Building Footprints (ODbL) and OpenStreetMap (ODbL).
  - Fetched by `tools/osm/fetch-overture.py` and merged by `tools/osm/real-buildings.py` and `tools/osm/clear-city-buildings.mjs`.
  - Each building records its footprint source (`src`) and Overture id (`ovt`).
- **Heights.** Heights come from [Google Open Buildings 2.5D Temporal](https://sites.research.google/gr/open-buildings/temporal/) (2023 epoch, © Google, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)): the 85th percentile of the modelled building height over each footprint, read from the 2 m overview.
  - These are model-derived estimates from satellite imagery, not surveys. They are recorded as `hsrc: 'gob25'`.
  - Heights from OSM `height` / `building:levels` tags are `recorded`.
  - Anything else is the game's storey estimate, `estimated`.
  - Landmarks keep their documented heights.
- **Procedural buildings.** The procedural infill is marked `infill` and `estimated`. It can be hidden with Settings → Estimated buildings, or with `?infill=0`.
- **Street widths.** Main street carriageway widths (`street-widths.json`, from `tools/osm/street-widths.py`) come from the OSM `lanes` and `width` tags, © OpenStreetMap contributors, ODbL 1.0.
  - Streets without either tag use Indian urban defaults by class, and each entry records which basis it has.
- **Source audit.** `source-audit.json` holds the OSM main-road ways used by the in-game source-data overlay (key O).
- **Footprint audit.** `footprint-audit.json.gz` (from `tools/osm/footprint-audit.py`) holds the original Overture source outline of every footprint the bake shifted, trimmed, split or removed, with its dataset and Overture id. Same sources and licences as the footprints above. The overlay (key O) draws them.

### Patna Junction (`?loc=patna-junction`)

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). `assets/locations/patna-junction/map.json` is a derived database of the area around Patna Junction railway station (streets and flyovers, building footprints and tags, railway lines and platforms, named places, parks and parking) for the bounding box 25.5975–25.6085 N, 85.129–85.145 E, downloaded through the Overpass API by `tools/osm/fetch-location.mjs` and projected to local metres around 25.603 N, 85.137 E by `tools/osm/build-location.mjs`. It is under the ODbL too. Building footprints where OSM has none come from the [Microsoft Global ML Building Footprints](https://github.com/microsoft/GlobalMLBuildingFootprints) (© Microsoft, ODbL 1.0), fetched by `tools/osm/fetch-msb.mjs --loc patna-junction`. Flyover and ramp heights, building heights without tags, and the forecourt layout are estimates made by the game, not OSM data. The hoardings advertise invented businesses.

## Compact junctions and signs

The [BSRDCL alignment drawings](https://bsrdcl.bihar.gov.in/Document/Drawing_Volume_III_Part1_Stretch_A_B_C.pdf#page=6) informed local destinations and connectors. The blue [J.P. Ganga Path gantry photographed in Patna](https://navbharattimes.indiatimes.com/state/bihar/patna/7-km-ganga-driveway-digha-sabhyata-dwar-patna-become-a-world-class-tourist-hub-know-what-will-be-special/articleshow/129732005.cms) and the included Digha visual reference informed the new sign and island geometry. The signs are original redraws for the simulation. Roundabout dimensions and approach lengths are adapted to its compact layout.

The original Golghar model uses the profile and height described by [Bihar Tourism](https://tourism.bihar.gov.in/in/en/home/destinations/patna/gol-ghar). The authored Sudha booths reference [Bihar State Milk Co-operative Federation](https://comfed.bihar.gov.in/overview) branding.

## Patna mohalla (city side)
The houses, the facade atlas (windows, grills, shutters, signboards, brick, tin) and the grill texture are procedural, drawn in code (`src/world/city-atlas.js`, `src/world/city-houses.js`). The ground blends the CC0 Poly Haven mud textures listed above (`src/world/compact/city-ground.js`).

## Code

- `lib/addons/GTAOPass.js`, `Pass.js`, `GTAOShader.js`, `PoissonDenoiseShader.js`, `CopyShader.js`, `SimplexNoise.js`: three.js r170 examples (MIT). GTAOPass is patched to accept an external depth buffer without its own normal pass.
## Road realism kit (rx-road)
- Poly Haven (CC0), in `assets/tex/road/` (2k, recompressed; rough maps 1k): asphalt_pit_lane (asphalt aggregate), aerial_asphalt_01 (macro wear, cracks and patches), concrete_wall_008 (barriers, kerbs, viaduct concrete, sign pedestals), dry_ground_01 (median earth). The asphalt shader also reuses coast_sand_01 and the median shader reuses grass_ground.
- Fonts (SIL Open Font License 1.1, licence texts in `assets/fonts/`): Noto Sans Devanagari (Noto Project Authors) and Overpass (Delve Withrington, Dave Bailey, Thomas Jockin), used for the highway signs.
- Lane markings, cracks, patches, sand drifts, kerb paint, road studs, sign faces, weathering and sign steel are procedural (src/realmap/road-look.js, src/realmap/highway-signs.js).
## River water and boats (rx-water)
- `assets/tex/boat/weathered_brown_planks_*` (diffuse, normal GL, roughness, 1k): "Weathered Brown Planks" from Poly Haven (polyhaven.com), CC0. Used for the country boat (naav) hulls.
- `assets/tex/water/ganga_ripples_nor.jpg` is an original tileable wind-ripple normal map made for this project with `tools/water-normal.py` (inverse FFT of a directional wave spectrum).
- The water hyacinth, flotsam and boatmen are built in code.
## House facades (Poly Haven, CC0)
In `assets/tex/houses/` (1k diffuse, GL normal, ARM). They are packed into texture arrays at load (src/render/house-pbr.js) and applied in world space to the mohalla houses, the far LOD blocks and Golghar:
- painted_plaster_wall by Amal Kumar
- grey_plaster_02 by Rob Tuytel
- red_bricks_04 by Rob Tuytel
- concrete_wall_008 by Dario Barresi and Charlotte Baglioni
- painted_metal_shutter by Dario Barresi, Rico Cilliers and Charlotte Baglioni

The shop names on the facade signboards are made up.
## Ground and vegetation (real map, CC0)
All from [Poly Haven](https://polyhaven.com), CC0 1.0. They are repacked into albedo (AO baked in), normal + roughness, and height JPEGs in `assets/tex/ground/`:
- Ground textures: dirt (Charlotte Baglioni), mud_cracked_dry_riverbed_002 (Dario Barresi, Dimitrios Savva), brown_mud_02 (Rob Tuytel), dense_sand (Dimitrios Savva), damp_beach_sand (Dimitrios Savva), sparse_grass (Amal Kumar), farm_soil (Amal Kumar), withered_grass (Charlotte Baglioni).
- Stone pitching: coral_stone_wall (Dimitrios Savva).
- Trees and shrubs: jacaranda_tree (Rico Cilliers, with guidance from Rob Tuytel). The trunk and limbs were decimated in Blender into `assets/models/neem_wood.glb`. The impostor `assets/tex/trees/neem_imp.png` and the leaf-cluster cards `assets/tex/trees/neem_cards.png` are renders of this model.
- The grass blades, stones, brick pieces, leaves, litter and kans clumps are built in code.
- Median planting and roadside species (peepal, ashoka, eucalyptus, palm, kaner/oleander, bougainvillea): made for this project, no third-party models. The leaf-spray atlas `assets/tex/trees/plant_cards.webp` is rendered from procedural leaves by `tools/blender/plant_cards.py`; the trees are built in code (`src/realmap/botany.js`), and their impostors `assets/tex/trees/imp_*.webp` are renders of those meshes. Their bark uses `tree_a_branch_diff.jpg` (from Poly Haven tree_small_02, CC0, credited above).

## Environment audio (src/env/audio-*.js)
All ambience is synthesized in the browser with WebAudio; no recordings are used. Rain (roar, drops on road/water/leaves,
car-roof drumming), thunder, wind, birds (house crow, common myna, red-vented bulbul, black kite, rose-ringed parakeets),
crickets, frogs, dog barks, river lapping, oars, traffic hum, horns, bike engines and crowd babble are generated from
noise, oscillators and simple modal/formant models in src/audio/synth.js.
- `src/env/astro.js`: sun/moon position, rise/set and moon phase formulas ported from SunCalc by Vladimir Agafonkin (BSD-2-Clause, https://github.com/mourner/suncalc), with rise/set polished by bisection.
- Live weather: Open-Meteo (https://open-meteo.com), free, no key, CC BY 4.0 data. Fetched at runtime in `src/env/live.js`.

### Audio recordings

All source recordings below are available under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). Local files are trimmed, high-pass filtered, level matched, and exported as mono PCM. The Fortuner diesel bank crossfades recorded RPM and load states. Its source vehicles are acoustic proxies. Other engine textures use short overlapping grains under the simulated firing and exhaust layers.

| Files | Source |
| --- | --- |
| `fortuner-diesel.wav`, `fortuner-diesel-start.wav` | [4WD Engine & Rev.wav, Alex_hears_things](https://freesound.org/people/Alex_hears_things/sounds/379914/) for Toyota Hilux diesel ignition, idle, and low revs. [Diesel-drive.wav, fastson](https://freesound.org/people/fastson/sounds/243783/) for a road-going TDI under load, on cruise, and on lift-off. RPM anchors are estimated from the firing order in the recordings. |
| `diesel.wav` | [Diesel engine idle and gas, Iridiuss](https://freesound.org/people/Iridiuss/sounds/399773/) |
| `diesel-start.wav` | [Car engine.wav, BeeProductive](https://freesound.org/people/BeeProductive/sounds/395586/) |
| `petrol.wav`, `petrol-start.wav` | [Car Engine Start, Idle, and Revving.wav, NHumphrey](https://freesound.org/people/NHumphrey/sounds/200973/) |
| `single.wav` | [honda-monkey-sound-9, jonatantevaniemi](https://freesound.org/people/jonatantevaniemi/sounds/773004/) |
| `door.wav` | [car-door_slam.wav, KRAFTWERK2K1](https://freesound.org/people/KRAFTWERK2K1/sounds/32415/) |
| `handle.wav`, `door-alt.wav` | [Car Door open and close.wav, NachtmahrTV](https://freesound.org/people/NachtmahrTV/sounds/556689/) |

## Patna Junction landmarks (station building, Mahavir Mandir)

`assets/locations/patna-junction/models/` (station, mahavir-mandir and their `_lod1` copies) are original models built in code by `tools/blender/build_patna_landmarks.py`. The murals, signs, departure board, Indian Railways roundel, jali relief, temple bands, stall boards and prasad textures are painted in code by `tools/assets/landmark-atlas.mjs`; the grime, solar-cell, floor and flag textures are generated by the Blender script. Tiling surface textures from [ambientCG](https://ambientcg.com) (CC0 1.0): PaintedPlaster017, Plaster001 and Concrete034 (`tools/sources/patna-junction/tex/`).

Footprints and placement come from OpenStreetMap ways 129093876 (station main building) and 388210933 (Mahavir Sthan), © OpenStreetMap contributors, ODbL 1.0. Wikimedia Commons photographs were used only as visual reference and are not included: "Patna Junction .jpg" (2019), "Patna junction front view.jpg" (2019), "Patna junction.jpg" (2019), "Patna Rail Station.jpg" (2024, CaptainSI), "Mahavir Mandir from Buddha Smriti Park.JPG" (2015), "Mahavir Mandir - 55446610929.jpg" (2024, Shivam Setu), "Mahavir Mandir Front Gate and Shoe Stand.jpg" and "Mahavir Mandir.jpg" (2009, Samtxneo). The Indian Railways roundel and station name boards are depictions of the real signage at this public building.
## Patna Junction railway
- Track layout, switches, platforms 1-10, foot overbridges and their stairs at Patna Junction (`assets/locations/patna-junction/rail.json`) are derived from OpenStreetMap data, © OpenStreetMap contributors, available under the Open Database License (ODbL 1.0). Baked by `tools/osm/rail-patna-junction.mjs`.
- The station's track, platforms, sheds, overbridges, OHE, signals, WAP-7 locomotive and LHB coaches are built in code (`src/locations/patna-junction/rail*.js`); liveries and signs are drawn on canvas at load time.

## Gandhi Maidan landmarks (`src/realmap/maidan-landmarks.js`, the Gandhi statue in `src/realmap/cityside.js`)

Sabhyata Dwar, Biscomaun Bhawan, Gyan Bhawan, Bapu Sabhagar, Shri Krishna Memorial Hall, Kargil Chowk and the Mahatma Gandhi statue are original models built in code. Inscriptions, the statue's relief, plaque and scroll, and the Biscomaun facade are painted on canvas at load time. No photograph is included in the game.

- Footprints and positions come from OpenStreetMap (© OpenStreetMap contributors, ODbL 1.0). Heights come from Google Open Buildings 2.5D Temporal (CC BY 4.0) where available.
- Stated facts (heights, storeys, dates, materials) come from the English Wikipedia articles on Sabhyata Dwar, Biscomaun Bhawan, Gandhi Maidan and the Gandhi statue (CC BY-SA 4.0).
- Wikimedia Commons photographs were used only as visual reference (CC BY-SA 3.0 / 4.0):
  - "Biscoman Bhawan 01.JPG" and "Biscoman Bhawan 02.JPG" (Shivamsetu)
  - "Biscomaun Bhawan, Patna 2014-02-14 10-36.jpg" (Abhinav paulite)
  - "Gandhi Maidan, Patna 2016.jpg" (KhojKaBojh)
  - "Gandhi maidan patna.jpg" (Shubham14318)
  - "Gyan Bhavan patna bihar.jpg" (Ayushraanjann)
  - "Gyan Bhawan.jpg" (Shivamsetu)
  - "Kargil chowk.jpg" (Sauravanuraj)
  - "New Gandhi statue Patna 01.JPG" (Shivamsetu)
  - "SK Memorial Hall outside.jpg" (Shivamsetu)
  - "Sabhyata Dwar,patna.jpg" and "Sabhyata Dwar ,patna.jpg" (Posiedon2M39)
  - "Sabhyata dwar...jpg" (Prince Akhtar)
  - "View of Patna city from the top of Golghar.jpg" (Nandanupadhyay)
- What each model takes from a source and what is approximated is listed per landmark in `LANDMARK_MODELS` (`src/realmap/landmark-patch.js`). The source inspector (key I) shows it in game. No exterior photograph of Bapu Sabhagar was found on Commons, so that model is an approximation from its footprint.

## Title and loading screen art (`assets/ui/loading/`)

`ganga-path-golden.webp`, `ganga-path-dusk.webp`, `sabhyata-dwar.webp` and `riverfront-air.webp` are in-game renders of this simulator at ultra quality with the HUD hidden. They are original work of this project. `assets/intro/riverfront.jpg` predates this section and has no recorded source. Confirm its licence before release. `slides.json` lists the images and the loading tips.
