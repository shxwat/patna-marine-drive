import * as THREE from 'three';
import { mergeGeometries } from '../../lib/addons/BufferGeometryUtils.js';

// Procedural cabin for the player's Toyota Fortuner. The David_Holiday GLB is a shell: floor, roof,
// pillars and glass, nothing inside. This builds a dashboard (instrument cluster, centre screen, vents),
// a steering wheel the driver's hands hold, dual-tone leather seats for all three rows, door trims, the
// console with the automatic shifter, headliner, visors and the rear-view mirror. Only the player's own
// Fortuner gets it (about 16 draw calls); traffic Fortuners keep the shell.
//
// Vehicle space = GLB space: x left (driver sits at -x, right-hand drive), y up from the road, z forward.
// Measured from the shell: floor y 0.50, roof lining y 1.73-1.79, windscreen foot (z 1.10, y 1.22),
// front door cards x ±0.733, rear door skins x ±0.84, B-pillar z -0.17.
export const FORTUNER = 'Fortuner';
export const FORTUNER_CABIN = {
  // seat-fitting box used by occupants() (same keys as SCORPIO_S11_CABIN)
  front: -.08, rear: -.98, roof: 1.76, fore: .78, aft: -1.95, side: .66, hip: .89, seatX: .40,
  third: -1.72, floor: .50,
  // driver hip (avatar Hips bone) and the steering wheel centre, vehicle space
  driverHip: [-.40, .89, -.08], passengerHip: [.40, .89, -.08],
  wheel: { center: [-.40, 1.16, .31], radius: .185, tilt: .42 },
  // first-person eye relative to the car origin: ahead (+z), side (+x), height above the road
  eye: { ahead: -.21, side: -.40, height: 1.53 },
  // front door openings (between A- and B-pillar), for get-in / get-out paths
  doorOpening: { zFront: .74, zBack: -.15, sill: .50, top: 1.70, x: .80 },
};

// ---------- materials (shared by every interior instance) ----------
let M;
function canvas(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
}
// fine grain + stitched channels: leather catches light unevenly instead of reading as plastic
function leatherTex(base, line, channels) {
  const t = canvas(256, 256, (g, w, h) => {
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 2600; i++) { g.fillStyle = `rgba(${Math.random() < .5 ? '0,0,0' : '255,255,255'},${Math.random() * .045})`; g.fillRect(Math.random() * w, Math.random() * h, 2, 2); }
    if (channels) {
      for (let y = 0; y < h; y += 64) {
        g.fillStyle = line; g.fillRect(0, y, w, 5);
        g.fillStyle = 'rgba(255,255,255,.06)'; g.fillRect(0, y + 5, w, 2);
        g.strokeStyle = 'rgba(30,24,18,.45)'; g.setLineDash([5, 5]); g.lineWidth = 1.5;
        g.beginPath(); g.moveTo(0, y + 11); g.lineTo(w, y + 11); g.moveTo(0, y - 7); g.lineTo(w, y - 7); g.stroke();
      }
    }
  });
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(4, 4);
  return t;
}
function clusterTex() {
  return canvas(512, 192, (g, w, h) => {
    g.fillStyle = '#050607'; g.fillRect(0, 0, w, h);
    const dial = (cx, label, max, step) => {
      const r = 80;
      g.strokeStyle = '#2a2f33'; g.lineWidth = 3; g.beginPath(); g.arc(cx, 96, r + 6, 0, Math.PI * 2); g.stroke();
      g.strokeStyle = '#c9d4dc'; g.fillStyle = '#c9d4dc'; g.font = '600 13px Helvetica, Arial'; g.textAlign = 'center'; g.textBaseline = 'middle';
      for (let i = 0, n = max / step; i <= n; i++) {
        const a = Math.PI * .75 + i / n * Math.PI * 1.5, ca = Math.cos(a), sa = Math.sin(a);
        g.lineWidth = 2.5; g.beginPath(); g.moveTo(cx + ca * r, 96 + sa * r); g.lineTo(cx + ca * (r - 11), 96 + sa * (r - 11)); g.stroke();
        g.fillText(String(i * step / (max > 100 ? 1 : 1)), cx + ca * (r - 24), 96 + sa * (r - 24));
      }
      g.strokeStyle = '#d43a22'; g.lineWidth = 3; g.beginPath(); g.arc(cx, 96, r - 2, Math.PI * .75 + Math.PI * 1.5 * (label === 'x1000r/min' ? .7 : .93), Math.PI * 2.25); g.stroke();
      g.fillStyle = '#8b98a2'; g.font = '500 10px Helvetica, Arial'; g.fillText(label, cx, 140);
    };
    dial(100, 'x1000r/min', 6, 1);
    dial(412, 'km/h', 200, 20);
    // multi-information display in the middle
    g.fillStyle = '#0d1418'; g.fillRect(196, 34, 120, 124);
    g.strokeStyle = '#26323a'; g.lineWidth = 2; g.strokeRect(196, 34, 120, 124);
    g.fillStyle = '#d8e3ea'; g.font = '600 28px Helvetica, Arial'; g.textAlign = 'center'; g.fillText('D', 256, 70);
    g.font = '500 12px Helvetica, Arial'; g.fillStyle = '#9fb2bf'; g.fillText('ECO', 256, 98); g.fillText('31°C  12:40', 256, 120);
    g.fillStyle = '#3fae5a'; g.fillRect(214, 136, 84, 6);
  });
}
function screenTex() {
  return canvas(384, 224, (g, w, h) => {
    g.fillStyle = '#0b0f12'; g.fillRect(0, 0, w, h);
    // map pane: river, roads, route
    g.fillStyle = '#1d2a22'; g.fillRect(70, 8, 306, 208);
    g.fillStyle = '#183447'; g.beginPath(); g.moveTo(70, 8); g.bezierCurveTo(170, 50, 260, 20, 376, 70); g.lineTo(376, 8); g.closePath(); g.fill();
    g.strokeStyle = '#4a5560'; g.lineWidth = 5;
    for (const [a, b, c, d] of [[70, 150, 376, 120], [150, 216, 210, 8], [290, 216, 330, 60], [70, 90, 376, 100]]) { g.beginPath(); g.moveTo(a, b); g.lineTo(c, d); g.stroke(); }
    g.strokeStyle = '#3b8de0'; g.lineWidth = 7; g.beginPath(); g.moveTo(222, 216); g.lineTo(206, 140); g.lineTo(376, 118); g.stroke();
    g.fillStyle = '#e8eef2'; g.beginPath(); g.moveTo(222, 196); g.lineTo(214, 214); g.lineTo(230, 214); g.closePath(); g.fill();
    // side bar with app tiles and the clock
    g.fillStyle = '#12181c'; g.fillRect(0, 0, 66, h);
    const tiles = ['#3b8de0', '#e0a43b', '#43b36a', '#d0d6da'];
    tiles.forEach((c, i) => { g.fillStyle = c; g.beginPath(); g.arc(33, 70 + i * 40, 11, 0, Math.PI * 2); g.fill(); });
    g.fillStyle = '#e8eef2'; g.font = '600 15px Helvetica, Arial'; g.textAlign = 'center'; g.fillText('12:40', 33, 28);
    g.fillStyle = 'rgba(10,14,18,.86)'; g.fillRect(84, 16, 170, 34);
    g.fillStyle = '#e8eef2'; g.font = '600 13px Helvetica, Arial'; g.textAlign = 'left'; g.fillText('JP Ganga Path  2.4 km', 94, 38);
  });
}
function ventTex() {
  return canvas(64, 64, (g, w, h) => {
    g.fillStyle = '#0a0a0b'; g.fillRect(0, 0, w, h);
    for (let y = 4; y < h; y += 8) { g.fillStyle = '#2b2d30'; g.fillRect(2, y, w - 4, 3); }
    g.fillStyle = '#6f7378'; g.fillRect(w / 2 - 3, 0, 6, h);
  });
}
function materials() {
  if (M) return M;
  const std = (o) => new THREE.MeshStandardMaterial({ envMapIntensity: .45, ...o });
  M = {
    // dual tone: camel beige leather centres, black leather bolsters and shells
    beige: std({ map: leatherTex('#b39a78', '#7e6a51', true), color: 0xffffff, roughness: .58 }),
    beigePlain: std({ map: leatherTex('#a99070', null, false), color: 0xffffff, roughness: .6 }),
    black: std({ map: leatherTex('#1b1a1a', null, false), color: 0xffffff, roughness: .52 }),
    dash: std({ color: 0x141416, roughness: .78 }),          // soft-touch upper dash, low glare on the screen
    trim: std({ color: 0x1e1e20, roughness: .66 }),           // hard plastics
    gloss: std({ color: 0x070708, roughness: .2, metalness: 0, envMapIntensity: .35 }), // piano black
    silver: std({ color: 0x9a9da1, roughness: .32, metalness: .85, envMapIntensity: .8 }),
    carpet: std({ color: 0x1a1918, roughness: 1, envMapIntensity: .2 }),
    lining: std({ color: 0x8e877b, roughness: .95, envMapIntensity: .3 }), // greige headliner
    mirror: std({ color: 0xc8ccd0, roughness: .04, metalness: 1, envMapIntensity: 1.2 }),
    vents: std({ map: ventTex(), roughness: .7 }),
    cluster: std({ map: clusterTex(), emissiveMap: null, emissive: 0xffffff, emissiveIntensity: .5, roughness: .25 }),
    screen: std({ map: screenTex(), emissive: 0xffffff, emissiveIntensity: .5, roughness: .18, envMapIntensity: .6 }),
    needle: new THREE.MeshBasicMaterial({ color: 0xff5a2a, toneMapped: true }),
  };
  M.cluster.emissiveMap = M.cluster.map; M.screen.emissiveMap = M.screen.map;
  return M;
}

// ---------- geometry helpers ----------
// box with rounded edges: a rounded rectangle extruded with a bevel (soft upholstery / moulded trim)
function rbox(w, h, d, r = .02) {
  r = Math.min(r, w / 2 - .001, h / 2 - .001, d / 2 - .001);
  const s = new THREE.Shape(), x = -w / 2 + r, y = -h / 2 + r, W = w - 2 * r, H = h - 2 * r;
  s.moveTo(x, y); s.lineTo(x + W, y); s.lineTo(x + W, y + H); s.lineTo(x, y + H); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: Math.max(.001, d - 2 * r), bevelEnabled: true, bevelThickness: r, bevelSize: r, bevelSegments: 4, curveSegments: 4 });
  g.translate(0, 0, -(d - 2 * r) / 2);
  return g;
}
const place = (g, x, y, z, rx = 0, ry = 0, rz = 0) => {
  const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')), new THREE.Vector3(1, 1, 1));
  return g.applyMatrix4(m);
};
const clean = (g) => {
  g = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  return g;
};

class Batch {
  constructor() { this.parts = new Map(); }
  add(mat, g) { (this.parts.get(mat) || this.parts.set(mat, []).get(mat)).push(clean(g)); return g; }
  meshes(name) {
    return [...this.parts].map(([mat, gs]) => {
      const m = new THREE.Mesh(mergeGeometries(gs), mat);
      m.name = name; m.castShadow = false; m.receiveShadow = false;
      return m;
    });
  }
}

// one seat: cushion and backrest with beige channelled centres between black bolsters
function seat(b, m, cx, cz, top, width, { recline = .23, backH = .62, headrest = true, pedestal = true, sides = [-1, 1] } = {}) {
  const depth = .50, insert = width - .1 * sides.length;
  // cushion (front edge raised a little)
  const tilt = -.07;
  const shift = (sides.includes(1) ? -.05 : 0) + (sides.includes(-1) ? .05 : 0);
  b.add(m.beige, place(rbox(insert, .085, depth - .04, .03), cx + shift, top - .045, cz + .01, tilt));
  for (const s of sides) b.add(m.black, place(rbox(.105, .125, depth, .04), cx + s * (width / 2 - .052), top - .05, cz, tilt));
  b.add(m.black, place(rbox(width, .07, depth, .03), cx, top - .12, cz, tilt));
  if (pedestal) b.add(m.trim, place(rbox(width * .7, top - .16 - .5, depth * .7, .02), cx, (top - .16 + .5) / 2, cz));
  // backrest: hinged at the back of the cushion and reclined
  const hz = cz - depth / 2 + .03, hy = top - .07;
  const rot = (g, lx, ly, lz) => {
    const q = new THREE.Matrix4().makeRotationX(-recline);
    g.translate(lx, ly, lz); g.applyMatrix4(q); g.translate(cx, hy, hz); return g;
  };
  b.add(m.beige, rot(rbox(insert, backH - .08, .09, .03), shift, backH / 2 + .02, .02));
  for (const s of sides) b.add(m.black, rot(rbox(.11, backH, .15, .054), s * (width / 2 - .055), backH / 2, 0));
  // a bench has a thin welt between its places instead of bolsters
  for (const s of [-1, 1]) if (!sides.includes(s)) b.add(m.black, rot(rbox(.03, backH - .06, .1, .012), s * width / 2, backH / 2, .01));
  b.add(m.black, rot(rbox(width, backH + .02, .07, .03), 0, backH / 2, -.075));
  b.add(m.black, rot(rbox(width - .04, .07, .13, .03), 0, backH - .01, -.01));
  if (headrest) {
    const hw = Math.min(.27, width - .12);
    b.add(m.black, rot(rbox(hw, .17, .11, .055), 0, backH + .14, -.005));
    for (const s of [-1, 1]) b.add(m.silver, rot(new THREE.CylinderGeometry(.006, .006, .09, 6), s * hw * .3, backH + .04, -.02));
  }
}
function bench(b, m, cz, top, width, n, opts) {
  const w = width / n;
  for (let i = 0; i < n; i++) seat(b, m, -width / 2 + w * (i + .5), cz, top, w, { pedestal: false, ...opts, sides: [i === 0 && -1, i === n - 1 && 1].filter(Boolean) });
  b.add(m.trim, place(rbox(width, top - .17 - .5, .42, .02), 0, (top - .17 + .5) / 2, cz));
}

// dashboard body: a side profile extruded across the cabin
function dashboard(b, m) {
  const s = new THREE.Shape();
  s.moveTo(1.20, 1.205);
  s.lineTo(.86, 1.228);
  s.quadraticCurveTo(.70, 1.232, .665, 1.16);
  s.lineTo(.66, 1.02);
  s.quadraticCurveTo(.665, .90, .73, .82);
  s.quadraticCurveTo(.84, .70, .94, .60);
  s.lineTo(1.02, .505);
  s.lineTo(1.20, .505);
  s.closePath();
  const half = .74;
  const g = new THREE.ExtrudeGeometry(s, { depth: half * 2, bevelEnabled: false, curveSegments: 10 });
  g.rotateY(-Math.PI / 2); g.translate(half, 0, 0);   // shape u -> +z, extrusion -> -x, centred
  b.add(m.dash, g);
  // beige leather band across the dash face with a silver line above it
  const band = new THREE.Shape();
  band.moveTo(.655, 1.05); band.lineTo(.68, 1.05); band.lineTo(.705, .93); band.lineTo(.675, .93); band.closePath();
  for (const [x0, x1] of [[.20, .70], [-.70, -.62]]) {
    const bg = new THREE.ExtrudeGeometry(band, { depth: x1 - x0, bevelEnabled: false });
    bg.rotateY(-Math.PI / 2); bg.translate(x1, 0, -.012);
    b.add(m.beigePlain, bg);
  }
  b.add(m.silver, place(new THREE.BoxGeometry(.50, .008, .01), .45, 1.058, .652));
  // windscreen demister slots along the top, tweeter grilles in the corners, airbag seam on the passenger side
  b.add(m.gloss, place(new THREE.BoxGeometry(1.10, .004, .035), 0, 1.222, 1.0));
  for (const s of [-1, 1]) b.add(m.trim, place(new THREE.CylinderGeometry(.04, .04, .006, 18), s * .60, 1.218, .97, .05));
  b.add(m.trim, place(new THREE.BoxGeometry(.30, .003, .003), .40, 1.231, .80));
  b.add(m.trim, place(new THREE.BoxGeometry(.30, .003, .003), .40, 1.231, .70));
  // instrument cluster hood in front of the driver
  b.add(m.dash, place(rbox(.38, .09, .17, .035), -.40, 1.245, .72, -.12));
  b.add(m.gloss, place(rbox(.34, .13, .03, .01), -.40, 1.155, .668, .18));
  // centre stack: screen in a gloss bezel, vents either side, climate panel, then down into the console
  b.add(m.gloss, place(rbox(.36, .15, .05, .012), 0, 1.075, .655, .14));
  b.add(m.trim, place(rbox(.24, .20, .10, .02), 0, .86, .68, .10));
  b.add(m.silver, place(rbox(.20, .05, .012, .005), 0, .945, .628, .10));
  for (const x of [-.06, 0, .06]) b.add(m.silver, place(new THREE.CylinderGeometry(.016, .016, .02, 14).rotateX(Math.PI / 2), x, .885, .633, .10));
  b.add(m.gloss, place(rbox(.20, .05, .01, .004), 0, .82, .638, .10));
  // vents: centre pair, outer pair at the dash ends
  for (const x of [-.135, .135, -.66, .66]) b.add(m.trim, place(rbox(.075, .085, .03, .012), x, 1.075, .652, .14));
  // glovebox seam, hazard switch, steering column shroud
  b.add(m.trim, place(rbox(.36, .13, .03, .02), .43, .89, .72, .55));
  b.add(m.trim, place(rbox(.1, .085, .3, .03), -.40, 1.07, .50, .42));
  // parking-brake / knee panel and pedals
  b.add(m.trim, place(rbox(.30, .11, .05, .02), -.40, .80, .73, .62));
  b.add(m.trim, place(rbox(.07, .09, .02, .008), -.33, .60, .85, .7));
  b.add(m.trim, place(rbox(.14, .06, .02, .008), -.47, .62, .83, .7));
}

function console_(b, m) {
  b.add(m.trim, place(rbox(.25, .26, 1.20, .03), 0, .63, .10));
  b.add(m.gloss, place(rbox(.20, .012, .34, .006), 0, .765, .38));
  // automatic shifter: boot, shaft, leather knob, chrome collar
  b.add(m.black, place(new THREE.CylinderGeometry(.03, .045, .05, 14), 0, .79, .34));
  b.add(m.silver, place(new THREE.CylinderGeometry(.009, .009, .11, 8), 0, .86, .34, .12));
  b.add(m.black, place(new THREE.SphereGeometry(.035, 14, 10).scale(.9, 1.35, 1.1), 0, .935, .345, .18));
  b.add(m.silver, place(new THREE.TorusGeometry(.028, .004, 6, 16).rotateX(Math.PI / 2), 0, .9, .343));
  // cup holders and the armrest lid
  for (const x of [-.055, .055]) b.add(m.gloss, place(new THREE.CylinderGeometry(.035, .035, .006, 18), x, .764, .10));
  b.add(m.beigePlain, place(rbox(.27, .07, .40, .03), 0, .80, -.30));
  b.add(m.trim, place(rbox(.20, .12, .03, .01), 0, .66, -.495));
  b.add(m.vents, place(new THREE.PlaneGeometry(.12, .045).rotateY(Math.PI), 0, .70, -.512));
}

function cabinLining(b, m) {
  // carpet over the floor pan, from the toe board to the tailgate
  b.add(m.carpet, place(new THREE.BoxGeometry(1.44, .02, 3.15), 0, .515, -.62));
  // headliner, sun visors, overhead console, grab handles
  b.add(m.lining, place(rbox(1.30, .016, 2.08, .007), 0, 1.722, -.90));
  // visors folded up flush against the lining
  for (const s of [-1, 1]) b.add(m.lining, place(rbox(.36, .018, .15, .008), s * .34, 1.705, .13, -.08));
  b.add(m.trim, place(rbox(.24, .035, .14, .015), 0, 1.69, .13, -.12));
  for (const x of [-.06, .06]) b.add(m.gloss, place(rbox(.05, .006, .04, .003), x, 1.672, .12, -.12));
  for (const [s, z] of [[1, -.02], [-1, -.95], [1, -.95]]) b.add(m.trim, place(rbox(.025, .03, .2, .01), s * .63, 1.62, z));
  // rear-view mirror on its stem at the top of the windscreen
  b.add(m.trim, place(new THREE.CylinderGeometry(.008, .01, .09, 8), 0, 1.62, .50, .4));
  b.add(m.trim, place(rbox(.26, .075, .035, .015), 0, 1.565, .465, .12, .16));
  b.add(m.mirror, place(new THREE.PlaneGeometry(.235, .055).rotateY(Math.PI), 0, 1.565, .446, .12, .16));
}

// door trim panel (car space), x = inner face, panel faces the cabin
function doorTrim(b, m, x, z0, z1, rear) {
  const s = Math.sign(x), zc = (z0 + z1) / 2, len = z1 - z0;
  b.add(m.trim, place(rbox(.035, .62, len, .02), x - s * .017, .88, zc));
  b.add(m.beigePlain, place(rbox(.02, .16, len * .62, .012), x - s * .04, .955, zc + (rear ? -.02 : .04)));
  b.add(m.black, place(rbox(.07, .045, len * .58, .02), x - s * .065, .85, zc - (rear ? 0 : .06)));
  b.add(m.black, place(rbox(.045, .05, len, .02), x - s * .035, 1.175, zc));
  b.add(m.silver, place(rbox(.012, .022, .08, .006), x - s * .041, 1.05, z1 - (rear ? .14 : .2)));
  b.add(m.gloss, place(new THREE.CylinderGeometry(.075, .075, .012, 20).rotateZ(Math.PI / 2), x - s * .04, .66, rear ? zc - .1 : z1 - .2));
}

// the steering wheel: rim, three-spoke hub (meshes named int_wheel_* so player.js pivots and turns them)
function steeringWheel(m) {
  const W = FORTUNER_CABIN.wheel, R = W.radius;
  const rim = new THREE.TorusGeometry(R, .0175, 10, 48);
  const hub = [];
  hub.push(rbox(.13, .10, .05, .025).translate(0, -.005, -.016));
  hub.push(rbox(.13, .03, .018, .009).translate(-R * .55, -.012, -.004));
  hub.push(rbox(.13, .03, .018, .009).translate(R * .55, -.012, -.004));
  hub.push(rbox(.035, .10, .018, .009).translate(0, -R * .62, -.004));
  const badge = new THREE.TorusGeometry(.022, .004, 6, 20).scale(1.35, 1, 1).translate(0, .005, -.043);
  const orient = (g) => g.rotateX(W.tilt).translate(...W.center);
  const mk = (g, mat, name) => { const o = new THREE.Mesh(orient(clean(g)), mat); o.name = name; return o; };
  return [mk(rim, m.black, 'int_wheel_rim'), mk(mergeGeometries(hub.map(clean)), m.trim, 'int_wheel_hub'), mk(badge, m.silver, 'int_wheel_badge')];
}

export class CarInterior {
  constructor(src) {
    const m = materials(), b = new Batch(), C = FORTUNER_CABIN;
    this.group = new THREE.Group(); this.group.name = 'interior';
    dashboard(b, m);
    console_(b, m);
    cabinLining(b, m);
    // seats: front buckets, 60:40 middle bench, folding third row
    seat(b, m, C.driverHip[0], C.driverHip[2] + .12, .80, .53);
    seat(b, m, C.passengerHip[0], C.passengerHip[2] + .12, .80, .53);
    bench(b, m, C.rear + .12, .78, 1.34, 3, { recline: .30, backH: .60 });
    bench(b, m, C.third + .12, .72, 1.12, 2, { recline: .34, backH: .50 });
    // rear door trims (fixed to the body)
    for (const s of [-1, 1]) doorTrim(b, m, s * .80, -1.13, -.24, true);
    this.group.add(...b.meshes('int_cabin'));
    // instrument displays
    const cl = new THREE.Mesh(new THREE.PlaneGeometry(.32, .12), m.cluster);
    place(cl.geometry, 0, 0, 0, 0, Math.PI, 0); cl.position.set(-.40, 1.158, .652); cl.rotation.x = .18; cl.name = 'int_cluster';
    const sc = new THREE.Mesh(new THREE.PlaneGeometry(.30, .125).rotateY(Math.PI), m.screen);
    sc.position.set(0, 1.075, .628); sc.rotation.x = .14; sc.name = 'int_screen';
    const vt = new THREE.Mesh(mergeGeometries([-.135, .135, -.66, .66].map((x) => clean(place(new THREE.PlaneGeometry(.06, .07).rotateY(Math.PI), x, 1.075, .635, .14)))), m.vents);
    this.group.add(cl, sc, vt);
    // speedo and tacho needles (pivot at each dial centre on the cluster face)
    this.needles = [.0975, -.0975].map((dx) => {
      const p = new THREE.Group(); p.position.set(dx, 0, -.003); cl.add(p);
      const n = new THREE.Mesh(new THREE.PlaneGeometry(.003, .042).translate(0, .017, 0).rotateY(Math.PI), m.needle); p.add(n);
      return p;
    });
    this.group.add(...steeringWheel(m));
    for (const o of this.group.children) { o.castShadow = false; o.receiveShadow = false; }
    src.add(this.group);
    // front door trims ride on the door pivots so they swing open with the doors
    this.doorMeshes = [];
    for (const [s, name] of [[-1, 'driver'], [1, 'passenger']]) {
      const pivot = src.getObjectByName('front_door_' + name);
      if (!pivot) continue;
      const db = new Batch();
      doorTrim(db, m, s * .733, -.12, .72, false);
      src.updateMatrixWorld(true);
      const toDoor = pivot.matrixWorld.clone().invert().multiply(src.matrixWorld);
      for (const mesh of db.meshes('int_door_' + name)) { mesh.geometry.applyMatrix4(toDoor); pivot.add(mesh); this.doorMeshes.push(mesh); }
      // the rig's flat door card reads white through the glass: make it the black trim underneath
      pivot.traverse((o) => { if (o.isMesh && /door_card/i.test(o.name)) o.material = m.trim; });
    }
    this.night = -1;
  }
  dispose() {   // geometry is per car; the materials are shared by every interior
    for (const root of [this.group, ...this.doorMeshes]) root.traverse((o) => o.geometry?.dispose());
  }
  // speed in m/s; night 0..1 dims the displays to a soft glow
  update(speed, night) {
    const kmh = Math.abs(speed) * 3.6, sweep = Math.PI * 1.5;
    const rpm = kmh < 1 ? .8 : .9 + (kmh % 38) / 38 * 2.1 + kmh / 120;
    // the cluster faces -z, so a needle sweeping clockwise for the driver turns positive about +z
    this.needles[1].rotation.z = -Math.PI * .75 + Math.min(1, kmh / 200) * sweep;
    this.needles[0].rotation.z = -Math.PI * .75 + Math.min(1, rpm / 6) * sweep;
    const n = Math.round(THREE.MathUtils.clamp(+night || 0, 0, 1) * 20) / 20;
    if (n !== this.night) {
      this.night = n;
      // bright enough to read in the afternoon glare, a soft glow at night
      M.cluster.emissiveIntensity = THREE.MathUtils.lerp(.55, .3, n);
      M.screen.emissiveIntensity = THREE.MathUtils.lerp(.5, .24, n);
    }
  }
}

export function buildInterior(variant, src) {
  return variant === FORTUNER ? new CarInterior(src) : null;
}
