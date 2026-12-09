# Open world design for Patna Simulation

Keep building on Three.js. Patna already has mapped roads, streamed districts, a drone camera, and a player who can leave the car. The next useful milestone is a journey that feels good from both the driver's seat and the pavement. Two short routes can serve as gameplay prototypes and repeatable performance tests.

## Design a route around what the player does

The original PUBG team divided its UE4 map into buildings, towns, regions, and the whole world so artists and designers could iterate on different scales. The team adjusted distances around how players would travel and encounter each other. [PUBG developer interview](https://www.unrealengine.com/developer-interviews/playerunknown-s-battlegrounds-takes-aim-at-the-battle-royale-crown)

For Marine Drive, give a first-time player a destination: drive from Digha, find a chai stall, pull over, get out, and walk to the river. Watch where the player misses the turn, struggles to park, or loses sight of the water. Those observations tell us whether to move a sign, open a gap in a kerb, or adjust the camera. For Patna Junction, try the same exercise on foot from the forecourt to a platform.

## Give the car and the camera different loading priorities

Epic's World Partition guide describes loading grid cells around one or more streaming sources. A player can be one source, and a future destination can be another. This is a later Unreal design reference; PUBG's original development account describes UE4 level streaming. [Epic's World Partition guide](https://dev.epicgames.com/documentation/unreal-engine/world-partition-in-unreal-engine)

| Player action | Load first | Detail that can wait |
|---|---|---|
| Approaching a flyover | Road surface, deck height, barriers and nearby traffic | Distant pedestrians and vehicle interiors |
| Moving the drone away from a parked car | Terrain and skyline around the camera, with the car's immediate surroundings kept ready | Street-level detail directly below a high camera |
| Walking into Patna Junction | Forecourt collision, station entrance, platform access and parked starter vehicle | Distant rail clips and carriage interiors |

A starting estimate for look-ahead distance is vehicle speed multiplied by measured tile-ready time, plus a safety margin. At 25 m/s, two seconds to fetch, decode, and upload a tile consumes 50 metres of road. Measure that delay on a phone with a cold cache. Extend the existing test that moves the camera and player apart and delays district requests. [Streaming contract](../src/stream/api.js) · [District stress test](../tools/district-stress.mjs)

## Simplify distant scenery in groups

Unreal's hierarchical level of detail (HLOD) system can bake a cheap representation of a group of static objects. The player can still see a distant block after its detailed meshes unload. Patna's existing district bake and overview are natural places to apply this idea. [Epic's HLOD guide](https://dev.epicgames.com/documentation/unreal-engine/world-partition-hierarchical-level-of-detail-in-unreal-engine) · [District baker](../tools/osm/bake-districts.mjs)

Start with the railway sleepers at Junction. An earlier desktop browser inspection counted roughly **624,000 submitted triangles** from three sleeper batches in one view. Remeasure the current build first. The renderer already has detailed and simple sleeper geometry, and selects between them using distance to the tile's bounding sphere. Approaching the edge of a large tile can therefore bring the whole batch into its detailed range. Try shorter track sections. Keep clips and pads visible at the player's feet, use simple sleepers across the platform, and test a textured strip from the flyover. Compare screenshots, draw calls, and frame time at all three viewpoints: splitting batches can increase submission cost. [Junction rail renderer](../src/locations/patna-junction/rail.js)

## Keep real landmarks and vary repeated detail

*Slow Roads* is a shipped browser driving game built with JavaScript, WebGL, and Three.js. Its developer designed the engine around continuous scenic driving and seeded road generation. For Patna, the mapped route, station frontage, riverbank, and junction silhouettes give the journey its identity. Seed repeated decoration such as facade colours and stall props by district so a player returning to the same street recognizes it. A scenic drive with two optional stops would give walking, weather, audio and landmarks a shared purpose. [Slow Roads developer press kit](https://topograph.io/slowroads)

## Measure the first playable routes

WebGL offers several independent ways to reduce cost. Smaller render targets reduce pixel work; compressed textures reduce texture storage; batching can reduce draw calls. Patna already supports compressed textures and adjustable scene resolution. Pick the change that addresses the measured bottleneck. [MDN WebGL best practices](https://developer.mozilla.org/en-US/docs/Web/API/WebGL_API/WebGL_best_practices) · [Patna asset cache](../src/asset-cache.js)

1. Record the Digha drive and Junction walk on the same build, preset, viewport and device. Measure time to first controllable movement, the worst foreground hitch, the 95th-percentile frame interval, and memory after three repeats.
2. Change one thing per comparison: sleeper detail at Junction or tile priority on Marine Drive. Revisit each area and check that the road, collision, landmarks and returning scenery still agree.
3. Repeat on the M3 Mac and a physical phone. A proposed first mobile target is **30 FPS sustained for 20 minutes**, with **95% of active frame intervals under 40 ms** and **no repeatable foreground hitch above 100 ms**. Qualify each route separately. [Contributor checklist](../CHECKLIST.md)
