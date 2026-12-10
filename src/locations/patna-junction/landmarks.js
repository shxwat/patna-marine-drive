// Patna Junction's two landmark models: the station's main building and Mahavir Mandir.
// Built by tools/blender/build_patna_landmarks.py (decals from tools/assets/landmark-atlas.mjs), Draco + WebP.
//
//   const { colliders, update, setNight } = await loadLandmarks(scene, { place, onNight, quality });
//
// Model convention: metres, +y up, origin = centre of the OSM footprint's oriented bounding box at ground level,
// local +z = the front (station: the forecourt façade, facing NNW; temple: the entrance, facing east), +x = to the
// right of someone looking at the front. World = rotateY(yaw) * local + (x, y, z) in the location frame
// (x metres north, z metres east of 25.6030 N, 85.1370 E). models/landmarks.json holds the exact OSM placement
// and the colliders in model space; place(name) may move a model, but a place within 30 m / 0.12 rad of the
// OSM one is treated as the same spot and snapped to it (the footprints are what the city cut out).
import * as THREE from 'three';
import { landmarkWindows } from '../../realmap/batch.js';
import { AUTO_BAY_U, FC_FRONT, forecourtAt } from './forecourt.js';

const BASE = new URL('../../../assets/locations/patna-junction/models/', import.meta.url).href;
const NAMES = ['station', 'mahavir-mandir'];
const LOD_FAR = { station: 320, 'mahavir-mandir': 200 };

// emissive response per material: [day, night] intensity (setNight blends)
const GLOW = {
  sign_lit: [0, 2.6], screen: [0.55, 1.2], window_lit: [0.15, 1.1], window_lit_warm: [0, 1.3], concourse_glass: [0, 0.95],
  platform_glow: [0.2, 0.55], interior_glow: [0.25, 1.4], lamp: [0.2, 2.2], led_yellow: [0, 2.2, 0.6], led_pink: [0, 2.0, 0.6], led_purple: [0, 2.2, 0.6], led_white: [0, 1.8, 0.6],
};

async function getLoader(opts) {
  if (opts.loader) return opts.loader;
  return (await import('../../core/assets.js')).loader;
}

async function addCycleRickshaws(loader, group, colliders) {
  const url = new URL('../../../assets/models/cars/CycleRickshaw.glb', import.meta.url);
  try {
    const { scene: model } = await loader.loadAsync(url.href);
    model.updateMatrixWorld(true);
    const slots = [-60.8, -58.4, -56].map((s, i) => {
      const [x, z] = forecourtAt(s, AUTO_BAY_U);
      const yaw = Math.atan2(FC_FRONT[0], FC_FRONT[1]) + (i - 1) * .13;
      const transform = new THREE.Matrix4().makeRotationY(yaw);
      transform.setPosition(x, .04, z);
      colliders.push({ x, z, hw: .56, hl: 1.47, yaw, y1: 1.95, name: 'Cycle rickshaw' });
      return transform;
    });
    const row = new THREE.Group();
    row.name = 'Cycle rickshaw stand';
    const matrix = new THREE.Matrix4();
    const finish = { frame_blue: [0x2d5962, 0x4f653d, 0x6d3c34], maroon_vinyl: [0x81352e, 0x573437, 0x6c463a] };
    const paint = new THREE.Color();
    model.traverse(o => {
      if (!o.isMesh) return;
      const palette = finish[o.material.name];
      if (palette) o.material.color.setRGB(1, 1, 1);
      const batch = new THREE.InstancedMesh(o.geometry, o.material, slots.length);
      slots.forEach((slot, i) => {
        batch.setMatrixAt(i, matrix.multiplyMatrices(slot, o.matrixWorld));
        if (palette) batch.setColorAt(i, paint.setHex(palette[i]));
      });
      batch.computeBoundingSphere();
      batch.castShadow = batch.receiveShadow = true;
      row.add(batch);
    });
    group.add(row);
    return slots.length;
  } catch (error) {
    console.warn('Cycle rickshaw model unavailable', error);
    return 0;
  }
}

export async function loadLandmarks(scene, opts = {}) {
  const loader = await getLoader(opts);
  const info = await fetch(BASE + 'landmarks.json').then((r) => r.json());
  const low = !!opts.quality?.low;
  const group = new THREE.Group(); group.name = 'patna-junction landmarks'; scene.add(group);
  const glowMats = [], flags = [], colliders = [];
  const saffronTime = { value: 0 };

  const loadOne = async (name) => {
    const [hi, lo] = await Promise.all([low ? null : loader.loadAsync(BASE + name + '.glb'), loader.loadAsync(BASE + name + '_lod1.glb')]);
    const osm = info[name];
    let p = opts.place?.(name) || null;
    if (!p || (Math.hypot(p.x - osm.x, p.z - osm.z) < 30 && Math.abs(Math.atan2(Math.sin(p.yaw - osm.yaw), Math.cos(p.yaw - osm.yaw))) < 0.12)) p = { ...osm, y: p?.y ?? 0 };
    const lod = new THREE.LOD(); lod.name = name;
    for (const [g, dist] of [[hi, 0], [lo, hi ? LOD_FAR[name] : 0]]) {
      if (!g) continue;
      const patched = new Set();
      g.scene.traverse((o) => {
        if (!o.isMesh) return;
        const m = o.material, n = m.name.replace(/\.\d{3}$/, '');
        m.vertexColors = o.geometry.hasAttribute('color');
        if (!patched.has(m)) {
          if (n.startsWith('window_lit') && o.geometry.hasAttribute('uv')) {
            m.emissive.setHex(0xffffff);
            landmarkWindows(m);
          } else if (n === 'flag_saffron') {
            const prev = m.onBeforeCompile, prevKey = m.customProgramCacheKey?.bind(m);
            m.onBeforeCompile = (sh, r) => {
              prev?.call(m, sh, r);
              sh.uniforms.uFlagT = saffronTime;
              sh.vertexShader = sh.vertexShader
                .replace('#include <common>', '#include <common>\nuniform float uFlagT;')
                .replace('#include <begin_vertex>', '#include <begin_vertex>\nfloat fU = clamp(uv.x, 0., 1.);\ntransformed.z += sin(uFlagT * 5.2 - position.x * 2.4 - position.y * .7) * .22 * fU;\ntransformed.y -= fU * fU * .08;');
            };
            m.customProgramCacheKey = () => (prevKey ? prevKey() : '') + '|dhwaja';
          }
          if (m.envMapIntensity !== undefined) m.envMapIntensity = n === 'gold' || n.startsWith('steel') ? 1.15 : 0.78;
          patched.add(m);
        }
        const overlay = /^decal|^grime/.test(n);
        o.castShadow = !overlay && !/^(flag|led_|lamp|window|screen|sign_lit|platform_glow|interior)/.test(n);
        o.receiveShadow = true;
        if (overlay) { m.polygonOffset = true; m.polygonOffsetFactor = -2; m.polygonOffsetUnits = -2; }
        if (n === 'grime') { m.depthWrite = false; m.transparent = true; o.renderOrder = 1; }
        if (GLOW[n]) { m.userData.glow = GLOW[n]; if (!m.emissiveMap) m.emissive ??= new THREE.Color(1, 1, 1); glowMats.push(m); }
        // Warm architectural floodlighting on the temple shikharas at night, shared by both LODs.
        if (name === 'mahavir-mandir' && (n === 'maroon' || n === 'shikhara_white' || n === 'marble' || n === 'marble_cream')) {
          m.emissive.setHex(n === 'maroon' ? 0xd9481e : 0xffd2a0);
          m.userData.glow = [0, n === 'maroon' ? .26 : .14, 0.5];
          glowMats.push(m);
        }
        if (n === 'flag') flags.push({ mesh: o, base: o.geometry.attributes.position.array.slice() });
        o.matrixAutoUpdate = false; o.updateMatrix();
      });
      lod.addLevel(g.scene, dist);
    }
    lod.position.set(p.x, p.y || 0, p.z); lod.rotation.y = p.yaw; lod.updateMatrix(); lod.matrixAutoUpdate = false;
    group.add(lod);
    // colliders to the location frame
    const c = Math.cos(p.yaw), s = Math.sin(p.yaw);
    const W = (x, z) => [p.x + x * c + z * s, p.z - x * s + z * c];
    for (const k of info.colliders[name] || []) {
      if (k.pts) colliders.push({ pts: k.pts.map(([x, z]) => W(x, z)), y0: 0, y1: k.y1, name });
      else if (k.r) { const [x, z] = W(k.x, k.z); colliders.push({ x, z, r: k.r, y1: k.y1, name }); }
      else { const [x, z] = W(k.x, k.z); colliders.push({ x, z, hw: k.hw, hl: k.hl, yaw: p.yaw + k.yaw, y1: k.y1, name }); }
    }
    return lod;
  };
  const [lods, cycleRickshaws] = await Promise.all([
    Promise.all(NAMES.map(loadOne)),
    addCycleRickshaws(loader, group, colliders),
  ]);

  // flag: hoisted along local +u from the mast; a travelling wave grows towards the fly end
  const fi = info.flag;
  for (const f of flags) {
    const a = f.base, n = a.length / 3, u = new Float32Array(n);
    // flag direction: from the mast to the vertex farthest from it (horizontal)
    let far = 0, dx = 1, dz = 0;
    for (let i = 0; i < n; i++) { const ex = a[i * 3] - fi.mast[0], ez = a[i * 3 + 2] - fi.mast[1], d = Math.hypot(ex, ez); if (d > far) { far = d; dx = ex / d; dz = ez / d; } }
    for (let i = 0; i < n; i++) u[i] = ((a[i * 3] - fi.mast[0]) * dx + (a[i * 3 + 2] - fi.mast[1]) * dz) / far;
    Object.assign(f, { u, nx: -dz, nz: dx });
  }
  let night = 0;
  const setNight = (v) => {
    night = v;
    for (const m of glowMats) {
      const [d, n, cut = 0] = m.userData.glow;
      const amt = cut ? Math.max(0, (v - cut) / (1 - cut)) : v;
      m.emissiveIntensity = d + (n - d) * amt;
    }
  };
  setNight(0);
  opts.onNight?.(setNight);

  let t = 0, acc = 0;
  const update = (dt = 1 / 60) => {
    t += dt; acc += dt;
    saffronTime.value = t;
    if (acc < 1 / 30) return; acc = 0;           // flag at 30 Hz is plenty
    for (const f of flags) {
      const pos = f.mesh.geometry.attributes.position, a = pos.array, b = f.base;
      for (let i = 0; i < f.u.length; i++) {
        const u = f.u[i], w = Math.sin(u * 7 - t * 5.5) * 0.45 * u + Math.sin(u * 13 - t * 9) * 0.08 * u;
        a[i * 3] = b[i * 3] + f.nx * w; a[i * 3 + 1] = b[i * 3 + 1] - u * u * 0.25; a[i * 3 + 2] = b[i * 3 + 2] + f.nz * w;
      }
      pos.needsUpdate = true; f.mesh.geometry.computeVertexNormals();
    }
  };
  return { group, lods, colliders, update, setNight, cycleRickshaws, placement: { station: info.station, 'mahavir-mandir': info['mahavir-mandir'] } };
}
