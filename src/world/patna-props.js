import * as THREE from 'three';
import * as C from '../core/config.js';
import { A, pbrTop } from '../core/assets.js';
import { facadePatch } from '../render/house-pbr.js';
import { box, cyl, paint, merge, rng, groundQuad } from '../core/geo.js';
import { signTexture } from '../core/tex.js';
import { waveMaterial } from '../env/city-life.js';

const random = rng(4530);
export const MAIDAN = { x: -129, z: -240, w: 141, d: 164 };

export function insideMaidan(x, z, pad = 0) {
  return Math.abs(x - MAIDAN.x) < MAIDAN.w / 2 + pad && Math.abs(z - MAIDAN.z) < MAIDAN.d / 2 + pad;
}

function addMesh(scene, geometry, material, shadow = false) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = shadow; mesh.receiveShadow = true;
  scene.add(mesh);
  return mesh;
}

export function addGandhiMaidan(scene, world) {
  const { x, z, w, d } = MAIDAN;
  const ground = -C.EMB + 0.025;
  addMesh(scene, groundQuad(x - w / 2, z - d / 2, x + w / 2, z + d / 2, ground),
    pbrTop(new THREE.MeshStandardMaterial({ color: 0x8f9160, roughness: 0.96 }), A.tex.grass, 5.5, { k: 0.68 }));
  const masonry = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
  const walls = [
    box(0.46, 1.28, d / 2 - 5, x + w / 2, ground + 0.64, z - d / 4 - 2.5),
    box(0.46, 1.28, d / 2 - 5, x + w / 2, ground + 0.64, z + d / 4 + 2.5),
    box(w, 1.28, 0.42, x, ground + 0.64, z - d / 2),
  ].map((g) => paint(g, 0x937157));
  for (let dz = -d / 2; dz <= d / 2; dz += 6.6) {
    if (Math.abs(dz) > 4) walls.push(paint(box(0.65, 1.56, 0.59, x + w / 2, ground + 0.78, z + dz), 0xb3a28c));
  }
  addMesh(scene, merge(walls), masonry);
  const title = signTexture(['गांधी मैदान', 'GANDHI MAIDAN'], { hwy: true, w: 512, h: 160, bg: '#31574b', font: 'bold 52px "Kohinoor Devanagari", Arial, sans-serif' });
  const sign = new THREE.PlaneGeometry(5, 1.55).rotateY(Math.PI / 2).translate(x + w / 2 + 0.26, ground + 2, z - 7);
  addMesh(scene, sign, new THREE.MeshStandardMaterial({ map: title, roughness: 0.75 }));

  // The 18-storey Biscomaun tower rises west of the open maidan.
  const tx = x - w / 2 - 17, tz = z - 25, solid = [], glass = [], floor = 3.27;
  const podiumH = 5 * floor, towerH = 18 * floor;
  solid.push(paint(box(37, podiumH, 31, tx, ground + podiumH / 2, tz), 0xaba89a));
  solid.push(paint(cyl(0.95 * 11, 11, towerH, 40, tx, ground + towerH / 2, tz), 0xc4c0ac));
  for (let n = 5; n < 18; n++) {
    const y = ground + n * floor;
    solid.push(paint(cyl(11.15, 11.15, 0.45, 40, tx, y + 0.04, tz), n % 4 === 0 ? 0xb3b6a3 : 0xd2c8b0));
    for (let k = 0; k < 24; k++) {
      const a = k * Math.PI / 12, r = 10.96 - n * 0.022;
      glass.push(paint(box(0.05, 1.83, 2.03, tx + Math.cos(a) * r, y + 1.47, tz + Math.sin(a) * r, -a), k % 9 === n % 9 ? 0x818c83 : 0x4e6264));
    }
  }
  solid.push(paint(cyl(12.2, 10.9, 1.55, 40, tx, ground + towerH + 0.2, tz), 0x648577));
  glass.push(paint(cyl(11.93, 12, 2.25, 40, tx, ground + towerH + 2, tz), 0x5a7878));
  solid.push(paint(cyl(11.5, 12.15, 0.83, 40, tx, ground + towerH + 3.4, tz), 0xbdc5b0));
  solid.push(paint(cyl(.075, .1, 3.8, 6, tx+1.55, ground + towerH + 5.5, tz), 0x7d7a73));
  for (let k = 0; k < 7; k++) {
    glass.push(paint(box(0.045, 9.1, 2.08, tx + 18.54, ground + 8.1, tz + (k - 3) * 3.76), 0x4d625d));
  }
  const glassMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.2, metalness: 0.32, emissive: 0x34483b, emissiveIntensity: 0 });
  world.nightSet.push((n) => { glassMat.emissiveIntensity = n * 0.29; });
  addMesh(scene, merge(solid), masonry);
  addMesh(scene, merge(glass), glassMat);
}

export function addBridgeHardware(scene, world) {
  const outline = [[-.68, 0], [.68, 0], [.57, .25], [.28, .62], [.21, .86], [-.21, .86], [-.28, .62], [-.57, .25]];
  const shape = new THREE.Shape(outline.map(([x, y]) => new THREE.Vector2(x, y)));
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: 1.94, bevelEnabled: false, steps: 1 }).translate(0, 0.27, -0.97);
  const mat = pbrTop(new THREE.MeshStandardMaterial({ roughness: .94 }), A.tex.concrete, 1, { k: .53, wall: true });
  const start = C.VIADUCT_START + 12, end = C.ROAD_END - 32;
  const rows = Math.floor((end - start) / 2.02);
  const dummy = new THREE.Object3D(), color = new THREE.Color();
  const reflective = new THREE.MeshStandardMaterial({ color:0xe8be61,roughness:.28,metalness:.2,emissive:0x9d6424,emissiveIntensity:0 });
  world.nightSet.push((n)=>{ reflective.emissiveIntensity = .18*n; });
  const markerGeo = merge([-1,1].map((sign)=>box(.025,.075,.22,sign*.255,1.0,0)));
  for (let j = 0; j < rows; j += 55) {
    const n = Math.min(55, rows - j);
    const barriers = new THREE.InstancedMesh(geometry, mat, n);
    barriers.receiveShadow = true;
    const marks = new THREE.InstancedMesh(markerGeo,reflective,n);
    for (let i = 0; i < n; i++) {
      const k = i + j;
      dummy.position.set(0, 0, start + k * 2.02); dummy.updateMatrix();
      barriers.setMatrixAt(i, dummy.matrix); marks.setMatrixAt(i,dummy.matrix);
      barriers.setColorAt(i, color.set(k % 2 ? 0x343532 : 0xbd9635).multiplyScalar(.86 + random()*.23));
    }
    scene.add(barriers, marks);
  }

}

export function addPMCHRamp(scene) {
  const { from, end, halfWidth } = C.PMCH_RAMP;
  const surface = [], faces = [], deck = [], rails = [], joints = [];
  const N = 80;
  for (let i = 0; i <= N; i++) {
    const x = THREE.MathUtils.lerp(from, end, i / N);
    const z = C.pmchZ(x), y = C.pmchY(x);
    surface.push(x,y+.022,z-halfWidth, x,y+.022,z+halfWidth);
    if (i === 0) continue;
    const index = i * 2;
    faces.push(index-2,index,index-1, index-1,index,index+1);
  }
  const build = (vertices, index) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position',new THREE.Float32BufferAttribute(vertices,3)); g.setIndex(index);g.computeVertexNormals();
    return g;
  };
  const asphalt = pbrTop(new THREE.MeshStandardMaterial({ color:0x4d4c49,roughness:.88,side:THREE.DoubleSide }),A.tex.asphalt,3.8,{ k:.75 });
  addMesh(scene, build(surface,faces),asphalt);
  const concrete = pbrTop(new THREE.MeshStandardMaterial({ vertexColors:true,roughness:.92 }), A.tex.concrete,2.4,{ k:.65,wall:true });
  const beamBetween = (a,b,w,h) => {
    const dir = new THREE.Vector3().subVectors(b,a), g = new THREE.BoxGeometry(w,h,dir.length() + .04);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0,0,1),dir.normalize()));
    const mid = a.clone().add(b).multiplyScalar(.5);
    return g.translate(mid.x,mid.y,mid.z);
  };
  for (let i = 1; i <= 24; i++) {
    const xa = THREE.MathUtils.lerp(from,end,(i-1)/24), xb = THREE.MathUtils.lerp(from,end,i/24);
    const xm = (xa+xb)/2, z = C.pmchZ(xm), y = C.pmchY(xm);
    const a = new THREE.Vector3(xa,C.pmchY(xa),C.pmchZ(xa)),b = new THREE.Vector3(xb,C.pmchY(xb),C.pmchZ(xb));
    a.y -= .47; b.y -= .47;
    deck.push(paint(beamBetween(a,b,8.15,.9),0xa09d91));
    for (const sign of [-1,1]) {
      const c=a.clone().add(new THREE.Vector3(0,.94,sign*(halfWidth+.06)));
      const d=b.clone().add(new THREE.Vector3(0,.94,sign*(halfWidth+.06)));
      rails.push(paint(beamBetween(c,d,.34,.94),i%2?0xbfa457:0x55504a));
    }
    if (i%4===1 && y > -C.EMB+1.38) {
      const h=y+C.EMB-.6;
      deck.push(paint(box(1.65,h,2.05,xm,y-.6-h/2,z),0xb3aea0));
      deck.push(paint(box(2.1,.53,6.35,xm,y-1.08,z),0xa5a296));
      joints.push(paint(box(.096,.012,7.22,xm,y+.031,z),0x323330));
    }
  }
  addMesh(scene,merge([...deck,...rails]),concrete,true);
  addMesh(scene,merge(joints),new THREE.MeshStandardMaterial({ vertexColors:true,roughness:.85 }));
}

export function addKans(scene, world) {
  const stems = [];
  for (let j = 0; j < 12; j++) {
    const x = random()*.55-.275, z = random()*.55-.275, h = .36 + random()*.58, wind = .08 + random()*.23;
    const angle = random() * Math.PI * 2;
    const p = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([
      x-.018,0,z, x+.018,0,z, x+wind,h,z+.05, x+.014,h*.27,z, x-.15,h*.39,z+.02, x+wind*.62,h*.62,z,
    ], 3));
    p.rotateY(angle); p.computeVertexNormals();
    stems.push(paint(p, random() > .48 ? 0x747c4d : 0x8e935d));
    const plume = new THREE.BufferGeometry();
    plume.setAttribute('position', new THREE.Float32BufferAttribute([
      0,-.12,0, -.043,0,0, 0,.145,0, 0,.145,0, .043,0,0, 0,-.12,0,
      0,-.12,0, 0,0,-.037, 0,.145,0, 0,.145,0, 0,0,.037, 0,-.12,0,
    ], 3));
    plume.computeVertexNormals();
    stems.push(paint(plume.translate(x+wind,h+.07,z+.04).rotateY(angle), 0xb6ae89));
  }
  const mat = new THREE.MeshStandardMaterial({ roughness: .98, side: THREE.DoubleSide, vertexColors: true });
  const geo = merge(stems), dummy = new THREE.Object3D();
  for (let z0 = -1440; z0 < 1480; z0 += 160) {
    const patch = [];
    for (let i = 0; i < 10; i++) {
      const z = z0 + random()*150, x = C.SLOPE_R + 4 + random()*49;
      if (C.GHATS.some((g) => Math.abs(g.z - z) < g.len * .65)) continue;
      for (let j = 0; j < 10; j++) {
        const px = x + (random()-.5)*5.5, pz = z + (random()-.5)*7;
        if (!C.SAND_STALLS.some(st => Math.abs(st.x - px) < 5 && Math.abs(st.z - pz) < 4)) patch.push([px, pz, .65 + random()*.68]);
      }
    }
    if (!patch.length) continue;
    const mesh = new THREE.InstancedMesh(geo, mat, patch.length);
    patch.forEach(([x,z,s], i) => {
      dummy.position.set(x, world.groundAt(x,z), z); dummy.rotation.y = random()*Math.PI*2;
      dummy.scale.setScalar(s); dummy.updateMatrix(); mesh.setMatrixAt(i,dummy.matrix);
    });
    scene.add(mesh); world.sceneryPatch(mesh, 370);
  }
}

// [rx-water] Country boat (naav) of the Patna ghats: long, narrow, tarred plank hull whose bow and stern
// sweep up, plank floor, thwarts, a raised stern deck, a bamboo pole. Local frame: keel bottom at y = 0,
// bow towards +z; float it with NAAV_DRAFT under the water. UVs are box-projected in metres so the
// CC0 plank texture (weathered_brown_planks) runs along the strakes.
export const NAAV_DRAFT = 0.2;
const NAAV_L = 8.4;
function woodUV(g, tile = 1.6) {
  const p = g.attributes.position, n = g.attributes.normal, uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    let u, v;
    if (ax >= ay && ax >= az) { u = z; v = y; } else if (ay >= az) { u = z; v = x; } else { u = x; v = y; }
    uv[i * 2] = u / tile; uv[i * 2 + 1] = v / tile;
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return g;
}
export function countryBoat() {
  const parts = [], L = NAAV_L, sections = 26;
  // half-width and height of the hull at station t (-1 stern .. 1 bow) and depth level (0 gunwale .. 1 keel)
  const surface = (t, side, level) => {
    const a = Math.abs(t), bow = Math.pow(Math.max(.003, 1 - a ** 2.1), .62);
    const sheer = .62 + a ** 3.2 * .55, keel = a ** 4 * .30;
    return [side * (0.84 - level * level * .40) * bow, sheer - level * (sheer - keel), t * L / 2];
  };
  const hull = [0x2f2620, 0x352a22, 0x3a2e25, 0x2b231d];   // tarred planks (multiplies the wood texture)
  for (const side of [-1, 1]) for (let row = 0; row < 5; row++) {
    const points = [], index = [];
    for (let i = 0; i <= sections; i++) {
      const t = i / sections * 2 - 1;
      points.push(...surface(t, side, row / 5), ...surface(t, side, (row + 1) / 5));
      if (i) { const k = i * 2; if (side > 0) index.push(k - 2, k - 1, k, k - 1, k + 1, k); else index.push(k - 2, k, k - 1, k - 1, k, k + 1); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(points, 3)); g.setIndex(index); g.computeVertexNormals();
    parts.push(paint(g, row === 0 ? 0x4d5a52 : hull[row % 4]));   // a faded green-grey band under the gunwale
  }
  { // bottom planking closes the hull
    const points = [], index = [];
    for (let i = 0; i <= sections; i++) { const t = i / sections * 2 - 1; points.push(...surface(t, -1, 1), ...surface(t, 1, 1)); if (i) { const k = i * 2; index.push(k - 2, k, k - 1, k - 1, k, k + 1); } }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(points, 3)); g.setIndex(index); g.computeVertexNormals();
    parts.push(paint(g, 0x241c17));
  }
  // gunwale rails
  for (const side of [-1, 1]) for (let i = 0; i < sections; i++) {
    const t0 = i / sections * 2 - 1, t1 = (i + 1) / sections * 2 - 1;
    const a = new THREE.Vector3(...surface(t0, side, 0)), b = new THREE.Vector3(...surface(t1, side, 0));
    const len = a.distanceTo(b), m = a.clone().add(b).multiplyScalar(.5);
    const g = new THREE.BoxGeometry(.07, .06, len + .02);
    g.lookAt(b.clone().sub(a)); g.translate(m.x, m.y + .02, m.z);
    parts.push(paint(g, 0x5b4634));
  }
  // stem and stern posts close the hull ends
  for (const e of [-1, 1]) { const [, y1, z1] = surface(e, 1, 0); const g = new THREE.BoxGeometry(.07, y1 + .05, .14); g.translate(0, (y1 + .05) / 2, z1 - e * .05); parts.push(paint(g, 0x3a2e25)); }
  // bilge floor (keeps the river out of the hull), floor boards, thwarts, stern deck
  { const points = [], index = [];
    for (let i = 0; i <= sections; i++) { const t = i / sections * 2 - 1; const a = surface(t, -1, .62), b = surface(t, 1, .62); a[1] = b[1] = .3; points.push(...a, ...b); if (i) { const k = i * 2; index.push(k - 2, k - 1, k, k - 1, k + 1, k); } }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(points, 3)); g.setIndex(index); g.computeVertexNormals();
    parts.push(paint(g, 0x2a221c)); }
  for (let k = -6; k <= 6; k++) { const z = k * .5, w = 2 * surface(z / (L / 2), 1, .55)[0]; parts.push(paint(box(w * .96, .05, .44, 0, .33 + Math.abs(k) * .006, z), k % 2 ? 0x8a7360 : 0x7a6552)); }
  for (const z of [-1.7, .1, 1.9]) { const w = 2 * surface(z / (L / 2), 1, .12)[0]; parts.push(paint(box(w, .07, .26, 0, .54, z), 0x9a8268)); }
  { const z = -L / 2 + 1.15, w = 2 * surface(z / (L / 2), 1, .2)[0]; parts.push(paint(box(w * .98, .06, 1.1, 0, .62, z), 0x8d7660)); }
  // oar resting across the thwarts
  parts.push(paint(box(.06, .045, 2.6, .42, .6, -.35, -.18), 0x6b5440));
  parts.push(paint(box(.2, .03, .55, .63, .6, -1.62, -.18), 0x7a6048));
  const g = merge(parts.map((p) => { if (!p.attributes.normal) p.computeVertexNormals(); return p; }));
  return woodUV(g);
}

// Shared PBR wood for the naav: CC0 Poly Haven weathered_brown_planks, darkened and glossy where wet.
let naavMat = null;
export function naavMaterial() {
  if (naavMat) return naavMat;
  const root = new URL('../../assets/tex/boat/', import.meta.url).href, tl = new THREE.TextureLoader();
  const T = (f, srgb) => { const t = tl.load(root + 'weathered_brown_planks_' + f + '.jpg'); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; };
  naavMat = new THREE.MeshStandardMaterial({ vertexColors: true, map: T('diff', true), normalMap: T('nor_gl'), roughnessMap: T('rough'), roughness: 1, normalScale: new THREE.Vector2(.8, .8), side: THREE.DoubleSide });
  naavMat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying float vBoatY;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBoatY = position.y;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vBoatY;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        // wet, darker wood up to a hand above the waterline, a faint silt-green tide mark at it
        float wetBand = 1.0 - smoothstep(${(NAAV_DRAFT + .06).toFixed(2)}, ${(NAAV_DRAFT + .2).toFixed(2)}, vBoatY);
        float tide = exp(-pow((vBoatY - ${(NAAV_DRAFT + .03).toFixed(2)}) / .035, 2.0));
        diffuseColor.rgb *= mix(1.0, .55, wetBand);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.09, .09, .06), tide * .45);`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, .32, wetBand);');
  };
  naavMat.customProgramCacheKey = () => 'naav-wood';
  return naavMat;
}

// Boatman: dhoti, vest / kurta (instance colour), gamchha on the head. standing = poling at the stern with a
// long bamboo lagi; otherwise sitting on the stern deck. Local frame = the boat's.
export function naavBoatman(standing = true) {
  const parts = [], skin = 0x5b3b2a, dhoti = 0xcfc6b0, sz = -NAAV_L / 2 + 1.25;
  const P = (g, c, tint = 0) => parts.push(paint(g, c, { tint }));
  const limb = (a, b, r, c, tint = 0) => {
    const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), g = new THREE.CylinderGeometry(r * .9, r, A.distanceTo(B), 6);
    g.translate(0, A.distanceTo(B) / 2, 0); g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize())); g.translate(...a);
    P(g, c, tint);
  };
  if (standing) {
    const y0 = .65;
    limb([-.1, y0, sz], [-.11, y0 + .45, sz + .04], .055, skin); limb([.1, y0, sz + .1], [.1, y0 + .45, sz + .06], .055, skin);
    P(new THREE.CylinderGeometry(.17, .2, .5, 8).translate(0, y0 + .66, sz + .04), dhoti);
    P(new THREE.CylinderGeometry(.19, .16, .55, 8).translate(0, y0 + 1.16, sz + .06), 0xffffff, 1);
    P(new THREE.SphereGeometry(.11, 8, 6).scale(1, 1.18, 1.05).translate(0, y0 + 1.6, sz + .13), skin);
    P(new THREE.CylinderGeometry(.118, .118, .07, 8).translate(0, y0 + 1.66, sz + .13), 0x9c3b2e);
    // arms gripping the pole
    limb([-.2, y0 + 1.36, sz + .08], [-.05, y0 + 1.12, sz + .36], .045, skin); limb([.2, y0 + 1.36, sz + .08], [.12, y0 + 1.5, sz + .32], .045, skin);
    limb([.02, y0 + 2.5, sz + .2], [.55, -2.6, sz - 1.4], .035, 0xb39a6a);   // bamboo lagi into the river bed
  } else {
    const y0 = .66, z = sz + .1;
    limb([-.1, y0, z], [-.1, y0 + .05, z + .45], .07, dhoti); limb([.1, y0, z], [.1, y0 + .05, z + .45], .07, dhoti);
    limb([-.1, y0 + .05, z + .45], [-.1, .25, z + .55], .05, skin); limb([.1, y0 + .05, z + .45], [.1, .25, z + .55], .05, skin);
    P(new THREE.CylinderGeometry(.18, .17, .5, 8).translate(0, y0 + .3, z - .02), 0xffffff, 1);
    P(new THREE.SphereGeometry(.11, 8, 6).scale(1, 1.18, 1.05).translate(0, y0 + .75, z + .04), skin);
    P(new THREE.CylinderGeometry(.118, .118, .07, 8).translate(0, y0 + .8, z + .04), 0xc8c0b0);
    limb([-.2, y0 + .48, z], [-.12, y0 + .15, z + .35], .045, skin); limb([.2, y0 + .48, z], [.12, y0 + .15, z + .35], .045, skin);
  }
  return merge(parts);
}

export function tetherNaav(scene, boats) {
  const parts = [];
  for (const b of boats) {
    if (!b.beached) continue;
    const x = b.x - 5, z = b.z - 2.6, ground = C.floodHeight(x,z);
    const a = new THREE.Vector3(x,ground+.26,z), c = new THREE.Vector3(b.x-.35,C.WATER_Y+.42,b.z-2.78);
    const mid = a.clone().lerp(c,.53); mid.y -= .13;
    const rope = new THREE.TubeGeometry(new THREE.CatmullRomCurve3([a,mid,c]),7,.022,5,false);
    parts.push(paint(rope,0x75664c));
    parts.push(paint(cyl(.065,.09,.48,6,x,ground+.19,z),0x6b5033));
  }
  if (parts.length) addMesh(scene,merge(parts),new THREE.MeshStandardMaterial({ vertexColors:true,roughness:.91 }));
}

export function installThelas(scene, world, spots) {
  if (!A.thela || !spots.length) return;
  A.thela.updateMatrixWorld(true);
  const eyes = [], bulbs = [];
  const steam = A.thela.getObjectByName('SteamEmitter')?.getWorldPosition(new THREE.Vector3());
  const lamp = A.thela.getObjectByName('LampEmitter')?.getWorldPosition(new THREE.Vector3());
  const o = new THREE.Object3D(), m = new THREE.Matrix4();
  const kit = spots.map(({ x, z, y = .18, yaw }, i) => {
    o.position.set(x,y,z); o.rotation.y = yaw ?? Math.sin(i * 4.13) * .095; o.updateMatrix();
    if (steam) eyes.push(steam.clone().applyMatrix4(o.matrix));
    if (lamp) {
      const p = lamp.clone().applyMatrix4(o.matrix); bulbs.push(p);
      world.lampPos.push([p.x,p.y,p.z,.46]);
    }
    return o.matrix.clone();
  });
  const meshes = [];
  A.thela.traverse((part) => {
    if (!part.isMesh) return;
    const mesh = new THREE.InstancedMesh(part.geometry, part.material, kit.length);
    kit.forEach((tf, i) => mesh.setMatrixAt(i, m.multiplyMatrices(tf,part.matrixWorld)));
    mesh.receiveShadow = true;
    mesh.castShadow = !part.material.transparent;   // rx-light: carts sit on the ground
    scene.add(mesh); meshes.push(mesh);
    if (part.material.emissiveIntensity > 1) {
      world.nightSet.push((n) => { part.material.emissiveIntensity = .25 + n * 2.4; });
      waveMaterial(part.material, { thela: true });   // env-life: bulbs only while the thela is open
    }
  });
  world.sceneryRow(meshes, spots.map(({x,z,y = .18}) => new THREE.Vector3(x,y + 1.4,z)), 420);
  world.vendorSteam = eyes;
  world.vendorBulbs = bulbs;
  addSteam(scene, world, eyes);
  addSleepingDogs(scene, spots.filter(p => p.y === undefined));
}

function addSteam(scene, world, emitters) {
  const points = [], seeds = [];
  for (const p of emitters) for (let i = 0; i < 13; i++) { points.push(...p.toArray()); seeds.push(random()); }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(points,3));
  geo.setAttribute('seed', new THREE.Float32BufferAttribute(seeds,1));
  const material = new THREE.ShaderMaterial({
    transparent:true, depthWrite:false, uniforms:{ uTime:{ value:0 } },
    vertexShader:`
      attribute float seed; uniform float uTime; varying float alpha;
      void main() {
        float age = fract(uTime * .42 + seed);
        vec3 p = position + vec3(sin(age * 4.0 + seed * 9.0) * age * .15, age * 1.35, age * .45);
        vec4 v = modelViewMatrix * vec4(p,1.0);
        float distanceFade = 1.0 - smoothstep(25.0,54.0,-v.z);
        alpha = sin(age * 3.14159) * .24 * distanceFade;
        gl_Position = projectionMatrix * v;
        gl_PointSize = clamp((50.0 + age * 140.0) / max(1.0,-v.z), 2.0, 70.0);
      }`,
    fragmentShader:`
      varying float alpha;
      void main() {
        float d = length(gl_PointCoord - .5);
        float shade = exp(-d*d*19.0) * (1.0 - smoothstep(.27,.50,d));
        gl_FragColor = vec4(vec3(.87,.83,.77), alpha * shade);
        #include <colorspace_fragment>
      }`,
  });
  const pointsMesh = new THREE.Points(geo,material); pointsMesh.frustumCulled = false; pointsMesh.renderOrder = 5;
  scene.add(pointsMesh);
  world.tick.push((t) => { material.uniforms.uTime.value = t; });
}

function addSleepingDogs(scene, spots) {
  const fur = 0x91684a, dark = 0x5a4232, pale = 0xbca084;
  const ell = (x,y,z,w,h,d,color) => paint(new THREE.SphereGeometry(1,12,8).scale(w,h,d).translate(x,y,z),color);
  const parts = [
    ell(0,.24,0,.24,.22,.47,fur), ell(.12,.19,.40,.15,.14,.19,fur), ell(.145,.13,.54,.115,.09,.145,pale),
    ell(-.01,.26,.44,.052,.13,.052,dark), ell(.225,.25,.42,.053,.11,.057,dark), ell(.15,.14,.661,.055,.046,.033,dark),
    ell(0,.075,.55,.084,.065,.28,pale), ell(.30,.075,.35,.080,.065,.24,pale),
    ell(-.06,.105,-.45,.16,.074,.21,dark),ell(-.17,.10,-.47,.21,.041,.097,fur),
  ];
  const mat = new THREE.MeshStandardMaterial({ vertexColors:true, roughness:.92 });
  const dogs = new THREE.InstancedMesh(merge(parts),mat,Math.ceil(spots.length/14));
  const o=new THREE.Object3D();
  for (let i=0;i<dogs.count;i++) {
    const p=spots[i*14]; o.position.set(20.8,.18,p.z+2.55); o.rotation.y=random()*6.28;
    o.scale.setScalar(.82+random()*.22); o.updateMatrix(); dogs.setMatrixAt(i,o.matrix);
  }
  dogs.receiveShadow=true; scene.add(dogs);
}

// Bihar Tourism's 29-metre granary, west of Gandhi Maidan on the compressed route.
export const GOLGHAR={x:-105,z:-372};
export function addGolghar(scene,world,at=GOLGHAR,y=-C.EMB+.045) {
  const {x,z}=at;
  const profile=[[0,0],[17.65,0],[17.3,.63],[17.15,2.5],[16.87,6],[16.13,10.3],
    [14.98,14.7],[13.05,19],[10.64,22.8],[7.38,25.6],[3.85,27.5],[1.31,28.6],[0,28.88]];
  const shell=new THREE.LatheGeometry(profile.map(p=>new THREE.Vector2(...p)),72).translate(x,y,z);
  const masonry=facadePatch(new THREE.MeshStandardMaterial({color:0xc9b89a,roughness:.93}),'detail',{ground:y,storey:4.2,plinth:.6});   // rx-houses: lime plaster scan + monsoon streaks
  const dome=addMesh(scene,shell,masonry,true); dome.name='Golghar, Patna';
  const plinth=[], stairs=[];
  plinth.push(paint(cyl(18,18.45,.65,48,x,y+.32,z),0xb38b70));
  plinth.push(paint(box(.14,3.8,2.3,x+17.17,y+1.9,z),0x594435));
  const steps=114;
  for (const dir of [-1,1]) for (let i=0;i<steps;i++) {
    const t=(i+.5)/steps,h=t*27.74, angle=-.35+dir*t*3.9;
    let j=1;
    while(j+1<profile.length && profile[j+1][1]<h) j++;
    const [ra,ya]=profile[j], [rb,yb]=profile[j+1];
    const r=THREE.MathUtils.lerp(ra,rb,(h-ya)/(yb-ya))+.63;
    const cx=x+Math.cos(angle)*r, cz=z+Math.sin(angle)*r;
    stairs.push(paint(box(1.72,.27,.78,cx,y+h,cz,-angle),i%4===0?0x826951:0x95816a));
    if(i%4===0) stairs.push(paint(box(.12,.86,.13,cx+Math.cos(angle)*.78,y+h+.42,cz+Math.sin(angle)*.78),0x5c5348));
  }
  addMesh(scene,merge([...plinth,...stairs]),new THREE.MeshStandardMaterial({vertexColors:true,roughness:.9}),true);
  world.addOBB(x,z,16,16);
}
