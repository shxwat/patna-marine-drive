# Working on Patna Simulation

This is a static Three.js driving and walking game. Start in the repository root. Serve it with `python3 -m http.server 5330 --bind 127.0.0.1` and open `http://localhost:5330/` in a WebGL 2 browser. Node is for development tools. The shipped game uses browser ES modules and the import map in `index.html`.

## Find the smallest useful starting point

| Task | Read first |
|---|---|
| Gameplay goals, art or mobile interaction | [Game design](docs/game-design.md) and [experience design](docs/experience-design.md) |
| Startup, controls, menu or HUD | `index.html`, then the relevant event wiring in `src/main.js`; UI modules include `menu.js`, `hud.js`, `touch.js`, `location-picker.js` under `src/` |
| Road, station or new location | World contract in `src/locations/index.js`, then the Marine Drive world builder and `src/locations/junction-district.js` for the shared city. Compact uses `src/world.js`. |
| Loading, memory, missing streets | `src/stream/api.js`, then `street-tiles.js` or `chunks.js` in that directory. Shared asset lifetime lives in `src/asset-cache.js`. |
| Driving, walking or entering a vehicle | `src/player.js`, `src/interactions.js`, [motion notes](tools/MOTION.md). Follow the input or phase to its caller in `src/main.js`. |
| Rendering, environment or sound | `src/screen-effects.js`, `src/env/core.js` or `src/audio.js`, respectively |
| Test failure or first contribution | [Issue checklist](CHECKLIST.md) for a reproducible task; [project guide](PROJECT.md) for setup, subsystem ownership and test commands |

## Working conventions

- Reproduce with the same location, preset, start mode and controls. Include the URL in the change description. Saved browser settings can affect the default visit.
- World coordinates are metres, with X north, Z east and Y up. Use the world's height and collision queries for the appropriate surface and elevation. Driving underneath a flyover and driving on it are separate cases.
- Physics advances at 60 Hz. Presentation interpolates between ticks. Keep gameplay decisions in simulation time and visual interpolation in the draw path.
- Follow existing ownership for shared models, textures and tile buffers. Preserve other users of a resource when evicting it. Edit source or bake inputs when changing generated content. Asset attribution lives in `CREDITS.md`.
- Run a check that exercises the changed behavior. From the root, `node tools/checks.mjs door` exercises a vehicle interaction; `node tools/motion-test.mjs` checks frame interpolation; `node tools/district-stress.mjs` exercises streaming failures. Install tooling as described in [the guide](PROJECT.md). For input, rendering or audio, also try the normal browser entry point.
