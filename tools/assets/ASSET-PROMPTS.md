# Asset prompts for an external AI (models, textures, sounds)

Use the target paths and export specifications below when making assets for Patna Simulation. New vehicle,
crowd, prop, animal, texture and sound types need a runtime registration step. The flyover renderer already
uses the four Madhubani PNGs, and vehicle horns use the WAV files listed under Sounds. The Blender cycle
rickshaw is active as parked scenery at Patna Junction. Landmark briefs live in `MODEL-PROMPTS.md`.

The game is set in Patna, Bihar, India, today. Everything should look used and real, never showroom-new:
dust, sun-faded paint, small dents, mud on the lower panels, stickers.

---------------------------------------------------------------------------------------------------------------

## A. Vehicles: `assets/models/cars/<Name>.glb`

Paste these technical rules with every vehicle prompt:

- One `.glb` in metres at real-world size. +Y is up. **The front of the vehicle faces +Z.** The origin sits on the
  ground under the centre of the vehicle.
- Node names: a root `veh_<Name>`, a `body` holding everything else, `head_<Name>` (headlamp lens meshes only),
  `tail_<Name>` (tail and brake lamp lens meshes only), and `wheel0_<Name>`, `wheel1_<Name>`, ... for each wheel.
  Each wheel node's origin is at the wheel centre and it spins about X. The order is front-left, front-right,
  rear-left, rear-right.
- Paintable body panels use a material named `primary` with a white base colour; the game tints it. Glass uses a
  material whose name contains `glass`. Indicator lenses are named `indicator_l*` and `indicator_r*`, amber.
- Budget: 8-15k triangles (bus or truck 25k). Textures at most 1024 px, PBR metal/rough. Separate the interior
  only if the cab is open (auto, e-rickshaw).
- Indian number plate: a white plate mesh with a material named `number_plate` and a blank texture; the game
  writes the number.

1. **Cycle-rickshaw** (`CycleRickshaw`)
   > Patna cycle-rickshaw: a tricycle with a rider saddle at the front and one front wheel, plus a two-seat
   > passenger bench over two rear wheels. It has a folding black rexine hood on a steel frame and a cushion in
   > faded maroon vinyl with a tinsel fringe. The frame is painted green or blue with flower-pattern decals and
   > rubber mudflaps that read "Jai Mata Di". There are spoked wheels, a bell, a basket under the seat and a
   > rusty chain guard. Length 2.9 m, width 1.1 m, hood height 1.9 m. Include an optional skinned rider in a
   > vest and lungi with a gamchha on the head, as a separate node `rider_CycleRickshaw` in Mixamo T-pose.

2. **Tempo / Vikram passenger tempo** (`Tempo`)
   > Patna six-seater shared tempo (Vikram / Bajaj RE Maxima style): a three-wheeler with a yellow and black
   > body, a larger cabin than an auto, side benches facing each other in the back, a canvas roof, and route
   > text painted in Hindi on the side ("स्टेशन - गांधी मैदान - कुर्जी"). It has a black grille, a single
   > headlamp, mudflaps, and dust caked on the lower half. Length 3.6 m, width 1.5 m, height 2.0 m.

3. **Tata Magic / Ace mini-truck** (`Ace`)
   > Tata Ace "chhota hathi" mini truck: a white cab with an open load bed with drop sides, carrying sacks or
   > crates. The tailgate is hand-painted with "HORN PLEASE", "OK TATA" and a lotus motif, and black thread
   > hangs off the bumper (nazar). Length 3.8 m, width 1.5 m, height 1.85 m.

4. **BSRTC / Patna city bus** (`CityBus`)
   > A Patna city bus (Bihar State Road Transport Corporation): a 12 m single-deck diesel bus in BSRTC colours
   > (green or white with a yellow band), sliding windows with some open, a destination LED board in Hindi
   > ("गांधी मैदान"), passengers' arms on the windows, a dusty rear with an advertisement, and a ladder to a
   > roof carrier. Length 11.5 m, width 2.55 m, height 3.2 m.

5. **Tractor with trolley** (`Tractor`)
   > A red Mahindra-style tractor pulling a two-wheel trolley loaded with sand or bricks. The tractor plays
   > loud music (a speaker on the bonnet), has a mud-caked trolley, reflective tape and a hand-painted
   > registration on the trolley. Total length 8.5 m, width 2.1 m, height 2.4 m. Put the trolley on its own
   > node `trolley_Tractor` with its pivot at the hitch.

6. **Scooter** (`Scooter`)
   > An Indian scooter (Activa-like generic design, no logos) in pearl white or grey, with a footboard, a rider
   > in a helmet, and a woman pillion sitting side-saddle in a salwar suit. Length 1.8 m. Follow the same rules
   > as `Motorbike_02` (`rider_Scooter`).

7. **Bicycle** (`Cycle`)
   > A black Hero or Atlas-style roadster bicycle with a rear carrier holding a milk can. The rider wears a
   > shirt and trousers. Length 1.8 m.

8. **Bihar Police Bolero** (`PoliceBolero`)
   > A Mahindra Bolero-shaped police jeep in white with a blue band, "BIHAR POLICE" in Hindi and English, a red
   > and blue light bar, and a mesh window guard. Length 3.99 m, width 1.75 m, height 1.88 m.

9. **Ambulance** (`Ambulance`)
   > A white Force Traveller-shaped ambulance with "102 एम्बुलेंस" in red and a blue beacon. Length 5.4 m.

## B. People: `assets/models/crowd/<name>.glb`

Rules: a realistic South-Asian adult, 1.55-1.80 m, in T-pose. Use a **Mixamo / Ready-Player-Me bone naming**
skeleton (Hips, Spine, Spine1, Spine2, Neck, Head, LeftUpLeg, LeftLeg, LeftFoot, LeftToeBase, LeftArm,
LeftForeArm, LeftHand, ...) so the game's walk, run and idle clips retarget. Feet on Y = 0, facing +Z. At most
20k triangles and one 2K texture set. No children.

1. `rickshaw_puller`: a thin older man, dark skin, in a sweat-stained vest, a checked lungi tucked up, a gamchha
   on his shoulder and rubber chappals.
2. `shopkeeper`: a middle-aged man with a paunch, in a white kurta-pyjama with a Nehru jacket and a tilak.
3. `constable`: a Bihar Police constable in khaki uniform, beret, lathi (bamboo stick) and boots.
4. `woman_salwar`: a woman in a printed salwar kameez with a dupatta and sandals, carrying a handbag.
5. `student_man`: a young man in jeans and a checked shirt, with a backpack and a phone in his hand.
6. `elder_gamchha`: an old man in a dhoti and half-sleeve shirt, with a red gamchha on his head and a walking
   stick.
7. `vendor_woman`: a woman in a cotton saree with its end tucked at the waist and glass bangles, sitting
   cross-legged (sitting pose model, not rigged), selling vegetables.

## C. Street props: `assets/models/props/<name>.glb`

Rules: metres, origin at the centre of the base on the ground, +Z is the customer or road side. At most 3-6k
triangles, textures at most 1K. Names are given in brackets.

1. [`chai_tapri`] A roadside tea stall: a plywood and tin box counter 1.8 x 0.9 x 1.1 m with a kerosene stove,
   an aluminium kettle, glass jars of rusk and biscuits, a tarpaulin awning on bamboo poles, and two wooden
   benches.
2. [`paan_gumti`] A metal kiosk 1.2 x 1.2 x 2.2 m in faded blue, with hanging gutka sachet strips, a small
   mirror and a cigarette display.
3. [`thela_fruit`] A four-wheel wooden handcart with a pyramid of bananas, apples and oranges, a hanging
   weighing scale, and a beach umbrella.
4. [`thela_veg`] A handcart of vegetables (tomato, onion, chillies, lauki) under a jute sack shade.
5. [`litti_stall`] A litti-chokha stall: a clay or iron angithi with glowing coals, littis on it and a steel
   counter. Make the coals emissive and the material name `coal_glow`.
6. [`flower_stall`] A temple flower and prasad stall: marigold garlands hanging in rows, laddu boxes and red
   chunri, on a wooden platform 2 x 1.2 m with a yellow awning.
7. [`transformer`] An Indian roadside transformer on a two-pole H-frame platform: a grey transformer tank,
   fuse boxes, tangled cables and a "खतरा 11000 वोल्ट" danger plate. Height 6 m.
8. [`electric_pole`] A rail-section (I-section) or RCC electric pole 9 m tall with two crossarms,
   insulators and a street-lamp bracket, plus a cable-TV wire junction box. Wires are not included; the game
   draws them.
9. [`bus_stop`] A steel bus shelter with a tin roof, a bench and an advertising panel, 4 x 1.6 x 2.7 m.
10. [`barricade`] A yellow and black striped steel police barricade with "BIHAR POLICE" on it, 2 m long.
11. [`garbage_heap`] A heap of plastic bags, paper and vegetable waste, 1.5 m across, plus a green municipal
    dustbin that reads "पटना नगर निगम".
12. [`hand_pump`] A cast-iron India Mark II hand pump on a concrete platform with a wet drain.
13. [`water_tank_roof`] A black plastic Sintex-style rooftop water tank, 1000 L.
14. [`bike_parked_row`] Five parked motorbikes and scooters at slight angles, as one mesh (for cheap
    background parking).

## D. Animals: `assets/models/animals/<name>.glb`

Rigged quadrupeds with idle, walk and lie-down clips baked in, at most 8k triangles.

1. `cow`: a white or grey Indian zebu cow with a hump and dewlap, lying in the middle of the road or walking
   slowly.
2. `dog`: a brown Indian pariah dog with a curled tail, sleeping or trotting.
3. `goat`: a black Bengal goat.

## E. Textures (image AI): `assets/tex/city/<name>.png`

Rules: seamless where marked; 1024 x 1024 unless stated; flat front-on view with no perspective and no
lighting. Use only fictional shop and brand names, never real logos.

1. `shop_signs_atlas.png` (2048 x 2048, a 4 x 8 grid of separate boards, not seamless):
   > A sheet of 32 Indian shop signboards, each front-on and rectangular: "शर्मा स्वीट्स / Sharma Sweets",
   > "जय माँ दुर्गा मेडिकल हॉल", "New Bihar Mobile Centre", "राज होटल एंड लॉज", "Gupta Cloth House",
   > "बाबा फोटो स्टूडियो", "Patliputra Electronics", "Annapurna Bhojnalaya", and others like them. Use flex and
   > vinyl print styles with bright red, yellow, blue and green backgrounds, photos of products, phone numbers,
   > slightly faded and dusty, and a few with torn corners.
2. `hoardings_atlas.png` (2048 x 1024, 4 x 2): billboards for fictional coaching institutes ("Super 40
   Academy"), cement ("Majboot Cement"), mobile shops and a political-style "स्वागत है" welcome banner with
   generic faces. Use bold Hindi typography.
3. `posters_wall.png` (seamless): a wall covered in layers of torn posters: tuition ads, movie-style posters
   with invented titles, "किराये के लिए" notices, and paan stains.
4. `madhubani_pillar_1..4.png` (512 x 2048, vertical): Madhubani (Mithila) folk painting panels for flyover
   pillars: fish, peacock, sun, tree of life, a wedding procession, and Bihar's Chhath puja women at the
   river. Use a black line-work border, flat red, yellow, green and indigo fill on a cream background, slightly
   weathered.
5. `asphalt_patched.png` (seamless, 2048): Indian city asphalt: grey, dusty, with darker fresh patch
   rectangles, tyre-polish lanes, oil stains, cracks, a pothole filled with gravel, and sand drifting in from
   the edge. Also produce a matching normal map and roughness map.
6. `paver_footpath.png` (seamless): grey and red interlocking zig-zag paver blocks, with some missing, dust in
   the joints, and paan spit stains.
7. `compound_wall.png` (seamless horizontally, 2048 x 512): a whitewashed brick boundary wall with an ochre
   base band, monsoon algae stains, "यहाँ पेशाब करना मना है" stencil text and a painted government emblem
   panel.
8. `shopfront_rows.png` (2048 x 1024, 4 shopfronts in a row): ground-floor Patna shops with rolling shutters
   (half open), signboards, hanging chips packets, plastic chairs, and a tangle of wires above.

## F. Sounds: `assets/audio/<name>.ogg` (or `.wav`)

Mono, 44.1 kHz. Loops must loop without a click. No music with lyrics.
The horn loader reads mono PCM WAV and alternates between `<name>.wav` and `<name>_2.wav`.

1. `horn_auto.wav`, `horn_bike.wav`, `horn_bus_pressure.wav`, `horn_truck_musical.wav`: Indian vehicle horns, two variants each.
2. `auto_engine_loop.ogg`: an idling and revving 2-stroke/CNG auto-rickshaw engine, as a 4 s loop.
3. `erick_whine_loop.ogg`: an e-rickshaw motor whine with rattling body panels.
4. `street_ambience_day_loop.ogg` (60 s): a busy Patna street: distant horns, vendors calling in Hindi and
   Bhojpuri ("सब्ज़ी ले लो", "चाय-चाय"), cycle-rickshaw bells and chatter.
5. `station_announcement_*.ogg`: Indian Railways style announcements in Hindi and English with a chime:
   "यात्रीगण कृपया ध्यान दें, गाड़ी संख्या ... प्लेटफॉर्म संख्या ... पर आ रही है". Use an invented train
   number.
6. `temple_bells_loop.ogg`: Mahavir Mandir temple bells and a distant "जय श्री राम" chant.
7. `evening_azaan_far.ogg`: a far-away call to prayer with reverb (respectful, distant).
8. `ganga_ghat_loop.ogg`: river lapping, boatmen's oars, birds and distant aarti bells.
