# Landmark model prompts (for an external 3D generator)

Each landmark below is in the game already, built procedurally or from map data. A dedicated model makes it
match the real building. Generate one GLB per landmark, drop it in `assets/models/landmarks/<file>.glb`, and it
replaces the procedural version.

## Rules every model must follow (paste these with each prompt)

- Format: a single `.glb` (glTF 2.0 binary) with embedded textures.
- Units: metres, real-world scale. +Y is up. The origin is the centre of the footprint at ground level.
- Orientation: the main entrance faces +Z.
- Budget: LOD0 under 60,000 triangles, plus an optional `_lod1.glb` under 10,000 triangles.
- Textures: PBR metal/rough (base colour, normal, ORM), 2048 px maximum, sRGB base colour.
- No baked lighting, shadows or ambient occlusion in the base colour.
- Material names the game reacts to: `window_lit` (glows at night), `lamp` (light fittings), `flag` (animated
  cloth), `glass` (reflective). Everything else uses ordinary names.
- One mesh per material. No cameras, lights, animations or invisible helper objects.
- Weathering: Patna is dusty and humid. Use light monsoon streaks below cornices, dust on ledges, and slight
  grime at the plinth. The surfaces should not look brand new.

## 1. Patna High Court — `patna-high-court.glb`

> A 3D model of the Patna High Court, Bihar, India (opened 1916; architects J. F. Munnings and A. M. Millwood).
> It is a neo-classical "Palladian country-house" building painted white to off-white (#F1EEE6). It is a long
> U-shaped range about 180 m by 210 m overall. The wings are about 25-30 m deep and two tall storeys high, with
> eaves at about 13-15 m. Arcaded and colonnaded verandas wrap both floors. The raised central section has a
> pedimented portico on paired Doric columns, with steps up to it. A high round dome on a columned drum rises
> over the main hall at the centre of the spine, to a top of about 27-30 m, with a small lantern. The roof is
> flat behind a balustraded parapet. Green-painted timber louvred doors sit inside the verandas. The ground is
> marked by a low plinth. Realistic, slightly weathered white lime plaster.

Footprint reference: the OSM way 388216795 outline, in the game at city (-1224, -1483).

## 2. Bihar Museum — `bihar-museum.glb`

> A 3D model of the Bihar Museum, Patna (Maki and Associates with Opolis, 2017). It is a low, spread-out campus
> of linked angular pavilions on the south side of Bailey Road, about 280 m by 200 m overall. The pavilions are
> 10-16 m tall, and the tallest exhibition volumes reach about 20 m. They are clad in rust-brown weathering
> corten steel panels (#7A3E22 to #8A4A2A) with long horizontal joints. Full-height glass corridors link them.
> There are seven open courtyards: a triangular one with two peepal trees and an amphitheatre, and a stone-paved
> one with a bridge. A round squat drum pavilion about 33 m across, with an open light well, stands at the west
> entrance. The roofs are flat and pale. The lawns are planted with trees. The style is minimalist: no
> ornament, few openings, and deep shadowed recesses.

## 3. Patliputra Karuna Stupa, Buddha Smriti Park — `karuna-stupa.glb`

> A 3D model of the Patliputra Karuna Stupa in Buddha Smriti Park, next to Patna Junction railway station
> (2010). It is a 61 m (200 ft) tall white stupa. A smooth white dome (anda), about 43 m across, sits on a
> circular relic hall whose wall is a continuous band of structural glazing. Two circular walkways with white
> parapets circle it at two heights, reached by gently sloping ramps, and lead to a viewing terrace. A square
> harmika on top carries a spire of stacked discs ending in a small gilded finial. A wide circular podium about
> 60 m across sits below. The finish is off-white concrete or plaster (#F2F0EA) with pale grey shadows.

## 4. Mahatma Gandhi statue, Gandhi Maidan — `gandhi-statue.glb`

> A 3D model of the 72 ft Mahatma Gandhi statue at Gandhi Maidan, Patna (sculptor Ram Sutar, unveiled 2013).
> It is a dark patinated bronze group: Gandhi walking forward in a dhoti and shawl, bald, with round glasses
> and a walking staff, about 12 m tall, with a child on each side walking with him, holding his hands. It
> stands on a 7.3 m polished dark granite pedestal with a red sandstone base course and a bronze name plaque
> reading "महात्मा गांधी / MAHATMA GANDHI", over four broad white steps 2.4 m high in all. The total height is
> about 22 m. Floodlights sit at the step corners.

## 5. Mahavir Mandir — `mahavir-mandir.glb`

> A 3D model of Mahavir Mandir (Hanuman temple) beside Patna Junction railway station, rebuilt 1983-87 in
> white marble (#F4F1EA). The plan is a block about 53 m by 19 m, with the front facing east onto the station
> forecourt. It has a three-storey marble front with a colonnade, jaali screens and the temple name band, and
> two Nagara (curvilinear) shikharas: the main one rises about 30 m above the roof, the smaller one about
> 20 m. Each shikhara has projecting ribs, horizontal storey courses and small replica spires, and is topped
> by a ribbed amalaka, a gold kalash and saffron and red pennants. A row of yellow-painted prasad and flower
> stalls with marigold garlands stands along the front at ground level. Iron entrance gates sit under a
> round-hooded portal.

## 6. Golghar — `golghar.glb`

> A 3D model of Golghar, Patna (a British granary of 1786). It is a pillarless beehive dome of brick masonry
> with lime-surkhi plaster, 29 m high on a 0.6 m plinth. The base is about 35-42 m across, the walls are 3.6 m
> thick at the base, and the dome tapers continuously to a small flat top with a 0.8 m grain hole and a small
> railing. Two external spiral stairways of about 145 steps each wind up the outside in opposite directions
> and meet at the top. The plaster is ochre-cream (#C9B89A), weathered with dark streaks.

## 7. Biscomaun Bhawan — `biscomaun-bhawan.glb`

> A 3D model of Biscomaun Bhawan, Patna (1971), an 18-storey, roughly 71 m reinforced-concrete office tower on
> the west side of Gandhi Maidan. It has a compact, chamfered-square plan about 30 m across, horizontal bands
> of windows between white spandrels, and a revolving restaurant ring at the 17th-18th floor with a deeper
> glazed band. The concrete is pale grey-white, with rooftop water tanks and an antenna mast.

## 8. Sri Krishna Memorial Hall — `sk-memorial-hall.glb`

> A 3D model of Sri Krishna Memorial Hall, Patna (1976), a drum-shaped auditorium about 64 m across on the
> north side of Gandhi Maidan. A circular wall about 15 m high with vertical fins and recessed entrances
> carries a shallow domed or conical roof, with a projecting entrance canopy at the main front. The
> concrete is cream-painted.

## 9. City Centre Patna — `city-centre-patna.glb`

> A 3D model of City Centre Patna (Ambuja Neotia), Budh Marg, Lodipur. It is a four-storey contemporary
> shopping arcade on a roughly 105 m by 100 m site, with a glazed atrium entrance, large brand signage boxes
> and light grey aluminium cladding. A taller hotel block (about 14 floors) stands within the complex. A
> landscaped forecourt with trees and a drop-off sits at the front.

Sources: OpenStreetMap (ODbL), Wikipedia, Bihar Tourism, and Bihar archaeology pages. The research notes are in
the session that wrote this file. Dimensions marked "about" are estimates from imagery.
