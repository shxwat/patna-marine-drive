// Bare Gangetic mud for the city side: the embankment slope, the strip below it and the ground between
// the houses. Three CC0 Poly Haven photo textures (dry field mud, cracked dry silt, damp mud) blended by
// world-space noise, with worn footpaths, darker damp hollows and erosion rills down the slope.
import * as THREE from 'three';
import * as C from '../../core/config.js';
import { strip } from '../../core/geo.js';
import { soilMaterial } from '../../render/ground-pbr.js';   // [rx-ground]

const ROOT = new URL('../../../', import.meta.url).href;
let shared = null;
export function textures() {
  if (shared) return shared;
  const tl = new THREE.TextureLoader();
  const T = (f, srgb = true) => {
    const t = tl.load(ROOT + 'assets/tex/city/' + f);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  shared = { mud: T('dry_mud_field_001_diff.jpg'), crack: T('dry_ground_01_diff.jpg'), damp: T('brown_mud_02_diff.jpg') };
  return shared;
}

// [rx-ground] The compact world's city mud on the shared PBR splat ground (ground-pbr.js): dusty soil,
// cracked pans, damp hollows and dry grass patches. slope = true: the embankment (more grass, no damp).
export function mudMaterial({ slope = false, tint = 0xffffff } = {}) {
  return soilMaterial({ grass: slope ? 1.4 : 0.8, damp: slope ? 0.3 : 1, color: tint, key: 'cityMud' + (slope ? 'S' : '') });
}

// Flat mud from the lane at the slope foot back under the houses.
export function cityGround(scene, x0, x1) {
  const zz = C.ZEND + 600;
  const m = new THREE.Mesh(strip(x0, -zz, x1, zz, -C.EMB + 0.015, 0, 1, 1 / 6, 60), mudMaterial({ tint: 0xe6ddd0 }));
  m.receiveShadow = true; m.name = 'City mud'; scene.add(m);
  return m;
}
