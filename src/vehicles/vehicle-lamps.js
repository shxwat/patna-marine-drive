import * as THREE from 'three';

// Vehicle signal lamps (lights4). Indicators, fog lamps and reverse lamps are drawn on the model's own lamp
// surfaces: the authored indicator / fog / reverse lenses where the model has them by material name, else
// the outer part of its head / tail lamp cluster, else a small lens laid flat on the body where the lamp is
// painted in the texture. Nothing is placed at the corners of the bounding box any more.
//
// One "aux" geometry per vehicle carries every such lens with two attributes:
//   lkind 0 = indicator, 2 = fog, 3 = reverse;  lside +1 = the vehicle's left (+x), -1 = right.
// The material lights a lens from a vec4 state (left, right, fog, reverse): per instance from instanceColor
// (traffic, reverse never used) or from a uniform (one drivable vehicle). A lens that is off is collapsed in
// the vertex shader, so dark lenses cost no fill and the authored lens shows through.

const IND = /indicator|(^|[^a-z])amber|orange|bulbind|blinker|turn_?sig/i, NOT_IND = /rocker|reflect/i;
const REV = /revlight|revsf|reverse|backup_?l/i, FOG = /foglight/i;
export function lampKind(name = '') {
  if (IND.test(name) && !NOT_IND.test(name)) return 0;
  if (FOG.test(name)) return 2;
  if (REV.test(name)) return 3;
  return -1;
}
// meshes that move on their own (doors, wheels) cannot carry a lens fixed in vehicle space
export const movingPart = (o, root) => { for (let n = o; n && n !== root; n = n.parent) if (/door|^wheel\d/i.test(n.name)) return true; return false; };

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _m = new THREE.Vector3();
function tris(g, fn) {
  const p = g.attributes.position, idx = g.index;
  const n = idx ? idx.count : p.count;
  for (let i = 0; i + 2 < n; i += 3) {
    const ia = idx ? idx.getX(i) : i, ib = idx ? idx.getX(i + 1) : i + 1, ic = idx ? idx.getX(i + 2) : i + 2;
    _a.fromBufferAttribute(p, ia); _b.fromBufferAttribute(p, ib); _c.fromBufferAttribute(p, ic);
    fn(_a, _b, _c);
  }
}

// A small flat lens on the surface the ray hits (vehicle space). Returns [point, normal] or null.
const ray = new THREE.Raycaster();
function onSurface(targets, x, y, zFrom, dir) {
  ray.set(new THREE.Vector3(x, y, zFrom), new THREE.Vector3(0, 0, dir)); ray.far = 8;
  const hit = ray.intersectObjects(targets, false).find((h) => h.face);
  if (!hit) return null;
  const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
  if (n.z * -dir < 0) n.negate();
  return [hit.point, n];
}
export function lensQuad(at, normal, w, h, lift = 0.012) {
  const g = new THREE.PlaneGeometry(w, h).toNonIndexed();
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), normal));
  g.translate(at.x + normal.x * lift, at.y + normal.y * lift, at.z + normal.z * lift);
  return g;
}

// Head / tail glow lenses for a model whose lamps exist only in its texture: on the body, not in the air.
export function paintedLamps(targets, box, front) {
  const s = box.getSize(new THREE.Vector3()), cx = (box.min.x + box.max.x) / 2, out = [];
  const dir = front ? -1 : 1, z0 = front ? box.max.z + 2 : box.min.z - 2;
  for (const sx of [-1, 1]) {
    const x = cx + sx * s.x * (front ? 0.34 : 0.37), y = box.min.y + s.y * (front ? 0.47 : 0.56);
    const hit = onSurface(targets, x, y, z0, dir);
    const at = hit ? hit[0] : new THREE.Vector3(x, y, front ? box.max.z : box.min.z), n = hit ? hit[1] : new THREE.Vector3(0, 0, -dir);
    out.push(lensQuad(at, n, front ? 0.24 : 0.2, front ? 0.17 : 0.14));
  }
  return out;
}

// entries: [{ g, kind }] in vehicle space; kind 0/2/3 (authored lens) or 'head' / 'tail' (lamp clusters).
// targets: meshes (vehicle space world matrices) to lay painted-on lenses onto. box: body bounds.
export function buildAux(entries, targets, box) {
  const cx = (box.min.x + box.max.x) / 2, cz = (box.min.z + box.max.z) / 2, L = box.max.z - box.min.z, W = box.max.x - box.min.x;
  const pos = [], kind = [], side = [];
  let front = false, rear = false;
  const push = (a, b, c, k) => {
    const s = (a.x + b.x + c.x) / 3 - cx >= 0 ? 1 : -1;
    pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    kind.push(k, k, k); side.push(s, s, s);
  };
  // indicator / reverse / fog bulbs modelled inside a head or tail lamp housing are hidden behind its lens:
  // those are lit through the cluster's own outer surface instead (below)
  const housings = [];
  for (const { g, kind: k } of entries) if (typeof k !== 'number') {
    for (const sgn of [-1, 1]) {
      const hb = new THREE.Box3();
      tris(g, (a, b, c) => { if (((a.x + b.x + c.x) / 3 - cx) * sgn >= 0) hb.expandByPoint(a).expandByPoint(b).expandByPoint(c); });
      if (!hb.isEmpty()) housings.push(hb.expandByScalar(0.015));
    }
  }
  const hidden = (a, b, c) => { const m = _m.set((a.x + b.x + c.x) / 3, (a.y + b.y + c.y) / 3, (a.z + b.z + c.z) / 3); return housings.some((hb) => hb.containsPoint(m)); };
  for (const { g, kind: k } of entries) {
    if (typeof k !== 'number') continue;
    tris(g, (a, b, c) => {
      if (hidden(a, b, c)) return;
      push(a, b, c, k);
      if (k === 0) { const z = (a.z + b.z + c.z) / 3; if (z > cz + L * 0.22) front = true; else if (z < cz - L * 0.22) rear = true; }
    });
  }
  // the outer ~38% (across the car) of each side of a lamp cluster is where its indicator sits
  const outerOf = (which) => {
    const list = entries.filter((e) => e.kind === which);
    if (!list.length) return false;
    const span = { [-1]: [Infinity, -Infinity], [1]: [Infinity, -Infinity] }, all = [];
    for (const { g } of list) tris(g, (a, b, c) => {
      const x = (a.x + b.x + c.x) / 3 - cx, s = x >= 0 ? 1 : -1, r = Math.abs(x);
      span[s][0] = Math.min(span[s][0], r); span[s][1] = Math.max(span[s][1], Math.abs(a.x - cx), Math.abs(b.x - cx), Math.abs(c.x - cx));
      all.push([a.clone(), b.clone(), c.clone(), s, r]);
    });
    const narrow = [-1, 1].every((s) => !(span[s][1] - span[s][0] > 0.12));
    if (narrow) return false;   // one central lamp (bikes, autos): no cluster to share
    let n = 0;
    for (const [a, b, c, s, r] of all) {
      const [r0, r1] = span[s];
      if (r1 - r0 > 0.12 && r >= r0 + (r1 - r0) * 0.62) { push(a, b, c, 0); n++; }
    }
    return n > 0;
  };
  // a central single lamp (bike) gets small stalk indicators either side of it; else a lens on the body
  const stalks = (which, isFront) => {
    const list = entries.filter((e) => e.kind === which);
    const bb = new THREE.Box3();
    for (const { g } of list) { g.computeBoundingBox(); bb.union(g.boundingBox); }
    const at = new THREE.Vector3(), n = new THREE.Vector3(0, 0, isFront ? 1 : -1);
    for (const s of [-1, 1]) {
      if (!bb.isEmpty() && bb.max.x - bb.min.x < 0.5) at.set(cx + s * ((bb.max.x - bb.min.x) / 2 + 0.11), (bb.min.y + bb.max.y) / 2, isFront ? bb.max.z - 0.03 : bb.min.z + 0.03);
      else {
        const x = cx + s * W * 0.43, y = box.min.y + (box.max.y - box.min.y) * (isFront ? 0.4 : 0.42);
        const hit = targets.length ? onSurface(targets, x, y, isFront ? box.max.z + 2 : box.min.z - 2, isFront ? -1 : 1) : null;
        if (hit) { at.copy(hit[0]); n.copy(hit[1]); } else at.set(x, y, isFront ? box.max.z : box.min.z);
      }
      const q = lensQuad(at, n, 0.13, 0.08);
      tris(q, (a, b, c) => push(a, b, c, 0));
    }
  };
  if (!front && !outerOf('head')) stalks('head', true);
  if (!rear && !outerOf('tail')) stalks('tail', false);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('lkind', new THREE.Float32BufferAttribute(kind, 1));
  g.setAttribute('lside', new THREE.Float32BufferAttribute(side, 1));
  g.computeBoundingSphere();
  return g;
}

// Collect lamp entries from a model (vehicle space = root space). headTail(o) -> 'head' | 'tail' | null.
export function collectLamps(root, headTail) {
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert(), m = new THREE.Matrix4(), entries = [];
  root.traverse((o) => {
    if (!o.isMesh || movingPart(o, root)) return;
    const part = headTail(o);
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    const k = lampKind(mats[0]?.name);
    if (k < 0 && !part) return;
    const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    for (const name of Object.keys(g.attributes)) if (name !== 'position') g.deleteAttribute(name);
    g.applyMatrix4(m.multiplyMatrices(inv, o.matrixWorld));
    entries.push({ g, kind: k >= 0 ? k : part });
  });
  return entries;
}

const AMBER = '1.0, 0.42, 0.04', FOGC = '1.0, 0.9, 0.66', REVC = '1.0, 0.97, 0.92';
export function auxLampMat(instanced) {
  const m = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4, fog: true });
  m.userData.state = { value: new THREE.Vector4() };
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uLampState = m.userData.state;
    sh.vertexShader = 'attribute float lkind;\nattribute float lside;\nuniform vec4 uLampState;\nvarying vec3 vLamp;\n' + sh.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
      #ifdef USE_INSTANCING_COLOR
      vec4 lampState = ${instanced ? 'vec4(instanceColor, 0.)' : 'uLampState'};
      #else
      vec4 lampState = uLampState;
      #endif
      float lampOn = lkind < .5 ? (lside > 0. ? lampState.x : lampState.y) : lkind < 2.5 ? lampState.z : lampState.w;
      vLamp = (lkind < .5 ? vec3(${AMBER}) : lkind < 2.5 ? vec3(${FOGC}) : vec3(${REVC})) * lampOn;
      if (lampOn < .01) gl_Position = vec4(0., 0., -2., 1.);`);
    sh.fragmentShader = 'varying vec3 vLamp;\n' + sh.fragmentShader.replace('#include <color_fragment>', 'diffuseColor.rgb = vLamp;');
  };
  m.customProgramCacheKey = () => 'aux-lamp-' + instanced;
  return m;
}

// Lamp lens by day: clear polycarbonate over a chrome reflector (head) / deep red lens (tail). The light it
// gives is emissive: per instance from instanceColor in traffic, from emissiveIntensity on a drivable car.
export function lampLensMat(tail, instanced) {
  const m = new THREE.MeshStandardMaterial(tail
    ? { color: 0x801014, roughness: 0.21, metalness: 0.22, emissive: 0xff2a13, emissiveIntensity: 0 }
    : { color: 0x9ea5a8, roughness: 0.1, metalness: 0.72, emissive: 0xffe7c8, emissiveIntensity: 0 });
  if (instanced) {
    m.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <color_fragment>', '')
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n#ifdef USE_COLOR\ntotalEmissiveRadiance = emissive * vColor.rgb;\n#else\ntotalEmissiveRadiance = vec3(0.);\n#endif');
    };
    m.emissiveIntensity = 1;
    m.customProgramCacheKey = () => 'lamp-lens-' + tail;
  }
  return m;
}

// Low beam on the road: two overlapping lamp patterns with a flat cut-off, the kerb (left) side reaching
// further, as on a left-hand-traffic car. Origin at v = 0 (the bumper), spreading toward v = 1.
let _beamTex;
export function lowBeamTexture() {
  if (_beamTex) return _beamTex;
  const c = document.createElement('canvas'); c.width = 128; c.height = 256;
  const g = c.getContext('2d'), img = g.createImageData(128, 256);
  for (let y = 0; y < 256; y++) for (let x = 0; x < 128; x++) {
    const v = y / 255, u = (x + 0.5) / 128 - 0.5;   // v: 0 at the bumper (canvas row 0 ends up at the bumper)
    let a = 0;
    for (const lx of [-0.12, 0.12]) {
      const spread = 0.05 + v * 0.48, d = (u - lx) / spread;
      a += Math.exp(-d * d * 2.2) * 0.6;
    }
    // reach: the left half (u > 0 is the car's left once laid on the road) throws further
    const reach = u > 0 ? 1 : 0.8;
    a *= Math.min(1, v * 9) * Math.pow(Math.max(0, 1 - v / reach), 1.25);
    a = Math.min(1, a);
    const i = (y * 128 + x) * 4; img.data[i] = img.data[i + 1] = img.data[i + 2] = 255; img.data[i + 3] = Math.round(a * 255);
  }
  g.putImageData(img, 0, 0);
  _beamTex = new THREE.CanvasTexture(c); _beamTex.colorSpace = THREE.NoColorSpace;
  return _beamTex;
}
// Additive warm light on the road. (A multiply pool keeps the asphalt grain but on moonlit asphalt, which is
// close to black, it barely shows; the texture carries the low-beam shape with its kerb-side reach.)
export const beamMaterial = (extra = {}) => new THREE.MeshBasicMaterial({ map: lowBeamTexture(), color: new THREE.Color(0xffd9a8).multiplyScalar(0.34),
  transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide, opacity: 0,
  polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6, ...extra });
// unit beam quad on the road: v = 0 at the bumper (z = 0) to v = 1 at z = 1, u > 0 toward +x (the car's left)
export const beamGeometry = () => new THREE.PlaneGeometry(1, 1).rotateX(Math.PI / 2).translate(0, 0, 0.5);
