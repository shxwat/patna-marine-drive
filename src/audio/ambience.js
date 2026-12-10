// Spatial environment ambience driven by ENV (src/env/env.js): rain (roar + close drops by surface,
// drumming on the car roof / shelter), thunder from ENV.thunderQueue, gusty wind and the whistle
// around a moving car, birds by time of day (dawn chorus, crows and kites, roosting parakeets),
// crickets/frogs/dogs at night, the Ganga lapping at the nearest waterline and oars of rowing boats,
// distant traffic hum, Indian horn traffic and crowd murmur near the promenade.
//
// Everything is synthesized (src/audio/synth.js). The graph is built once: a fixed set of
// persistent nodes and HRTF panners. The only per-event nodes are one-shot sources (a bird call, a
// horn, a thunder roll); they disconnect themselves when they end and are counted in stats.live.
// update() runs at a 20 Hz control rate and allocates nothing.
import { ENV } from '../env/env.js';
import { powertrain } from './powertrains.js';
import { shoreAt } from '../core/config.js';
import { noiseBeds, rainDrops, birdCalls, insectLoops, waterLoops, cabinIR } from './synth.js';

const clamp01 = (v) => v < 0 ? 0 : v > 1 ? 1 : v;
const smooth = (a, b, v) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const bump = (h, c, w0, w1) => h < c ? smooth(c - w0, c, h) : 1 - smooth(c, c + w1, h);
const hourIST = (x, def) => {
  if (x instanceof Date) return ((x.getTime() / 3.6e6 + 5.5) % 24 + 24) % 24;
  if (typeof x === 'number' && Number.isFinite(x)) return x > 48 ? ((x / 3.6e6 + 5.5) % 24 + 24) % 24 : x;
  if (typeof x === 'string') { const d = new Date(x); if (!isNaN(d)) return x.length <= 16 && !/[zZ+]/.test(x.slice(10)) ? d.getHours() + d.getMinutes() / 60 : hourIST(d, def); }
  return def;
};
const compactWet = (x, z) => x > shoreAt(z);   // ?map=compact: the Ganga beyond the floodplain (+x)
const WATER_R = [0, 5, 10, 16, 24, 34, 46, 62, 82, 106, 136, 172, 216, 270, 340, 430];
const DIRS = 16, COS = new Float32Array(DIRS), SIN = new Float32Array(DIRS);
for (let i = 0; i < DIRS; i++) { COS[i] = Math.cos(i / DIRS * Math.PI * 2); SIN[i] = Math.sin(i / DIRS * Math.PI * 2); }
const HORN = {   // [beep length s, level] Indian traffic: lots of short double beeps
  car: [.16, .5], hatch: [.15, .5], sedan: [.17, .5], suv: [.2, .55],
  bike: [.12, .38], auto: [.10, .42], bus: [.45, .75], truck: [.55, .80],
};

const GATE_S = 2.5;   // sim14: seconds of silence before a looping voice leaves the graph
export class Ambience {
  constructor(ctx, out) {
    this.ctx = ctx; this.stats = { persistent: 0, live: 0, created: 0, events: { birds: 0, horns: 0, thunder: 0, dogs: 0 } };
    const c = ctx;
    this.noise = noiseBeds(c);
    // ---- buses ----
    this.out = this.gain(1); this.out.connect(out);
    this.outside = this.gain(1);
    this.outLP = this.filter('lowpass', 18000, 0.5);
    this.outside.connect(this.outLP).connect(this.out);
    this.inside = this.gain(1); this.inside.connect(this.out);
    this.room = c.createConvolver(); this.room.normalize = true; this.room.buffer = cabinIR(c); this.stats.persistent++;
    this.roomSend = this.gain(0); this.outLP.connect(this.roomSend); this.inside.connect(this.roomSend);
    this.roomSend.connect(this.room).connect(this.out);
    const bus = (dest = this.outside) => { const g = this.gain(1); g.connect(dest); return g; };
    this.bus = { rain: bus(), roof: bus(this.inside), thunder: bus(), wind: bus(), whistle: bus(this.out), birds: bus(), night: bus(), roost: bus(),
      river: bus(), oars: bus(), traffic: bus(), horns: bus(), crowd: bus(), cabin: bus(this.inside) };

    // ---- rain: roar (pink high band + brown low band), close drops per surface, roof drumming ----
    const R = {};
    R.roarHP = this.filter('highpass', 350, 0.6); R.roarLP = this.filter('lowpass', 4000, 0.5); R.roar = this.gain(0);
    this.loop(this.noise.pink, R.roarHP); R.roarHP.connect(R.roarLP).connect(R.roar).connect(this.bus.rain);
    R.lowLP = this.filter('lowpass', 420, 0.6); R.low = this.gain(0);
    this.loop(this.noise.brown, R.lowLP, 1, 1.3); R.lowLP.connect(R.low).connect(this.bus.rain);
    const drops = (buffers, dest) => buffers.forEach((b, i) => { const p = c.createStereoPanner(); this.stats.persistent++; p.pan.value = i % 2 ? 0.65 : -0.65; this.loop(b, p, i % 2 ? 1.04 : 0.97, i * 1.7); p.connect(dest); });
    R.roadS = this.gain(0); R.roadD = this.gain(0); R.water = this.gain(0); R.leaf = this.gain(0);
    const roadS = rainDrops(c, 'road', 12, 1), roadD = rainDrops(c, 'road', 70, 2), water = rainDrops(c, 'water', 40, 3), leaf = rainDrops(c, 'leaf', 35, 4);
    drops([roadS, roadS], R.roadS); drops([roadD, roadD], R.roadD); drops([water, water], R.water); drops([leaf, leaf], R.leaf);
    for (const g of [R.roadS, R.roadD, R.water, R.leaf]) g.connect(this.bus.rain);
    R.roofS = this.gain(0); R.roofD = this.gain(0);
    const roofS = rainDrops(c, 'roof', 14, 5), roofD = rainDrops(c, 'roof', 90, 6);
    drops([roofS, roofS], R.roofS); drops([roofD, roofD], R.roofD);
    R.roofLP = this.filter('lowpass', 2600, 0.7); R.roofS.connect(R.roofLP); R.roofD.connect(R.roofLP); R.roofLP.connect(this.bus.roof);
    this.rain = R;

    // ---- thunder: two voices (rumble LP + crack HP -> HRTF panner) ----
    this.thunder = [0, 1].map(() => {
      const v = { lp: this.filter('lowpass', 400, 0.7), g: this.gain(0), hp: this.filter('highpass', 1800, 0.7), cg: this.gain(0), pan: this.panner(200, 0.0001, 10000), busy: 0 };
      v.lp.connect(v.g).connect(v.pan); v.hp.connect(v.cg).connect(v.pan); v.pan.connect(this.bus.thunder);
      return v;
    });
    this.heard = new WeakSet();

    // ---- wind: band-swept pink, low buffeting, whistle (around the car at speed / buildings) ----
    const Wd = {};
    Wd.bp = this.filter('bandpass', 500, 0.8); Wd.g = this.gain(0); this.loop(this.noise.pink, Wd.bp, 0.93, 2.1); Wd.bp.connect(Wd.g).connect(this.bus.wind);
    Wd.lowLP = this.filter('lowpass', 160, 0.7); Wd.low = this.gain(0); this.loop(this.noise.brown, Wd.lowLP, 0.8, 0.4); Wd.lowLP.connect(Wd.low).connect(this.bus.wind);
    Wd.wbp = this.filter('bandpass', 900, 14); Wd.wg = this.gain(0); this.loop(this.noise.white, Wd.wbp, 1, 0.7); Wd.wbp.connect(Wd.wg).connect(this.bus.whistle);
    Wd.wbp2 = this.filter('bandpass', 1500, 20);   // a second, higher door-seal whistle
    Wd.wg2 = this.gain(0); this.loop(this.noise.white, Wd.wbp2, 1.1, 2.9); Wd.wbp2.connect(Wd.wg2).connect(this.bus.whistle);
    this.wind = Wd;

    // ---- cabin: low road rumble and the small-room tail when inside the car ----
    this.cabinLP = this.filter('lowpass', 110, 0.7); this.cabin = this.gain(0); this.loop(this.noise.brown, this.cabinLP, 0.7, 3.3); this.cabinLP.connect(this.cabin).connect(this.bus.cabin);

    // ---- birds and night life ----
    this.calls = birdCalls(c);
    const ins = insectLoops(c);
    this.birdV = [0, 1, 2, 3].map(() => { const v = { g: this.gain(1), pan: this.panner(8, 1, 400), busy: 0 }; v.g.connect(v.pan).connect(this.bus.birds); return v; });
    this.crickets = [0, 1].map((i) => { const v = { g: this.gain(0), pan: this.panner(6, 1, 300), ox: i ? 14 : -11, oz: i ? -9 : 13 }; this.loop(ins.crickets, v.g, i ? 1.03 : 0.98, i * 2.3); v.g.connect(v.pan).connect(this.bus.night); return v; });
    this.frogs = { g: this.gain(0), pan: this.panner(10, 1, 500) }; this.loop(ins.frogs, this.frogs.g); this.frogs.g.connect(this.frogs.pan).connect(this.bus.night);
    this.roost = { g: this.gain(0), pan: this.panner(14, 1, 600) }; this.loop(ins.parakeets, this.roost.g); this.roost.g.connect(this.roost.pan).connect(this.bus.roost);
    this.dog = { lp: this.filter('lowpass', 1400, 0.7), g: this.gain(1), pan: this.panner(30, 1, 2000), busy: 0 }; this.dog.lp.connect(this.dog.g).connect(this.dog.pan).connect(this.bus.night);

    // ---- river: lapping + low wash at the nearest waterline, oars of the nearest rowing boat ----
    const wl = waterLoops(c);
    this.river = { g: this.gain(0), pan: this.panner(6, 1.2, 600), lp: this.filter('lowpass', 320, 0.7), wash: this.gain(0.5) };
    this.loop(wl.lapping, this.river.g); this.loop(wl.lapping, this.river.g, 0.83, 3.1);
    this.loop(this.noise.brown, this.river.lp, 0.6, 1.1); this.river.lp.connect(this.river.wash).connect(this.river.g);
    this.river.g.connect(this.river.pan).connect(this.bus.river);
    this.oar = { g: this.gain(0), pan: this.panner(5, 1.2, 300) }; this.loop(wl.oars, this.oar.g); this.oar.g.connect(this.oar.pan).connect(this.bus.oars);

    // ---- traffic: distant hum + tyre hiss (wet = brighter), horn voices ----
    const T = {};
    T.humLP = this.filter('lowpass', 210, 0.8); T.hum = this.gain(0); this.loop(this.noise.brown, T.humLP, 1.2, 0.2); T.humLP.connect(T.hum).connect(this.bus.traffic);
    T.hissBP = this.filter('bandpass', 900, 0.7); T.hiss = this.gain(0); this.loop(this.noise.pink, T.hissBP, 1, 1.9); T.hissBP.connect(T.hiss).connect(this.bus.traffic);
    this.traffic = T;
    this.hornV = [0, 1, 2].map(() => { const v = { lp: this.filter('lowpass', 2200, 0.7), g: this.gain(0), pan: this.panner(10, 1, 1500), busy: 0, veh: null }; v.lp.connect(v.g).connect(v.pan).connect(this.bus.horns); return v; });
    // ---- crowd murmur: babble = pink noise through three moving vowel formants, syllable-rate AM ----
    this.crowd = { g: this.gain(0), pan: this.panner(8, 1, 400), f: [], a: [] };
    for (const [f, q] of [[520, 4], [1450, 5], [2500, 6]]) { const bp = this.filter('bandpass', f, q), a = this.gain(0.3); this.loop(this.noise.pink, bp, 1, f / 1000); bp.connect(a).connect(this.crowd.g); this.crowd.f.push(bp); this.crowd.a.push(a); }
    this.crowd.g.connect(this.crowd.pan).connect(this.bus.crowd);

    // ---- control state (no allocation in update) ----
    this.acc = 0; this.simT = 0; this.scanT = 0; this.birdT = 1; this.hornT = 2; this.dogT = 6; this.thunderSeed = 0.37;
    this.L = { x: 0, y: 0, z: 0 }; this.water = { x: 0, z: 0, d: 999, dx: 1, dz: 0, has: false };
    this.roadD = 999; this.shelter = 0; this.onRoad = 0; this.ghat = 0; this.promenade = 0;
    this.crowdN = 0; this.crowdX = 0; this.crowdZ = 0; this.cand = new Array(8).fill(null); this.candN = 0;
    this.boatMesh = null; this.boatSearch = 0; this.boatPrev = null; this.qOut = {};
    this.mix = { car: 0, levels: {} };
    this.gates();
  }

  // sim14: voice culling. A looping voice whose level has been held at zero for GATE_S seconds is cut off
  // from the graph (its gain node disconnected), so the browser stops pulling its sources, filters and HRTF
  // panner; the first non-zero level connects it again before the ramp starts from silence.
  gates() {
    const R = this.rain, g = this.gateMap = new Map(), add = (node, dest) => g.set(node.gain, { node, dest, on: true, want: 0, zero: 0 });
    for (const n of [R.roar, R.low, R.roadS, R.roadD, R.water, R.leaf]) add(n, this.bus.rain);
    add(R.roofS, R.roofLP); add(R.roofD, R.roofLP);
    for (const v of [...this.crickets, this.frogs, this.roost, this.river, this.oar, this.crowd]) if (v?.g && v.pan) add(v.g, v.pan);
    this.stats.gated = 0;
  }
  gateTick(step) {
    let off = 0;
    for (const e of this.gateMap.values()) {
      if (e.on && e.want <= 1e-4) { e.zero += step; if (e.zero > GATE_S) { e.node.disconnect(); e.on = false; } }
      else e.zero = 0;
      if (!e.on) off++;
    }
    this.stats.gated = off;
  }

  // ---- node helpers (persistent nodes counted) ----
  gain(v) { const g = this.ctx.createGain(); g.gain.value = v; this.stats.persistent++; return g; }
  filter(type, f, q) { const b = this.ctx.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; this.stats.persistent++; return b; }
  panner(ref, roll, max) {
    const p = this.ctx.createPanner(); p.panningModel = 'HRTF'; p.distanceModel = 'inverse';
    p.refDistance = ref; p.rolloffFactor = roll; p.maxDistance = max; this.stats.persistent++; return p;
  }
  loop(buffer, dest, rate = 1, offset = 0) {
    const s = this.ctx.createBufferSource(); s.buffer = buffer; s.loop = true; s.playbackRate.value = rate;
    s.connect(dest); s.start(0, offset % buffer.duration); this.stats.persistent++; return s;
  }
  // a one-shot source into a voice; disconnects itself when done
  shot(buffer, dest, when, rate = 1, offset = 0, dur = 0) {
    const s = this.ctx.createBufferSource(); s.buffer = buffer; s.playbackRate.value = rate;
    if (dur) { s.loop = true; } s.connect(dest);
    s.start(when, offset); if (dur) s.stop(when + dur);
    this.stats.live++; this.stats.created++;
    s.onended = () => { s.disconnect(); this.stats.live--; };
    return s;
  }
  static setP(p, x, y, z, t, tau) { p.positionX.setTargetAtTime(x, t, tau); p.positionY.setTargetAtTime(y, t, tau); p.positionZ.setTargetAtTime(z, t, tau); }
  set(param, v, t, tau) {
    const e = this.gateMap?.get(param);
    if (e) { e.want = v; if (!e.on) { if (v <= 1e-4) return; e.node.connect(e.dest); e.on = true; e.zero = 0; } }
    param.setTargetAtTime(v, t, tau);
  }

  // ---- per-frame entry (cheap until the 20 Hz control tick) ----
  // s: { inCar, speed, world, traffic, people, focus }
  update(dt, camera, s) {
    this.acc += dt; this.simT += dt;
    if (this.acc < 0.05) return;
    const step = this.acc; this.acc = 0;
    const c = this.ctx, t = c.currentTime;
    // The shared Three.js AudioListener already drives the browser's listener.
    const L = this.L;
    const ears = s.ears ?? camera.position;
    L.x = ears.x; L.y = ears.y; L.z = ears.z;

    this.gateTick(step);
    this.scanT -= step;
    if (this.scanT <= 0) { this.scanT = 0.25; this.scan(s); }

    const rain = clamp01(ENV.rain), storm = clamp01(ENV.storm), wind = Math.max(0, ENV.windSpeed || 0), wet = clamp01(ENV.wetness);
    const inCar = s.inCar ? 1 : 0, speed = Math.abs(s.speed || 0);
    const M = this.mix; M.car = inCar;
    // ---- in-car mix: outside muffled, cabin room added ----
    this.set(this.outLP.frequency, s.inside ? 720 : 18000, t, 0.25);
    this.set(this.outside.gain, s.inside ? 0.6 : 1, t, 0.25);
    this.set(this.roomSend.gain, s.inside ? 0.22 : 0, t, 0.3);
    this.set(this.cabin.gain, s.inside ? 0.05 + Math.min(0.12, speed * 0.004) : 0, t, 0.4);

    // ---- rain ----
    const R = this.rain, sh = Math.max(inCar, this.shelter), waterNear = this.water.has ? clamp01(1 - this.water.d / 45) : 0;
    // surface under the drops: paved road/promenade/deck, open water (a deck over water still sounds like road), earth and leaves
    const road = this.onRoad, onWater = (1 - this.onRoad) * waterNear, leaf = (1 - this.onRoad) * (1 - waterNear);
    const dense = smooth(0.25, 0.85, rain), sparse = smooth(0.0, 0.12, rain) * (1 - dense * 0.6);
    this.set(R.roar.gain, 0.32 * Math.pow(rain, 0.8) * (1 - 0.35 * sh), t, 0.6);
    this.set(R.roarLP.frequency, 2200 + rain * 6500 - this.shelter * 1800, t, 0.6);
    this.set(R.low.gain, 0.28 * dense + 0.1 * storm, t, 0.8);
    const near = 1 - 0.6 * sh;
    this.set(R.roadS.gain, 0.22 * sparse * road * near, t, 0.4);
    this.set(R.roadD.gain, 0.26 * dense * road * near, t, 0.4);
    this.set(R.water.gain, 0.3 * (sparse + dense) * onWater * near, t, 0.4);
    this.set(R.leaf.gain, 0.24 * (sparse + dense) * leaf * near, t, 0.4);
    this.set(R.roofS.gain, 0.34 * sparse * sh, t, 0.3);
    this.set(R.roofD.gain, 0.36 * dense * sh, t, 0.3);

    // ---- thunder (core already computed each strike's distance delay into .at) ----
    const q = ENV.thunderQueue, nowS = performance.now() / 1000;
    if (q && q.length) for (let i = 0; i < q.length; i++) {
      const ev = q[i]; if (!ev || this.heard.has(ev)) continue;
      const at = +ev.at;
      const unknownClock = !Number.isFinite(at) || Math.abs(at - nowS) > 30;
      if (!unknownClock && at > nowS) continue;
      this.heard.add(ev);
      if (!unknownClock && nowS - at > 10) continue;   // stale entry
      this.strike(ev.power ?? 0.7, ev.dist ?? 2000, t);
    }

    // ---- wind: gusts from layered slow sines (no allocation), whistle around the car at speed ----
    const T = this.simT, gust = 0.62 + 0.22 * Math.sin(T * 0.37) + 0.12 * Math.sin(T * 1.13 + 1.7) + 0.06 * Math.sin(T * 2.9 + 0.3);
    const wk = clamp01(wind / 14), W = this.wind;
    this.set(W.g.gain, (.005 + .15 * wk) * gust, t, 0.25);
    this.set(W.bp.frequency, 260 + 700 * wk * gust, t, 0.3);
    this.set(W.low.gain, 0.25 * wk * wk * gust * (1 - inCar * 0.5), t, 0.3);
    const vel = speed + (inCar ? wind * 0.4 : 0);
    const recordedDiesel = inCar && s.vehicle?.variant === 'Fortuner';
    this.set(W.wg.gain, recordedDiesel ? 0 : inCar ? .12 * smooth(14, 32, vel) * (0.8 + 0.2 * gust) : .06 * smooth(10, 18, wind) * gust * (this.shelter ? 1 : 0.4), t, 0.3);
    this.set(W.wbp.frequency, 650 + vel * 18, t, 0.3);
    this.set(W.wg2.gain, inCar && !recordedDiesel ? .07 * smooth(22, 38, vel) : 0, t, 0.3);

    // ---- time of day ----
    const H = hourIST(null, ENV.time?.ist ? ENV.time.ist.h + ENV.time.ist.m / 60 + (ENV.time.ist.s || 0) / 3600 : 12);
    const rise = hourIST(ENV.sun?.sunrise, 6.0), set = hourIST(ENV.sun?.sunset, 17.6);
    const dawn = bump(H, rise + 0.3, 0.9, 1.4), evening = bump(H, set - 0.3, 1.1, 0.8);
    const night = H < rise ? 1 - smooth(rise - 0.8, rise + 0.2, H) : smooth(set + 0.1, set + 1.0, H);
    const day = clamp01(1 - dawn - evening - night);
    const quiet = 1 - smooth(0.3, 0.7, Math.max(rain, storm));   // birds silent in heavy rain
    M.tod = M.tod || { dawn: 0, day: 0, evening: 0, night: 0 }; M.tod.dawn = dawn; M.tod.day = day; M.tod.evening = evening; M.tod.night = night;

    // birds: dawn chorus = dense, day = sparse crows/kites, evening = crows/mynas + parakeet roost
    this.birdT -= step;
    const rate = (dawn * .65 + day * .10 + evening * .23) * quiet;   // calls per second
    if (this.birdT <= 0) {
      this.birdT = rate > 0.02 ? (0.4 + Math.random() * 1.6) / rate : 2;
      if (rate > 0.02) {
        const wM = dawn * 0.4 + day * 0.1 + evening * 0.5, wB = dawn * 0.35 + day * 0.05, wC = dawn * 0.25 + day * 0.55 + evening * 0.5, wK = day * 0.3;
        let r = Math.random() * (wM + wB + wC + wK), sp = 'kite';
        if ((r -= wM) < 0) sp = 'myna'; else if ((r -= wB) < 0) sp = 'bulbul'; else if ((r -= wC) < 0) sp = 'crow';
        this.bird(sp, t, sp === 'kite' ? .14 : sp === 'crow' ? .22 : .18);
      }
    }
    const roostX = L.x - this.water.dx * 45 + 20, roostZ = L.z - this.water.dz * 45 + 10;
    Ambience.setP(this.roost.pan, roostX, L.y + 12, roostZ, t, 2);
    this.set(this.roost.g.gain, .15 * evening * quiet, t, 1.5);
    // crickets on the ground around the listener (not over water), frogs at the water and in puddles
    const nightLife = night * (1 - smooth(0.4, 0.8, rain));
    for (const v of this.crickets) { Ambience.setP(v.pan, L.x + v.ox, L.y - 1.5, L.z + v.oz, t, 1.5); this.set(v.g.gain, 0.3 * nightLife * (0.65 + 0.5 * wet) * (1 - waterNear * 0.7), t, 1.2); }
    Ambience.setP(this.frogs.pan, this.water.x, 0, this.water.z, t, 1);
    this.set(this.frogs.g.gain, 0.45 * nightLife * (0.25 + 0.75 * Math.max(wet, ENV.puddles || 0)) + 0.1 * night * rain * (1 - rain), t, 1.5);
    this.dogT -= step;
    if (this.dogT <= 0) { this.dogT = 9 + Math.random() * 22; if (night * quiet > 0.3 || Math.random() < 0.08 * quiet) this.bark(t); }

    // ---- river ----
    const ghatK = 1 + this.ghat * 0.9, chop = 1 + clamp01(wind / 12) * 0.8;
    Ambience.setP(this.river.pan, this.water.x, -6.5, this.water.z, t, 0.6);
    this.set(this.river.g.gain, this.water.has ? 0.5 * ghatK * chop : 0, t, 0.8);
    this.set(this.river.wash.gain, 0.35 * chop, t, 1);

    // ---- traffic ----
    const tl = clamp01(ENV.trafficLevel ?? 1), Tr = this.traffic;
    const prox = 1 / (1 + Math.pow(this.roadD / 70, 1.3));
    this.set(Tr.hum.gain, 0.32 * tl * (0.25 + 0.75 * prox), t, 0.8);
    this.set(Tr.hiss.gain, .06 * tl * prox * (.12 + .9 * wet), t, 0.6);
    this.set(Tr.hissBP.frequency, 800 + wet * 1600, t, 1);
    this.hornT -= step;
    if (this.hornT <= 0) {
      this.hornT = (0.6 + Math.random() * 3.5) / (0.15 + tl);
      if (this.candN) this.honk(this.cand[(Math.random() * this.candN) | 0], t);
    }
    for (const v of this.hornV) if (v.veh && t < v.busy) Ambience.setP(v.pan, v.veh.x, (v.veh.y || 0) + 1, v.veh.z, t, 0.05);

    // ---- crowd ----
    const cl = clamp01(ENV.crowdLevel ?? 1), cn = clamp01(this.crowdN / 14);
    Ambience.setP(this.crowd.pan, this.crowdX, L.y - 0.5, this.crowdZ, t, 0.6);
    this.set(this.crowd.g.gain, 0.34 * cl * Math.max(cn, this.promenade * 0.35) * (1 - rain * 0.5), t, 0.8);
    for (let i = 0; i < 3; i++) {   // syllable-rate vowel motion
      const ph = T * (3.1 + i * 1.7) + i * 2.1;
      this.set(this.crowd.a[i].gain, 0.18 + 0.14 * Math.sin(ph) * Math.sin(ph * 0.53 + 1), t, 0.06);
      this.set(this.crowd.f[i].frequency, [520, 1450, 2500][i] * (1 + 0.12 * Math.sin(ph * 0.71)), t, 0.1);
    }
  }

  // ---- slow scans: waterline, road distance, shelter, crowd, honk candidates, boats ----
  scan(s) {
    const L = this.L, w = s.world, river = w && w.river;
    const wet = river && river.wet ? river.wet : compactWet;
    // nearest wet point on rings of 16 rays
    let found = false;
    for (let ri = 0; ri < WATER_R.length && !found; ri++) {
      const r = WATER_R[ri]; let bd = 1e9, bi = -1;
      for (let i = 0; i < (r ? DIRS : 1); i++) if (wet(L.x + COS[i] * r, L.z + SIN[i] * r)) { bi = i; bd = r; break; }
      if (bi >= 0) {
        const W = this.water; W.x = L.x + COS[bi] * r; W.z = L.z + SIN[bi] * r; W.d = bd; W.has = true;
        if (r) { W.dx = COS[bi]; W.dz = SIN[bi]; }
        found = true;
      }
    }
    if (!found) { this.water.has = false; this.water.d = 999; }
    // ghats: lapping on the steps is louder
    let g = 0; const gz = w && w.ghatZones;
    if (gz) for (let i = 0; i < gz.length; i++) { const z = gz[i], ex = z.ex ?? z.x, ez = z.ez ?? z.z; if (ex === undefined) continue; const d = Math.hypot(ex - L.x, ez - L.z); if (d < 120) g = Math.max(g, 1 - d / 120); }
    this.ghat = g;
    // road distance (real map: carriageway index), on-road, promenade, shelter
    if (w && w.index && w.index.query) { const r = w.index.query(L.x, L.z, 800, -1, this.qOut); this.roadD = r ? Math.max(0, r.d - 8) : 800; }
    else this.roadD = Math.abs(L.x);
    const f = s.focus || L;
    this.onRoad = s.inCar || (w && w.deckAt && w.deckAt(f.x, f.z) !== null) || (w && w.offRoad && !w.offRoad(f.x, f.z)) ? 1 : 0;
    this.promenade = w && w.promenadeY && w.promenadeY(f.x, f.z) !== null ? 1 : 0;
    let shelter = 0;
    if (!s.inCar && w) {
      if (w.inHouse && w.inHouse(f.x, f.z, 0)) shelter = 1;
      else if (w.deckAt && (f.y ?? 0) < -3 && w.deckAt(f.x, f.z) !== null) shelter = 1;   // under the elevated road
    }
    this.shelter = shelter;
    // crowd centroid within 40 m
    let n = 0, sx = 0, sz = 0; const P = s.people;
    if (P) for (let i = 0; i < P.length; i++) { const p = P[i], dx = p.x - L.x, dz = p.z - L.z; if (dx * dx + dz * dz < 1600) { n++; sx += p.x; sz += p.z; } }
    this.crowdN = n; if (n) { this.crowdX = sx / n; this.crowdZ = sz / n; }
    // honk candidates: moving traffic within 160 m
    let k = 0; const V = s.traffic && s.traffic.vehicles;
    if (V) for (let i = 0; i < V.length && k < 8; i++) { const v = V[(i * 7 + ((this.simT * 13) | 0)) % V.length]; if (!v.active || v.speed < 1 && Math.random() > 0.3) continue; const dx = v.x - L.x, dz = v.z - L.z; if (dx * dx + dz * dz < 25600) this.cand[k++] = v; }
    this.candN = k;
    this.scanBoats(s, w);
  }

  scanBoats(s, w) {
    const L = this.L, t = this.ctx.currentTime;
    if (!this.boatMesh && this.boatSearch <= 0 && s.scene) { this.boatSearch = 40; s.scene.traverse((o) => { if (o.name === 'country boats' && o.isInstancedMesh) this.boatMesh = o; }); }
    this.boatSearch--;
    const m = this.boatMesh; let best = -1, bd = 160 * 160, bx = 0, bz = 0;
    if (m) {
      const a = m.instanceMatrix.array, n = m.count;
      if (!this.boatPrev || this.boatPrev.length < n * 2) this.boatPrev = new Float32Array(n * 2);
      const pv = this.boatPrev;
      for (let i = 0; i < n; i++) {
        const x = a[i * 16 + 12], z = a[i * 16 + 14], moving = Math.abs(x - pv[i * 2]) + Math.abs(z - pv[i * 2 + 1]) > 0.05;
        pv[i * 2] = x; pv[i * 2 + 1] = z;
        const d = (x - L.x) ** 2 + (z - L.z) ** 2; if (moving && d < bd) { bd = d; best = i; bx = x; bz = z; }
      }
    }
    if (best >= 0) Ambience.setP(this.oar.pan, bx, -6.6, bz, t, 0.3);
    this.set(this.oar.g.gain, best >= 0 ? 0.55 : 0, t, 0.8);
  }

  // ---- events ----
  strike(power, dist, t) {
    const v = this.thunder[0].busy < this.thunder[1].busy ? this.thunder[0] : this.thunder[1];
    this.stats.events.thunder++;
    const d = Math.max(50, dist), near = d < 1400, dur = 3.5 + Math.min(6, d / 900) + Math.random() * 2;
    v.busy = t + dur;
    const az = (this.thunderSeed = (this.thunderSeed * 9.73 + 0.31) % 1) * Math.PI * 2, L = this.L;
    v.pan.positionX.setValueAtTime(L.x + Math.cos(az) * 200, t); v.pan.positionY.setValueAtTime(L.y + 60, t); v.pan.positionZ.setValueAtTime(L.z + Math.sin(az) * 200, t);
    v.lp.frequency.setValueAtTime(140 + 3200 * Math.exp(-d / 1300), t);
    const amp = Math.min(1, (0.25 + 0.75 * power) * (1.2 / (1 + d / 2500)));
    const g = v.g.gain; g.cancelScheduledValues(t); g.setValueAtTime(0.0001, t);
    let tt = t; const rolls = 2 + ((Math.random() * 3) | 0);
    for (let i = 0; i < rolls; i++) {
      const pk = amp * (i === 0 ? 1 : 0.4 + Math.random() * 0.5); tt += i === 0 ? (near ? 0.03 : 0.4) : 0.4 + Math.random() * 1.2;
      g.linearRampToValueAtTime(pk, tt); g.setTargetAtTime(pk * 0.25, tt + 0.05, 0.5);
    }
    g.setTargetAtTime(0.0001, tt + 0.6, dur / 5);
    this.shot(this.noise.brown, v.lp, t, 0.9 + Math.random() * 0.2, Math.random() * 3, dur + 1);
    if (near) {   // close strike: sharp crack before the rumble
      const cg = v.cg.gain, ca = Math.min(1, amp * 1.2 * (1 - d / 1400));
      cg.cancelScheduledValues(t); cg.setValueAtTime(ca, t); cg.setTargetAtTime(0.0001, t + 0.02, 0.09 + d / 9000);
      this.shot(this.noise.white, v.hp, t, 1, Math.random() * 3, 0.9);
    }
  }
  bird(sp, t, level) {
    let v = null; for (const b of this.birdV) if (b.busy < t) { v = b; break; }
    if (!v) return;
    const list = this.calls[sp], b = list[(Math.random() * list.length) | 0], L = this.L;
    const az = Math.random() * Math.PI * 2, r = 12 + Math.random() * (sp === 'kite' ? 70 : 45);
    v.pan.positionX.setValueAtTime(L.x + Math.cos(az) * r, t); v.pan.positionY.setValueAtTime(L.y + 5 + Math.random() * (sp === 'kite' ? 40 : 9), t); v.pan.positionZ.setValueAtTime(L.z + Math.sin(az) * r, t);
    v.g.gain.setValueAtTime(level * (0.6 + Math.random() * 0.4), t);
    const rate = 0.93 + Math.random() * 0.14; v.busy = t + b.duration / rate + 0.05;
    this.shot(b, v.g, t, rate); this.stats.events.birds++;
  }
  bark(t) {
    const v = this.dog; if (v.busy > t) return;
    const b = this.calls.dog[(Math.random() * 2) | 0], L = this.L, W = this.water, r = 120 + Math.random() * 180, side = (Math.random() - 0.5) * 1.2;
    const dx = -W.dx * Math.cos(side) + W.dz * Math.sin(side), dz = -W.dz * Math.cos(side) - W.dx * Math.sin(side);   // city side = away from the river
    v.pan.positionX.setValueAtTime(L.x + dx * r, t); v.pan.positionY.setValueAtTime(0, t); v.pan.positionZ.setValueAtTime(L.z + dz * r, t);
    v.g.gain.setValueAtTime(0.9, t); v.busy = t + b.duration + 0.1;
    this.shot(b, v.lp, t, 0.9 + Math.random() * 0.2); this.stats.events.dogs++;
  }
  honk(veh, t) {
    if (!veh) return;
    let v = null; for (const h of this.hornV) if (h.busy < t) { v = h; break; }
    if (!v) return;
    const [len, lvl] = HORN[veh.type] || HORN.car, tones = powertrain(veh).horn, c = this.ctx;
    const beeps = veh.type === 'bus' || veh.type === 'truck' ? 1 + ((Math.random() * 2) | 0) : 1 + ((Math.random() * 3) | 0);
    const long = Math.random() < 0.15 ? 2.5 : 1, gap = 0.09 + Math.random() * 0.06;
    v.veh = veh; Ambience.setP(v.pan, veh.x, (veh.y || 0) + 1, veh.z, t, 0.01);
    const g = v.g.gain; g.cancelScheduledValues(t); g.setValueAtTime(0, t);
    let tt = t + 0.01;
    for (let i = 0; i < beeps; i++) { const L = len * (i === beeps - 1 ? long : 1); g.linearRampToValueAtTime(lvl * 0.3, tt + 0.02); g.setValueAtTime(lvl * 0.27, tt + L); g.linearRampToValueAtTime(0, tt + L + 0.04); tt += L + 0.04 + gap; }
    v.busy = tt + 0.05;
    for (const f of tones) {
      const o = c.createOscillator(); o.type = veh.type === 'bike' ? 'square' : 'sawtooth'; o.frequency.value = f * (0.97 + Math.random() * 0.06);
      o.connect(v.lp); o.start(t); o.stop(tt + 0.05); this.stats.live++; this.stats.created++;
      o.onended = () => { o.disconnect(); this.stats.live--; };
    }
    this.stats.events.horns++;
  }
  // probe/debug: per-layer analysers (only when asked; never in normal play)
  taps() {
    if (this._taps) return this._taps;
    const out = {};
    for (const k in this.bus) { const a = this.ctx.createAnalyser(); a.fftSize = 2048; this.bus[k].connect(a); out[k] = a; }
    const a = this.ctx.createAnalyser(); a.fftSize = 2048; this.out.connect(a); out.total = a;
    return (this._taps = out);
  }
  dispose() {
    this.out.disconnect();
  }
}
