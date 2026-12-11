import * as THREE from 'three';
import { Ambience } from './ambience.js';
import { ENV } from '../env/env.js';
import { LIGHT } from '../env/city-life.js';
import { cabinIR } from './synth.js';
import { EngineVoice, obstruction, place, positional, smooth } from './spatial.js';
import { clamp, powertrain } from './powertrains.js';
import { foley } from './foley.js';

const FILES = ['diesel', 'petrol', 'single', 'diesel-start', 'petrol-start', 'door', 'door-alt', 'handle', 'fortuner-diesel', 'fortuner-diesel-start'];
const HORN_FILES = { auto: 'horn_auto', bike: 'horn_bike', bus: 'horn_bus_pressure', truck: 'horn_truck_musical' };
const CONTROL_INTERVAL = 1 / 30;

function reflections(ctx) {
  const length = Math.round(ctx.sampleRate * .48);
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let channel = 0; channel < 2; channel++) {
    const data = buffer.getChannelData(channel);
    const start = Math.round((.015 + channel * .006) * ctx.sampleRate);
    for (let i = start; i < length; i++) data[i] = (Math.random() * 2 - 1) * Math.exp(-(i - start) / (ctx.sampleRate * .082));
    for (const [delay, strength] of [[.037, .6], [.058, -.4], [.098, .28]]) {
      data[Math.round((delay + channel * .004) * ctx.sampleRate)] += strength;
    }
  }
  return buffer;
}

export class Sound {
  constructor(camera, world, quality) {
    this.camera = camera; this.world = world; this.quality = quality;
    this.on = false; this.paused = false; this.disposed = false;
    this.voices = []; this.samples = new Map(); this.generated = new Map(); this.shots = new Set();
    this.abort = new AbortController();
    this.stats = { backend: 'uninitialized', samples: 0, engines: 0, trafficVoices: 0, shots: 0, events: {} };
    this.acc = 0; this.scan = 0;
    this.config = { player: true, inside: false, occlusion: 0, wet: 0, rough: 0, teleported: false };
    this.lastEars = new THREE.Vector3();
    this.point = new THREE.Vector3();
    this.onVis = () => this.wake();
    this.onPageHide = event => { if (!event.persisted) this.dispose(); };
  }

  init() {
    if (this.ctx || this.disposed) return;
    if (!window.AudioContext && !window.webkitAudioContext) return;
    this.listener = new THREE.AudioListener();
    const c = this.ctx = this.listener.context;
    this.camera.add(this.listener);
    this.listener.setMasterVolume(0);
    this.master = c.createDynamicsCompressor();
    this.master.threshold.value = -13; this.master.knee.value = 14;
    this.master.ratio.value = 3; this.master.attack.value = .006; this.master.release.value = .16;
    this.master.connect(this.listener.getInput());
    this.outside = c.createGain();
    this.cabin = c.createGain();
    this.earFilter = c.createBiquadFilter(); this.earFilter.type = 'lowpass'; this.earFilter.frequency.value = 16000;
    this.outside.connect(this.earFilter).connect(this.master);
    this.cabin.connect(this.master);
    this.outsideRoom = c.createGain(); this.outsideRoom.gain.value = .025;
    this.cabinRoom = c.createGain(); this.cabinRoom.gain.value = 0;
    for (const [bus, send, impulse] of [[this.earFilter, this.outsideRoom, reflections(c)], [this.cabin, this.cabinRoom, cabinIR(c)]]) {
      const room = c.createConvolver(); room.buffer = impulse;
      bus.connect(send).connect(room).connect(this.master);
    }
    document.addEventListener('visibilitychange', this.onVis);
    window.addEventListener('pagehide', this.onPageHide);
    this.startEngines();
    setTimeout(() => {
      if (this.disposed) return;
      try {
        this.amb = new Ambience(c, this.master);
        this.makeVendor();
      } catch (error) { console.warn('Environmental audio unavailable', error); }
    }, 0);
    for (const file of FILES) this.load(file);
    for (const file of Object.values(HORN_FILES)) {
      this.load(file);
      this.load(file + '_2');
    }
  }

  async startEngines() {
    const c = this.ctx;
    let worklet = Boolean(c.audioWorklet && window.AudioWorkletNode);
    if (worklet) {
      try { await c.audioWorklet.addModule(new URL('./engine-worklet.js', import.meta.url)); }
      catch (error) {
        worklet = false;
        if (!this.disposed) console.warn('Using Web Audio engine fallback', error);
      }
    }
    if (this.disposed) return;
    const count = this.quality.low || !worklet ? 3 : 5;
    try {
      for (let i = 0; i < count; i++) this.voices.push(new EngineVoice(this, worklet, i === 0));
      this.stats.backend = worklet ? 'worklet' : 'script-processor';
      this.stats.engines = this.voices.length;
    } catch (error) { console.warn('Engine audio unavailable', error); }
  }

  async load(file) {
    try {
      const response = await fetch(new URL('../../assets/audio/' + file + '.wav', import.meta.url), { signal: this.abort.signal });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const data = await response.arrayBuffer();
      if (this.disposed) return;
      const buffer = await this.ctx.decodeAudioData(data);
      if (this.disposed) return;
      this.samples.set(file, buffer);
      this.stats.samples = this.samples.size;
    } catch (error) { if (!this.disposed) console.warn('Audio recording unavailable', file, error.message); }
  }

  wake() {
    if (!this.ctx || this.disposed) return;
    clearTimeout(this.sleepTimer);
    const audible = this.on && !this.paused && !document.hidden;
    smooth(this.listener.gain.gain, audible ? .84 * (this.volume ?? .8) : 0, this.ctx.currentTime, audible ? .08 : .045);
    if (audible) this.ctx.resume().catch(() => {});
    else this.sleepTimer = setTimeout(() => {
      if (!this.disposed && (!this.on || this.paused || document.hidden)) this.ctx.suspend().catch(() => {});
    }, 300);
  }

  toggle() {
    if (this.disposed) return false;
    try { this.init(); } catch (error) { console.warn('Audio initialization failed', error); return false; }
    if (!this.ctx) return false;
    this.on = !this.on;
    this.wake();
    return this.on;
  }
  pause(value) { this.paused = Boolean(value); this.wake(); }

  makeVendor() {
    const c = this.ctx;
    const node = c.createBufferSource(), tone = c.createBiquadFilter(), gain = c.createGain();
    const emitter = positional(this.listener, this.outside, 2.7, 35);
    node.buffer = this.amb.noise.pink; node.loop = true;
    tone.type = 'bandpass'; tone.frequency.value = 3100;
    gain.gain.value = 0;
    node.connect(tone).connect(gain); emitter.setNodeSource(gain);
    node.start();
    this.vendor = { node, tone, gain, emitter, tapAt: 0 };
  }

  update(dt, state) {
    if (!this.on || this.paused || !this.ctx || this.ctx.state !== 'running') return;
    // The chase camera sits metres behind the car. Listen from the actual player's head,
    // with the view orientation, so environmental cues make sense in both chase and cockpit.
    const { focus, vehicle, inside, traffic } = state;
    this.camera.updateMatrixWorld();
    const offset = this.point.set(focus.x, focus.y + (inside ? 1.25 : 1.60), focus.z);
    this.camera.worldToLocal(offset);
    this.listener.position.copy(offset);
    this.listener.updateMatrixWorld(true);
    this.acc += dt;
    if (this.acc < CONTROL_INTERVAL) return;
    const step = this.acc; this.acc = 0;
    const now = this.ctx.currentTime;
    const ears = this.listener.getWorldPosition(this.ears ||= new THREE.Vector3());
    state.ears = ears;
    const closed = Boolean(inside && vehicle && ![...vehicle.doors.values()].some(door => door.angle > .15));
    state.inside = closed;
    this.amb?.update(step, this.camera, state);
    const config = this.config;
    config.teleported = ears.distanceToSquared(this.lastEars) > 64;
    this.lastEars.copy(ears);
    config.wet = ENV.wetness || 0;
    if (this.player !== vehicle) {
      if (this.player && this.player.variant !== 'Fortuner') this.play('shutdown', this.player, .54);
      this.player = vehicle;
      if (vehicle) {
        const p = powertrain(vehicle);
        const start = this.samples.get(p.recording + '-start');
        if (p.recording !== 'fortuner-diesel' || start) {
          this.play(p.cylinders ? 'ignition' : 'electric', vehicle, .7, p.cylinders >= 3 && start);
        }
      }
    }
    const own = this.voices[0];
    if (own && vehicle) {
      if (own.vehicle !== vehicle) own.assign(vehicle, now);
      const recorded = this.samples.get(own.profile.recording);
      if (recorded) own.setSample(recorded);
      config.player = true; config.inside = closed;
      config.occlusion = 0;
      config.rough = vehicle.offRoad ? 1 : 0;
      const drive = own.update(vehicle, ears, step, config);
      this.stats.rpm = Math.round(drive.rpm); this.stats.gear = drive.reverse ? -1 : drive.gear + 1;
      if (drive.changedGear && config.inside && own.profile.recording !== 'fortuner-diesel') this.play('shift', vehicle, .12);
      const slope = vehicle.slope || 0;
      if (!config.teleported && vehicle === this.lastSuspensionCar && drive.speed > 3 &&
          (Math.abs(slope - this.lastSlope) > .047 && Math.abs(vehicle.y - this.lastHeight) > .035) &&
          now > (this.shockAt || 0)) {
        this.play('shock', vehicle, .13 + clamp(drive.speed / 24) * .19);
        this.shockAt = now + .65;
      }
      this.lastSuspensionCar = vehicle; this.lastSlope = slope; this.lastHeight = vehicle.y;
    } else {
      if (own?.vehicle) { own.fade(); own.vehicle = null; }
      this.stats.rpm = 0; this.stats.gear = 0;
    }

    this.scan -= step;
    const scan = this.scan <= 0 || config.teleported;
    if (scan) {
      this.scan = .14;
      this.selectTraffic(traffic, ears);
      this.sheltered = Boolean(this.world.overheadAt?.(focus.x, focus.z) > focus.y + 2);
      this.updateVendor(state.stalls, ears, now);
    }
    let voices = 0;
    config.player = false; config.inside = false; config.rough = 0;
    for (let i = 1; i < this.voices.length; i++) {
      const voice = this.voices[i], car = voice.vehicle;
      if (!car) continue;
      if (scan) {
        const v = this.point.set(car.x, car.y + .9, car.z);
        voice.occlusion = obstruction(this.world, ears, v);
      }
      config.occlusion = voice.occlusion || 0;
      const recorded = this.samples.get(voice.profile.recording);
      if (recorded) voice.setSample(recorded);
      voice.update(car, ears, step, config); voices++;
    }
    this.stats.trafficVoices = voices;
    smooth(this.earFilter.frequency, closed ? 1330 : 16000, now, .16);
    smooth(this.outsideRoom.gain, this.sheltered && !closed ? .22 : .025, now, .25);
    smooth(this.cabinRoom.gain, closed ? .23 : .03, now, .25);
    this.stats.cabin = closed;
  }

  selectTraffic(traffic, ears) {
    const count = this.voices.length - 1;
    if (count <= 0) return;
    const candidates = this.candidates ||= [];
    candidates.length = 0;
    for (const car of traffic.near(ears.x, ears.z, 90, this.nearby ||= [])) {
      if (!car.active || car.parked) continue;
      const d = (car.x - ears.x) ** 2 + (car.y - ears.y) ** 2 + (car.z - ears.z) ** 2;
      const score = this.voices.some(voice => voice.vehicle === car) ? d * .65 : d;
      let slot = candidates.length;
      while (slot && score < candidates[slot - 1].score) slot--;
      if (slot >= count) continue;
      candidates.splice(slot, 0, { car, score });
      if (candidates.length > count) candidates.pop();
    }
    const now = this.ctx.currentTime;
    for (let i = 1; i < this.voices.length; i++) {
      const voice = this.voices[i];
      if (voice.vehicle && !candidates.some(entry => entry.car === voice.vehicle)) {
        voice.fade(); voice.vehicle = null; voice.reuseAt = now + .145;
      }
    }
    for (const { car } of candidates) {
      if (this.voices.some(voice => voice.vehicle === car)) continue;
      for (let i = 1; i < this.voices.length; i++) {
        const voice = this.voices[i];
        if (voice.vehicle || voice.reuseAt > now) continue;
        voice.assign(car, now);
        break;
      }
    }
  }

  updateVendor(stalls, ears, time) {
    const v = this.vendor;
    if (!v) return;
    let nearest = null, distance = 22;
    for (const stall of stalls) {
      const d = Math.hypot(stall.x - ears.x, (stall.y ?? 0) - ears.y, stall.z - ears.z);
      if (d < distance) { distance = d; nearest = stall; }
    }
    const activity = LIGHT.open.value;
    if (nearest && activity > .08) {
      place(v.emitter, nearest.x, nearest.y ?? 0, nearest.z);
      if (distance < 12 && time > v.tapAt) {
        this.play('kitchen', nearest, .36);
        v.tapAt = time + 2 + Math.random() * 6;
      }
    }
    smooth(v.gain.gain, nearest ? activity * .33 * clamp(1 - distance / 22) * (.83 + Math.sin(time * 3.1) * .13) : 0, time, .19);
  }

  play(event, point, strength = 1, recording = null) {
    if (!this.on || this.paused || this.ctx?.state !== 'running') return;
    if (this.shots.size >= 24 || (point && this.ears && this.ears.distanceTo(point) > 45)) return;
    const c = this.ctx, now = c.currentTime;
    const counter = this.stats.events[event] || 0;
    this.stats.events[event] = counter + 1;
    const variant = counter % 4, key = event + variant;
    let buffer = recording || this.generated.get(key);
    if (!buffer) { buffer = foley(event, c, variant); this.generated.set(key, buffer); }
    const source = c.createBufferSource(), gain = c.createGain();
    const spatial = point ? positional(this.listener, this.outside, event === 'crash' ? 6 : 2.8, 55) : null;
    source.buffer = buffer;
    source.playbackRate.value = .97 + Math.random() * .065;
    const level = strength * (recording ? .64 : 1);
    gain.gain.value = level;
    source.connect(gain);
    if (spatial) {
      spatial.panner.panningModel = 'equalpower';
      spatial.setNodeSource(gain);
      place(spatial, point.x, point.y ?? 0, point.z);
    } else gain.connect(this.cabin);
    this.track([source], () => { source.disconnect(); spatial?.disconnect(); gain.disconnect(); spatial?.gain.disconnect(); });
    source.start(now);
  }

  track(nodes, cleanup) {
    const shot = { nodes, cleanup };
    this.shots.add(shot);
    this.stats.shots = this.shots.size;
    let left = nodes.length;
    for (const n of nodes) n.onended = () => {
      if (--left > 0 || !this.shots.delete(shot)) return;
      this.stats.shots = this.shots.size; cleanup();
    };
  }

  contact(event, point) {
    const next = (this.stats.events[event] || 0) % 2;
    const sample = this.samples.get(event === 'close' ? next ? 'door-alt' : 'door' : 'handle');
    this.play(event, point, event === 'close' ? .95 : .80, event === 'close' || event === 'handle' ? sample : null);
  }
  crash(impact, point) { if (impact >= 2) this.play('crash', point, Math.min(1, impact * .126)); }

  horn(vehicle) {
    // the first key press can be H itself: the context it just woke is still starting, so honk once it runs
    if (this.on && !this.paused && this.ctx?.state === 'suspended' && !this.hornWaiting) {
      this.hornWaiting = true;
      const asked = performance.now();   // a honk that only gets its sound much later is dropped instead
      this.ctx.resume().then(() => { this.hornWaiting = false; if (this.ctx.state === 'running' && performance.now() - asked < 800) this.horn(vehicle); }, () => { this.hornWaiting = false; });
      setTimeout(() => { this.hornWaiting = false; }, 800);
      return;
    }
    if (!this.on || this.paused || this.ctx?.state !== 'running' || this.shots.size >= 24) return;
    const name = HORN_FILES[vehicle.type];
    const take = (this.stats.events.horn || 0) % 2;
    const sample = name && this.samples.get(take ? name + '_2' : name);
    if (sample) {
      this.play('horn', vehicle, .85, sample);
      return;
    }
    const { horn } = powertrain(vehicle), c = this.ctx, now = c.currentTime;
    const spatial = positional(this.listener, this.outside, 7);
    place(spatial, vehicle.x + Math.sin(vehicle.yaw) * 1.5, vehicle.y + .65, vehicle.z + Math.cos(vehicle.yaw) * 1.5);
    const gain = c.createGain(), tone = c.createBiquadFilter();
    tone.type = 'lowpass'; tone.frequency.value = 2200;
    tone.connect(gain); spatial.setNodeSource(gain);
    const end = now + (vehicle.type === 'bike' ? .16 : .28);
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(.35 / horn.length, now + .025);
    gain.gain.setTargetAtTime(0, end - .032, .027);
    const nodes = horn.map(freq => {
      const osc = c.createOscillator(); osc.type = 'sawtooth'; osc.frequency.value = freq;
      osc.connect(tone); osc.start(now); osc.stop(end + .11); return osc;
    });
    this.track(nodes, () => {
      for (const node of nodes) node.disconnect();
      tone.disconnect(); spatial.disconnect(); gain.disconnect(); spatial.gain.disconnect();
    });
    this.stats.events.horn = (this.stats.events.horn || 0) + 1;
  }

  siren(unit, _focus, _yaw, time) {
    if (!this.on || this.paused || this.ctx?.state !== 'running' || (!unit && !this.policeTone)) return;
    const c = this.ctx;
    if (!this.policeTone) {
      const osc = c.createOscillator(), gain = c.createGain();
      const spatial = positional(this.listener, this.outside, 14, 220);
      osc.type = 'triangle'; gain.gain.value = 0;
      osc.connect(gain); spatial.setNodeSource(gain); osc.start();
      this.policeTone = { osc, gain, spatial };
    }
    const { osc, gain, spatial } = this.policeTone;
    if (unit) place(spatial, unit.x, (unit.y ?? 0) + 1.5, unit.z);
    smooth(gain.gain, unit ? .21 : 0, c.currentTime);
    smooth(osc.frequency, 705 + 192 * Math.sin(time * 9.4), c.currentTime, .034);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.abort.abort();
    clearTimeout(this.sleepTimer);
    document.removeEventListener('visibilitychange', this.onVis);
    window.removeEventListener('pagehide', this.onPageHide);
    for (const shot of this.shots) {
      for (const node of shot.nodes) { node.onended = null; try { node.stop(); } catch {} }
      shot.cleanup();
    }
    this.shots.clear(); this.stats.shots = 0;
    this.amb?.dispose(); this.amb = null;
    for (const voice of this.voices) voice.dispose();
    this.voices.length = 0; this.stats.engines = this.stats.trafficVoices = 0;
    this.generated.clear(); this.samples.clear();
    this.vendor?.node.stop(); this.vendor?.emitter.disconnect(); this.vendor = null;
    this.policeTone?.osc.stop(); this.policeTone?.spatial.disconnect(); this.policeTone = null;
    for (const bus of [this.master, this.outside, this.cabin, this.earFilter, this.outsideRoom, this.cabinRoom]) bus?.disconnect();
    this.listener?.removeFromParent();
    this.ctx?.close().catch(() => {});
  }
}
