# Patna Simulation on Unreal Engine 5.8

The native project covers the mapped city and 21.6 km of J.P. Ganga Path. It includes Bailey Road, Atal Path, the river bridges, Patna Junction, Mahavir Mandir, and surrounding districts. A geometric export converts the source map into editable 500 m batches with material, lane-layout, and vertex-color data. Native road materials use the mapped carriageway widths for markings, wear and expansion joints. Vehicles and roadside trees share hierarchical instance groups.

## Build and open

On a Mac with Unreal Engine 5.8, Xcode, and the Metal Toolchain installed, run from the repository root.

```sh
npm ci --prefix tools
(cd tools && npx playwright-core install chromium)
tools/unreal/build-junction.sh
```

Set `UE_ROOT` if your Unreal install is outside `/Users/Shared/Epic Games/UE_5.8`. Use `tools/unreal/build-junction.sh --import-only` to rebuild the level from the last export. To refresh vehicles, trees, and streetlights in an existing city export, run `node tools/unreal/export-junction.mjs --placements-only` before importing. The importer reuses matching meshes and refreshes generated actors. Keep authored edits in a separate map or on actors without the `PatnaJunctionGenerated` tag.

Open `PatnaSimulation/PatnaSimulation.uproject` and press **Play**. Use **WASD** to fly from the forecourt. Hold the right mouse button to look around. In the editor, use the named Ganga Path and Bailey Road camera actors to jump to those roads. The native map is a fly-through with staged vehicles. The browser edition contains the driving and pedestrian simulation.

Map data © OpenStreetMap contributors and Microsoft Global ML Building Footprints, ODbL 1.0. See the repository's [credits](../CREDITS.md) for model, texture, and audio attribution.
