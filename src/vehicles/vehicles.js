import * as THREE from 'three';
import { box, cyl, taper, paint, merge } from '../core/geo.js';

// Every vehicle is built along +Z (front), ground at y = 0.
// Builders return { body, lights, rider?, wheels: [{x,y,z,r,w,front}], L, W, H }.
// body attrs: color + tint (1 = takes body colour). lights attrs: color + isTail.

const GLASS = 0x1b2630, DARK = 0x141416, TYRE = 0x121212, RIM = 0x9aa0a6, CHROME = 0xb9bec4, INTERIOR = 0x2a2522;
const HEAD = 0xfff1d0, TAIL = 0xff2414, AMBER = 0xffa020;

const B = (g, c) => paint(g, c, { tint: 1 });
const N = (g, c) => paint(g, c, { tint: 0 });
const Lh = (g, c = HEAD) => paint(g, c, { isTail: 0 });
const Lt = (g, c = TAIL) => paint(g, c, { isTail: 1 });

function wheelGeo(r, w) {
  return merge([N(cyl(r, r, w, 14, 0, 0, 0, 'x'), TYRE), N(cyl(r * 0.6, r * 0.6, w + 0.02, 10, 0, 0, 0, 'x'), RIM)]);
}

function car(o) {
  const { L, W, bh, ch, cl, co = 0, clr = 0.28, r = 0.32, wb } = o;
  const body = [], lights = [];
  const top = clr + bh;
  body.push(B(taper(W, bh, L, 1, 0.97, 0, 0, clr + bh / 2, 0), 0xffffff));
  // hood / boot slope hint
  body.push(N(box(W * 0.98, 0.04, L * 0.995, 0, clr + bh * 0.45, 0), 0x1c1c1c)); // rubbing strip
  body.push(N(taper(W * 0.9, ch, cl, 0.82, o.tz ?? 0.7, o.ts ?? -0.05, 0, top + ch / 2, co), GLASS));
  body.push(B(taper(W * 0.9 * 0.82, 0.07, cl * (o.tz ?? 0.7), 1, 1, 0, 0, top + ch + 0.03, co + (o.ts ?? -0.05)), 0xffffff));
  // B-pillars
  body.push(B(box(W * 0.86, ch * 0.96, 0.12, 0, top + ch / 2, co), 0xffffff));
  // bumpers
  body.push(N(box(W * 1.01, 0.24, 0.16, 0, clr + 0.12, L / 2 - 0.04), DARK));
  body.push(N(box(W * 1.01, 0.24, 0.16, 0, clr + 0.12, -L / 2 + 0.04), DARK));
  body.push(N(box(W * 0.42, 0.12, 0.03, 0, clr + bh * 0.62, L / 2 + 0.005), 0x101010)); // grille
  body.push(N(box(0.42, 0.12, 0.02, 0, clr + bh * 0.5, -L / 2 - 0.006), 0xdedede)); // number plate
  body.push(N(box(0.42, 0.12, 0.02, 0, clr + 0.18, L / 2 + 0.07), 0xdedede));
  // mirrors
  for (const s of [-1, 1]) body.push(B(box(0.18, 0.1, 0.1, s * (W / 2 + 0.06), top + 0.08, co + cl * 0.42), 0xffffff));
  // underbody shadow block
  body.push(N(box(W * 0.9, clr, L * 0.8, 0, clr / 2, 0), 0x0a0a0a));
  for (const s of [-1, 1]) {
    lights.push(Lh(box(0.38, 0.13, 0.05, s * W * 0.33, clr + bh * 0.72, L / 2 + 0.005)));
    lights.push(Lt(box(0.34, 0.14, 0.05, s * W * 0.36, clr + bh * 0.72, -L / 2 - 0.005)));
  }
  const wheels = [];
  for (const sz of [1, -1]) for (const sx of [-1, 1]) wheels.push({ x: sx * (W / 2 - 0.12), y: r, z: sz * wb / 2, r, w: 0.24, front: sz > 0 });
  return { body, lights, wheels, L, W, H: top + ch + 0.07 };
}

const T = {
  hatch: () => car({ L: 3.8, W: 1.68, bh: 0.62, ch: 0.56, cl: 2.1, co: -0.25, wb: 2.42, tz: 0.78, ts: -0.12 }),
  sedan: () => car({ L: 4.45, W: 1.74, bh: 0.6, ch: 0.52, cl: 2.3, co: -0.1, wb: 2.62, tz: 0.66, ts: -0.06 }),
  suv: () => {
    const o = car({ L: 4.55, W: 1.86, bh: 0.78, ch: 0.62, cl: 2.85, co: -0.3, clr: 0.36, r: 0.38, wb: 2.75, tz: 0.9, ts: -0.05 });
    o.body.push(N(box(1.5, 0.05, 1.8, 0, o.H + 0.04, -0.3), 0x222222)); // roof rails
    o.body.push(N(cyl(0.36, 0.36, 0.22, 12, 0, 0.95, -o.L / 2 - 0.12, 'z'), TYRE)); // spare wheel
    return o;
  },
  auto: () => { // CNG auto-rickshaw: green body, yellow canopy
    const L = 2.65, W = 1.32, body = [], lights = [];
    body.push(N(box(W, 0.5, L * 0.72, 0, 0.55, -0.25), 0x1f7a3a));
    body.push(N(taper(0.9, 0.62, 0.55, 0.7, 0.8, 0, 0, 0.6, L / 2 - 0.35), 0x1f7a3a)); // front cowl
    body.push(N(box(W * 0.96, 0.75, L * 0.66, 0, 1.18, -0.3), INTERIOR));
    body.push(B(taper(W * 1.02, 0.28, L * 0.8, 0.96, 0.95, 0, 0, 1.69, -0.15), 0xffffff)); // canopy
    body.push(N(box(W * 0.8, 0.5, 0.04, 0, 1.25, L / 2 - 0.55), GLASS)); // windscreen
    body.push(N(box(0.05, 0.85, 0.05, 0, 1.05, L / 2 - 0.4), DARK));
    body.push(N(box(W * 0.9, 0.08, 0.6, 0, 0.82, -0.75), 0x262020)); // rear seat
    body.push(B(box(W * 0.98, 0.55, 0.05, 0, 1.3, -1.2), 0xffffff)); // rear canvas panel
    body.push(N(box(W * 0.5, 0.2, 0.04, 0, 1.3, -1.23), 0x222222)); // rear window
    lights.push(Lh(box(0.22, 0.18, 0.05, 0, 0.78, L / 2 - 0.08)));
    for (const s of [-1, 1]) lights.push(Lt(box(0.14, 0.12, 0.04, s * 0.5, 0.6, -L / 2 + 0.12 - 0.25)));
    const wheels = [{ x: 0, y: 0.26, z: L / 2 - 0.42, r: 0.26, w: 0.16, front: true }, { x: -0.56, y: 0.26, z: -0.75, r: 0.26, w: 0.16 }, { x: 0.56, y: 0.26, z: -0.75, r: 0.26, w: 0.16 }];
    return { body, lights, wheels, L, W, H: 1.85 };
  },
  bus: () => {
    const L = 11, W = 2.5, body = [], lights = [];
    body.push(B(box(W, 2.3, L, 0, 0.45 + 1.15, 0), 0xffffff));
    body.push(N(box(W + 0.02, 0.85, L * 0.86, 0, 2.05, -0.4), GLASS));
    body.push(N(box(W * 0.92, 1.1, 0.04, 0, 1.95, L / 2 + 0.01), GLASS));
    body.push(N(box(W + 0.03, 0.22, L, 0, 1.2, 0), 0x2257a8));
    body.push(N(box(W + 0.03, 0.12, L, 0, 0.95, 0), 0xe0a020));
    body.push(B(box(W * 0.96, 0.12, L * 0.98, 0, 2.81, 0), 0xffffff));
    body.push(N(box(W * 0.5, 0.25, 0.04, 0, 2.55, L / 2 + 0.03), 0x111111)); // route board
    body.push(N(box(W * 1.01, 0.3, 0.18, 0, 0.55, L / 2), DARK));
    for (const s of [-1, 1]) {
      lights.push(Lh(box(0.3, 0.16, 0.05, s * 0.9, 0.85, L / 2 + 0.01)));
      lights.push(Lt(box(0.22, 0.3, 0.05, s * 1.05, 1.0, -L / 2 - 0.01)));
    }
    lights.push(Lh(box(0.4, 0.12, 0.04, 0, 2.56, L / 2 + 0.06), 0xffb040));
    const wheels = []; for (const z of [3.6, -2.8]) for (const s of [-1, 1]) wheels.push({ x: s * 1.1, y: 0.5, z, r: 0.5, w: 0.32, front: z > 0 });
    return { body, lights, wheels, L, W, H: 2.9 };
  },
  truck: () => {
    const L = 8, W = 2.4, body = [], lights = [];
    body.push(B(box(W, 1.6, 1.9, 0, 0.55 + 0.8 + 0.3, L / 2 - 0.95), 0xffffff)); // cab
    body.push(N(box(W * 0.9, 0.6, 0.04, 0, 1.95, L / 2 + 0.0), GLASS));
    body.push(B(taper(W, 0.45, 1.9, 0.95, 0.9, -0.1, 0, 2.68, L / 2 - 1.05), 0xffffff)); // cab crown
    body.push(N(box(W, 0.35, L - 1.8, 0, 0.95, -0.9), 0x3a2a1c)); // chassis bed
    body.push(N(box(W, 1.5, L - 2.1, 0, 1.85, -1.0), 0xb0562a)); // cargo sides
    body.push(N(box(W + 0.02, 0.28, L - 2.1, 0, 2.2, -1.0), 0xe8b820));
    body.push(N(box(W + 0.02, 0.12, L - 2.1, 0, 1.4, -1.0), 0x2a7a3a));
    body.push(N(box(W * 1.04, 0.32, 0.2, 0, 0.6, L / 2), DARK));
    for (const s of [-1, 1]) {
      lights.push(Lh(box(0.28, 0.2, 0.05, s * 0.85, 0.9, L / 2 + 0.02)));
      lights.push(Lt(box(0.2, 0.2, 0.05, s * 1.0, 0.9, -L / 2 - 0.02)));
    }
    const wheels = []; for (const z of [2.6, -1.8, -3.0]) for (const s of [-1, 1]) wheels.push({ x: s * 1.05, y: 0.5, z, r: 0.5, w: 0.34, front: z > 0 });
    return { body, lights, wheels, L, W, H: 2.95 };
  },
  bike: () => {
    const L = 2.0, W = 0.7, body = [], lights = [], rider = [];
    body.push(B(taper(0.34, 0.32, 0.8, 0.8, 0.8, 0, 0, 0.8, 0.15), 0xffffff)); // tank
    body.push(N(box(0.26, 0.12, 0.7, 0, 0.92, -0.42), 0x161616)); // seat
    body.push(N(box(0.22, 0.3, 1.1, 0, 0.5, -0.1), 0x2a2a2a)); // engine/frame
    body.push(B(box(0.28, 0.1, 0.5, 0, 0.62, -0.75), 0xffffff)); // tail panel
    body.push(N(box(0.08, 0.6, 0.08, 0, 0.75, 0.72), CHROME)); // forks
    body.push(N(box(0.7, 0.04, 0.04, 0, 1.08, 0.6), DARK)); // handlebar
    body.push(N(cyl(0.05, 0.05, 0.8, 6, 0.16, 0.38, -0.45, 'z'), CHROME)); // exhaust
    lights.push(Lh(box(0.2, 0.16, 0.06, 0, 0.98, 0.78)));
    lights.push(Lt(box(0.16, 0.08, 0.04, 0, 0.72, -1.0)));
    // rider (tint = shirt)
    rider.push(N(box(0.36, 0.14, 0.5, 0, 1.0, -0.3), 0x2a3550)); // thighs
    for (const s of [-1, 1]) rider.push(N(box(0.12, 0.5, 0.14, s * 0.2, 0.7, -0.05), 0x2a3550));
    rider.push(B(taper(0.42, 0.62, 0.26, 0.9, 0.9, 0.06, 0, 1.38, -0.28), 0xffffff));
    for (const s of [-1, 1]) rider.push(B(box(0.1, 0.1, 0.55, s * 0.26, 1.4, 0.05), 0xffffff));
    rider.push(N(box(0.2, 0.22, 0.22, 0, 1.85, -0.22), 0xb98a68)); // head
    rider.push(N(box(0.3, 0.3, 0.32, 0, 1.92, -0.24), 0x1a1a1a)); // helmet
    const wheels = [{ x: 0, y: 0.32, z: 0.72, r: 0.32, w: 0.12, front: true }, { x: 0, y: 0.32, z: -0.68, r: 0.32, w: 0.14 }];
    return { body, lights, wheels, rider, L, W, H: 1.9 };
  },
};

export const TYPES = {
  hatch: { maxV: 44, accel: 7.5, brake: 14, steer: 0.62, grip: 11, mass: 1.0, colors: [0xf2f2f0, 0xf2f2f0, 0xbfc3c8, 0xc0392b, 0x1f4e8c, 0x8a8f96, 0x7a1f2b, 0x2b2b2b] },
  sedan: { maxV: 50, accel: 8.5, brake: 15, steer: 0.58, grip: 11.5, mass: 1.1, colors: [0xf2f2f0, 0xf2f2f0, 0xbfc3c8, 0x2b2b2b, 0x1e3f6e, 0x6b6f74, 0x8e1b1b] },
  suv: { maxV: 47, accel: 8, brake: 14, steer: 0.55, grip: 10, mass: 1.4, colors: [0xf2f2f0, 0xf2f2f0, 0x1c1c1c, 0x5b5f63, 0x7a2020, 0xd8d4c8] },
  auto: { maxV: 18, accel: 3.4, brake: 9, steer: 0.75, grip: 9, mass: 0.6, colors: [0xf2c218, 0xf2c218, 0x1d1d1d] },
  bus: { maxV: 25, accel: 2.4, brake: 8, steer: 0.5, grip: 8, mass: 4, colors: [0xe9e2cf, 0xd04a2a, 0x2f6fb8] },
  truck: { maxV: 24, accel: 2.2, brake: 8, steer: 0.5, grip: 8, mass: 4, colors: [0xe07b1a, 0xd23b2a, 0x1f6fb5, 0xe2c21f] },
  bike: { maxV: 40, accel: 9.5, brake: 13, steer: 0.75, grip: 12, mass: 0.35, colors: [0xd0d0d0, 0xc0392b, 0x1f4e8c, 0x1a1a1a, 0xe2e2e2, 0x2c7a3c] },
};
export const SHIRTS = [0xe8e8e8, 0x3a6ea5, 0xc0392b, 0x2e8b57, 0xe0b030, 0x6a4c93, 0xf08a5d, 0x333333, 0xd9a0b0];

const cache = {};
// Geometry for instanced use: body (+wheels, +rider merged), lights. Plus dims.
export function vehicleGeo(type) {
  if (cache[type]) return cache[type];
  const v = T[type]();
  const wheelParts = v.wheels.map((w) => { const g = wheelGeo(w.r, w.w).clone(); g.translate(w.x, w.y, w.z); return g; });
  const instBody = merge([...v.body, ...wheelParts, ...(v.rider || [])]);
  const bodyNoWheels = merge(v.body);
  const lights = merge(v.lights);
  const rider = v.rider ? merge(v.rider) : null;
  for (const g of [instBody, bodyNoWheels, lights]) { g.computeVertexNormals(); g.computeBoundingSphere(); }
  if (rider) rider.computeVertexNormals();
  cache[type] = { instBody, bodyNoWheels, lights, rider, wheels: v.wheels, wheelGeo: (w) => wheelGeo(w.r, w.w), L: v.L, W: v.W, H: v.H };
  return cache[type];
}

// Bake tinted colour into a copy (for the non-instanced player vehicle).
export function bakeTint(geo, color) {
  const g = geo.clone();
  const c = new THREE.Color(color), col = g.attributes.color, t = g.attributes.tint;
  for (let i = 0; i < col.count; i++) {
    const k = t ? t.getX(i) : 0;
    col.setXYZ(i, col.getX(i) * (1 - k + k * c.r), col.getY(i) * (1 - k + k * c.g), col.getZ(i) * (1 - k + k * c.b));
  }
  return g;
}
