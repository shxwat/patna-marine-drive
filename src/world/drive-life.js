import * as THREE from 'three';
import { waveMaterial } from '../env/city-life.js';
import * as C from '../core/config.js';
import { box, cyl, paint, merge, rng } from '../core/geo.js';
import { A, hasHighModel, loadHi } from '../core/assets.js';
import { PlayerVehicle } from '../gameplay/player.js';

// Life around the drive: tea / litti stalls on the sand below the ghats, police checkpoints with
// barricades and cones (they go flying if you hit them), and boys doing donuts in a Thar / Fortuner.
const R = rng(777);
const rr = (a, b) => a + R() * (b - a);
const DEVA = '"Kohinoor Devanagari", "Noto Sans Devanagari", "Devanagari Sangam MN", Arial, sans-serif';

function canvasTex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}

export class LifeFX {
  // `layout` (optional, real-scale map: src/realmap/life.js) supplies the stalls, checkpoints and
  // donut circles at real places; without it everything is laid out for the compressed world.
  constructor(scene, world, quality, layout = null) {
    this.quality = quality; this.scene = scene; this.world = world; this.t = 0;
    this.L = layout || { stalls: C.SAND_STALLS, drift: C.DRIFT };
    this.hy = layout ? (x, z, y) => world.heightAt(x, z, y) : (x, z) => world.heightAt(x, z);
    this.stalls(scene, world);
    this.checkpoints(scene, world);
    this.drifters(scene, world);
  }

  // ---------- small stalls on the sand ----------
  stalls(scene, world) {
    const names = [['चाय', 'TEA STALL'], ['लिट्टी चोखा', 'LITTI CHOKHA'], ['गोलगप्पा', 'GOLGAPPA'], ['भुट्टा', 'BHUTTA'], ['मोमो', 'MOMOS'], ['नारियल पानी', 'COCONUT WATER'], ['चना चाट', 'CHANA CHAAT'], ['कुल्फी', 'KULFI']];
    const boardCols = ['#b3121c', '#0d5e2c', '#f0c419', '#1a3f8f', '#7a1f6b', '#e0601a', '#155e63', '#222'];
    const boards = [];
    this.L.stalls.forEach((st, i) => {
      const y0 = world.heightAt(st.x, st.z), th = st.th ?? 0;
      const nm = names[i % names.length];
      const tex = canvasTex(512, 160, (c, w, h) => {
        c.fillStyle = boardCols[i % boardCols.length]; c.fillRect(0, 0, w, h);
        c.strokeStyle = '#fff'; c.lineWidth = 6; c.strokeRect(6, 6, w - 12, h - 12);
        c.fillStyle = '#fff'; c.textAlign = 'center'; c.textBaseline = 'middle';
        c.font = `bold 70px ${DEVA}`; c.fillText(nm[0], w / 2, 62);
        c.font = 'bold 34px "Helvetica Neue", Arial, sans-serif'; c.fillText(nm[1], w / 2, 124);
      });
      const b = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 0.6), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.7, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0 }));
      b.position.set(st.x - .965 * Math.cos(th), y0 + 2.38, st.z + .965 * Math.sin(th)); b.rotation.y = th - Math.PI / 2; boards.push(b); scene.add(b);
    });
    // warm light pools on the sand under each stall (additive, night only)
    const pg = [], pt = canvasTex(128, 128, (g) => { const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64); gr.addColorStop(0, 'rgba(255,200,130,1)'); gr.addColorStop(0.5, 'rgba(255,170,90,.35)'); gr.addColorStop(1, 'rgba(255,150,60,0)'); g.fillStyle = gr; g.fillRect(0, 0, 128, 128); });
    for (const st of this.L.stalls) {
      const q = new THREE.PlaneGeometry(9, 9, 6, 6); q.rotateX(-Math.PI / 2);
      const th = st.th ?? 0, cx = st.x - 1.2 * Math.cos(th), cz = st.z + 1.2 * Math.sin(th);
      const pa = q.attributes.position; for (let i = 0; i < pa.count; i++) { const x = cx + pa.getX(i), z = cz + pa.getZ(i); pa.setXYZ(i, x, world.heightAt(x, z) + 0.05, z); }
      pg.push(q);
    }
    const pm = new THREE.MeshBasicMaterial({ map: pt, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0 });
    const pools = new THREE.Mesh(merge(pg), pm); pools.renderOrder = 3; scene.add(pools);
    waveMaterial(pm, { thela: true });   // env-life: dark while the thelas are shut
    world.nightSet.push(n => {
      pm.opacity = n * .8;
      for (const board of boards) board.material.emissiveIntensity = n * .75;
    });
  }

  // ---------- police checkpoints ----------
  checkpoints(scene, world) {
    const stripe = canvasTex(512, 128, (g, w, h) => {
      g.fillStyle = '#f2c200'; g.fillRect(0, 0, w, h);
      g.fillStyle = '#111'; for (let x = -h; x < w + h; x += 64) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x + 32, 0); g.lineTo(x + 32 - h, h); g.lineTo(x - h, h); g.fill(); }
      g.fillStyle = '#f2c200'; g.fillRect(96, 30, 320, 68);
      g.fillStyle = '#111'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.font = 'bold 30px "Helvetica Neue", Arial, sans-serif'; g.fillText('BIHAR POLICE', 256, 50);
      g.font = `bold 26px ${DEVA}`; g.fillText('बिहार पुलिस', 256, 82);
    });
    // barricade = pipe frame + striped panel (one geometry, uv only on the panel)
    const frame = merge([
      paint(cyl(0.03, 0.03, 1.1, 6, -0.95, 0.55, 0), 0x9aa0a6), paint(cyl(0.03, 0.03, 1.1, 6, 0.95, 0.55, 0), 0x9aa0a6),
      paint(box(1.95, 0.05, 0.05, 0, 1.08, 0), 0x9aa0a6), paint(box(1.95, 0.05, 0.05, 0, 0.3, 0), 0x9aa0a6),
      paint(box(0.08, 0.05, 0.62, -0.95, 0.025, 0), 0x6d7378), paint(box(0.08, 0.05, 0.62, 0.95, 0.025, 0), 0x6d7378),
    ]);
    const panel = new THREE.PlaneGeometry(1.86, 0.5); panel.translate(0, 0.72, 0);
    const pb = new THREE.PlaneGeometry(1.86, 0.5); pb.rotateY(Math.PI); pb.translate(0, 0.72, -0.002);
    const panelG = merge([panel, pb]);
    const cone = merge([paint(cyl(0.025, 0.17, 0.72, 12, 0, 0.38, 0), 0xff5a00), paint(cyl(0.085, 0.12, 0.12, 12, 0, 0.42, 0), 0xf4f4f4), paint(box(0.4, 0.04, 0.4, 0, 0.02, 0), 0x222222)]);
    const items = [];
    const addItem = (kind, x, z, yaw, y0) => items.push({ kind, x, z, yaw, y: this.hy(x, z, y0), vx: 0, vy: 0, vz: 0, tilt: 0, roll: 0, spin: 0, live: false });
    if (this.L.checkpoints) for (const it of this.L.checkpoints.items) addItem(it.kind, it.x, it.z, it.yaw, it.y);
    else for (const z0 of C.CHECKPOINTS) for (const side of [1, -1]) {
      const dz = side;   // traffic direction on this side (+z on river side)
      for (let i = 0; i < 4; i++) addItem('bar', side * (11.5 - i * 0.12), z0 - dz * (i * 2.6), side * 0.18 + (R() - 0.5) * 0.12);
      for (let i = 0; i < 9; i++) addItem('cone', side * 10.0, z0 - dz * (12 + i * 3), 0);
      // barricades on the median end too, police waving vehicles through
      addItem('bar', side * 2.0, z0 + dz * 6, Math.PI / 2);
    }
    // a long line of barricades along the market shoulder (vendors / parking control)
    if (!this.L.checkpoints) for (let z = -1009; z < -997; z += 2.4) addItem('bar', 12.1, z, Math.PI / 2 + (R() - 0.5) * 0.06);
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.3 });
    const pmat = new THREE.MeshStandardMaterial({ map: stripe, roughness: 0.6, side: THREE.FrontSide });
    const cmat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55 });
    const nb = items.filter((i) => i.kind === 'bar').length, nc = items.length - nb;
    this.barF = new THREE.InstancedMesh(frame, mat, nb); this.barP = new THREE.InstancedMesh(panelG, pmat, nb); this.cones = new THREE.InstancedMesh(cone, cmat, nc);
    for (const m of [this.barF, this.barP, this.cones]) { m.castShadow = true; m.frustumCulled = false; scene.add(m); }
    let bi = 0, ci = 0; for (const it of items) it.slot = it.kind === 'bar' ? bi++ : ci++;
    this.items = items; this._o = new THREE.Object3D();
    for (const it of items) this.writeItem(it);
    // police Bolero with a light bar
    this.lightbars = [];
    const vd = A.veh.Bolero;
    const jeeps = this.L.checkpoints ? this.L.checkpoints.jeeps : C.CHECKPOINTS.map((z0, ci) => {
      const side = ci % 2 === 0 ? 1 : -1;
      return { x: side * 11.0, y: 0, z: z0 + side * 9, yaw: side > 0 ? 0 : Math.PI };
    });
    if (vd) jeeps.forEach((j) => {
      const g = vd.node.clone(true); g.position.set(j.x, j.y, j.z); g.rotation.set(0, j.yaw, 0);
      g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
      const bar = new THREE.Group();
      const red = new THREE.MeshBasicMaterial({ color: 0xff2020, toneMapped: false }), blue = new THREE.MeshBasicMaterial({ color: 0x2050ff, toneMapped: false });
      const r1 = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.12, 0.22), red), b1 = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.12, 0.22), blue);
      r1.position.x = -0.3; b1.position.x = 0.3; bar.add(r1, b1, new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.05, 0.26), new THREE.MeshStandardMaterial({ color: 0x222 })));
      bar.position.set(0, vd.H + 0.06, -0.1); g.add(bar); scene.add(g);
      this.lightbars.push({ red, blue });
      world.addOBB(g.position.x, g.position.z, vd.W / 2, vd.L / 2, g.rotation.y);
      world.parked.push({ x: g.position.x, z: g.position.z, y: j.y, yaw: g.rotation.y, speed: 0, dims: { W: vd.W, H: vd.H, L: vd.L } });
    });
  }
  writeItem(it) {
    const o = this._o;
    o.position.set(it.x, it.y, it.z); o.rotation.set(it.tilt, it.yaw, it.roll, 'YXZ'); o.updateMatrix();
    if (it.kind === 'bar') { this.barF.setMatrixAt(it.slot, o.matrix); this.barP.setMatrixAt(it.slot, o.matrix); }
    else this.cones.setMatrixAt(it.slot, o.matrix);
  }
  // knock barricades / cones flying when a vehicle drives into them. Returns impact strength.
  smash(car) {
    let hitK = 0;
    const spd = Math.hypot(car.vx || 0, car.vz || 0); if (spd < 2) return 0;
    for (const it of this.items) {
      if (Math.abs(it.z - car.z) > 4 || Math.abs(it.x - car.x) > 4) continue;
      const r = (it.kind === 'bar' ? 1.0 : 0.3) + car.dims.W / 2;
      if (Math.hypot(it.x - car.x, it.z - car.z) > r || it.live) continue;
      it.live = true; it.vx = car.vx * rr(0.7, 1.1) + rr(-1.5, 1.5); it.vz = car.vz * rr(0.7, 1.1) + rr(-1.5, 1.5); it.vy = 2 + spd * 0.18;
      it.spin = rr(-6, 6); it.tw = rr(-5, 5);
      hitK += it.kind === 'bar' ? 1 : 0.3;
    }
    return hitK;
  }

  // ---------- drifting SUVs on the sand ----------
  drifters(scene, world) {
    this.drift = [];
    for (const d of this.L.drift) {
      if (!A.veh[d.car]) continue;
      const v = new PlayerVehicle(scene, 'suv', d.car);
      v.beam?.removeFromParent();
      v.setDriven(true);
      // tyre marks: a worn ring on the sand, draped on the ground
      const rg = new THREE.RingGeometry(d.r - 1.5, d.r + 1.5, 96, 1); rg.rotateX(-Math.PI / 2);
      const p = rg.attributes.position; for (let i = 0; i < p.count; i++) p.setY(i, world.heightAt(d.x + p.getX(i), d.z + p.getZ(i)) + 0.04);
      const uv = rg.attributes.uv; for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / (d.r + 1.5) * 0.5 + 0.5, -p.getZ(i) / (d.r + 1.5) * 0.5 + 0.5);
      rg.translate(d.x, 0, d.z);
      // planar uvs over the disc: draw soft overlapping tyre tracks between the inner and outer radius
      const ro = d.r + 1.5, tex = canvasTex(512, 512, (g, w) => {
        g.clearRect(0, 0, w, w); g.lineCap = 'round';
        for (let k = 0; k < 46; k++) {
          const rad = (d.r + rr(-1.3, 1.3)) / ro * w / 2, a0 = rr(0, 6.28);
          g.strokeStyle = `rgba(40,28,16,${rr(0.05, 0.22).toFixed(2)})`; g.lineWidth = rr(3, 9);
          g.beginPath(); g.arc(w / 2, w / 2, rad, a0, a0 + rr(1.5, 6.28)); g.stroke();
        }
      });
      tex.colorSpace = THREE.NoColorSpace;
      const ring = new THREE.Mesh(rg, new THREE.MeshBasicMaterial({ color: 0xffffff, map: tex, transparent: true, depthWrite: false }));
      ring.renderOrder = 2; scene.add(ring);
      this.drift.push({ d, v, th: R() * 6.28, w: 0, phase: R() * 10 });
    }
    // dust: soft additive-free sprites with per-particle alpha and size
    const N = 420;
    const g = new THREE.BufferGeometry();
    this.dust = { N, i: 0, pos: new Float32Array(N * 3), vel: new Float32Array(N * 3), life: new Float32Array(N), age: new Float32Array(N).fill(99) };
    g.setAttribute('position', new THREE.BufferAttribute(this.dust.pos, 3));
    g.setAttribute('a', new THREE.BufferAttribute(new Float32Array(N), 1));
    g.setAttribute('s', new THREE.BufferAttribute(new Float32Array(N), 1));
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { map: { value: glowTex() }, col: { value: new THREE.Color(0xcbb48d) } },
      vertexShader: `attribute float a; attribute float s; varying float vA;
        void main(){ vA = a; vec4 mv = modelViewMatrix * vec4(position,1.); gl_PointSize = s * 300. / -mv.z; gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform sampler2D map; uniform vec3 col; varying float vA;
        void main(){ float t = texture2D(map, gl_PointCoord).a; gl_FragColor = vec4(col, t * vA * .55); }`,
    });
    this.dustPts = new THREE.Points(g, m); this.dustPts.frustumCulled = false; scene.add(this.dustPts);
  }
  puff(x, y, z, vx, vz) {
    const D = this.dust, i = D.i; D.i = (D.i + 1) % D.N;
    D.pos.set([x, y, z], i * 3); D.vel.set([vx + rr(-0.6, 0.6), rr(0.4, 1.3), vz + rr(-0.6, 0.6)], i * 3);
    D.age[i] = 0; D.life[i] = rr(1.6, 3.2);
  }

  // threats the crowd should fear (drifting cars)
  threats(out) { for (const k of this.drift) out.push({ x: k.v.x, y: k.v.y, z: k.v.z, fast: true, spd: k.v.vf, vx: k.v.vx, vz: k.v.vz }); }

  update(t, dt, night, focus, player) {
    this.t += dt;
    // checkpoints
    if (player) { const k = this.smash(player); if (k) { player.vx *= Math.max(0.6, 1 - k * 0.06); player.vz *= Math.max(0.6, 1 - k * 0.06); this.lastSmash = k; } }
    let dirty = false;
    for (const it of this.items) {
      if (!it.live) continue;
      dirty = true;
      it.vy -= 14 * dt; it.x += it.vx * dt; it.y += it.vy * dt; it.z += it.vz * dt;
      it.yaw += it.spin * dt; it.tilt += (it.tw || 0) * dt;
      const gy = this.hy(it.x, it.z, it.y);
      if (it.y <= gy) {
        it.y = gy; it.vy = Math.abs(it.vy) > 2 ? -it.vy * 0.25 : 0; it.vx *= 0.55; it.vz *= 0.55; it.spin *= 0.5; it.tw = 0;
        // settle lying on its side
        const want = it.kind === 'bar' ? Math.PI / 2 * Math.sign(Math.sin(it.tilt) || 1) : Math.PI / 2;
        it.tilt += (want - it.tilt) * Math.min(1, dt * 8);
        if (Math.hypot(it.vx, it.vz) < 0.15 && it.vy === 0) { it.vx = it.vz = 0; it.spin = 0; it.tilt = want; it.live = false; }
      }
      this.writeItem(it);
    }
    if (dirty) { this.barF.instanceMatrix.needsUpdate = this.barP.instanceMatrix.needsUpdate = this.cones.instanceMatrix.needsUpdate = true; }
    // light bars flash at all times (brighter at night)
    const ph = Math.floor(this.t * 6) % 4, a = 0.6 + night * 2.4;
    for (const lb of this.lightbars) { lb.red.color.setRGB(ph < 2 ? a : 0.12, 0.05, 0.05); lb.blue.color.setRGB(0.04, 0.08, ph >= 2 ? a : 0.15); }
    // drifters: donuts with the nose tucked in, throttle surging
    for (const k of this.drift) {
      const { d, v } = k, near = this.L.near2d ? Math.hypot(d.x - focus.x, d.z - focus.z) < 320 : Math.abs(d.z - focus.z) < 320;
      if (near && this.quality.high && !v.detailed && !k.loading && hasHighModel(d.car)
        && Math.hypot(d.x - focus.x, d.z - focus.z) < 118) {
        k.loading = true;
        loadHi(d.car).then(() => {
          if (!A.veh[d.car].hi) return;
          const next = new PlayerVehicle(this.scene, 'suv', d.car);
          next.beam.removeFromParent();
          next.setDriven(true);
          for (const key of ['x', 'y', 'z', 'yaw', 'vx', 'vz', 'vf', 'steerAngle', 'travel', 'pitch', 'roll']) next[key] = v[key];
          next.group.visible = v.group.visible;
          next.render(0, night);
          k.v = next; v.dispose();
        });
      }
      if (!near) { v.group.visible = false; continue; }
      v.group.visible = true;
      const surge = 0.75 + 0.25 * Math.sin(this.t * 0.7 + k.phase);
      const spd = 10.5 * surge, r = d.r * (1 + 0.12 * Math.sin(this.t * 0.31 + k.phase));
      k.th += d.dir * spd / r * dt;
      const x = d.x + Math.cos(k.th) * r, z = d.z + Math.sin(k.th) * r;
      const tx = -Math.sin(k.th) * d.dir, tz = Math.cos(k.th) * d.dir, ix = -Math.cos(k.th), iz = -Math.sin(k.th);
      const sl = 0.85 + 0.25 * Math.sin(this.t * 1.3 + k.phase);
      const nx = tx + ix * sl, nz = tz + iz * sl;
      v.vx = (x - v.x) / Math.max(dt, 1e-3); v.vz = (z - v.z) / Math.max(dt, 1e-3);
      if (!k.init) { v.vx = tx * spd; v.vz = tz * spd; k.init = true; }
      v.x = x; v.z = z; v.y = this.world.heightAt(x, z); v.yaw = Math.atan2(nx, nz);
      v.vf = spd; v.steerAngle = -d.dir * 0.38; v.travel = spd * dt; v.roll = d.dir * 0.06; v.pitch = -0.02; v.braking = false; v.slip = 1;
      v.render(dt, night);
      // dust from the rear wheels
      if (this.L.near2d ? Math.hypot(d.x - focus.x, d.z - focus.z) < 200 : Math.abs(d.z - focus.z) < 200) {
        const fx = Math.sin(v.yaw), fz = Math.cos(v.yaw), rx = Math.cos(v.yaw), rz = -Math.sin(v.yaw), L = v.dims.L * 0.36, W = v.dims.W * 0.45;
        for (const s of [-1, 1]) if (R() < dt * 38) this.puff(v.x - fx * L + rx * W * s, v.y + 0.25, v.z - fz * L + rz * W * s, -v.vx * 0.15, -v.vz * 0.15);
      }
    }
    // dust update
    const D = this.dust, ga = this.dustPts.geometry.attributes;
    for (let i = 0; i < D.N; i++) {
      if (D.age[i] > D.life[i]) { ga.a.array[i] = 0; continue; }
      D.age[i] += dt; const u = D.age[i] / D.life[i];
      D.pos[i * 3] += D.vel[i * 3] * dt; D.pos[i * 3 + 1] += D.vel[i * 3 + 1] * dt; D.pos[i * 3 + 2] += D.vel[i * 3 + 2] * dt;
      D.vel[i * 3] *= 1 - dt * 0.8; D.vel[i * 3 + 2] *= 1 - dt * 0.8; D.vel[i * 3 + 1] *= 1 - dt * 0.6;
      ga.a.array[i] = Math.min(1, u * 6) * (1 - u) * (1 - night * 0.6); ga.s.array[i] = 1.2 + u * 4.5;
    }
    ga.position.needsUpdate = ga.a.needsUpdate = ga.s.needsUpdate = true;
  }
}

let _glow;
function glowTex() {
  if (_glow) return _glow;
  _glow = canvasTex(64, 64, (g) => { const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.4, 'rgba(255,255,255,.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64); });
  return _glow;
}
