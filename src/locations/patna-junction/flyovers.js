import * as THREE from 'three';
import { SpatialGrid } from '../../realmap/city.js';
import { pier } from '../../realmap/road.js';
import { GROUND } from '../../realmap/data.js';
import { STREET_WIDTHS, roadFrame } from '../../realmap/network.js';
import { segDist } from './contacts.js';
import { galvanisedLook } from '../../realmap/road-look.js';
import { waveMaterial } from '../../env/city-life.js';

function mergeGeos(list) {
  const pos = [], nor = [], idx = [];
  let base = 0;
  for (const s of list) {
    const ni = s.index ? s.index.array : [...Array(s.attributes.position.count).keys()];
    pos.push(...s.attributes.position.array);
    nor.push(...s.attributes.normal.array);
    for (const k of ni) idx.push(k + base);
    base += s.attributes.position.count;
    s.dispose();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

export function buildFlyovers(raised, T, onNight = null) {
  const muralMaterials = {};
  const textureLoader = new THREE.TextureLoader();
  let muralIndex = 0;
  const decks = new SpatialGrid(40), deckSegs = [];
  const lamps = [];
  {
    const wallC = new THREE.Color(0x9ca0a6), pierC = new THREE.Color(0x92969c);
    for (const s of raised) {
      const hw = STREET_WIDTHS[s.cls] / 2 * (s.oneway ? 0.8 : 1);
      const fr = roadFrame(s.pts);
      const P = (i, side, dy = 0) => [s.pts[i][0] + fr[i][0] * hw * side, GROUND + s.y[i] + dy, s.pts[i][1] + fr[i][1] * hw * side];
      const deckColor = new THREE.Color(hw / 16, s.oneway ? 0 : 1, Math.max(1, Math.round(hw * 2 / 3.7)) / 8);
      let run = 0, lampRun = 15, travelled = 0;
      for (let i = 0; i + 1 < s.pts.length; i++) {
        const j = i + 1, [ax, az] = s.pts[i], [bx, bz] = s.pts[j], L = Math.hypot(bx - ax, bz - az);
        if (L < 0.05) continue;
        const ya = s.y[i], yb = s.y[j];
        const seg = { ax, az, bx, bz, ya, yb, hw, cls: s.cls, br: s.br };
        deckSegs.push(seg); decks.addBox(Math.min(ax, bx) - hw, Math.min(az, bz) - hw, Math.max(ax, bx) + hw, Math.max(az, bz) + hw, seg);
        const mx = (ax + bx) / 2, mz = (az + bz) / 2;
        const from = travelled;
        travelled += L;
        const to = travelled;
        // Ramps (!s.br) get diagonal black-and-yellow crash barrier chevrons (uv.x = 3);
        // inner viaduct parapets get clean black-and-yellow barrier stripes (uv.x = 2); outer faces clean concrete.
        const rampBarrier = !s.br ? [[3, from], [3, to], [3, to], [3, from]] : [[2, from], [2, to], [2, to], [2, from]];
        const plainConc = [[0, from], [0, to], [0, to], [0, from]];
        T.get(mx, mz, 'deck').quad(P(i, 1, 0.06), P(i, -1, 0.06), P(j, -1, 0.06), P(j, 1, 0.06),
          [0, 1, 0], [[hw, from], [-hw, from], [-hw, to], [hw, to]], deckColor);
        if (Math.max(ya, yb) < 0.3) continue;
        for (const side of [1, -1]) {
          // bevelled New Jersey parapet crash barrier (0.95m tall) + retaining wall / deck edge
          const B = T.get(mx, mz, 'conc'), o = [fr[i][0] * side, 0, fr[i][1] * side];
          B.quad(P(i, side, 0.06), P(j, side, 0.06), P(j, side, 0.92), P(i, side, 0.92), o, plainConc, wallC);
          // Bevelled parapet cap on outer & inner edges
          B.quad(P(i, side, 0.92), P(j, side, 0.92), P(j, side * 0.988, 1.02), P(i, side * 0.988, 1.02), [o[0], 0.6, o[2]], plainConc, wallC);
          B.quad(P(i, side * 0.988, 1.02), P(j, side * 0.988, 1.02), P(j, side * 0.968, 1.02), P(i, side * 0.968, 1.02), [0, 1, 0], plainConc, wallC);
          B.quad(P(i, side * 0.968, 1.02), P(j, side * 0.968, 1.02), P(j, side * 0.955, 0.92), P(i, side * 0.955, 0.92), [-o[0], 0.6, -o[2]], plainConc, wallC);
          B.quad(P(i, side * 0.955, 0.92), P(j, side * 0.955, 0.92), P(j, side * 0.955, 0.06), P(i, side * 0.955, 0.06), [-o[0], 0, -o[2]], rampBarrier, wallC);
          if (!s.br) B.quad(P(i, side, 0.06), P(j, side, 0.06), [P(j, side)[0], GROUND, P(j, side)[2]], [P(i, side)[0], GROUND, P(i, side)[2]], o, plainConc, wallC);
          else B.quad(P(i, side, 0.06), P(j, side, 0.06), P(j, side, -1.4), P(i, side, -1.4), o, plainConc, wallC);
        }
        // Galvanized streetlamp pole every ~30m along elevated flyovers (alternating / outer side)
        for (lampRun += L; lampRun >= 30; lampRun -= 30) {
          const t = 1 - (lampRun - 30) / L;
          const x = ax + (bx - ax) * t, z = az + (bz - az) * t, y = ya + (yb - ya) * t;
          if (y < 1.0) continue;
          const nx = fr[i][0], nz = fr[i][1];
          const side = lamps.length % 2 === 0 ? 1 : -1;
          const px = x + nx * hw * 0.975 * side, pz = z + nz * hw * 0.975 * side;
          const deckY = GROUND + y;
          lamps.push({ x: px, y: deckY + 1.0, z: pz, nx: -nx * side, nz: -nz * side, deckY: y });
        }
        if (s.br) {
          // soffit and a pier every ~30 m
          T.get(mx, mz, 'conc').quad(P(i, 1, -1.4), P(i, -1, -1.4), P(j, -1, -1.4), P(j, 1, -1.4), [0, -1, 0], null, wallC);
          for (run += L; run > 30; run -= 30) {
            const t = 1 - (run - 30) / L, x = ax + (bx - ax) * t, z = az + (bz - az) * t, y = ya + (yb - ya) * t;
            // Set the bearings against the soffit. Shallow ramp ends have no room for a column.
            const capTop = GROUND + y - 1.6;
            if (capTop <= GROUND + 1.2) continue;
            const yaw = Math.atan2(az - bz, bx - ax);
            let mural;
            if (capTop - GROUND > 3.8) {
              const variant = muralIndex++ % 4 + 1, key = 'mural' + variant;
              if (!muralMaterials[key]) {
                const url = new URL(`../../../assets/tex/city/madhubani_pillar_${variant}.png`, import.meta.url);
                const map = textureLoader.load(url.href);
                map.colorSpace = THREE.SRGBColorSpace;
                map.anisotropy = 4;
                muralMaterials[key] = new THREE.MeshStandardMaterial({ map, roughness: .9 });
              }
              mural = T.get(x, z, key);
            }
            pier(T.get(x, z, 'conc'), x, z, yaw, GROUND, capTop, wallC, pierC,
              { height: 1.2, cap: hw * 0.8, pads: hw * 0.55, r: 0.9, mural });
          }
        }
      }
    }
  }
  const dq = new Set();
  const deckAt = (x, z, y) => {
    let best = null, bd = 1e9; dq.clear();
    for (const s of decks.around(x, z, 1, dq)) {
      const [d, t] = segDist(x, z, s.ax, s.az, s.bx, s.bz);
      if (d > s.hw) continue;
      const h = s.ya + (s.yb - s.ya) * t;
      if (h < 0.05) continue;
      // At a fork, wheels following the descending lane must leave the
      // level deck even while the two edge strips still overlap.
      const k = y === undefined ? -h : Math.abs(h - y) + d * .45;
      if (k < bd) { bd = k; best = h + 0.06; }
    }
    return best;
  };
  const lampMeshes = [], lampPos = [];
  if (lamps.length) {
    const pole = new THREE.CylinderGeometry(0.075, 0.115, 7.6, 6); pole.translate(0, 3.8, 0);
    const arm = new THREE.BoxGeometry(0.07, 0.07, 1.85); arm.translate(0, 7.6, 0.9);
    const head = new THREE.BoxGeometry(0.32, 0.11, 0.65); head.translate(0, 7.54, 1.82);
    const poleMat = galvanisedLook({ color: 0x9fa5ab, metalness: 0.65, roughness: 0.38 });
    const headMat = new THREE.MeshStandardMaterial({ color: 0x2d3034, emissive: 0xfff0d4, emissiveIntensity: 0 });
    onNight?.((n) => { headMat.emissiveIntensity = 0.2 + n * 14; });
    waveMaterial(headMat);
    const mPole = new THREE.InstancedMesh(mergeGeos([pole, arm]), poleMat, lamps.length);
    const mHead = new THREE.InstancedMesh(head, headMat, lamps.length);
    const o = new THREE.Object3D();
    lamps.forEach((l, idx) => {
      o.position.set(l.x, l.y, l.z);
      o.rotation.set(0, Math.atan2(l.nx, l.nz), 0);
      o.updateMatrix();
      mPole.setMatrixAt(idx, o.matrix);
      mHead.setMatrixAt(idx, o.matrix);
      lampPos.push([l.x + l.nx * 1.8, l.y + 7.4 - GROUND, l.z + l.nz * 1.8, 1.15, l.deckY]);
    });
    mPole.castShadow = true;
    mPole.computeBoundingSphere(); mHead.computeBoundingSphere();
    mPole.name = 'flyover lamp poles'; mHead.name = 'flyover lamp heads';
    lampMeshes.push(mPole, mHead);
  }
  return { decks, deckSegs, deckAt, muralMaterials, lampMeshes, lampPos };
}
