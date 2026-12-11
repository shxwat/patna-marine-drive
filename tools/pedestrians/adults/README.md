# Patna adult pedestrian pilot

Five fictional adults in local everyday clothing. The separate review mode loads the clerk in a checked shirt, the older vendor in a lungi and flip-flops, the older saree shopper, the shop worker in a cotton kurti and salwar, and the woman traffic officer in white and navy. The silhouettes follow public-life references from Patna rather than a single regional face template. [Patna market references](https://nasvinet.org/wp-content/uploads/2024/05/REPORT-PATNA.pdf#page=7) · [Everyday saree reference](https://content.patnawomenscollege.in/iqac/IQAC%20Report%202018-19.pdf#page=20) · [Patna traffic uniform references](https://indianexpress.com/article/cities/patna/earlier-i-was-assisting-male-officers-now-there-is-great-responsibility-women-cops-get-full-charge-of-patna-traffic-during-day-9830882/)

## Generate and review

Use Blender 5.2.0 and MPFB at `3dd4b202ab5c2f1ac47e391d89302e0258ca3803`. Extract the MakeHuman system assets to `system/` and the `skins01`, `pants01` and `shoes02` archives to `skins01-pack/`, `pants01-pack/` and `shoes02-pack/` alongside it. The path to `system/` is the second input to the Blender command. [Asset credits](../../../assets/pedestrians/adults/CREDITS.md)

```sh
blender -b -t 4 --factory-startup --python-exit-code 1 -P tools/pedestrians/build.py -- /path/to/mpfb2/src /path/to/system .captures/adult-cast/raw --adults
node tools/pedestrians/pack.mjs .captures/adult-cast/raw --adults
node tools/pedestrians/bake-motion.mjs --adults
node tools/pedestrians/scans/capture.mjs --adults
```

The build uses the existing MPFB mesh and rig. Each row in [the source roster](people.json) has independently authored body and facial controls, plus a separate wardrobe, hairstyle and complexion. The Python stage fits and skins the clothes, authors additional cloth panels and hairline cards, and writes individual Blender GLBs. The pack stage adds a lower-resolution mesh per part on the same skeleton, compresses the textures and mesh data, and writes the runtime manifest. Move reusable clothes, shoes and face records into a broader approved roster only after checking each identity at 1 m. Five prototypes are the current output. The target of 30 base identities and 100+ combinations remains a later stage.

The `npc=adults` flag loads separate assets only for the review. The fixture uses the real Collectorate promenade and existing animation mixer, ground contact solver and crowd budget. The compact meshes switch near 8 m with hysteresis. Distant residents use the existing GPU-instanced bone texture path and the outer sprite budget. The pilot does not change ambient cast selection or navigation. It uses the existing WebGL 2 renderer and a wrapped diffuse approximation of skin scattering.

## 1080p verification

Playwright Chromium on Apple M4 with 16 GB of unified memory drove the whole scene, including the ambient crowd. The fixture produced 60 native 1920 × 1080 frames covering daylight, sunset and night at 1 m, 3 m, 5 m and 10 m. It also captured each person walking at 3 m. Both timing samples ran for 8.5 seconds at 1920 × 1080 output with half-resolution ambient occlusion.

| Internal scene resolution | Mean frame cadence | P95 frame interval | Frames longer than 16.9 ms |
| --- | ---: | ---: | ---: |
| 1920 × 1080 | 74.3 FPS | 17.2 ms | 11.6% |
| 1632 × 918 | 83.3 FPS | 17.4 ms | 10.0% |

The native mean was 74.3 FPS. The tail latency in this short run leaves the stable frame-rate target open. The largest standing sole gap in the captures was 0.37 cm. Across 197 planted-foot samples for the saree shopper, the P95 ankle error from the lock point was 1.12 cm and the P95 sole height error was 0.15 cm. Her compact geometry took 8 instanced draws and 12,512 triangles at 42 m. After the timing run, Chromium reported 361 MiB of JavaScript heap, 391 MiB renderer RSS and 514 MiB GPU process RSS. Resident process figures can include shared memory. All 15 simulator regression scenarios passed.

The interactive review can play idle, walk, jog, conversation, phone, ground sitting and cup service. Select a person and action, then use **Play action**. Captures and diagnostics are saved in `.captures/adult-cast/verification/`. [Open the interactive adult review](http://localhost:5397/tools/pedestrians/scans/review.html?npc=adults)

From the worktree root, run `node tools/pedestrians/adults/verify-actions.mjs` to verify rig bindings, action playback, props, horn response, near and distant render paths, and waiting for traffic at Gandhi Maidan. The test also compares the existing player and crowd rosters across modes and exercises the review controls at 1080p. Results are written to `.captures/adult-cast/action-report.json`.

## Quality limits

These are authored digital characters. The core MPFB skin maps lack scan-grade capillary and wrinkle detail. The review faces still read as game characters at 1 m, and the bundled hairstyles still show some clumping despite added hairline cards. The cornea response is a clearcoat approximation. Loose garments use fitted poses and skin weights without cloth simulation. The revised idle and walk reduce source-rig chin tuck. The saree pallu follows the shoulder and waist on the fitted body, and hidden skin is masked under the tops. The traffic uniform is based on white-and-blue references and has simplified hardware and insignia. The opt-in roster remains a pilot until those close-up gaps are resolved.
