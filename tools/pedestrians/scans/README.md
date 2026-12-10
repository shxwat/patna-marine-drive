# Photogrammetry pedestrian review

The Collectorate promenade review uses five full-body scans, each with its own captured face, proportions, hair, shoes and clothes. The scans are a separate opt-in cast in `feature/realistic-npc`. The normal simulator continues to select from the existing roster.

## In-game review

Run from the root of this worktree.

```sh
python3 -m http.server 5397 --bind 127.0.0.1
```

Open the [Ganga Path scan review](http://localhost:5397/tools/pedestrians/scans/review.html). Select a subject, camera distance and time of day. **Review walk** runs the characters along the existing promenade. Portrait mode isolates the selected scan from the other review subjects so that all four distances show the intended subject.

With the Playwright and Chromium dependencies from [the existing tools](../../headless.mjs), run the capture from the worktree root.

```sh
node tools/pedestrians/scans/capture.mjs
node tools/checks.mjs
```

The capture writes 120 screenshots to `.captures/scan-review/verification/`. It asserts that the framebuffer and scene target both match 1920 × 1080 or 3024 × 1964 and verifies light conditions, distance, mesh LOD and the instanced draw path. Each shot uses a 45° field of view. The walking pass exercises all five rigs and samples the planted foot on HSR0028. The frame sample is a short GPU-backed Chromium run with native scene scale and half-resolution ambient occlusion. The reported heap and per-process RSS are sampled after the run. RSS can count shared pages on Apple silicon.

## Apple M4 verification

Tests ran with 16 GB of unified memory. Both framebuffer and scene targets ran at the dimensions shown.

| Scene resolution | Mean frame cadence | P95 frame interval | JS heap | Renderer RSS | GPU process RSS |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1920 × 1080 | 67.0 FPS | 17.1 ms | 346 MiB | 1,922 MiB | 1,495 MiB |
| 3024 × 1964 | 26.7 FPS | 25.9 ms | 339 MiB | 1,602 MiB | 1,486 MiB |

After correcting idle-pose accumulation, the largest measured standing sole-to-ground gap was 0.31 cm across the 120 captures. In HSR0028's walking pass, 195 planted-foot samples gave a 95th-percentile ankle offset of 3.01 cm from its lock target and a 95th-percentile sole height error of 1.01 cm. The tested far mesh at 42 m drew 9,892 triangles in one instanced draw. The full native scene ran below 30 FPS in this test.

## Assets and regeneration

Download LOD1 and LOD2 ZIPs for each pose in [the asset credits](../../../assets/pedestrians/scans/CREDITS.md). Keep the original archives and any source photographs outside the tracked tree. Obtain the matching published A06 photos from each pose’s photo archive for the reference comparison.

```sh
blender -b --factory-startup -t 4 --python-exit-code 1 -P tools/pedestrians/scans/export_scans.py -- /path/to/archives /path/to/raw-output
node tools/pedestrians/scans/pack.mjs /path/to/raw-output
node tools/pedestrians/bake-motion.mjs --scans
```

The two authored mesh resolutions share a fitted skeleton. The nearest mesh carries the 4K scan colour and captured surface normals. It adds a subtle warm diffuse response and separate roughness for likely exposed skin. Shoe-local contact shadows fade as the sole lifts, and near walking reuses the simulator’s IK with a tighter hold on planted scan feet. Around 8 m the renderer switches to the second scanned mesh, typically about 10,000 triangles. The existing animated instancer uses this mesh after the far pose threshold, with one draw per active scan template. The existing generic impostors still represent the crowd at the outermost distances.

## Visual review and asset availability

The A06 comparisons show preserved identity, facial proportions, knit and denim patterns, and actual garment creases. One-metre close-ups also reveal rough hair and ear boundaries, shadowing in captured colour, and eyes from the scan surface. The fitted body rig moves the captured hands in their original pose. Separate corneas, deforming eyelids, finger articulation, hair grooms and independently captured roughness and micro-normal maps would require additional source data or hand-authored production work.

The five free scans provide licensed real subjects. Their suitability as a representative Patna cast could not be established from the source. The available Indian [IIIT Hyderabad 3DHumans research dataset](https://cvit.iiit.ac.in/research/projects/cvit-projects/3dhumans) uses face anonymisation and a dataset agreement. [Renderpeople’s catalog](https://renderpeople.com/3d-people/) includes rigged Indian subjects. Its [standard terms](https://renderpeople.com/general-terms-and-conditions/), sections 2.5 and 4.3(b), restrict delivery of independently extractable assets. Browser delivery would need a separate written grant. A commissioned capture of consenting Patna residents could supply browser redistribution rights and production-ready facial, eye, hair and hand data.

## Integration with gfx/next

The optional load hook belongs in the destination `src/core/assets.js`, and the scan-specific rendering hooks belong in `src/people/people.js` and `src/people/people-far.js`. Rebase the import paths and the motion-bake import map against the destination layout. The base [pedestrian branch notes](../README.md#integration-with-gfxnext) cover the existing conflicts in crowd routes and the shared loader. Recheck the Collectorate promenade anchor against the destination city before using the review fixture.

The reviewed renderer is Three.js r170 on WebGL 2 via ANGLE Metal. If the destination moves to WebGPU, port the optional skin shader and the existing far-tier bone texture shader to TSL, then verify contact shadows, the distance thresholds, and frame timings again.
