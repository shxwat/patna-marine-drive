# Digital Reality Lab photogrammetry scans

These five adapted GLBs contain full-body photogrammetry from Digital Reality Lab’s [HSRD-100 dataset](https://huggingface.co/datasets/digitalrealitylab/HSRD-100), [revision 9cc5e9c138dd310dc88c95c80e5db0a3ecb7971a](https://huggingface.co/datasets/digitalrealitylab/HSRD-100/tree/9cc5e9c138dd310dc88c95c80e5db0a3ecb7971a). The models and comparison photographs are licensed under [Creative Commons Attribution 4.0 International](https://creativecommons.org/licenses/by/4.0/). Digital Reality Lab [describes the capture and model releases](https://www.digitalrealitylab.com/3d-human-datasets/).

| Adapted asset | Original capture | Source archives |
| --- | --- | --- |
| `hsr-0015.glb` | HSR0015-Body-023 | `HSR0015-Body-023-Scan-LOD1.zip`, `HSR0015-Body-023-Scan-LOD2.zip` |
| `hsr-0023.glb` | HSR0023-Body-042 | `HSR0023-Body-042-Scan-LOD1.zip`, `HSR0023-Body-042-Scan-LOD2.zip` |
| `hsr-0028.glb` | HSR0028-Body-058 | `HSR0028-Body-058-Scan-LOD1.zip`, `HSR0028-Body-058-Scan-LOD2.zip` |
| `hsr-0081.glb` | HSR0081-Body-020 | `HSR0081-Body-020-Scan-LOD1.zip`, `HSR0081-Body-020-Scan-LOD2.zip` |
| `hsr-0112.glb` | HSR0112-Body-036 | `HSR0112-Body-036-Scan-LOD1.zip`, `HSR0112-Body-036-Scan-LOD2.zip` |

The adapted GLBs remove capture-stage fragments, align the bodies to the engine, add bone weights and shared skeletons, adjust material response, and pack the textured meshes using Draco and WebP. Photo comparisons crop the published A06 camera frames. The separately bundled animation file reuses the simulator’s [credited motion sources](../../../CREDITS.md#mocap-animations-sketchfab-cc-by-40).
