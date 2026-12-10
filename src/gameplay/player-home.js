import * as THREE from 'three';
import { A, pbrTop } from '../core/assets.js';
import { merge, paint } from '../core/geo.js';
import { PMCH_RAMP, pmchZ } from '../core/config.js';

// Roadside plots surveyed against each map's buildings, road edge and ground height.
const SITES = {
  'marine-drive': { x: 3408.20, z: -4727.47, yaw: -1.79034, driveway: 9.1, wall: 0xd8bf9a, trim: 0x46634f, number: '18', upper: false },
  'patna-junction': { x: 181.92, z: 162.66, yaw: -2.99536, driveway: 8.25, wall: 0xe3cbb1, trim: 0x77443b, number: '42', upper: true },
  compact: { x: PMCH_RAMP.end - 12.4, z: pmchZ(PMCH_RAMP.end) - 13.6, yaw: 0, driveway: 9.82, wall: 0xc0cdc0, trim: 0x456371, number: '7', upper: false },
};
const WIDTH = 7.7, DEPTH = 7.2, WALL = .23, HEIGHT = 3.02, FLOOR = .105;
const HALF_W = WIDTH / 2, HALF_D = DEPTH / 2;
const DOOR_W = 1.94, DOOR_H = 2.39;
const VEHICLE_X = 5.7, VEHICLE_Z = 2.2;

export function buildPlayerHome(scene, world, location) {
  const site = SITES[location];
  if (!site) return null;
  const { x, z, yaw } = site;
  const ground = world.groundAt(x, z);
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const toWorld = (u, v) => [x + u * c + v * s, z - u * s + v * c];
  const room = new THREE.Group();
  room.name = 'Player home';
  room.position.set(x, ground, z);
  room.rotation.y = yaw;
  scene.add(room);

  const wall = new THREE.MeshStandardMaterial({ color: site.wall, roughness: .91 });
  if (A.tex.wall) pbrTop(wall, A.tex.wall, 2, { k: .5, wall: true });
  const concrete = new THREE.MeshStandardMaterial({ color: 0xa8a49a, roughness: .92 });
  if (A.tex.concrete) pbrTop(concrete, A.tex.concrete, 2.3, { k: .45, nor: .38 });
  const painted = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: .82 });
  const lamp = new THREE.MeshStandardMaterial({ color: 0xffe4b5, emissive: 0xffbc64, emissiveIntensity: 1.1, roughness: .4 });
  const batches = new Map();
  const add = (mat, geometry) => {
    if (!batches.has(mat)) batches.set(mat, []);
    batches.get(mat).push(geometry);
  };
  const box = (w, h, d, u, y, v, material, color, angle = 0) => {
    const geometry = new THREE.BoxGeometry(w, h, d).rotateY(angle).translate(u, y, v);
    add(material, material === painted ? paint(geometry, color) : geometry);
  };
  const decor = (w, h, d, u, y, v, color, angle = 0) => box(w, h, d, u, y, v, painted, color, angle);
  const collider = (u, v, w, d, y, angle = 0) => {
    const [wx, wz] = toWorld(u, v);
    const bounds = world.addOBB(wx, wz, w / 2, d / 2, yaw + angle);
    bounds.top = ground + y;
  };
  const section = (w, h, d, u, y, v, solid = true) => {
    box(w, h, d, u, y, v, wall);
    if (solid) collider(u, v, w, d, y + h / 2);
  };

  // The slab is the walking surface, including the flush doorstep.
  box(WIDTH + .28, .31, DEPTH + .28, 0, FLOOR - .155, 0, concrete);
  const tiles = new THREE.MeshStandardMaterial({ map: tileTexture(), roughness: .7 });
  box(WIDTH - WALL, .014, DEPTH - WALL, 0, FLOOR - .005, 0, tiles);
  section(WALL, HEIGHT, DEPTH, -HALF_W, HEIGHT / 2, 0);
  section(WALL, HEIGHT, DEPTH, HALF_W, HEIGHT / 2, 0);
  section(WIDTH, HEIGHT, WALL, 0, HEIGHT / 2, -HALF_D);
  const sill = 1.02, windowTop = 2.43, windowLeft = 1.46, windowRight = 3.22;
  for (const [a, b] of [[-HALF_W, -DOOR_W / 2], [DOOR_W / 2, windowLeft], [windowRight, HALF_W]]) {
    section(b - a, HEIGHT, WALL, (a + b) / 2, HEIGHT / 2, HALF_D);
  }
  section(DOOR_W, HEIGHT - DOOR_H, WALL, 0, (HEIGHT + DOOR_H) / 2, HALF_D, false);
  const winX = (windowLeft + windowRight) / 2, winW = windowRight - windowLeft;
  section(winW, sill, WALL, winX, sill / 2, HALF_D);
  section(winW, HEIGHT - windowTop, WALL, winX, (HEIGHT + windowTop) / 2, HALF_D, false);
  collider(winX, HALF_D, winW, WALL, windowTop);
  box(WIDTH + .62, .20, DEPTH + .62, 0, HEIGHT + .10, 0, concrete);

  const trim = site.trim, wood = 0x654a37, darkWood = 0x422e24;
  for (const u of [-.975, .975]) decor(.094, DOOR_H, .32, u, DOOR_H / 2, HALF_D, trim);
  decor(2.02, .12, .33, 0, DOOR_H, HALF_D, trim);
  // Two open leaves clear the doorway and the walkway from the room to the forecourt.
  for (const side of [-1, 1]) {
    const u = side * 1.04, v = HALF_D + .46;
    decor(.066, 2.24, .92, u, FLOOR + 1.12, v, wood);
    for (const y of [.64, 1.53]) decor(.073, .59, .74, u, y, v, darkWood);
    decor(.115, .06, .12, u, 1.16, v + .32, 0x8c7c56);
  }
  const glass = new THREE.MeshStandardMaterial({ color: 0xa6b7b1, roughness: .2, opacity: .3, transparent: true, depthWrite: false });
  box(winW, windowTop - sill, .024, winX, (windowTop + sill) / 2, HALF_D, glass);
  for (let i = 0; i <= 7; i++) decor(.023, windowTop - sill, .055, windowLeft + i * winW / 7, (windowTop + sill) / 2, HALF_D + .086, trim);
  for (const y of [sill, 1.68, windowTop]) decor(winW + .13, .065, .13, winX, y, HALF_D + .09, trim);
  decor(winW + .28, .09, .38, winX, .98, HALF_D + .12, 0xa8a49a);
  box(7.92, .13, 1.2, 0, 2.69, HALF_D + .54, concrete);
  decor(7.94, .09, .09, 0, 2.65, HALF_D + 1.13, trim);
  box(WIDTH + .30, .10, 1.1, 0, FLOOR - .05, HALF_D + .56, concrete);
  box(.19, .24, .17, -1.32, 2.17, HALF_D + .16, lamp);

  // A parapet, pipe and rooftop tank give the three houses a local silhouette.
  const roof = HEIGHT + .20;
  if (site.upper) {
    section(4.3, 2.45, 3.68, -.75, roof + 1.225, -1.29, false);
    box(4.65, .16, 4.02, -.75, roof + 2.51, -1.29, concrete);
    decor(2.0, 1.18, .11, -.66, roof + 1.24, .6, 0x344545);
    for (const u of [-1.3, -.66, -.02]) decor(.049, 1.23, .13, u, roof + 1.24, .64, trim);
    box(3.6, .11, 1.0, -.75, roof + .32, .97, concrete);
    for (let i = 0; i < 12; i++) decor(.037, .68, .042, -2.4 + .3 * i, roof + .68, 1.45, trim);
    decor(3.58, .05, .045, -.75, roof + 1.02, 1.45, trim);
  }
  for (const u of [-HALF_W, HALF_W]) section(WALL, .42, DEPTH, u, roof + .21, 0, false);
  section(WIDTH, .42, WALL, 0, roof + .21, -HALF_D, false);
  section(WIDTH, .42, WALL, 0, roof + .21, HALF_D, false);
  decor(WIDTH + .12, .045, .29, 0, roof + .43, HALF_D, trim);
  box(.95, .15, .92, 2.49, roof + .075, -2.1, concrete);
  const tank = new THREE.CylinderGeometry(.45, .46, .84, 16).translate(2.49, roof + .57, -2.1);
  add(painted, paint(tank, 0x313331));
  for (const y of [.25, .42, .59, .76, .91]) {
    const band = new THREE.TorusGeometry(.451, .017, 5, 16).rotateX(Math.PI / 2).translate(2.49, roof + y, -2.1);
    add(painted, paint(band, 0x393b38));
  }
  decor(.087, 2.95, .073, -3.56, 1.48, HALF_D + .15, 0x777e73);

  // A furnished room with a clear path down the centre.
  decor(2.22, .27, 1.30, -2.36, .30, -2.22, darkWood);
  decor(2.16, .23, 1.24, -2.36, .54, -2.22, 0x9c533b);
  decor(2.14, .078, .87, -2.36, .68, -2.32, 0x847463);
  decor(.49, .14, .66, -3.02, .72, -2.13, 0xd6c9ad);
  decor(.115, .71, 1.40, -3.43, .48, -2.22, wood);
  collider(-2.36, -2.22, 2.26, 1.37, .77);
  decor(1.9, .44, .75, 2.65, .44, -1.77, 0x7b6a53);
  decor(1.9, .63, .16, 2.65, .80, -2.10, 0x675846);
  for (const u of [1.75, 3.54]) decor(.14, .28, .77, u, .69, -1.74, 0x675846);
  collider(2.65, -1.77, 1.96, .80, 1.12);
  decor(1.23, .073, .69, 2.60, .62, -.47, wood);
  for (const u of [2.11, 3.09]) for (const v of [-.72, -.22]) decor(.075, .48, .075, u, .35, v, darkWood);
  collider(2.60, -.47, 1.23, .69, .65);
  decor(.31, .02, .23, 2.48, .67, -.50, 0x31463e);
  decor(.20, .025, .16, 2.50, .687, -.48, 0xd2b78b, -.17);
  const cup = new THREE.CylinderGeometry(.056, .038, .095, 10).translate(2.87, .705, -.38);
  add(painted, paint(cup, 0x965c41));
  decor(.54, .77, 1.15, -3.45, .51, 2.28, wood);
  for (const y of [.29, .57, .85]) decor(.61, .037, 1.18, -3.42, y, 2.28, darkWood);
  collider(-3.43, 2.28, .61, 1.18, .90);
  decor(1.66, .009, .56, 0, FLOOR + .007, 2.66, 0x806f59);
  for (let i = 0; i < 9; i++) decor(1.57, .007, .012, 0, FLOOR + .014, 2.43 + i * .052, 0xa59476);
  decor(.045, .82, .68, -3.71, 1.61, -.89, wood);
  decor(.051, .69, .55, -3.678, 1.61, -.89, 0xb8a37b);
  decor(.052, .42, .29, -3.651, 1.63, -.91, 0x586d5b);
  decor(.063, .21, .065, 0, 2.86, -.77, darkWood);
  for (let i = 0; i < 3; i++) {
    const a = i * 2 * Math.PI / 3;
    decor(.16, .024, .48, Math.sin(a) * .28, 2.75, -.77 + Math.cos(a) * .28, darkWood, a);
  }
  box(.21, .085, .2, .02, 2.91, 1.78, lamp);
  const light = new THREE.PointLight(0xffdfb6, 18, 4.8, 2);
  light.position.set(.15, 2.62, 1.57);
  room.add(light);

  if (location === 'compact') {
    // Link the lot to the city end of the existing PMCH ramp. The compact
    // map's normal bounds stop at that ramp and keep the rest of the city out.
    const rampX = PMCH_RAMP.end, roadZ = pmchZ(rampX);
    const road = new THREE.MeshStandardMaterial({ color: 0x696763, roughness: .88 });
    if (A.tex.asphalt) pbrTop(road, A.tex.asphalt, 3.5, { k: .68, nor: .45 });
    addApron(25.5, PMCH_RAMP.halfWidth * 2, rampX - 12.7 - x, roadZ - z, road, undefined, .025);
    world.homeAccess = (px, pz, radius, y) => (
      Math.abs(y - ground) < 2.4 && px >= rampX - 24 + radius && px <= rampX + .8 && pz >= z - 4.4 + radius && pz <= roadZ + PMCH_RAMP.halfWidth - radius
    );
  }

  // An open parking bay and walk strip share a level, terrain-following apron.
  addApron(3.26, site.driveway + 1.7, VEHICLE_X, (site.driveway - 1.7) / 2, concrete);
  addApron(1.85, 3.55, 0, 6.28, concrete);
  addApron(6.50, .84, 3.15, 5.1, concrete);
  for (const u of [4.05, 7.35]) addApron(.078, 5.84, u, 2.0, painted, 0xe4dec6, .034);
  addApron(3.26, .074, VEHICLE_X, -.92, painted, 0xe4dec6, .034);
  for (const [u, v, color] of [[-2.9, 4.54, 0x945b43], [-3.35, 4.21, 0xa57550]]) {
    add(painted, paint(new THREE.CylinderGeometry(.23, .15, .31, 10).translate(u, .16, v), color));
    for (let i = 0; i < 6; i++) {
      const a = i * 2.39996;
      add(painted, paint(new THREE.IcosahedronGeometry(.19, 0).scale(.72, 1.23, .51)
        .translate(u + Math.cos(a) * .16, .44 + .13 * (i % 3), v + Math.sin(a) * .16), i % 2 ? 0x657947 : 0x4b673d));
    }
  }
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(.46,.23), new THREE.MeshStandardMaterial({ map: numberTexture(site.number), roughness: .81 }));
  plate.position.set(-1.37, 1.81, HALF_D + .122);
  room.add(plate);
  for (const [material, geometry] of batches) {
    const mesh = new THREE.Mesh(merge(geometry), material);
    mesh.receiveShadow = true;
    mesh.castShadow = material === wall || material === concrete || material === painted;
    if (material === wall || material === concrete) mesh.renderOrder = -2;
    room.add(mesh);
    for (const part of geometry) part.dispose();
  }

  function addApron(w, d, u, v, material, color, lift = .025) {
    const plane = new THREE.PlaneGeometry(w, d, 1, Math.ceil(d / 2)).rotateX(-Math.PI / 2).translate(u, 0, v);
    const p = plane.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const [wx, wz] = toWorld(p.getX(i), p.getZ(i));
      p.setY(i, world.groundAt(wx, wz) - ground + lift);
    }
    plane.computeVertexNormals();
    add(material, color === undefined ? plane : paint(plane, color));
  }

  const localX = (px, pz) => (px - x) * c - (pz - z) * s;
  const localZ = (px, pz) => (px - x) * s + (pz - z) * c;
  const indoors = (px, pz, y) => y < ground + HEIGHT && Math.abs(localX(px, pz)) < HALF_W && Math.abs(localZ(px, pz)) < HALF_D;
  const pavedAt = (px, pz) => {
    const u = localX(px, pz), v = localZ(px, pz);
    // Near-field vegetation interpolates neighbouring metre cells.
    return u > -5.0 && u < 8.6 && v > -4.9 && v < site.driveway + 1;
  };
  const walkAt = world.walkAt || world.heightAt;
  world.walkAt = (px, pz, y = ground) => indoors(px, pz, y) ? ground + FLOOR : walkAt(px, pz, y);

  const [carX, carZ] = toWorld(VEHICLE_X, VEHICLE_Z);
  const [footX, footZ] = toWorld(0, -.58);
  return {
    indoors, pavedAt, toWorld,
    foot: { x: footX, y: ground + FLOOR, z: footZ, yaw },
    parking: { x: carX, y: world.groundAt(carX, carZ), z: carZ, yaw },
  };
}

function tileTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const g = canvas.getContext('2d');
  g.fillStyle = '#989083';
  g.fillRect(0, 0, 256, 256);
  for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
    const tone = 178 + (c * 17 + r * 29) % 23;
    g.fillStyle = `rgb(${tone + 17}, ${tone + 9}, ${tone})`;
    g.fillRect(c * 32 + 1, r * 32 + 1, 30, 30);
    g.fillStyle = 'rgba(119,105,84,.13)';
    g.fillRect(c * 32 + 3, r * 32 + 29, 26, 1);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function numberTexture(number) {
  const canvas = document.createElement('canvas');
  canvas.width = 192;
  canvas.height = 96;
  const g = canvas.getContext('2d');
  g.fillStyle = '#263e3c';
  g.fillRect(0, 0, 192, 96);
  g.strokeStyle = '#c6bd9a';
  g.lineWidth = 3;
  g.strokeRect(7, 7, 178, 82);
  g.fillStyle = '#eee3c3';
  g.font = '700 58px Georgia, serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(number, 96, 52);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
