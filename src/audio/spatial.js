import * as THREE from 'three';
import { circleOBB } from '../core/collision.js';
import { EngineDSP } from './engine-dsp.js';
import { clamp, powertrain, DrivetrainSound } from './powertrains.js';

const speedOfSound = 343;
export const smooth = (param, value, time, tau = .055) => param.setTargetAtTime(value, time, tau);

export function positional(listener, output, refDistance, maxDistance = 110) {
  const source = new THREE.PositionalAudio(listener);
  source.gain.disconnect();
  source.gain.connect(output);
  source.setRefDistance(refDistance).setMaxDistance(maxDistance).setRolloffFactor(1.24);
  return source;
}

export function place(source, x, y, z) {
  source.position.set(x, y, z);
  source.updateMatrixWorld(true);
}

const contact = {};
export function obstruction(world, from, to) {
  // Probe collision proxies and the deck/terrain between the ears and the emitter.
  // Short bounded queries at the acoustic control rate avoid traversing render meshes.
  let blocked = 0;
  for (let i = 1; i < 7; i++) {
    const t = i / 7;
    const x = from.x + (to.x - from.x) * t;
    const y = from.y + (to.y - from.y) * t;
    const z = from.z + (to.z - from.z) * t;
    if (world.groundAt?.(x, z) > y + .3 || world.audioBlockedAt?.(x, y, z)) blocked++;
    else if (world.near?.(z).some(o => Number.isFinite(o.top) && circleOBB(x, z, .06, o, contact, y))) blocked++;
  }
  if (Math.abs(from.y - to.y) > 2) {
    const deck = world.deckAt?.((from.x + to.x) / 2, (from.z + to.z) / 2);
    if (deck != null && deck > Math.min(from.y, to.y) + .3 && deck < Math.max(from.y, to.y) - .3) blocked += 2;
  }
  return clamp(blocked * .27);
}

export class EngineVoice {
  constructor(sound, worklet, player) {
    const { ctx, listener, outside, cabin } = sound;
    this.ctx = ctx;
    this.mount = positional(listener, outside, player ? 5.5 : 3.8);
    if (!player) this.mount.panner.panningModel = 'equalpower';
    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.filter.frequency.value = 8500;
    this.mount.setNodeSource(this.filter);
    this.amp = ctx.createGain();
    this.amp.gain.value = 0;
    this.amp.connect(this.filter);
    if (player) {
      this.inside = ctx.createBiquadFilter();
      this.inside.type = 'lowpass'; this.inside.frequency.value = 1500;
      this.insideLevel = ctx.createGain(); this.insideLevel.gain.value = 0;
      this.inside.connect(this.insideLevel).connect(cabin);
    }
    if (worklet) {
      this.node = new AudioWorkletNode(ctx, 'ganga-vehicle-engine', { numberOfInputs: 0, outputChannelCount: [1] });
    } else {
      this.kernel = new EngineDSP(ctx.sampleRate);
      this.node = ctx.createScriptProcessor(1024, 0, 1);
      this.node.onaudioprocess = event => this.kernel.render(event.outputBuffer.getChannelData(0));
    }
    this.node.connect(this.amp);
    if (player) this.node.connect(this.inside);
    this.controls = { rpm: 0, load: 0, speed: 0, gain: 0, skid: 0, wet: 0, rough: 0, brake: 0, doppler: 1 };
    this.position = new THREE.Vector3();
    this.outside = 0;
  }
  assign(vehicle, time) {
    this.vehicle = vehicle;
    this.profile = powertrain(vehicle);
    this.drivetrain = new DrivetrainSound();
    this.since = time;
    this.distance = null;
    if (this.sampleFamily !== this.profile.recording) this.setSample(null);
    this.sampleFamily = this.profile.recording;
    if (this.kernel) this.kernel.profile(this.profile);
    else this.node.port.postMessage({ profile: this.profile });
  }
  setSample(buffer) {
    if (this.sample === buffer) return;
    this.sample = buffer;
    const samples = buffer?.getChannelData(0) ?? null, rate = buffer?.sampleRate ?? 0;
    if (this.kernel) this.kernel.recording(samples, rate);
    else this.node.port.postMessage({ samples, rate });
  }
  update(vehicle, ears, dt, config) {
    const time = this.ctx.currentTime;
    const p = this.profile, d = this.drivetrain.update(vehicle, p, dt);
    const c = this.controls;
    const recordedDiesel = p.recording === 'fortuner-diesel';
    const length = vehicle.dims?.L ?? 3;
    const tail = p.cylinders ? length * -.36 : 0;
    this.position.set(vehicle.x + Math.sin(vehicle.yaw) * tail, vehicle.y + .65, vehicle.z + Math.cos(vehicle.yaw) * tail);
    const distance = this.position.distanceTo(ears);
    const radial = this.distance == null ? 0 : clamp((this.distance - distance) / dt, -55, 55);
    this.distance = distance;
    const age = time - this.since;
    const catchUp = config.player && p.cylinders ? clamp((age - .16) / .36) : 1;
    c.rpm = recordedDiesel ? d.rpm : d.rpm * (.26 + .74 * catchUp);
    c.load = d.load; c.speed = d.speed; c.skid = d.traction; c.brake = d.brake;
    c.wet = config.wet; c.rough = config.rough;
    c.gain = config.player ? .90 * catchUp : .52;
    c.doppler = config.inside || config.teleported ? 1 : speedOfSound / (speedOfSound - radial);
    if (recordedDiesel) c.doppler = config.player ? 1 : clamp(c.doppler, .982, 1.018);
    this.send();
    place(this.mount, this.position.x, this.position.y, this.position.z);
    smooth(this.filter.frequency, recordedDiesel ? 4800 - config.occlusion * 3650 : 9000 - config.occlusion * 7850, time, .1);
    this.outside = (1 - config.occlusion * .63) * (config.inside ? .13 : 1);
    smooth(this.amp.gain, this.outside, time);
    if (this.insideLevel) {
      smooth(this.insideLevel.gain, config.inside ? .84 : recordedDiesel ? 0 : .11, time, .10);
      smooth(this.inside.frequency, config.inside ? (recordedDiesel ? 1450 : 1300 + .5 * d.rpm) : 6300, time, .1);
    }
    return d;
  }
  send() {
    if (this.kernel) Object.assign(this.kernel.target, this.controls);
    else this.node.port.postMessage({ controls: this.controls });
  }
  fade() {
    this.controls.gain = 0;
    this.controls.rpm = 0;
    this.send();
    smooth(this.amp.gain, 0, this.ctx.currentTime);
    if (this.insideLevel) smooth(this.insideLevel.gain, 0, this.ctx.currentTime);
  }
  dispose() {
    this.node.disconnect();
    if (this.node.port) this.node.port.close();
    else this.node.onaudioprocess = null;
    this.mount.disconnect(); this.mount.gain.disconnect();
    this.filter.disconnect(); this.amp.disconnect();
    this.inside?.disconnect(); this.insideLevel?.disconnect();
  }
}
