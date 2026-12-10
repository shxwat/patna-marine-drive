// Life on the diara (the sandy floodplain between the embankment and the Ganga), as seen from the satellite:
// vegetable plots in long strips with bamboo fences and a farmer's hut, and shallow wetland ponds with reeds.
import * as THREE from 'three';
import * as C from '../../core/config.js';
import { box, paint, merge, rng } from '../../core/geo.js';
import { A } from '../../core/assets.js';

const R = rng(9090);
const rr = (a, b) => a + R() * (b - a);

export function buildDiara(scene, W) {
  const gy = (x, z) => W.groundAt(x, z);
  const X0 = C.SLOPE_R + 46, X1 = C.WATER_X - 14;
  const PLOTS = [[-470, -170], [640, 820], [980, 1240], [-1300, -1060]];

  // ---------- vegetable plots: furrowed strips (crop rows / soil), fenced, with a hut ----------
  const soil = [], crops = [], fence = [], huts = [], earth = new THREE.Color(0x867355);
  for (const [za, zb] of PLOTS) {
    for (let z = za; z < zb;) {
      const w = rr(14, 30), xa = X0 + rr(-4, 8), xb = X1 - rr(0, 30);
      // strip surface: rows run along x (toward the river), alternating crop green and wet soil
      const g = new THREE.PlaneGeometry(xb - xa, w, Math.ceil((xb - xa) / 6), Math.ceil(w / 0.8)); g.rotateX(-Math.PI / 2);
      const p = g.attributes.position, col = new Float32Array(p.count * 3), c = new THREE.Color();
      const kind = R(), base = kind < 0.35 ? 0x3f6a2a : kind < 0.7 ? 0x5a7a30 : 0x6b8a3a;
      for (let i = 0; i < p.count; i++) {
        const x = p.getX(i) + (xa + xb) / 2, zz = p.getZ(i) + z + w / 2;
        p.setXYZ(i, x, gy(x, zz) + 0.14, zz);
        c.set(base).lerp(earth,.47).multiplyScalar(.92+Math.sin(x*.076+zz*.26)*.045);
        col.set([c.r, c.g, c.b], i * 3);
      }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.deleteAttribute('uv'); g.computeVertexNormals();
      soil.push(g);
      // crop clumps on the green rows (parwal / pumpkin vines, low leafy mounds)
      for (let k = 0; k < (xb - xa) * w / 9; k++) {
        const x = rr(xa + 1, xb - 1), r0 = Math.floor(rr(0, w / 0.8)), zz = z + r0 * 0.8 + (r0 % 2 ? 0.4 : 1.2);
        if (zz > z + w - 0.4) continue;
        crops.push([x, gy(x, zz), zz, rr(0.5, 1.0), base]);
      }
      // bamboo fence along the plot edge facing the embankment + a gap
      for (let zz = z + 0.5; zz < z + w - 0.5; zz += 2.4) if (R() < 0.85) {
        const y = gy(xa - 0.6, zz);
        fence.push(paint(box(0.08, 1.2, 0.08, xa - 0.6, y + 0.6, zz), 0x8a7650), paint(box(0.05, 0.05, 2.4, xa - 0.6, y + 0.95, zz + 1.2), 0x9c875c), paint(box(0.05, 0.05, 2.4, xa - 0.6, y + 0.45, zz + 1.2), 0x9c875c));
      }
      z += w + rr(2, 6);
    }
    // a farmer's hut (mud walls, thatch) at the plot's embankment end
    const hx = X0 - 10, hz = (za + zb) / 2 + rr(-30, 30), y = gy(hx, hz);
    huts.push(paint(box(3.6, 2.0, 4.6, hx, y + 1.0, hz), 0x9a7b5a));
    const roof = new THREE.ConeGeometry(3.7, 1.8, 4, 1); roof.rotateY(Math.PI / 4); roof.scale(1, 1, 1.25); roof.translate(hx, y + 2.9, hz); huts.push(paint(roof, 0xb79a5c));
    huts.push(paint(box(0.05, 1.5, 0.9, hx - 1.82, y + 0.8, hz), 0x2a2018));
    for (let k = 0; k < 4; k++) huts.push(paint(box(0.1, 2.3, 0.1, hx - 3.2, y + 1.15, hz - 1.5 + k), 0x7a6040));  // drying rack posts
    huts.push(paint(box(0.06, 0.06, 3.2, hx - 3.2, y + 2.2, hz), 0x7a6040));
  }
  const vc = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 });
  if (soil.length) {
    const soilMat = new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: .95, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    });
    soilMat.onBeforeCompile = shader => {
      shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nvarying float cropZ;')
        .replace('#include <begin_vertex>','#include <begin_vertex>\ncropZ = position.z;');
      shader.fragmentShader=shader.fragmentShader.replace('#include <common>','#include <common>\nvarying float cropZ;')
        .replace('#include <color_fragment>',`#include <color_fragment>
          float furrow=.5+.5*sin(cropZ*7.854);
          float coverage=1.-smoothstep(.10,.82,fwidth(cropZ));
          diffuseColor.rgb=mix(diffuseColor.rgb,mix(diffuseColor.rgb*.81,diffuseColor.rgb*1.15,furrow),coverage);`);
    };
    soilMat.customProgramCacheKey = () => 'filtered-diara-furrows';
    scene.add(Object.assign(new THREE.Mesh(merge(soil), soilMat), { receiveShadow: true, name: 'Diara alluvial fields' }));
  }
  if (fence.length || huts.length) { const m = new THREE.Mesh(merge([...fence, ...huts]), vc); m.castShadow = m.receiveShadow = true; scene.add(m); }
  // crop clumps: crossed leaf cards (same leaf texture as the median shrubs), instanced
  {
    const planes = [0, 1].map((k) => { const q = new THREE.PlaneGeometry(1.1, 0.55); q.translate(0, 0.26, 0); q.rotateY(k * Math.PI / 2); return q; });
    const g = merge(planes.map((q) => { q.deleteAttribute('normal'); q.computeVertexNormals(); return q; }));
    { const nn = g.attributes.normal; for (let i = 0; i < nn.count; i++) nn.setXYZ(i, nn.getX(i) * 0.3, 1, nn.getZ(i) * 0.3); }
    const m = new THREE.MeshStandardMaterial({ map: A.tree.bush, alphaTest: .33, alphaToCoverage: true, side: THREE.DoubleSide, roughness: 0.9 });
    const im = new THREE.InstancedMesh(g, m, crops.length), o = new THREE.Object3D(), c = new THREE.Color();
    crops.forEach(([x, y, z, s, base], i) => {
      o.position.set(x, y, z); o.rotation.set(0, R() * 6, 0); o.scale.set(s, s * rr(0.6, 1.0), s); o.updateMatrix(); im.setMatrixAt(i, o.matrix);
      im.setColorAt(i, c.set(base).lerp(earth, 0.42).multiplyScalar(1.3));
    });
    im.castShadow = true; scene.add(im);
  }

  // ---------- wetland ponds: irregular shallow water with reeds ----------
  const ponds = [], reeds = [];
  for (const pool of C.DIARA_POOLS) {
    const {x,z,rx,rz,y}=pool;
    const plane=new THREE.PlaneGeometry(rx*2.8,rz*2.8).rotateX(-Math.PI/2).translate(x,y,z);
    const position=plane.attributes.position, uv=plane.attributes.uv;
    for (let i=0;i<uv.count;i++) uv.setXY(i,position.getX(i)*.048,position.getZ(i)*.048);
    ponds.push(plane);
    for (let k=0;k<135;k++) {
      const a=R()*Math.PI*2, rim=1+.20*Math.sin(a*3+z*.031)+.095*Math.sin(a*5+x);
      const f=rr(.76,1.08)*rim, px=x+Math.cos(a)*rx*f,pz=z+Math.sin(a)*rz*f;
      reeds.push([px,gy(px,pz),pz]);
    }
  }
  if (ponds.length) {
    // floodplain ponds are silty and green-brown; a mirror finish turned them into white sky patches from above
    const wm = new THREE.MeshStandardMaterial({ color: 0x33362a, roughness: .51, metalness: 0, envMapIntensity: .32 });
    wm.normalMap = A.tex.roadside.waterNormal; wm.normalScale.set(.068,.068);
    scene.add(new THREE.Mesh(merge(ponds), wm));
  }
  if (reeds.length) {
    const blade = merge([0, 1, 2].map((k) => { const q = new THREE.PlaneGeometry(0.9, 1.7); q.translate(0, 0.85, 0); q.rotateY(k * Math.PI / 3); return q; }));
    const m = new THREE.MeshStandardMaterial({ map: A.tree.bush, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.9, color: 0xb8c080 });
    const im = new THREE.InstancedMesh(blade, m, reeds.length), o = new THREE.Object3D();
    reeds.forEach(([x, y, z], i) => { o.position.set(x, y, z); o.rotation.set(0, R() * 6, 0); const s = rr(1.1, 1.9); o.scale.set(s, s * rr(0.9, 1.4), s); o.updateMatrix(); im.setMatrixAt(i, o.matrix); });
    im.castShadow = true; scene.add(im);
  }
}
