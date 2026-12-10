// The living city reads ENV (env-life): street / shop / window / vehicle lights, crowd presence and weather
// behaviour, traffic density and speeds, and tyre grip for the player's car.
// It only READS ENV. Until env-core drives ENV (ENV.driven), the legacy T / Y state (night, golden hour,
// weather.rain / fog) stands in, so the old keys keep working. ?envtest makes ENV authoritative for headless tests.
import * as THREE from 'three';
import { ENV } from './env.js';
import { WINDOW_GLSL } from '../realmap/batch.js';

// ---------------------------------------------------------------- lights
// One shared uniform: the lamp level the world was last set to (world.setNight). Each lamp / bulb / window
// has its own switch-on threshold from its position (a slow wave along the road plus a per-lamp random
// part), so the city switches on lamp by lamp over the dusk ramp instead of all at once.
export const LIGHT = { lamp: { value: 0 }, open: { value: 1 } };
const GATE = /* glsl */`
  uniform float uLampLevel; uniform float uThelaOpen; varying vec3 vWavePos; varying float vWaveCell;
  float waveGate() {
    vec2 c = floor(vWavePos.xz / vWaveCell);
    float h = fract(sin(dot(c, vec2(12.9898, 78.233))) * 43758.5453);
    float th = 0.04 + 0.30 * fract(vWavePos.x * 0.00031 + vWavePos.z * 0.00047) + 0.30 * h;
    return smoothstep(th, th + 0.1, uLampLevel);
  }`;
const patched = new WeakSet();
export function waveMaterial(mat, { thela = false, windows = false } = {}) {
  if (!mat || patched.has(mat)) return mat;
  patched.add(mat);
  const prev = mat.onBeforeCompile, prevKey = mat.customProgramCacheKey?.bind(mat);
  const basic = mat.isMeshBasicMaterial;
  mat.onBeforeCompile = (sh, r) => {
    prev?.call(mat, sh, r);
    sh.uniforms.uLampLevel = LIGHT.lamp; sh.uniforms.uThelaOpen = LIGHT.open;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWavePos; varying float vWaveCell;')
      .replace('#include <project_vertex>', `#include <project_vertex>
        #ifdef USE_INSTANCING
          vWavePos = (modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz; vWaveCell = 10.0;
        #else
          vWavePos = (modelMatrix * vec4(transformed, 1.0)).xyz; vWaveCell = 5.0;
        #endif`);
    const open = thela ? ' * uThelaOpen' : '';
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + GATE + (windows ? WINDOW_GLSL : ''));
    if (basic) sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', `outgoingLight *= waveGate()${open};\n#include <opaque_fragment>`);
    else sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      ${windows ? `
        float windowLight = max(totalEmissiveRadiance.r, max(totalEmissiveRadiance.g, totalEmissiveRadiance.b));
        if (uLampLevel > .01 && windowLight > .001) {
          vec2 along = vec2(vWavePos.x * vWN.z - vWavePos.z * vWN.x, vWavePos.y);
          vec2 withinBay = fract(vEmissiveMapUv * 8.);
          vec2 cell = floor(along / vec2(3.6, 3.2) - withinBay + .5);
          vec3 room = roomEmission(cell + floor(vWavePos.xz / 52.) * vec2(5.0, 3.0));
          totalEmissiveRadiance = windowLight * room;
        }` : ''}
      totalEmissiveRadiance *= waveGate()${open};`);
  };
  mat.customProgramCacheKey = () => (prevKey ? prevKey() : '') + (windows ? '|waveW' : thela ? '|waveT' : '|wave');
  mat.needsUpdate = true;
  return mat;
}

// ---------------------------------------------------------------- helpers
const sm = THREE.MathUtils.smoothstep, clamp01 = (v) => Math.max(0, Math.min(1, v));
const bump = (h, a, b, c, d) => (h < a || h > d ? 0 : h < b ? sm(h, a, b) : h <= c ? 1 : 1 - sm(h, c, d));   // 0 -> 1 -> 0 over hours
const wrapH = (h) => ((h % 24) + 24) % 24;
// thelas: open in the evening, close late (16:00 -> 23:30, most shut by 23:30)
export const thelaOpen = (h) => bump(wrapH(h - 12), 3.5, 4.4, 10.8, 11.7);
// traffic by hour: morning and evening rush, steady day, near-empty small hours
export function trafficAt(h) {
  h = wrapH(h);
  const base = 0.12 + 0.55 * bump(h, 5.5, 8, 21.5, 23.5);
  return clamp01(base + 0.38 * bump(h, 8, 9, 10.3, 11.5) + 0.42 * bump(h, 16.8, 17.8, 19.8, 21));
}
export const rushAt = (h) => Math.max(bump(wrapH(h), 8, 9, 10.3, 11.5), bump(wrapH(h), 16.8, 17.8, 19.8, 21));
// weekends and fixed-date public holidays (IST calendar day): Marine Drive is busier, office rush is lighter
const HOLIDAYS = new Set(['1-1', '1-26', '8-15', '10-2', '12-25']);
export function weekendAt(date) {
  const d = new Date((date?.getTime?.() ?? Date.now()) + 5.5 * 3600e3);   // IST wall clock in UTC fields
  const dow = d.getUTCDay();
  return dow === 0 || dow === 6 || HOLIDAYS.has(`${d.getUTCMonth() + 1}-${d.getUTCDate()}`) ? 1 : 0;
}

// ---------------------------------------------------------------- the city reading ENV
export function createCityLife({ world, traffic, crowd, weather, envtest = false }) {
  // L: everything the living city reads, smoothed. Filled from ENV (or the legacy state).
  const L = { lights: 0, head: 0, fogLamp: 0, crowd: 1, traffic: 1, rush: 0, traction: 1, wet: 0, puddles: 0,
    rain: 0, fog: 0, heat: 0, hour: 16.3, open: 1, night: 0, visibility: 10000, week: 0, cold: 0, init: false };
  // the lamp wave follows whatever level the world is set to
  const set0 = world.setNight;
  world.setNight = (n) => { LIGHT.lamp.value = n; set0(n); };
  let lastLamp = -1;

  function read(legacy) {
    const live = ENV.driven || envtest;
    const t = {};
    if (live) {
      const ist = ENV.time.ist;
      t.hour = ist.h + ist.m / 60 + (ist.s || 0) / 3600;
      t.lights = ENV.lightsOn; t.crowd = ENV.crowdLevel; t.traffic = ENV.trafficLevel; t.traction = ENV.traction;
      t.wet = ENV.wetness; t.puddles = ENV.puddles; t.rain = ENV.rain; t.fog = ENV.fog; t.visibility = ENV.visibility;
      t.night = 1 - (ENV.sun.daylight ?? 1);
      // heat: a hot, sunny, dry afternoon
      t.heat = clamp01((ENV.temp - 34) / 6) * (ENV.sun.daylight ?? 1) * (1 - ENV.cloud * 0.7) * (1 - ENV.rain);
      t.cold = clamp01((17 - ENV.temp) / 7);
      // weekday vs weekend / holiday: ENV.crowdLevel is the weekend curve; on weekdays the day and evening are
      // thinner (people are at work / school), the dawn walkers come out every day
      t.week = weekendAt(ENV.time.date);
      const h = t.hour, dawn = bump(h, 4.5, 5.5, 8.5, 9.5);
      t.crowd = ENV.crowdLevel * (t.week ? 1 : 1 - 0.24 * (1 - dawn));
      t.traffic = ENV.trafficLevel * (t.week ? 1 - 0.3 * rushAt(h) : 1);
    } else {
      const { night = 0, gold = 0, lampN = 0 } = legacy;
      t.hour = night > 0.5 ? 21.6 : gold > 0.5 ? 17.75 : 16.3;
      t.lights = lampN; t.rain = weather.rain; t.fog = weather.fog; t.wet = weather.wetness; t.puddles = weather.wetness * 0.6;
      t.traction = 1 - 0.3 * weather.wetness - 0.1 * t.puddles; t.night = night; t.visibility = 10000 - 9500 * weather.fog;
      t.crowd = (1 - 0.55 * night * 0.5) * (1 - 0.7 * weather.rain) * (1 - 0.35 * weather.fog);
      // legacy: the old curve (sunset busiest, late night thin)
      const nt = Math.max(night, gold * 0.24);
      t.traffic = nt <= 0.24 ? 0.84 + 0.16 * nt / 0.24 : 1 - 0.55 * Math.min(1, (nt - 0.24) / 0.7);
      t.heat = 0; t.cold = 0; t.week = 0;
    }
    return t;
  }

  function update(dt, legacy, cars = []) {
    const t = read(legacy);
    // ENV values are already smoothed; the legacy ones are damped here so nothing pops
    const k = L.init ? 1 - Math.exp(-dt * 1.5) : 1;
    for (const key of ['lights', 'crowd', 'traffic', 'traction', 'wet', 'puddles', 'rain', 'fog', 'heat', 'night', 'visibility', 'week', 'cold']) L[key] += (t[key] - L[key]) * k;
    L.hour = t.hour; L.init = true;
    L.open = thelaOpen(L.hour);
    L.rush = rushAt(L.hour) * sm(L.traffic, 0.5, 0.9) * (1 - 0.6 * L.week);
    // headlights: dusk / night, rain, fog; fog lamps only in dense fog
    L.head = Math.max(L.lights, sm(L.rain, 0.12, 0.5) * 0.85, sm(L.fog, 0.15, 0.45) * 0.9);
    L.fogLamp = sm(L.fog, 0.5, 0.8);
    LIGHT.open.value = L.open;
    // when ENV drives, the lamps follow ENV.lightsOn (main's applyNight only runs on legacy changes)
    if ((ENV.driven || envtest) && Math.abs(L.lights - lastLamp) > 0.0015) { lastLamp = L.lights; world.setNight(L.lights); }

    // traffic: density by hour x weather (ENV.trafficLevel), rush-hour platoons, rain / fog speeds and headways
    if (traffic) {
      const E = traffic.env ||= {};
      E.dens = ENV.driven || envtest ? 0.18 + 0.82 * L.traffic : L.traffic;   // legacy: the old sunset / night curve as it was
      E.platoon = L.rush;
      E.speed = (1 - 0.18 * sm(L.rain, 0.1, 0.8)) * (1 - 0.5 * sm(L.fog, 0.15, 0.9)) * (1 - 0.08 * (1 - L.traction));
      E.head = 1 + 0.6 * sm(L.rain, 0.1, 0.8) + 0.9 * sm(L.fog, 0.2, 0.9);
      E.decel = 3.75 * (0.6 + 0.4 * L.traction);
      E.hazard = sm(L.fog, 0.45, 0.8);
      E.nightBikes = sm(L.night, 0.6, 0.9) * (1 - L.rain) * (1 - L.fog);
      // the mix by hour: late at night mostly bikes plus the trucks allowed in after 22:00, few cars / buses
      const hh = wrapH(L.hour - 12);   // 0 = noon
      E.nightMix = ENV.driven || envtest ? (hh < 10 || hh > 17.5 ? 0 : hh < 11 ? sm(hh, 10, 11) : hh <= 16.5 ? 1 : 1 - sm(hh, 16.5, 17.5)) : 0;   // 22:00 -> 05:30
      // monsoon: bikers pull over under flyover / bridge decks and wait it out
      E.rainPark = sm(L.rain, 0.25, 0.6);
      E.overhead ||= (x, z, y = -1e9) => { const d = world.overheadAt?.(x, z); return d != null && d > y + 3; };
      E.fogLamp = L.fogLamp;
      traffic.lights = L.head;
    }
    if (crowd) crowd.env = L;
    for (const c of cars) { c.envGrip = L.traction; c.envPuddles = L.puddles; c.envWet = L.wet; }
  }
  return { L, update, LIGHT };
}
