import { isUnifiedCity } from './locations/geography.js';
import * as THREE from 'three';
import * as C from './core/config.js';
import { buildDiara } from './world/compact/diara.js';
import { FADE_MATS, ROAD_LAMPS, ROAD_LAMP_LEVEL, Streamer } from './realmap/batch.js';
import { buildWorld } from './world/compact/world.js';
import { makeSky, loadSkyLighting, skyReflection, installAtmosphericDepth, bakeDayEnvironment, SUN_DAY, FOG_SUN_DIR } from './env/sky.js';
import { ENV } from './env/env.js';
import { createEnvCore, PATNA_LIGHTING, aerialDensity } from './env/core.js';
import { createEnvPanel } from './env/panel.js';
import { streetContacts } from './render/scene-detail.js';
import { createWeather } from './env/weather.js';
import { screenEffects } from './render/screen-effects.js';
import { settings, saveSettings, autoQuality, canSave, hasCoarsePointer, isIOS } from './core/settings.js';
import { createMenu } from './ui/menu.js';
import { createTouch } from './ui/touch.js';
import { viewportPoint, viewportSize } from './core/game-viewport.js';
import { Traffic } from './vehicles/traffic.js';
import { Crowd } from './people/crowd.js';
import { LifeFX } from './world/drive-life.js';
import { PlayerVehicle, Walker } from './gameplay/player.js';
import { CarReflections } from './render/car-reflections.js';
import { circleOBB, sameLevel, vehicleBox, separatePedestrian } from './core/collision.js';
import { TYPES } from './vehicles/vehicles.js';
import { CHUNK_SIZE } from './stream/api.js';   // sim14: vehicles left behind are filed per chunk
import { Avatar, PUNCH_CONTACT, PUNCH_LENGTH } from './people/people.js';
import { HUD } from './ui/hud.js';
import { Police } from './gameplay/police.js';
import { SCORPIO_S11, Z_BLACK, addPlates } from './vehicles/scorpio-s11.js';
import { randomPlate } from './vehicles/plates.js';
const MY_CAR = 'Fortuner', MY_PLATE = randomPlate();   // the player's own black Fortuner, a fresh fictional number each visit
import { supportsInteraction, VehicleInteractions, AI_TAKE_SPEED } from './gameplay/interactions.js';
import { createInspector } from './gameplay/inspection.js';
import { Sound } from './audio/index.js';
import { createFullMap } from './ui/fullmap.js';
import { createSourceOverlay } from './ui/source-overlay.js';
import { loadAll, loadHi, A, VARIANTS, seatedPerson, bikeRider, wearHelmet, streamPedestrians } from './core/assets.js';
import { FORTUNER_CABIN } from './vehicles/car-interior.js';
import { createCityLife } from './env/city-life.js';
import { remember, blendIn, blendOut } from './core/interp.js';
import { chooseLocation, loadLocation, COMPACT } from './locations/index.js';
import { buildPlayerHome } from './gameplay/player-home.js';
import { createLocationPicker, createTitleScreen } from './ui/location-picker.js';
import { createLoadingBar, startupFailed } from './ui/loading.js';
import { sunTransmittance } from './env/sunlight.js';
import { ChunkManager } from './stream/chunks.js';
import { StateStore } from './stream/state.js';
import { ColdStore } from './stream/cold.js';

const Q = new URLSearchParams(location.search);
// The location for this visit (src/locations/): ?loc=<id>, else the title-screen choice saved last time,
// else Marine Drive (the compact 3 km world on iPhone/iPad). ?map=compact still opens the compact world.
const unified = isUnifiedCity(Q);
const selected = chooseLocation(Q, settings.location, !unified && isIOS);
// The connected city starts in one place: Marine Drive, unless the URL names another (?loc=, for testing).
let spawnId = unified ? chooseLocation(Q, null).id : selected.id;
const LOC = unified ? chooseLocation(new URLSearchParams('loc=marine-drive')) : selected;
const REAL = LOC !== COMPACT;
const rememberSpawn = id => { settings.location = id; saveSettings(); };
// Both starting points share one city, so the whole world loads while the title menu is up; only the spawn
// waits for the choice. A player who reads the menu for a while finds the city ready when they pick.
let spawnChoice = Promise.resolve(spawnId);
if (unified && !Q.has('capture') && !Q.has('autostart')) {
  const loading = document.getElementById('loading');
  loading.dataset.choosing = "true";
  spawnChoice = new Promise(resolve => {
    createTitleScreen({onPlay: () => resolve(spawnId)});
  }).then(id => {
    delete loading.dataset.choosing;
    document.getElementById('loadPlace').textContent = id === 'patna-junction' ? 'Patna Junction' : 'JP Ganga Path · Patna';
    bootMark('chosen');
    return id;
  });
} else createLocationPicker({current:selected,query:Q,remember:rememberSpawn});
installAtmosphericDepth();
const canvas = document.getElementById('c');
// the preset: named in the URL for this visit, else the saved choice, else one that suits the device
const profile = Q.get('q') ?? (settings.quality === 'auto' ? autoQuality() : settings.quality);
const qualityName = ['low', 'balanced', 'ultra'].includes(profile) ? profile : 'high';
let lookGain = settings.sensitivity, bloomGain = settings.bloom;
const quality = { high: profile !== 'balanced' && profile !== 'low', low: profile === 'low', ultra: profile === 'ultra' };
const requestedTraffic = Number(Q.get('traffic') ?? (REAL ? (quality.low ? LOC.traffic?.perLaneLow ?? 44 : LOC.traffic?.perLane ?? 76) : quality.low ? 38 : 62));
const perLane = Number.isFinite(requestedTraffic) ? Math.max(0, Math.min(144, Math.round(requestedTraffic))) : 58;
const loadProgress = createLoadingBar();
const FILES = 0.55;   // share of the bar given to downloads
// boot timeline (ms since navigation) for the load budgets in tools/: window.__boot
const boot = window.__boot = {};
const bootMark = (name) => { boot[name] = Math.round(performance.now()); };
THREE.DefaultLoadingManager.onProgress = (url, loaded, total) => loadProgress(FILES * loaded / Math.max(total, 90), 'Loading ' + LOC.name);
// with post-processing the scene is multisampled in its own target, so the canvas itself is not
const usePost = Q.get('fx') !== '0' && (!quality.low || Q.get('fx') === '1');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: !usePost, powerPreference: 'high-performance', preserveDrawingBuffer: Q.has('capture') });
} catch (error) {
  startupFailed(error, 'webgl');
}
// The GPU can drop the context (driver reset, sleep, too many tabs). The game pauses and says so; if the
// browser restores the context three.js rebuilds its GPU state and play continues.
let contextLost = false;
canvas.addEventListener('webglcontextlost', (event) => { event.preventDefault(); contextLost = true; window.__gpNotice?.('lost'); });
canvas.addEventListener('webglcontextrestored', () => { contextLost = false; window.__gpNotice?.(null); renderer.shadowMap.needsUpdate = true; });
// A pixel budget keeps the same preset usable across laptop and external displays.
let { width: viewWidth, height: viewHeight } = viewportSize();
function pixelLimit() {
  const pixels = quality.ultra ? 11000000 : quality.low ? 1800000 : quality.high ? 4500000 : 2900000;
  return Math.min(devicePixelRatio, quality.ultra || quality.high ? 2 : quality.low ? 1 : 1.5,
    Math.sqrt(pixels / (viewWidth * viewHeight)));
}
// Ultra keeps the canvas (HUD, grade, FXAA, grain) at the full display resolution but draws the world into
// a target of about ULTRA_PIXELS and sharpens it on the way up; the governor below moves that between
// ULTRA_FLOOR and the full canvas, so a Retina laptop holds its refresh rate instead of shading 6 MP of
// multisampled HDR every frame.
const ULTRA_PIXELS = 3.2e6, ULTRA_FLOOR = 2.0e6;
const scenePixelRatio = (pixels) => Math.min(pixelLimit(), Math.sqrt(pixels / (viewWidth * viewHeight)));
// renderScale is the pixel ratio the world is drawn at. With post-processing the canvas stays at the
// limit and only the scene target shrinks; without it the canvas itself is resized.
let renderScale = quality.ultra && usePost ? scenePixelRatio(ULTRA_PIXELS) : pixelLimit();
function applyRenderScale(resized) {
  const cap = pixelLimit();
  if (!post) renderer.setPixelRatio(renderScale);
  else { if (resized) renderer.setPixelRatio(cap); post.setScale(renderScale / cap); }
}
renderer.setPixelRatio(usePost ? pixelLimit() : renderScale);
renderer.setSize(viewWidth, viewHeight, false);
// rx-light: AgX keeps highlights neutral (no ACES orange/saturation push); exposure is set per time of day
renderer.toneMapping = THREE.AgXToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.autoUpdate = false;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(56, viewWidth / viewHeight, 0.38, 6200);

// ---------- sky, env, lights ----------
const mapSource = REAL ? loadLocation(LOC).then(async location => ({ location, data: await location.loadData() })) : null;
const [{ sky, uniforms: skyU }, lighting, realmap] = await Promise.all([
  makeSky(), loadSkyLighting(), mapSource, loadAll(renderer, quality, Q.get('car'), REAL),
]).catch(startupFailed);
bootMark('downloaded');
scene.add(sky);
// rx-light: the day IBL is baked from the visible sky and a sunlit dusty ground
lighting.day = bakeDayEnvironment(renderer, sky, skyU, new THREE.Color(0.34, 0.30, 0.25));
const reflectionsFor = skyReflection(renderer, lighting);

const hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1); scene.add(hemi);
let shadowAt = 0;
const sun = new THREE.DirectionalLight(0xffffff, 1);
sun.castShadow = true;
// rx-light: one camera-following sun shadow, pushed ahead of the view (most of the box is in
// front of the camera) and snapped to its own texel grid so edges don't crawl. ~5-7 cm texels.
const shadowSize = quality.ultra || quality.high ? 2048 : quality.low ? 1024 : 1536;
let shadowHalf = quality.ultra ? 68 : quality.high ? 62 : quality.low ? 40 : 50;
let shadowTexel = 2 * shadowHalf / shadowSize;
sun.shadow.mapSize.set(shadowSize, shadowSize);
Object.assign(sun.shadow.camera, { left: -shadowHalf, right: shadowHalf, top: shadowHalf, bottom: -shadowHalf, near: 1, far: 520 });
sun.shadow.bias = -0.0002; sun.shadow.normalBias = 0.025;
scene.add(sun, sun.target);
scene.fog = new THREE.FogExp2(0x0b1018, 0.002);

loadProgress(FILES, 'Building the road');
const world = REAL ? await realmap.location.build(scene, { quality, data: realmap.data, sky: skyU, query: Q, progress: (label, phase) => loadProgress(FILES + (1 - FILES) * .92 * phase / 6, label) }).catch(startupFailed) : buildWorld(scene, quality, skyU);
bootMark('built');
if (REAL) world.location = realmap.location;
// streaming: GPU residency + predictive preload of the streamed tiles, chunk events and persistent entity
// state (src/stream/). It switches itself on only when the streamed tiles outgrow the memory budget (decided
// once they are adopted, below): today's Patna world (~225 MB) fits, and measured, uploading everything at
// the loading screen (the old behaviour) gives fewer hitches on teleports than streaming does.
// ?stream=1 forces it on, ?stream=0 off; ?streamMB=<n> sets the budget (to try it on this world); ?cold=0 keeps released tiles' arrays uncompressed.
let streaming = false;
const chunks = world.chunks = new ChunkManager({ renderer, scene, budgetMB: +Q.get('streamMB') || (quality.low ? 400 : quality.ultra ? 1400 : 900) });
world.state = new StateStore();
// a location may ask for a wider sun shadow (Patna Junction: the 237 m station frontage over the forecourt)
if (world.shadowHalf > shadowHalf) { shadowHalf = world.shadowHalf; shadowTexel = 2 * shadowHalf / shadowSize; Object.assign(sun.shadow.camera, { left: -shadowHalf, right: shadowHalf, top: shadowHalf, bottom: -shadowHalf }); sun.shadow.camera.updateProjectionMatrix(); }
const weather = createWeather(scene,quality);
// rx-light: the grade runs on every preset except low; GTAO runs at half the scene resolution on high and
// ultra (ultra with 12 samples instead of 8), off on balanced/low. Full-resolution GTAO cost about as much
// as the whole scene and the depth-aware upsample hides the difference. ?ao=0|1|full overrides.
const aoMode = Q.get('ao') === '0' ? false : Q.get('ao') === '1' ? 'half' : Q.get('ao') === 'full' ? 'full' : quality.high ? 'half' : false;
const post = usePost ? screenEffects(renderer,!REAL,quality.ultra || Q.get('fx') === '1',{ ao: aoMode, samples: Number(Q.get('samples')) || 2 }) : null;
if (post && renderScale < pixelLimit()) post.setScale(renderScale / pixelLimit());
if (!REAL) buildDiara(scene, world);
// real lights borrowed from the nearest street lamps (fixed count, so no shader recompiles)
const LAMP_N = quality.ultra ? 5 : quality.low ? 1 : quality.high ? 3 : 2, lampLights = [];
// rx-light: ~3000 K street LED, warm but not sodium-orange
for (let i = 0; i < LAMP_N; i++) { const l = new THREE.PointLight(0xffc183, 0, 34, 1.4); scene.add(l); lampLights.push(l); }
// Each light keeps its lamp for as long as that lamp is among the nearest, and fades out before it is
// handed to another lamp, so pools of light never jump from one pole to the next.
const lampSlots = lampLights.map(() => ({ lamp: null, gain: 0 })), nearLamps = [], nearLampD = [];
function updateLampLights(fx, fz, dt) {
  ROAD_LAMP_LEVEL.value = lampN;
  nearLamps.length = nearLampD.length = 0;
  if (lampN >= 0.05) for (const p of world.lampPos) {
    const dz = p[2] - fz; if (dz > 120 || dz < -120) continue;
    const dx = p[0] - fx; if (dx > 120 || dx < -120) continue;
    const d = dx * dx + dz * dz;
    let i = nearLampD.length;
    if (i === LAMP_N) { if (d >= nearLampD[i - 1]) continue; i--; }
    while (i > 0 && nearLampD[i - 1] > d) { nearLampD[i] = nearLampD[i - 1]; nearLamps[i] = nearLamps[i - 1]; i--; }
    nearLampD[i] = d; nearLamps[i] = p;
  }
  for (const slot of lampSlots) {
    const wanted = slot.lamp !== null && nearLamps.includes(slot.lamp);
    slot.gain = Math.max(0, Math.min(1, slot.gain + (wanted ? dt : -dt) * 3.2));
    if (!wanted && slot.gain === 0) slot.lamp = null;
  }
  for (const lamp of nearLamps) {
    if (lampSlots.some(slot => slot.lamp === lamp)) continue;
    const free = lampSlots.find(slot => slot.lamp === null);
    if (free) {
      free.lamp = lamp;
      free.surface = lamp[4] ?? world.heightAt(lamp[0], lamp[2], lamp[1] - 8);
    }
  }
  for (let i = 0; i < LAMP_N; i++) {
    const l = lampLights[i], slot = lampSlots[i], p = slot.lamp;
    const pool = ROAD_LAMPS.value[i];
    if (!p) { l.intensity = 0; pool.w = 0; continue; }
    l.position.set(p[0], p[1], p[2]);
    l.intensity = slot.gain * lampN * 55 * p[3] * Math.min(1, Math.max(0, 1.4 - Math.hypot(p[0] - fx, p[2] - fz) / 80));
    pool.set(p[0], slot.surface, p[2], l.intensity * .009);
  }
}
const traffic = new Traffic(scene, perLane, quality, world.parked, REAL);
// a car knocked off its line slides until it meets a kerb, a parapet or a building
traffic.wreckHits = (x, z, v) => !!world.bounds?.(x, z, v.dims.W / 2, false, undefined, v.y);
// the location hands traffic its lanes and builds its crowd (src/locations/<id>/index.js attach); a
// location without attach() gets the shared ones: its lane paths and src/realmap/life.js
async function attachLocation() {
  const location = realmap.location;
  const own = location.attach ? await location.attach({ scene, world, traffic, quality }) : null;
  if (own?.crowd) return own;
  if (!location.attach) (await import('./realmap/traffic-bridge.js')).adoptTraffic(traffic, world);
  // the shared roadside crowd walks a dual carriageway's verges; a place without one brings its own crowd
  if (!(world.cws?.length >= 2)) throw new Error(`location ${location.id}: attach() must return { crowd, life } when the world has no carriageways`);
  return (await import('./realmap/life.js')).realLife(scene, world, quality);
}
const realLife = REAL ? await attachLocation().catch(startupFailed) : null;
chunks.adopt(Streamer.instances);
if (world.streetTiles) world.streetTiles.prewarm = mesh => chunks.prewarmMesh(mesh);
streaming = !!world.streetTiles || Q.get('stream') === '1' || (Q.get('stream') !== '0' && chunks.total > chunks.budget);
if (streaming && Q.get('cold') !== '0') chunks.cold = new ColdStore();
bootMark('attached');
const crowd = REAL ? realLife.crowd : new Crowd(scene, world.stallSpots, world, quality);
const life = REAL ? realLife.life : new LifeFX(scene, world, quality);
const updateContacts = REAL ? null : streetContacts(scene,world,quality);
traffic.cam = camera;
traffic.chunks = world.chunks ?? null;   // sim14: streaming LOD tiers for the traffic simulation rate (when the world streams)
// Programs are keyed by where they draw: with post-processing the world goes into a linear HDR target, so
// compiling against the canvas (sRGB + tone mapping) would build variants that are never used and leave
// the real ones to compile on first sight. Compile against a target of the same kind instead.
const sceneTarget = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType });
function compileForScene(object, into = scene) {
  const previous = renderer.getRenderTarget();
  renderer.setRenderTarget(post ? sceneTarget : null);
  try { return renderer.compileAsync(object, camera, into); } finally { renderer.setRenderTarget(previous); }
}
// Upload streamed textures smoothly across presentation frames while the instanced car stays visible.
traffic.warmModel = async (model) => {
  const maps = new Set();
  model.traverse(object => {
    if (!object.isMesh) return;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of materials) {
      for (const texture of Object.values(material)) if (texture?.isTexture) maps.add(texture);
    }
  });
  await compileForScene(model, scene);
  await new Promise(resolve => requestAnimationFrame(resolve));
  let smallCount = 0;
  for (const texture of maps) {
    renderer.initTexture(texture);
    const w = texture.image?.width || 0;
    if (w >= 256 || ++smallCount >= 2) {
      smallCount = 0;
      await new Promise(resolve => requestAnimationFrame(resolve));
    }
  }
};
const hud = new HUD();
hud.place = unified ? 'Patna, Bihar' : REAL ? LOC.hudLine || `${LOC.subtitle} · Patna` : 'J.P. Ganga Path · Patna';
const police = REAL ? null : new Police(scene,traffic);
if (REAL) hud.minimap = (px, pz, heading, tr, pk) => world.drawMinimap(hud.mg, hud.mapSize, px, pz, heading, tr, pk);
const sound = new Sound(camera, world, quality);

// env-life: lights, crowd presence / weather behaviour, traffic and grip follow ENV
const city = createCityLife({ world, traffic, crowd, weather, envtest: Q.has('envtest') });

// ---------- day / night: driven by the live environment (src/env/) ----------
// env-core: real IST clock + astronomy + Open-Meteo weather fill ENV; this section turns ENV into
// the rx-light rig (sun/moon light, sky dome, IBL crossfade, haze fog, exposure). T and Y are
// shortcuts into Custom mode; G opens the Environment panel.
const envCore = createEnvCore({ query: Q });
const envPanel = createEnvPanel(envCore, hud);
window.__env = { ENV, core: envCore, panel: envPanel };
weather.onCycle = (preset) => { envCore.preset(preset); envPanel?.syncSliders(); };
let night = 0, gold = 0;
const cN = { hs: new THREE.Color(0x283854), hg: new THREE.Color(0x10131c), fog: new THREE.Color(0x070b14) };
// rx-light: day = crisp Indian afternoon sky with warm dusty horizon; fog matches horizon haze
const cD = { hs: new THREE.Color(PATNA_LIGHTING.skyFill), hg: new THREE.Color(PATNA_LIGHTING.groundBounce), fog: new THREE.Color().setRGB(.60, .63, .67) };
const cG = { hs: new THREE.Color(0xc8b29a), hg: new THREE.Color(0x745f4d), fog: new THREE.Color(0xdc9d6e), sun: new THREE.Color(0xff9a4e) };
const tmpC = new THREE.Color(), sunDir = new THREE.Vector3().copy(SUN_DAY);
const stormColor = new THREE.Color(0x747e84), winterColor = new THREE.Color(0xa6acae), stormFog = new THREE.Color(), tmpGlow = new THREE.Color();
// sodium and LED street light scattered back off a low cloud base or rain over Patna (linear)
const cityGlow = new THREE.Color().setRGB(.115, .062, .028);
const moonColor = new THREE.Color(0x9fb4d8), rainTint = new THREE.Color(), rainDay = new THREE.Color(.55, .64, .72), rainNight = new THREE.Color(.13, .155, .2);
const flashDir = new THREE.Vector3(), lightDir = new THREE.Vector3(.3, 1, .2).normalize();
let lampN = 0, lightingNight = -1, lightingGold = -1, lastFlash = 0;
let nightShadows = true;
// rx-light: daylight balance (sun : sky ~ 4 : 1 on the ground, as on a dusty clear afternoon)
function lightOption(name, fallback) {
  const raw = Q.get(name), value = Number(raw);
  return raw !== null && raw.trim() && Number.isFinite(value) && value >= 0 ? value : fallback;
}
const debugCam = Q.has('debug');
const DAY = { sun: lightOption('sun', 7.6), env: lightOption('env', .50), exposure: lightOption('exp', PATNA_LIGHTING.dayExposure),
  fog: lightOption('fogd', .00058), haze: lightOption('haze', .68) };
const DEG = Math.PI / 180, smooth01 = THREE.MathUtils.smoothstep;
const BAKED_SUN_AZ = Math.atan2(SUN_DAY.z, SUN_DAY.x);
const trans = [0, 0, 0], trans40 = sunTransmittance(40.9 * DEG, .3, [0, 0, 0]);
const smoothstep = (a, b, x) => smooth01(x, a, b);
function applyNight() {
  const sunAlt = ENV.sun.altitude, moonAlt = ENV.moon.altitude;
  // night: full below -9 deg (a little past civil dusk); gold: the low-sun grade below ~16 deg
  const n = 1 - smoothstep(-9 * DEG, -.5 * DEG, sunAlt);
  const g = (1 - smoothstep(2 * DEG, 16 * DEG, sunAlt)) * (1 - n);
  night = n; gold = g;
  const storm = Math.min(1, Math.max(ENV.rain * .95, ENV.storm, smoothstep(.6, 1, ENV.cloud) * .55));
  const winter = ENV.fog, flash = ENV.lightning;
  const cloudDim = smoothstep(.25, 1, ENV.cloud);                 // overcast: dimmer, softer sun
  lampN = ENV.lightsOn;
  world.setNight(lampN); traffic.night = Math.max(n, g * 0.24, ENV.storm * .5, ENV.fog * .5);
  skyU.uDay.value = 1 - n; skyU.uGold.value = Math.min(1, g / Math.max(.001, 1 - n));
  skyU.uSun.value.fromArray(ENV.sun.dir);
  skyU.uStorm.value = storm; skyU.uFlash.value = flash;
  skyU.uSkyRot.value = (ENV.sun.azimuth - BAKED_SUN_AZ) / (2 * Math.PI);
  // local sidereal angle turns the stars
  const d = ENV.time.date.getTime() / 864e5 - 10957.5;
  skyU.uNightRot.value = (((280.16 + 360.9856235 * d + 85.14) / 360) % 1 + 1) % 1;
  skyU.uMoon.value.fromArray(ENV.moon.dir);
  skyU.uMoonLit.value = ENV.moon.illumination; skyU.uMoonCos.value = 2 * ENV.moon.illumination - 1;
  skyU.uCloud.value = ENV.cloud;
  // the monsoon deck closes in with cloud cover and rain; the city's lights glow on its base after dark
  skyU.uDeck.value = Math.max(smoothstep(.5, .92, ENV.cloud) * (.55 + .45 * smoothstep(.02, .4, ENV.rain)), ENV.storm);
  skyU.uRain.value = ENV.rain;
  skyU.uCityGlow.value.copy(cityGlow).multiplyScalar(ENV.lightsOn * (1 - skyU.uDay.value * .85) * (.35 + .65 * skyU.uDeck.value));
  {
    // the cloud layer rides the wind (windDir is where it blows from)
    const now = performance.now() / 1000, dt = Math.min(.25, now - (applyNight.at ?? now)), to = (ENV.windDir + 180) * DEG;
    applyNight.at = now;
    const speed = (.0016 + .0009 * Math.min(12, ENV.windSpeed || 0)) * dt;
    skyU.uCloudDrift.value.x -= Math.cos(to) * speed; skyU.uCloudDrift.value.y -= Math.sin(to) * speed;
  }
  const moonUp = smoothstep(-1 * DEG, 8 * DEG, moonAlt);
  // a city sky: Patna's lights wash out all but the brighter stars
  skyU.uStars.value = (1 - .45 * ENV.moon.illumination * moonUp) * (1 - .45 * ENV.haze) * (1 - .62 * ENV.lightsOn);
  if (flash > 0 && lastFlash === 0) { // each strike lights a different part of the cloud deck
    const a = Math.random() * Math.PI * 2; flashDir.set(Math.cos(a), .25 + Math.random() * .35, Math.sin(a)).normalize();
    skyU.uFlashDir.value.copy(flashDir);
  }
  lastFlash = flash;
  world.setLight?.(n, g, skyU.uSun.value);
  world.setWetness?.(ENV.wetness);
  hemi.color.copy(cD.hs).lerp(cG.hs, g).lerp(cN.hs, n); hemi.groundColor.copy(cD.hg).lerp(cG.hg, g).lerp(cN.hg, n);
  // The baked sky IBL is the daylight fill; the hemisphere light only lifts dusk and night
  // (more under a bright moon) and overcast days (the light is all sky, no sun).
  hemi.intensity = ((.08 + g * .14 + cloudDim * .2) * (1 - n) + n * (.60 + .2 * ENV.moon.illumination * moonUp)) * (1-storm*.29) + storm*(1-n)*.55 + flash*.95;
  // the shadow light is the sun by day, the moon by night; they hand over near -1.5 deg where both are 0
  const sunVis = smoothstep(-1 * DEG, 4 * DEG, sunAlt);
  const moonI = (1 - smoothstep(-6 * DEG, -2 * DEG, sunAlt)) * moonUp * Math.pow(ENV.moon.illumination, 1.4) * .34;
  sunTransmittance(sunAlt, ENV.haze, trans);
  const sunGain = Math.min(1.25, Math.pow(trans[1] / trans40[1], .6));
  const atten = (1 - cloudDim * .82) * (1 - storm * .9) * (1 - winter * .6);
  // golden hour: the haze model alone leaves a low winter sun nearly dark and the scene grey; keep a warm
  // raking light down to the horizon (fades with cloud, rain and fog like the rest of the sun)
  const goldLift = g * sunVis * atten;
  const sunI = DAY.sun * Math.max(sunGain, .58 * goldLift) * sunVis * atten;
  const moonL = moonI * (1 - cloudDim * .85) * (1 - storm * .9) * (1 - winter * .5);
  if (sunAlt > -1.5 * DEG) {
    sunDir.fromArray(ENV.sun.dir); if (sunDir.y < .02) sunDir.y = .02;
    const peak = Math.max(trans[0], trans[1], trans[2], 1e-4);
    sun.color.setRGB(trans[0] / peak, trans[1] / peak, trans[2] / peak).lerp(tmpC.set(0xfff4e0), .52 * smoothstep(18 * DEG, 48 * DEG, sunAlt));
    sun.color.lerp(cG.sun, .82 * goldLift);
  } else {
    if (moonAlt > 0) sunDir.fromArray(ENV.moon.dir); else sunDir.copy(lightDir);
    if (sunDir.y < .05) sunDir.y = .05;
    sun.color.copy(moonColor);
  }
  sunDir.normalize();
  if (sunAlt > -1.5 * DEG) skyU.uCloudSun.value.copy(sun.color).multiplyScalar(.35 + .65 * sunVis * (1 - cloudDim * .5));
  // visible sun disc: transmittance colour, fades out below the horizon and behind cloud/fog
  const discVis = smoothstep(-1.2 * DEG, .3 * DEG, sunAlt) * (1 - cloudDim * .9) * (1 - winter * .85) * (1 - n);
  const discPeak = Math.max(trans[0], 1e-4), discGain = .6 + .9 * Math.min(1, trans[1] / trans40[1]);
  skyU.uSunDisc.value.setRGB(trans[0] / discPeak, trans[1] / discPeak, trans[2] / discPeak).multiplyScalar(discVis * discGain);
  sun.intensity = sunI + moonL + flash * 1.8;
  // castShadow stays constant (toggling it recompiles every lit shader); the low preset drops the night shadow pass instead
  nightShadows = !quality.low || n < 0.65; sun.shadow.intensity = nightShadows ? 1 : 0;
  // the haze glows toward whichever light is up
  const hx = sunAlt > -6 * DEG ? ENV.sun.dir : ENV.moon.dir, hl = Math.hypot(hx[0], hx[2]) || 1;
  FOG_SUN_DIR.x = hx[0] / hl; FOG_SUN_DIR.y = 0; FOG_SUN_DIR.z = hx[2] / hl;
  // rain air: grey by day; after dark it is lit only by the city, so it stays dark with a warm cast
  stormFog.copy(stormColor).multiplyScalar(1 - n * .86).add(tmpGlow.copy(cityGlow).multiplyScalar(n * lampN * .55));
  scene.fog.color.copy(tmpC.copy(cD.fog).lerp(cG.fog,g).lerp(cN.fog,n))
    .lerp(stormFog,storm*.62).lerp(winterColor,winter*(1-n*.75));
  // fog density from the visibility (Koschmieder: ~2% contrast at the visibility distance)
  scene.fog.density = aerialDensity(ENV.visibility, ENV.haze, g, n, storm, winter, DAY.fog / .00048);
  skyU.uHaze.value.copy(scene.fog.color);
  skyU.uHazeAmount.value = THREE.MathUtils.lerp(DAY.haze*(.75+.5*ENV.haze)*(1-n*.6), .97, winter); skyU.uHazeFall.value = 7.5 + g*4.5*(1-winter) - winter*6.3;   // the golden-hour dust sits low: colour above it
  // IBL crossfade, quantised so the 384x512 blend only re-renders when the mix visibly changes
  const qn = Math.round(n * 128) / 128, qg = Math.round(g * 128) / 128;
  if (qn !== lightingNight || qg !== lightingGold) {
    scene.environment = reflectionsFor(qn,qg); lightingNight=qn; lightingGold=qg;
  }
  scene.environmentIntensity = THREE.MathUtils.lerp(THREE.MathUtils.lerp(DAY.env, .74, g), .62, n) * (1 + cloudDim * .35 * (1 - n)) * (1 - storm * .25);
  renderer.toneMappingExposure = THREE.MathUtils.lerp(THREE.MathUtils.lerp(DAY.exposure, PATNA_LIGHTING.duskExposure, g), PATNA_LIGHTING.nightExposure, n) * (1 + .18 * cloudDim * (1 - n));
  rainTint.copy(rainDay).lerp(rainNight, n).multiplyScalar(1 + lampN * .35 * n);
  // lights bleed further in the dark and through mist
  if (post) post.warmth = .85 * goldLift;
  if (post) post.bloom = (.26 + n * .42 + Math.min(.45, winter * .45 + ENV.haze * .10)) * bloomGain;
  if (post) post.threshold = THREE.MathUtils.lerp(1.14, .92, n);
}
envCore.updateEnv(1 / 60);
applyNight();
window.__env.apply = applyNight;

// ---------- player ----------
const parked = [];   // vehicles the player owns (driven one included)
let captureFocus = null;   // set only by the headless scenery camera

const startVar = A.veh[Q.get('car')] ? Q.get('car') : A.veh[MY_CAR] ? MY_CAR : SCORPIO_S11;
const carProbe = !quality.high || Q.get('probe') === '0' ? null : new CarReflections(renderer, quality.ultra ? 256 : 128);
let car = new PlayerVehicle(scene, Object.keys(VARIANTS).find((k) => VARIANTS[k].includes(startVar)) || 'suv', startVar, { detailed: !quality.low, paint: startVar === MY_CAR ? Z_BLACK : undefined });
if (startVar === MY_CAR) addPlates(car.body, MY_PLATE, { front: .6, frontIn: -.04, rear: 1.12, rearIn: .08 });
const defaultZ = Q.get('cam') === 'drone' ? -1374 : -892;
const requestedZ = Q.has('z') ? Number(Q.get('z')) : defaultZ;
car.x = C.LANE_X[1] + 3.1;   // parked on the paved shoulder, not blocking the kerb lane
car.z = Number.isFinite(requestedZ) ? requestedZ : defaultZ;
car.yaw = 0;
world.playerHome = buildPlayerHome(scene, world, LOC.id);
const shortcut = Q.get('start') === 'drive' || Q.has('at') || Q.has('s') || Q.has('z') || Q.get('cam') === 'drone';
const startHome = !shortcut && (LOC.id !== 'marine-drive' || Q.get('start') === 'home') ? world.playerHome : null;
let spawnPose = REAL ? world.spawn(Q) : null;
spawnId = await spawnChoice;   // the title menu choice (resolved at once with ?autostart or ?loc)
if (unified && spawnId === 'patna-junction') {
  await world.prepareStationSpawn().catch(startupFailed);
  const {cityTransform} = await import('./locations/patna-junction/geo.js');
  const {stationParkingPose,forecourtAt} = await import('./locations/patna-junction/forecourt.js');
  const parking = cityTransform.toCity(stationParkingPose.x,stationParkingPose.z);
  world.playerParking = {...parking,y:world.terrainAt(parking.x,parking.z),yaw:stationParkingPose.yaw};
  spawnPose = {...cityTransform.toCity(...forecourtAt(64,31)),yaw:stationParkingPose.yaw};
}
const startOnFoot = Boolean(startHome || world.playerParking);
Object.assign(car, startHome?.parking || world.playerParking || spawnPose);
car.setDriven(!startOnFoot);
car.render(0, traffic.lights ?? traffic.night);
parked.push(car);
const walker = new Walker(scene);
let mode = startOnFoot ? 'foot' : 'car';
if (startOnFoot) {
  Object.assign(walker, startHome?.foot || spawnPose);
  walker.y = world.walkAt(walker.x, walker.z, walker.y);
  walker.group.position.set(walker.x, walker.y, walker.z);
  walker.group.rotation.y = walker.yaw;
}
const sourceOverlay = createSourceOverlay(scene, world);
const fullmap = createFullMap({ real: REAL, world, scene, hud, getFocus: () => mode === 'car' ? car : walker, getPolice: () => police?.active ?? [],
  onPause: (p) => { sound.pause(p); clearInput(); touch.show(started && !p && !menu.open); } });
for (const v of traffic.vehicles) if (Math.hypot(v.x - car.x, v.z - car.z) < 30) traffic.hide(v);

// ---------- settings, pause menu, touch ----------
function applySettings(s) {
  motionAmount = reducedMotion ? 0 : THREE.MathUtils.clamp(Number(Q.get('shake') ?? s.shake) || 0, 0, 1);
  lookGain = s.sensitivity; bloomGain = s.bloom;
  if (post) { post.setAO(s.ao && aoMode ? aoMode : false); post.lens = s.grain ? 1 : 0; applyNight(); }
  sound.volume = s.volume;
  if (started && s.sound !== sound.on) sound.toggle(); else sound.wake();
}
const menu = createMenu({ settings, save: saveSettings, apply: applySettings, quality: qualityName,
  actions: {
    reset: () => resetCar(), restart: () => location.reload(),
    // the saved choice applies after the reload; without storage (private mode, blocked cookies) the URL carries it
    reload: () => { const next = new URL(location.href); if (canSave()) next.searchParams.delete('q'); else next.searchParams.set('q', settings.quality === 'auto' ? autoQuality() : settings.quality); location.href = next.href; },
  },
  onToggle: (open) => { sound.pause(open); clearInput(); touch.show(started && !open && !fullmap.open); if (!open && !touch.state.active) lockPointer(); } });
const touch = createTouch({
  enabled: hasCoarsePointer(),
  press: (code) => { if (code === 'Pause') menu.toggle(); else if (started) once.add(code); },
});
// leaving the game (Esc out of mouse look, another window) pauses it
document.addEventListener('pointerlockchange', () => {
  if (!document.pointerLockElement && started && !fullmap.open && !envPanel.open && !Q.has('capture')) menu.toggle(true);
});

// ---------- input ----------
const keys = new Set();
const once = new Set();
addEventListener('keydown', (e) => {
  if (menu.open) { if (e.code === 'Escape') { e.preventDefault(); menu.toggle(false); } return; }
  if (e.code === 'Escape' && started && !fullmap.open && !interactions.active && !envPanel.open && !Q.has('capture')) { menu.toggle(true); return; }
  if (e.code === 'Tab') { e.preventDefault(); document.getElementById('help').classList.toggle('hidden'); return; }
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
  if (e.code === 'F3') e.preventDefault();
  if (e.code === 'KeyN' && started && !e.repeat && !fullmap.open) {
    settings.sound = sound.toggle(); saveSettings(); hud.toast(settings.sound ? 'Sound on' : 'Sound off');
    return;
  }
  if (!e.repeat && !keys.has(e.code)) once.add(e.code);
  keys.add(e.code);
});
addEventListener('keyup', (e) => keys.delete(e.code));
const clearInput = () => { keys.clear(); once.clear(); dragging = false; touch.reset(); };
addEventListener('blur',clearInput);
document.addEventListener('visibilitychange',() => { if (document.hidden) clearInput(); });
const k = (...c) => c.some((x) => keys.has(x)) ? 1 : 0;

const camS = { mode: 0, yaw: startOnFoot ? walker.yaw : 0, uYaw: 0, uPitch: 0.0, idle: 9, zoom: 1, cine: null, pos: new THREE.Vector3(), init: false };
const reducedMotion = Q.get('motion') === '0' || matchMedia('(prefers-reduced-motion: reduce)').matches;
let motionAmount = reducedMotion ? 0 : THREE.MathUtils.clamp(Number(Q.get('shake') ?? settings.shake) || 0,0,1);
const MODES = ['Chase cam', 'Far chase', 'Hood cam', 'Drone (aerial)', 'Cinematic', 'First person'];
let dragging = false, dragId = -1, lx = 0, ly = 0;
const lockPointer = () => { try { canvas.requestPointerLock?.()?.catch?.(() => {}); } catch { /* the browser asks for a fresh click */ } };
canvas.addEventListener('pointerdown', (e) => {
  const p = viewportPoint(e);
  dragging = true; dragId = e.pointerId; lx = p.x; ly = p.y;
  if (e.pointerType === 'mouse' && started && !document.pointerLockElement && !Q.has('capture')) lockPointer();
});
addEventListener('pointerup', (e) => { if (e.pointerId === dragId) dragging = false; });
addEventListener('pointercancel', (e) => { if (e.pointerId === dragId) dragging = false; });
canvas.addEventListener('mousedown', (e) => { if (e.button === 0 && document.pointerLockElement === canvas) once.add('Mouse0'); });
addEventListener('pointermove', (e) => {
  let dx = 0, dy = 0;
  if (document.pointerLockElement === canvas) { dx = e.movementX; dy = e.movementY; }
  else if (dragging && e.pointerId === dragId) {
    const p = viewportPoint(e);
    dx = p.x - lx; dy = p.y - ly; lx = p.x; ly = p.y;
  }
  else return;
  camS.uYaw -= dx * 0.0042 * lookGain; camS.uPitch = Math.max(-0.35, Math.min(0.9, camS.uPitch + dy * 0.003 * lookGain)); camS.idle = 0;
});
addEventListener('wheel', (e) => { camS.zoom = Math.max(0.6, Math.min(2.2, camS.zoom * (e.deltaY > 0 ? 1.08 : 0.93))); }, { passive: true });

// ---------- camera ----------
const v3 = new THREE.Vector3(), look = new THREE.Vector3();
const shadowX = new THREE.Vector3(), shadowY = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
const shadowFocus = new THREE.Vector3(), shadowAhead = new THREE.Vector3();
const ad = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
const cameraHit = new THREE.Vector3(), cameraAnchor = new THREE.Vector3(), cameraPushBox = {};
const cameraBodies = [], cameraNear = [], cameraBoxes = [], cameraPush = {};
function easeCameraObstruction(subject, focus, desired, dt) {
  let usable = 1;
  const length = focus.distanceTo(desired);
  const steps = Math.min(18,Math.ceil(length / .65));
  const props = world.near((focus.z+desired.z)/2);
  cameraBodies.length = 0;
  for (const v of parked) if (v !== subject) cameraBodies.push(v);
  for (const v of traffic.near(focus.x,focus.z,length+2,cameraNear)) if (v !== subject) cameraBodies.push(v);
  for (let k=0; k<cameraBodies.length; k++) vehicleBox(cameraBodies[k], cameraBoxes[k] ||= {});
  scan: for (let i=2; i<=steps; i++) {
    const p = cameraHit.lerpVectors(focus,desired,i/steps), y = p.y-.18;
    for (const w of props) {
      if ((w.top ?? 3) > y && (!Number.isFinite(w.bottom) || p.y >= w.bottom-.18) && circleOBB(p.x,p.z,.22,w,cameraPush,y)) { usable = Math.max(.20,(i-1.6)/steps); break scan; }
    }
    for (let k=0; k<cameraBodies.length; k++) {
      const v = cameraBodies[k];
      if (y <= v.y+v.dims.H && p.y >= v.y-.18 && circleOBB(p.x,p.z,.22,cameraBoxes[k],cameraPush)) { usable = Math.max(.20,(i-1.6)/steps); break scan; }
    }
  }
  // the boom shortens fast but continuously, and lengthens slowly, so a passing lamp post does not make it jump
  const arm = camS.arm ?? 1;
  camS.arm = THREE.MathUtils.damp(arm,usable,usable < arm ? 26 : 7,dt);
  desired.lerp(focus,1-camS.arm);
}
function updateCamera(dt) {
  const interaction=interactions.active;
  const inTransfer=interaction && ['transfer','recover','close'].includes(interaction.phase);
  const tgt = mode === 'car' ? car : walker;
  const inside = inTransfer ? THREE.MathUtils.smoothstep(interaction.progress,.10,.83) : 0;
  const followY = inTransfer ? THREE.MathUtils.lerp(walker.y,interaction.pv.y,inside) : tgt.y;
  // follow height is low-passed so stairs / kerbs don't shake the view
  if (camS.py === undefined || !camS.init) camS.py = followY;
  camS.py += (followY - camS.py) * Math.min(1, dt * (mode === 'car' ? 9 : 4.5));
  const px = inTransfer ? THREE.MathUtils.lerp(walker.x,interaction.pv.x,inside) : tgt.x;
  const pz = inTransfer ? THREE.MathUtils.lerp(walker.z,interaction.pv.z,inside) : tgt.z;
  const py = camS.py;
  camS.idle += dt;
  if (mode === 'car') {
    camS.yaw += ad(car.yaw, camS.yaw) * Math.min(1, dt * 3.4);
    if (camS.idle > 1.6) { camS.uYaw *= Math.exp(-dt * 2.2); camS.uPitch += (0 - camS.uPitch) * Math.min(1, dt * 1.5); }
  } else {
    if (camS.idle > 1.6 && walker.speed > 0.5 && inputCache.mz > 0) camS.yaw += ad(walker.yaw, camS.yaw + camS.uYaw) * Math.min(1, dt * 1.4);
    // a carjack: swing round to a three-quarter view from behind and outside the door, so the door
    // opening, the driver being dragged out and where he lands are not hidden behind the player
    if (interaction?.occupied && interaction.pv && interaction.door && ['align','reach','open','vacate'].includes(interaction.phase)) {
      const v = interaction.pv, lx = -interaction.side * 2.6, lz = 1.7, c = Math.cos(v.yaw), sn = Math.sin(v.yaw);
      const want = Math.atan2(lx * c + lz * sn, -lx * sn + lz * c);
      camS.yaw += ad(want, camS.yaw + camS.uYaw) * Math.min(1, dt * 2.6);
    }
  }
  let yaw = camS.yaw + camS.uYaw;
  if (mode === 'car' && camS.mode === 0 && camS.idle > 1.6) {
    // Start with a view of the flank. Once the driver sets off, settle into the lane view.
    if (car.speed > 1.4) camS.departed = true;
    const target = camS.departed ? 0 : -.27;
    camS.shoulderYaw = THREE.MathUtils.lerp(camS.shoulderYaw ?? target,target,1 - Math.exp(-dt * 2));
    yaw += camS.shoulderYaw;
  }
  const fx = Math.sin(yaw), fz = Math.cos(yaw);
  const spd = mode === 'car' ? car.speed : walker.speed;
  let fov = 55;
  const indoors = mode === 'foot' && (world.playerHome?.indoors(px, pz, py) || world.stationHome?.indoors(px,pz,py));
  const m = mode === 'car' ? camS.mode : (camS.mode === 2 || (indoors && camS.mode !== 5) ? 0 : camS.mode);
  const first = m === 5;
  car.driver.visible = false;
  walker.group.visible = !first && !walker.av.faded;
  const near = first ? .095 : .38;
  if (camera.near !== near) { camera.near = near; camera.updateProjectionMatrix(); }
  if (first) {
    // The Thar and Roxx have a modelled cabin: sit the eye at the driver's seat behind the wheel.
    const cabin = mode === 'car' && (car.variant === 'Thar' || car.variant === 'Roxx');
    const eye = mode === 'car' && car.interior && FORTUNER_CABIN.eye;   // the player's Fortuner: driver's eye behind its wheel
    const heading = tgt.yaw, ahead = eye ? eye.ahead : mode === 'car' ? (car.type === 'bike' ? .08 : cabin ? -.5 : car.type === 'auto' ? -.15 : car.dims.L * .055) : .14;
    const side = eye ? eye.side : mode === 'car' && car.type !== 'bike' && car.type !== 'auto' ? (cabin ? -.4 : -.39) : 0;
    // other cars have no modelled cabin: the eye sits close behind the windscreen, where the view is the bonnet and the road
    const height = eye ? eye.height : mode === 'car' ? (cabin ? 1.56 : car.type === 'bike' || car.type === 'auto' ? car.dims.H * .84 : car.dims.H * .775) : 1.59;
    const sway = motionAmount * Math.sin(t * (mode === 'car' ? 9 : 7.3)) * Math.min(.032,spd * .009);
    camera.position.set(px + Math.sin(heading)*ahead + Math.cos(heading)*side,
      py + height + sway, pz + Math.cos(heading)*ahead - Math.sin(heading)*side);
    const pitch = -camS.uPitch;
    look.set(camera.position.x + fx * 12, camera.position.y + Math.tan(pitch) * 12, camera.position.z + fz * 12);
    camera.lookAt(look);
    fov = 67 + motionAmount * Math.min(8,spd*.18);
  } else if (m === 0 || m === 1) {
    const big = mode === 'car' ? Math.max(car.dims.L, 3.6) : 1.2;
    const boomLoad=mode==='car' ? motionAmount * THREE.MathUtils.clamp((car.accelLong || 0)*.043,-.32,.24) : 0;
    camS.boomLoad=THREE.MathUtils.damp(camS.boomLoad||0,boomLoad,6,dt);
    const onFootDistance = indoors ? Math.min(2.45 * camS.zoom, 2.65) : 4.2 * camS.zoom;
    const dist = (mode === 'car' ? ((m === 1 ? 2.1 : 1.15) * big + 2.4 + spd * 0.04) * camS.zoom : onFootDistance) + camS.boomLoad;
    const h = (mode === 'car' ? (m === 1 ? 3.6 : 1.45) + car.dims.H * 0.41 : indoors ? 1.45 : 1.9) + camS.uPitch * dist * 0.9;
    const shoulder = mode === 'car' && m === 0 ? .72 * camS.zoom : 0;
    const footRise=mode==='foot' && !inTransfer ? Math.sin(walker.phase*4*Math.PI)*Math.min(.027,spd*.009)*motionAmount : 0;
    v3.set(px - fx * dist + fz * shoulder, py + h + footRise, pz - fz * dist - fx * shoulder);
    const gh = world.heightAt(v3.x, v3.z, py) + 0.5;
    camS.gh = camS.gh === undefined ? gh : camS.gh + (gh - camS.gh) * Math.min(1, dt * 4);
    if (v3.y < camS.gh) v3.y = camS.gh;
    if (!camS.init) { camS.pos.copy(v3); camS.init = true; }
    else if (camS.followX !== undefined) {
      // Translate the rig with its subject; damp the boom in the subject's frame.
      camS.pos.x += px - camS.followX; camS.pos.z += pz - camS.followZ;
    }
    camS.followX = px; camS.followZ = pz;
    camS.pos.lerp(v3, 1 - Math.exp(-dt * (mode === 'car' ? 14 : 10)));
    camera.position.copy(camS.pos);
    // keep the lens out of passing bodies; the push is eased so a car brushing past does not jolt the view
    let pushX = 0, pushZ = 0;
    const lens = (v) => {
      if (v === tgt || !sameLevel(camera.position.y - 0.18, 0.36, v)) return;
      const hit = circleOBB(camera.position.x + pushX, camera.position.z + pushZ, 0.34, vehicleBox(v, cameraPushBox), cameraPush);
      if (hit) { pushX += hit.x; pushZ += hit.z; }
    };
    for (const v of traffic.near(camS.pos.x, camS.pos.z, 9, cameraNear)) lens(v);
    for (const v of parked) lens(v);
    if (police) for (const v of police.active) lens(v);
    const ease = 1 - Math.exp(-dt * 18);
    camS.pushX = (camS.pushX || 0) + (pushX - (camS.pushX || 0)) * ease; camS.pushZ = (camS.pushZ || 0) + (pushZ - (camS.pushZ || 0)) * ease;
    camera.position.x += camS.pushX; camera.position.z += camS.pushZ;
    const lead = mode === 'car' && !interaction ? 4 : .48;
    look.set(px+fx*lead, py+(mode==='car'&&!interaction ? 1.1+car.dims.H*.3 : 1.40), pz+fz*lead);
    if (Q.get('interactCam')==='1' && !reducedMotion && interaction?.pv && camS.idle>1.5) {
      const v=interaction.pv;
      cameraHit.set(v.x, v.y+1.05, v.z);
      look.lerp(cameraHit,inTransfer ? .39 : .23);
    }
    const mounted = mode==='car' || inTransfer;
    const body = inTransfer ? interaction.pv : car;
    cameraAnchor.set(px,mounted ? body.y+body.dims.H+.24 : py+1.50,pz);
    easeCameraObstruction(mounted ? body : tgt,cameraAnchor,camera.position,dt);
    camera.lookAt(look);
    fov = 54 + motionAmount * Math.min(9, spd * 0.21);
  } else if (m === 2) {
    const cy = car.yaw + camS.uYaw;
    const hx = Math.sin(car.yaw), hz = Math.cos(car.yaw);
    const hood = car.type === 'bike' ? 0.1 : car.dims.L * 0.28;
    camera.position.set(px + hx * hood, py + car.dims.H * (car.type === 'bike' ? 1 : 0.88), pz + hz * hood);
    look.set(camera.position.x + Math.sin(cy) * 10, camera.position.y - 0.6 + camS.uPitch * -8, camera.position.z + Math.cos(cy) * 10);
    camera.lookAt(look);
    fov = 68 + motionAmount * Math.min(12, spd * 0.2);
  } else if (m === 3) {
    const digha = REAL ? 0 : THREE.MathUtils.smoothstep(-pz, 1230, 1385) * THREE.MathUtils.smoothstep(fz, 0.3, 0.95);
    const distance = 78 + digha * 158;
    const angle = yaw - 0.39 - digha * 0.065;
    v3.set(px - Math.sin(angle) * distance, py + 56 + digha * 43 + camS.uPitch * 32, pz - Math.cos(angle) * distance);
    if (!camS.init) { camS.pos.copy(v3); camS.init = true; }
    camS.pos.lerp(v3, 1 - Math.exp(-dt * 3));
    camera.position.copy(camS.pos);
    const lead = 34 - digha * 99;
    look.set(px + fx * lead + 23, py - 3, pz + fz * lead);
    camera.lookAt(look);
    fov = 55;
  } else {
    const c = camS.cine;
    if (!c || Math.hypot(c.x - px, c.z - pz) > 95 || c.t > 9) {
      const side = [16.5, -14.5, 0, 21][(Math.random() * 4) | 0];
      const ahead = 50 + Math.random() * 30;
      const height = side === 0 ? 10 : side === 21 ? 2.2 : 1.4;
      if (REAL) {
        const heading = tgt.yaw, tx = Math.sin(heading), tz = Math.cos(heading);
        const x = px + tx * ahead + tz * side, z = pz + tz * ahead - tx * side;
        const base = world.heightAt(x, z, py);
        camS.cine = { x, y: Math.max(base, py - 2) + height, z, t: 0 };
      } else {
        const dir = Math.cos(car.yaw) >= 0 ? 1 : -1;
        camS.cine = { x: side, y: height, z: pz + dir * ahead, t: 0 };
      }
    }
    camS.cine.t += dt;
    camera.position.set(camS.cine.x, camS.cine.y, camS.cine.z);
    look.set(px, py + 1, pz); camera.lookAt(look);
    fov = Math.max(18, Math.min(55, 1400 / Math.max(10, Math.hypot(camS.cine.x - px, camS.cine.z - pz)) * 0.9));
  }
  if (Math.abs(camera.fov - fov) > 0.015) {
    camera.fov += (fov - camera.fov) * Math.min(1, dt * 5);
    camera.updateProjectionMatrix();
  }
  if (m === 4 && spd > 1) {
    const j = motionAmount * Math.min(.042,spd*.00145);
    camera.position.y += Math.sin(t*8.3 + .15) * j;
    camera.position.x += Math.sin(t*4.71) * j * .55;
  }
  camS.bump = Math.max((camS.bump || 0) * Math.exp(-dt * 12),
    mode === 'car' && car.impact > 3 ? Math.min(.16, car.impact * .009) : 0);
  camera.position.y += camS.bump * motionAmount;
  sky.position.copy(camera.position);
  updateSunShadow(px, py, pz);
}
function updateSunShadow(px, py, pz) {
  // Stabilise the orthographic projection in the light's own pixel grid, including on ramps.
  shadowX.crossVectors(up, sunDir).normalize();
  shadowY.crossVectors(sunDir, shadowX);
  // centre the shadow box ~55% of its half-size ahead of the camera, along its view direction
  const view = shadowAhead.set(0, 0, -1).applyQuaternion(camera.quaternion).setY(0);
  if (view.lengthSq() > 1e-4) view.normalize().multiplyScalar(shadowHalf * .55);
  shadowFocus.set(px + view.x, py, pz + view.z);
  for (const axis of [shadowX, shadowY]) {
    const coordinate = shadowFocus.dot(axis);
    shadowFocus.addScaledVector(axis, Math.round(coordinate / shadowTexel) * shadowTexel - coordinate);
  }
  sun.target.position.copy(shadowFocus);
  sun.position.copy(shadowFocus).addScaledVector(sunDir, 320);
}

// ---------- enter / exit ----------
// The vehicle F acts on: anything within 1.55 m of its body (your own cars, traffic, parked cars).
// Ranked by the gap to the body, then by how squarely the player faces it, with a small pull toward
// the driver's door, so a bike filtering past a car or two cars side by side resolve the same way
// every frame instead of flipping between near-equal candidates.
function enterScore(v) {
  const o = vehicleBox(v), dx = walker.x - v.x, dz = walker.z - v.z;
  const lx = dx * o.c - dz * o.s, lz = dx * o.s + dz * o.c;
  const gap = Math.hypot(Math.max(0, Math.abs(lx) - o.hw), Math.max(0, Math.abs(lz) - o.hl));
  if (gap >= 1.55) return Infinity;
  // facing: 0 looking straight at the nearest point of the body, 1 with it behind you
  const px = v.x + (THREE.MathUtils.clamp(lx, -o.hw, o.hw) * o.c + THREE.MathUtils.clamp(lz, -o.hl, o.hl) * o.s);
  const pz = v.z + (-THREE.MathUtils.clamp(lx, -o.hw, o.hw) * o.s + THREE.MathUtils.clamp(lz, -o.hl, o.hl) * o.c);
  const ax = px - walker.x, az = pz - walker.z, len = Math.hypot(ax, az);
  const facing = len < .05 ? 0 : (1 - (Math.sin(walker.yaw) * ax + Math.cos(walker.yaw) * az) / len) * .5;
  // the driver's door (right-hand side, seat row) is where you go in; bikes are mounted from either side
  const seatZ = v.driver?.position.z ?? v.seats?.[0]?.z ?? 0;
  const door = v.type === 'bike' ? 0 : Math.min(1, Math.abs(lz - seatZ) / Math.max(1, o.hl)) * .5 + (lx < 0 ? 0 : .5);
  return gap + facing * .45 + door * .12;
}
function nearestEnterable() {
  let best = null, bs = Infinity;
  const check = (kind, v) => {
    if (!supportsInteraction(v) || !sameLevel(walker.y, 1.6, v) || v.interaction || v.gone || (kind === 'ai' && v.speed > AI_TAKE_SPEED)) return;
    const score = enterScore(v);
    if (score < bs) { bs = score; best = { kind, v }; }
  };
  for (const v of parked) check('own', v);
  for (const v of traffic.near(walker.x, walker.z, 9)) check('ai', v);
  for (const v of world.parked) if (v.parked && A.veh[v.variant] && TYPES[v.type]) check('parked', v);
  return best;
}
// What the F prompt calls the vehicle: the model for cars, the kind for two- and three-wheelers.
const MODEL_NAMES = { ScorpioS11: 'Scorpio S11', Roxx: 'Thar Roxx', Motorbike_02: 'scooter', Motorbike_03: 'motorbike', Auto: 'auto', Erick: 'e-rickshaw' };
const takeLabel = (n) => {
  const name = MODEL_NAMES[n.v.variant] || (n.v.type === 'bike' ? 'bike' : n.v.type === 'auto' ? 'auto' : n.v.variant);
  if (n.kind === 'own') return n.v.type === 'bike' ? 'F  Get on the ' + name : 'F  Get in the ' + name;
  return 'F  Take the ' + name;
};
// An empty parked car becomes a vehicle you can drive: the static copy (traffic batch on the compact
// map, a scenery row slot on the real map) and its collision box go, a PlayerVehicle takes its place.
function adoptParked(v) {
  v.gone = true;
  if (v.key) world.state?.set(v.key, { gone: true }, v);   // sim14: stays taken across chunk unload / reload
  for (const list of [world.parked, traffic.parking]) { const i = list.indexOf(v); if (i >= 0) list.splice(i, 1); }
  if (v.obb) {
    const k = world.obbs.indexOf(v.obb); if (k >= 0) world.obbs.splice(k, 1);
    for (const cell of world.grid.values()) { const i = cell.indexOf(v.obb); if (i >= 0) cell.splice(i, 1); }
  }
  if (v.loc) { v.loc.set(0, -1e6, 0); world.refreshScenery?.(); }
  const pv = new PlayerVehicle(scene, v.type, v.variant, { paint: v.pcol, detailed: !quality.low });
  Object.assign(pv, { x: v.x, z: v.z, y: v.y, yaw: v.yaw });
  pv.taken = true;   // somebody else's car: stealing it is reported like a carjacking
  parked.push(pv);
  pv.render(0, traffic.night);
  trimParked(pv);
  return pv;
}
function trimParked(keep) {
  while (parked.length > 6) {
    const old = parked.find(v => v !== car && v !== keep && !v.interaction);
    if (!old) break;
    rememberVehicle(old);
    old.npc?.avatar.dispose(); old.dispose();
    parked.splice(parked.indexOf(old), 1);
  }
}

// sim14: a car the player drove and left somewhere is not thrown away when the pool of player vehicles is
// trimmed: its pose goes into the world's StateStore (filed under its chunk) and it is parked there again
// when the player comes back within VEH_RESTORE m, out of view, so it is where it was left.
const VEH_RESTORE = 140;
let vehSeq = 0, vehScan = 0;
function rememberVehicle(v) {
  if (!world.state || v.npc || !v.variant || v.wrecked) return;
  world.state.set('veh:' + (vehSeq++), { type: v.type, variant: v.variant, x: v.x, y: v.y, z: v.z, yaw: v.yaw, paint: v.paintColor?.getHex?.() ?? null, taken: !!v.taken }, v);
}
function restoreVehicles(focus) {
  if (!world.state || (vehScan -= 1) > 0) return;
  vehScan = 30;   // twice a second
  const cx = Math.floor(focus.x / CHUNK_SIZE), cz = Math.floor(focus.z / CHUNK_SIZE);
  for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const [key, s] of world.state.inChunk(cx + a, cz + b, 'veh:')) {
    if (parked.length >= 6 || Math.hypot(s.x - focus.x, s.z - focus.z) > VEH_RESTORE || !A.veh[s.variant] || !TYPES[s.type]) continue;
    const dx = s.x - camera.position.x, dz = s.z - camera.position.z, d = Math.hypot(dx, dz), f = camera.getWorldDirection(vehDir);
    if (d > 25 && (dx * f.x + dz * f.z) > d * 0.3) continue;   // in front of the camera: wait until it is not looked at
    world.state.delete(key);
    const pv = new PlayerVehicle(scene, s.type, s.variant, { paint: s.paint == null ? undefined : new THREE.Color(s.paint), detailed: !quality.low });
    Object.assign(pv, { x: s.x, y: s.y, z: s.z, yaw: s.yaw, taken: s.taken });
    parked.push(pv); pv.render(0, traffic.night);
  }
}
const vehDir = new THREE.Vector3();

function promoteTraffic(v) {
  const pv = new PlayerVehicle(scene,v.type,v.variant,{paint:v.pcol,detailed:!quality.low});
  Object.assign(pv,{x:v.x,z:v.z,y:v.y,yaw:v.yaw});
  parked.push(pv);
  pv.render(0,traffic.night);
  // the person who gets off is the one who was riding / driving: the bike's own rider (its modelled
  // rider, see bikeRider) or the car's seated driver, never a default stand-in
  const rider = v.type === 'bike' ? v.rider || bikeRider(v.variant) : null;
  const driver = v.seats?.[0] || { ...pv.driver.position, scale:pv.driver.scale.x, who:rider?.who ?? 1 };
  const avatar = new Avatar(A.people[driver.who]);
  avatar.shadow(true);
  scene.add(avatar.root);
  if (rider?.helmet !== undefined) wearHelmet(avatar, rider.helmet);
  pv.npc = { avatar, who:driver.who, helmet:rider?.helmet, scale:driver.scale, position:new THREE.Vector3(driver.x,driver.y,driver.z) };
  poseOccupant(pv, 1/60);
  for (const mesh of pv.riderMeshes || []) mesh.visible = false;
  pv.passengers = (v.seats || []).slice(1).map(st => {
    const g = new THREE.Group();
    g.position.set(st.x,st.y,st.z); g.scale.setScalar(st.scale); g.userData.who = st.who;
    for (const mesh of seatedPerson(st.who,'sitC')) g.add(mesh.clone());
    pv.body.add(g); return g;
  });
  traffic.hide(v);
  trimParked(pv);
  return pv;
}

const seatedHip = new THREE.Vector3();
function poseOccupant(v, dt) {
  const person = v.npc, a = person.avatar, model = a.root;
  v.body.localToWorld(seatedHip.copy(person.position));
  model.position.copy(seatedHip); model.rotation.set(0,v.yaw,0,'YXZ'); model.scale.setScalar(person.scale);
  a.move(0,dt);
  const opening = v.interaction?.phase === 'open' ? .17 : 0;
  a.seatPose(v.type === 'bike' ? 'bike' : 'car',1,seatedHip,-opening,opening,-opening * 2);
  interactions.drivingHands(v,a, 1 - opening * 3);
}

function completeInteraction(v, exiting) {
  if (exiting) {
    v.setDriven(false);
    mode = 'foot';
  } else {
    if (v.taken) { police?.report('vehicle',2); v.taken = false; }
    car = v; car.setDriven(true);
    mode = 'car';
  }
}

const interactions = new VehicleInteractions({
  world, walker, traffic, crowd, message: (message) => hud.toast(message),
  obstacles: (() => {
    const obsOut = [], obsNear = [];
    return (v, x, z) => {
      obsOut.length = 0;
      const pushIf = (q) => { if (q !== v && sameLevel(v.y, 1.6, q)) obsOut.push(q); };
      for (let i = 0; i < parked.length; i++) pushIf(parked[i]);
      const wp = world.parked;
      for (let i = 0; i < wp.length; i++) pushIf(wp[i]);
      const pa = police?.active;
      if (pa) for (let i = 0; i < pa.length; i++) pushIf(pa[i]);
      const tn = traffic.near(x, z, 8, obsNear);
      for (let i = 0; i < tn.length; i++) pushIf(tn[i]);
      return obsOut;
    };
  })(),
  promote: promoteTraffic,
  adopt: adoptParked,
  seated: (v, dt) => poseOccupant(v, dt),
  complete: completeInteraction,
  release(v,pos,side,rider = null,thrown = false) {
    const npc = rider || v.npc;
    const heading = v.yaw - side * Math.PI * .5;
    crowd.leaveVehicle(npc, pos, heading, v.y, v.type === 'bike' || thrown, { x:v.x, z:v.z, yaw:v.yaw });
    if (rider) return;
    v.npc = null; v.taken = true;
  },
  // a front passenger put out with the driver: the seated figure's own person as a full rig
  unseat(v, group) {
    const who = group.userData.who ?? 2, avatar = new Avatar(A.people[who]);
    avatar.shadow(true); scene.add(avatar.root);
    return { avatar, who, scale: group.scale.x };
  },
  reseat(rider) { rider.avatar.root.removeFromParent(); rider.avatar.dispose(); },
  sound: (event,x,y,z) => sound.contact(event,{x,y,z}),
});
const inspector = createInspector(scene,renderer,walker,crowd,interactions,()=>car);
if (Q.has('inspect')) inspector.toggle(true);
function footSurface(pos) {
  if (REAL) {
    if (world.promenadeY?.(pos.x, pos.z) != null || world.river?.ghatAt?.(pos.x, pos.z) != null) return 'pavers';
    if (!world.offRoad?.(pos.x, pos.z)) return 'step';
    const land = world.landClassAt?.(pos.x, pos.z);
    return land === 3 || land === 4 ? 'grass' : 'sand';
  }
  if (Math.abs(pos.x) > C.SLOPE_R + 1) return 'sand';
  return Math.abs(pos.x) > 12.7 ? 'pavers' : 'step';
}
walker.onStep = (pos, _side, event) => {
  if (!sound.on) return;
  if (event) { sound.contact(event, pos); return; }
  const strength = .19 + .18 * Math.min(1, walker.speed / 5);
  sound.play(footSurface(pos), pos, strength);
};
crowd.pool.onStep = pos => {
  if (sound.on && mode === 'foot' && sound.ears?.distanceToSquared(pos) < 25) sound.play(footSurface(pos), pos, .08);
};
function resetCar() {
  if (mode !== 'car' || interactions.active) return;
  if (REAL) { world.resetPose(car); car.vx = car.vz = 0; car.spin = 0; hud.toast('Back on the road'); return; }
  const side = car.x >= 0 ? 1 : -1;
  car.x = side * C.LANE_X[1]; car.z = Math.max(-C.ROAD_END + 40, Math.min(C.ROAD_END - 40, car.z));
  car.yaw = side > 0 ? 0 : Math.PI; car.vx = car.vz = 0; car.spin = 0;
  hud.toast('Back on the road');
}

// ---------- loop ----------
const inputCache = { up: 0, down: 0, steer: 0, hand: false, mx: 0, mz: 0, run: false, jump: false };
const sceneCars = [], solidCars = [], obstacles = [], walkerObstacles = [], threats = [], threatPool = [], threatNear = [], _walkerCars = [], _walkerNear = [], _hudParked = [];
let shadowCamX = 1e9, shadowCamZ = 1e9, shadowCamYaw = 0;
function walkerNearCars() {
  _walkerCars.length = 0;
  for (let i = 0; i < solidCars.length; i++) _walkerCars.push(solidCars[i]);
  const tn = traffic.near(walker.x, walker.z, 8, _walkerNear);
  for (let i = 0; i < tn.length; i++) _walkerCars.push(tn[i]);
  return _walkerCars;
}
let crashAt = -1, crashPeak = 0;
let started = false, t = 0, last = performance.now(), hornCd = 0, mapClock = 0;
let hp = 100, wasted = 0, flash = 0, punchCd = 0, punchAt = 0, punchSide = 1;
// health bar + hit vignette
const hpWrap = Object.assign(document.createElement('div'), { id: 'hpBar', style: 'position:fixed;height:7px;background:rgba(0,0,0,.55);border:1px solid rgba(255,255,255,.35);border-radius:2px;z-index:20;opacity:0;transition:opacity .3s' });
const hpEl = Object.assign(document.createElement('div'), { style: 'height:100%;width:100%;background:linear-gradient(90deg,#3fb950,#7ee787)' });
hpWrap.appendChild(hpEl); document.getElementById('hud').appendChild(hpWrap);
const vign = Object.assign(document.createElement('div'), { style: 'position:fixed;inset:0;pointer-events:none;z-index:15;opacity:0;background:radial-gradient(ellipse at center,rgba(0,0,0,0) 45%,rgba(150,0,0,.75) 100%)' });
document.body.appendChild(vign);
const envAudioState = { inCar: false, inside: false, speed: 0, vehicle: null, stalls: [], world, traffic, people: crowd.people, focus: null, scene };
const envAudio = (focus) => {
  envAudioState.inCar = mode === 'car'; envAudioState.speed = mode === 'car' ? car.speed : walker.speed;
  envAudioState.inside = mode === 'car' && camS.mode === 5 && car.type !== 'bike' && car.type !== 'auto';
  envAudioState.vehicle = mode === 'car' ? car : null;
  envAudioState.stalls = world.stallAudio?.length ? world.stallAudio : world.vendorSteam || envAudioState.stalls;
  envAudioState.people = crowd.people;
  envAudioState.focus = focus;
  return envAudioState;
};
let zoneX=Infinity,zoneZ=Infinity,zoneName;
function step(dt, draw = true) {
  const cpuStart = inspector.enabled ? performance.now() : 0;
  dt = Math.max(.001,dt);
  if (fullmap.step(once, keys)) return;   // pause map open: the sim waits
  if (menu.open) return;
  t += dt;
  if (once.has('KeyT')) {
    // shortcut into Custom mode: afternoon -> today's sunset -> night (the sun sweeps there smoothly)
    const sunsetH = envCore.sunsetHour(), dayH = envCore.afternoonHour();
    const h = envCore.mode === 'custom' ? envCore.custom.hour : -1;
    const next = h >= 0 && Math.abs(h - dayH) < .3 ? [sunsetH, 'Sunset over the Ganga'] : h >= 0 && Math.abs(h - sunsetH) < .3 ? [21.67, 'Night drive'] : [dayH, 'Afternoon haze'];
    envCore.setCustom('hour', next[0]); envPanel.syncSliders(); hud.toast(next[1] + ' · Custom (G: back to Live)');
  }
  if (once.has('KeyG')) envPanel.toggle();
  if (once.has('KeyV')) {
    camS.mode = camS.mode === 5 ? 0 : 5;
    camS.init = false; hud.toast(MODES[camS.mode]);
  }
  if (once.has('KeyC')) { camS.mode = (camS.mode + 1) % MODES.length; camS.cine = null; camS.init = false; hud.toast(MODES[camS.mode]); }
  if (once.has('KeyY')) hud.toast(weather.cycle());
  if (once.has('KeyP') && post && aoMode) { settings.ao = !post.ao; saveSettings(); hud.toast(post.setAO(settings.ao ? aoMode : false) ? 'Ambient occlusion on' : 'Ambient occlusion off'); }
  if (once.has('F3')) inspector.toggle();
  // O: source-data overlay (OSM roads vs the world, building height provenance); I: the building ahead
  if (once.has('KeyO')) sourceOverlay.toggle(mode === 'car' ? car : walker).then((on) => hud.toast(on ? 'Source overlay: white = OSM road matched, magenta = missing · outlines: green recorded, cyan 2.5D, amber estimated, red procedural' : 'Source overlay off'));
  if (once.has('KeyI')) hud.toast(sourceOverlay.inspect(camera));
  if (once.has('KeyR')) resetCar();
  if (mode === 'car' && started) {   // turn indicators / hazards on the car being driven
    if (once.has('KeyQ')) car.signal && hud.toast(car.signal(1));
    if (once.has('KeyE')) car.signal && hud.toast(car.signal(-1));
    if (once.has('KeyX')) car.toggleHazard && hud.toast(car.toggleHazard());
  }
  if (mode === 'car' && once.has('KeyH') && hornCd <= 0) { sound.horn(car); crowd.hearHorn(car.x,car.y,car.z,t); hornCd = .45; }
  hornCd -= dt;
  envCore.updateEnv(dt);
  applyNight();
  weather.update(dt,t,camera,rainTint);
  envPanel.tick(dt);
  city.update(dt, { night, gold, lampN }, parked);

  inputCache.up = k('KeyW', 'ArrowUp'); inputCache.down = k('KeyS', 'ArrowDown');
  inputCache.steer = k('KeyA', 'ArrowLeft') - k('KeyD', 'ArrowRight');
  inputCache.hand = !!k('Space'); inputCache.run = !!k('ShiftLeft', 'ShiftRight');
  inputCache.mx = k('KeyD', 'ArrowRight') - k('KeyA', 'ArrowLeft'); inputCache.mz = inputCache.up - inputCache.down;
  inputCache.crouch = mode === 'foot' && Boolean(k('ControlLeft','ControlRight'));
  inputCache.jog = mode === 'foot' && Boolean(k('AltLeft','AltRight'));
  const pad = navigator.getGamepads?.()[0];
  if (pad && started) {
    const axis = n => Math.abs(n) > .18 ? n : 0;
    inputCache.steer ||= -axis(pad.axes[0]);
    if (!inputCache.up && !inputCache.down) {
      inputCache.up = pad.buttons[7]?.value || 0;
      inputCache.down = pad.buttons[6]?.value || 0;
    }
    if (!inputCache.mx && !inputCache.mz) { inputCache.mx = axis(pad.axes[0]); inputCache.mz = -axis(pad.axes[1]); }
    if (pad.buttons[2]?.pressed && !inputCache.interactHeld) once.add('KeyF');
    inputCache.interactHeld = pad.buttons[2]?.pressed;
  } else inputCache.interactHeld = false;
  if (touch.state.active) {
    const thumb = touch.state;
    touch.setMode(mode);
    inputCache.steer ||= -thumb.x; inputCache.up ||= thumb.gas; inputCache.down ||= thumb.brake; inputCache.hand ||= thumb.hand;
    if (!inputCache.mx && !inputCache.mz) { inputCache.mx = thumb.x; inputCache.mz = -thumb.y; }
    inputCache.run ||= Math.hypot(thumb.x, thumb.y) > .94;
    inputCache.crouch ||= mode === 'foot' && thumb.crouch;
  }
  inputCache.jump = once.has('Space');
  inputCache.guarding = mode === 'foot' && (punchCd > 0 || k('KeyE'));
  if (!started || police?.detained) { inputCache.up = inputCache.down = inputCache.steer = 0; inputCache.hand = false; }

  if (police?.detained) { inputCache.mx=inputCache.mz=0; inputCache.jump=false; once.delete('KeyF'); once.delete('KeyE'); once.delete('Mouse0'); }

  // fists: E / left click on foot
  if ((once.has('KeyE') || once.has('Mouse0')) && started && mode === 'foot' && punchCd <= 0 && !wasted && !interactions.active) {
    if (walker.av.punch(punchSide)) {
      punchSide = -punchSide; punchCd = PUNCH_LENGTH + 0.02; punchAt = PUNCH_CONTACT;
    }
  }
  punchCd -= dt;
  if (once.has('Escape') && interactions.active) interactions.cancel();
  const interactEdge=once.has('KeyF');
  const interactQuiet=t-(interactions.lastInput ?? -1)>.23;
  if (interactEdge) interactions.lastInput=t;
  if (interactEdge && interactQuiet && started && !interactions.active && !wasted) {
    if (mode === 'car') {
      if (car.speed < .9) interactions.start({kind:'own',v:car},true);
      else hud.toast('Stop before getting out');
    } else {
      const nearby = nearestEnterable();
      if (nearby) {
        if (!quality.low && nearby.kind !== 'own') loadHi(nearby.v.variant);
        interactions.start(nearby);
      }
    }
  }
  once.clear();

  // AI first (uses last-frame player positions)
  sceneCars.length = solidCars.length = obstacles.length = 0;
  for (const v of parked) if (!captureFocus || v !== car) sceneCars.push(v);
  for (const v of world.parked) sceneCars.push(v);
  for (const k of life.drift) sceneCars.push(k.v);
  for (const v of sceneCars) solidCars.push(v);
  if (police) for (const v of police.active) solidCars.push(v);
  for (const v of solidCars) obstacles.push(v);
  if (mode === 'foot') obstacles.push(walker);
  const focus = captureFocus || (mode === 'car' ? car : walker);
  let walkers = 0;
  for (const person of crowd.people) {
    if (Math.abs(person.z - focus.z) > 75 || Math.abs(person.x - focus.x) > 38) continue;
    if (REAL ? !world.trafficSurfaceAt(person.x, person.z, person.y) : Math.abs(person.x) > 13.4) continue;
    const o = walkerObstacles[walkers++] ||= { x: 0, y: 0, z: 0, r: 0.5, speed: 0 };
    o.x = person.x; o.y = person.y; o.z = person.z;
    obstacles.push(o);
  }
  traffic.update(dt, obstacles, focus);
  restoreVehicles(focus);
  weather.splash(dt, { car, carActive: mode === 'car', walker, traffic, renderer });   // [wet] tyre spray
  for (const p of parked) p.update(dt, inputCache, world, traffic, solidCars, traffic.lights ?? traffic.night);
  // one crash per hit: a car scraping along a wall reports an impact every tick
  if (car.impact > 3 && (t - crashAt > .22 || car.impact > crashPeak * 1.6)) { sound.crash(car.impact, car.impactContact ? { ...car.impactContact, y: car.y + .55 } : car); crashAt = t; crashPeak = car.impact; }
  else if (car.impact < 1) crashPeak = 0;
  if (mode==='car' && car.impact>5 && police?.active.includes(car.impactVehicle)) police.report('patrol',2);
  if (interactions.active && (wasted > 0 || hp <= 0 || police?.detained)) interactions.cancel();
  const beforeMode = mode;
  const interacting = interactions.update(dt,mode,car,inputCache,camS.yaw + camS.uYaw,solidCars);
  for (const p of parked) if (p.npc && !(p.interaction?.phase === 'vacate' && p.interaction.npcStand)) poseOccupant(p,dt);
  if (mode === 'foot') {
    if (!interacting && beforeMode === 'foot') walker.update(dt, inputCache, camS.yaw + camS.uYaw, world, traffic, solidCars, crowd.nearby(walker.x, walker.z, walker.y, 1.6));
    if (punchAt > 0) {
      punchAt -= dt;
      if (punchAt <= 0) {
        const hit = crowd.playerPunch(walker, walkerNearCars());
        if (hit) { police?.report('fight'); sound.crash(2); if (hit.mode === 'down') hud.toast('Knocked out'); }
      }
    }
  } else punchAt = 0;

  threats.length = 0;
  let threatCount = 0;
  const threat = (x, y, z, width, spd, vx, vz, player) => {
    const o = threatPool[threatCount++] ||= {};
    o.x = x; o.y = y; o.z = z; o.width = width; o.fast = spd > 2; o.spd = spd; o.vx = vx; o.vz = vz; o.player = player;
    threats.push(o);
  };
  if (!captureFocus) threat(car.x, car.y, car.z, car.dims.W, Math.abs(car.speed), car.vx || 0, car.vz || 0, mode === 'car');
  life.threats(threats);
  for (const v of traffic.near(focus.x, focus.z, 105, threatNear)) {
    if (!REAL && (Math.abs(v.x) <= 9 || Math.abs(v.y) >= 3)) continue;
    // only moving traffic can frighten anyone: parked and queued cars are not threats
    if (v.speed > 2) threat(v.x, v.y, v.z, v.dims.W, v.speed, Math.sin(v.yaw) * v.speed, Math.cos(v.yaw) * v.speed, false);
  }
  if (cameraInStep && !captureFocus) updateCamera(dt);
  const ev = crowd.update(t, dt, threats, focus, mode === 'foot' && !wasted && !interactions.active ? walker : null, traffic, solidCars, camera);
  for (const e of ev) {
    if (e.type === 'hitPlayer') {
      hp -= e.dmg; sound.crash(2.4); flash = 0.35; walker.flinch = 1;
      const dx = walker.x - e.from.x, dz = walker.z - e.from.z, d = Math.hypot(dx, dz) || 1; walker.x += dx / d * 0.11; walker.z += dz / d * 0.11;
      separatePedestrian(walker, walkerNearCars(), walker.r);
      if (hp <= 0) { wasted = 3.2; hud.toast('WASTED', 3); for (const p of crowd.people) if (p.mode === 'fight') { p.mode = 'stand'; p.timer = 4; p.angry = 0; } }
    } else if (e.type === 'runover') { police?.report('pedestrian',2); hud.toast('Pedestrian down!', 1.5); sound.crash(2); }
  }
  if (wasted > 0) { wasted -= dt; walker.speed = 0; if (wasted <= 0) { wasted = 0; hp = 100; hud.toast('Back on your feet'); } }
  hp = Math.min(100, hp + dt * 1.5); flash = Math.max(0, flash - dt);
  const hpShown = Math.round(Math.max(0, hp));
  if (hpEl._shown !== hpShown) { hpEl._shown = hpShown; hpEl.style.width = hpShown + '%'; }
  hud.fade(hpWrap, mode === 'foot' ? 1 : 0);
  hud.fade(vign, Math.min(0.85, flash * 2.4 + (wasted > 0 ? 0.6 : 0)));
  life.update(t, dt, lampN, focus, mode === 'car' ? car : null);
  if (life.lastSmash) {
    if (life.lastSmash>=1) police?.report('checkpoint');
    sound.crash(1 + life.lastSmash * 2); life.lastSmash = 0;
  }
  if (police) {
    const response=police.update(dt,focus,mode==='car',sceneCars,camera);
    if (response==='detained') {
      if (interactions.active) interactions.cancel();
      car.vx=car.vz=0; car.spin=0; walker.speed=0; keys.clear();
      hud.toast('Stopped by police',3);
    } else if (response==='cleared') hud.toast('Police alert cleared');
    hud.wanted(police.level,police.status);
    sound.siren(police.nearest,focus,camS.yaw,t);
  }
  world.update(t, dt);
  if (lampN > 0.05 || lampSlots.some(slot => slot.gain > 0)) updateLampLights(focus.x, focus.z, dt);

  // HUD
  hud.tick(dt);
  // Zone labels describe neighbourhoods. Query again after movement rather
  // than scanning the city POIs sixty times per second at a traffic light.
  if(Math.hypot(focus.x-zoneX,focus.z-zoneZ)>5){
    zoneName=(world.zoneAt || C.zoneAt)(focus.z,focus.x);
    zoneX=focus.x;zoneZ=focus.z;
  }
  hud.zone(zoneName,dt);
  hud.speedo(mode === 'car');
  if (mode === 'car') {
    hud.speed(car.speed * 3.6, TYPES[car.type].maxV * 3.6,
      car.variant === SCORPIO_S11 ? 'Scorpio Classic S11' : car.variant === MY_CAR ? 'Toyota Fortuner' : carName(car.type));
    hud.prompt(interactions.active ? '' : car.speed < .9 && supportsInteraction(car) ? 'F  Get out' : '');
  } else {
    const n = nearestEnterable();
    hud.prompt(n && !interactions.active ? takeLabel(n) : '');
  }
  mapClock -= dt;
  if (mapClock <= 0) {
    mapClock = 1 / 20;
    _hudParked.length = 0;
    for (let i = 0; i < parked.length; i++) if (parked[i] !== car || mode === 'foot') _hudParked.push(parked[i]);
    hud.minimap(focus.x, focus.z, mode === 'car' ? camS.yaw : camS.yaw + camS.uYaw, traffic, _hudParked, walker, police?.active);
    fullmap.hudTick(hud.mg, hud.mapSize, focus.x, focus.z, mode === 'car' ? camS.yaw : camS.yaw + camS.uYaw);
  }
  if (t >= shadowAt && nightShadows) {
    renderer.shadowMap.needsUpdate = true;
    shadowAt = t + 1/30 - .001;
  }
  if (inspector.enabled) inspector.update(performance.now()-cpuStart);
  if (draw) drawFrame(dt);
}
let presentedTime = 0, shadowDrawn = 0;
let shadowCar = null, shadowCarYaw = 0;
const shadowCarPosition = new THREE.Vector3();
// Headless checks step the camera with the simulation so they stay deterministic. In play the camera and
// every moving thing are posed per drawn frame, blended between the last two ticks (src/core/interp.js).
let cameraInStep = Q.has('capture');
const walkerShift = { x: 0, y: 0, z: 0, yaw: 0, on: false };
function blendSubjects(alpha) {
  const lights = traffic.lights ?? traffic.night;
  for (const p of parked) { blendIn(p, alpha); p.render(0, lights); }
  if (blendIn(walker, alpha)) {
    const now = walker._now, g = walker.group, d = walkerShift;
    d.x = walker.x - now.x; d.y = walker.y - now.y; d.z = walker.z - now.z; d.yaw = walker.yaw - now.yaw; d.on = true;
    g.position.x += d.x; g.position.y += d.y; g.position.z += d.z; g.rotation.y += d.yaw;
  }
}
function releaseSubjects() {
  for (const p of parked) blendOut(p);
  if (walkerShift.on) {
    const g = walker.group, d = walkerShift;
    g.position.x -= d.x; g.position.y -= d.y; g.position.z -= d.z; g.rotation.y -= d.yaw; d.on = false;
  }
  blendOut(walker);
}
function drawFrame(dt = t - presentedTime, alpha = 1) {
  if (fullmap.open) return;
  presentedTime = t;
  const live = !cameraInStep;
  if (live) {
    blendSubjects(alpha);
    updateCamera(Math.max(.001, dt));
    // Refresh shadows promptly when camera moves or orbits; throttle completely stationary ambient updates to ~30 Hz.
    const ms = performance.now();
    if (!quality.low && nightShadows) {
      const moved = (camera.position.x - shadowCamX) ** 2 + (camera.position.z - shadowCamZ) ** 2 > 0.04 || Math.abs(camS.yaw - shadowCamYaw) > 0.015;
      if (moved ? ms - shadowDrawn > 13.5 : ms - shadowDrawn > 32 * (1 + quality.budget)) {
        shadowCamX = camera.position.x; shadowCamZ = camera.position.z; shadowCamYaw = camS.yaw;
        renderer.shadowMap.needsUpdate = true; shadowDrawn = ms;
      }
    }
  }
  // Match the shadow caster to the interpolated car pose. A simulation-timed shadow
  // can otherwise stick to the road for several displayed frames, then jump ahead.
  const driverCar = !captureFocus && mode === 'car' ? car : null;
  if (driverCar && nightShadows && !renderer.shadowMap.needsUpdate) {
    const { position, rotation } = driverCar.group;
    const drift = position.distanceTo(shadowCarPosition) + Math.abs(ad(rotation.y, shadowCarYaw)) * driverCar.dims.L / 2;
    if (shadowCar !== driverCar || drift >= shadowTexel * 0.5) renderer.shadowMap.needsUpdate = true;
  }
  if (sound.on) sound.update(Math.max(0, dt), envAudio(mode === 'car' ? car : walker));
  traffic.writeMatrices(live ? alpha : 1);
  world.treeFocus(camera.position.x, camera.position.z);
  const sceneryFocus = captureFocus || (mode === 'foot' ? walker : car);
  world.updateScenery(camera, dt, sceneryFocus);
  sourceOverlay.update(sceneryFocus);
  if (streaming) {
    if (world.streetTiles) {
      world.streetTiles.focalPixels = renderer.domElement.height * camera.projectionMatrix.elements[5] * .5;
      world.streetTiles.pressure = quality.budget;
    }
    chunks.framePressure = quality.budget;
    chunks.update(camera, dt);
    world.streetTiles?.update(chunks.focus, sceneryFocus);
  }
  updateContacts?.(camera, crowd.pool.active, mode === 'foot' ? walker : null);
  if (carProbe && driverCar && dt > 0) {
    carProbe.attach(car);
    carProbe.update(scene, dt, quality.budget);
  }
  // after a teleport into cold tiles: keep the last image for a few frames rather than draw a gap
  if (streaming && chunks.hold()) { if (live) releaseSubjects(); return; }
  if (debugCam) window.__camHold?.(camera);   // ?debug: tools pin the camera for screenshots
  const refreshShadow = renderer.shadowMap.needsUpdate;
  inspector.renderStart();
  if (post) post(scene,camera,weather.wetness,quality.budget);
  else renderer.render(scene,camera);
  inspector.renderEnd();
  if (refreshShadow) {
    shadowCar = driverCar;
    if (driverCar) {
      shadowCarPosition.copy(driverCar.group.position);
      shadowCarYaw = driverCar.group.rotation.y;
    }
  }
  if (live) releaseSubjects();
}
const carName = (t) => ({ hatch: 'Hatchback', sedan: 'Sedan', suv: 'SUV', auto: 'Auto-rickshaw', bus: 'Bus', truck: 'Truck', bike: 'Motorbike' }[t]);

// React to sustained missed frames. A single streamed model cannot change the resolution.
let sampleStart = 0, sampleCount = 0, lateFrames = 0, jitterFrames = 0, healthyWindows = 0, lastChange = 0;
quality.budget = 0;
const tick = 1/60;
let accumulator = 0;
function advanceSimulation(dt) {
  accumulator = Math.min(accumulator+dt,tick*3);
  let substeps=0;
  while (accumulator >= tick - 1e-5 && substeps++ < 3) {
    for (const p of parked) remember(p);
    remember(walker);
    step(tick,false); accumulator = Math.max(0,accumulator-tick);
  }
  return Math.min(1, accumulator / tick);
}
// The display's own frame interval, from the median of recent frames snapped to a common refresh rate.
const recentFrames = new Float32Array(90), sortedFrames = new Float32Array(90);
let recentCount = 0, refresh = 1 / 60, halfRate = false, frameIndex = 0, starved = 0;
// half rate remembers the display it was chosen for and is retried at full rate now and then (backing off)
let halfNative = 1 / 60, halfSince = 0, halfProbe = 30000;
function measureRefresh(raw) {
  recentFrames[recentCount++ % 90] = raw;
  if (recentCount < 30 || recentCount % 30) return;
  const n = Math.min(recentCount, 90);
  sortedFrames.set(recentFrames); const view = sortedFrames.subarray(0, n).sort();
  const median = view[n >> 2];   // lower quartile: missed frames only ever make an interval longer
  let best = refresh, error = Infinity;
  for (const hz of [240, 165, 144, 120, 100, 90, 75, 72, 60, 50, 48, 30]) { const e = Math.abs(1 / hz - median); if (e < error) { error = e; best = 1 / hz; } }
  refresh = best;
}
let padStart = false;
// An exception inside one frame must not stop the loop (a frozen picture with no message). A frame that
// keeps failing shows the crash screen instead of repeating the error sixty times a second.
let frameErrors = 0, frameErrorAt = 0;
function frame(now) {
  try { playFrame(now); frameErrors = Math.max(0, frameErrors - .02); }
  catch (error) {
    if (frameErrors++ < 1 || performance.now() - frameErrorAt > 5000) console.error(error);
    frameErrorAt = performance.now();
    if (frameErrors > 8) { window.__gpFatal?.(error); return; }
    requestAnimationFrame(frame);
  }
}
function playFrame(now) {
  const raw = Math.max(0, (now - last) / 1000); last = now;
  const start = !!navigator.getGamepads?.()[0]?.buttons[9]?.pressed;
  if (start && !padStart && started && !fullmap.open) menu.toggle();
  padStart = start;
  // paused: the last frame stays on screen and nothing is simulated or drawn
  if (!started || raw === 0 || menu.open || contextLost) { requestAnimationFrame(frame); return; }
  // A display faster than the machine can feed at full detail is driven at half its rate, evenly.
  if (halfRate && (frameIndex++ & 1)) { last -= raw * 1000; requestAnimationFrame(frame); return; }
  const dt = Math.min(.055, raw);
  if (raw < .30 && !document.hidden) measureRefresh(halfRate ? raw / 2 : raw);
  if (raw < .30 && !document.hidden) {
    if (!sampleStart) sampleStart = now;
    sampleCount++;
    if (raw > Math.max(1/60, halfRate ? refresh * 2 : refresh) + .001) lateFrames++;
    // on a 90-240 Hz display a frame that misses the native refresh lands a whole vsync later: a game that
    // mostly fits 60 Hz but not 120 alternates 8 and 17 ms and judders while it reads as 'fast enough'
    if (!halfRate && refresh < 1 / 80 && raw > refresh * 1.5) jitterFrames++;
    // Ultra reacts on shorter windows. The same pressure signal spaces out
    // reflection updates and reduces distant work while streaming.
    const windowMs = quality.ultra ? 1000 : 2000;
    if (now - sampleStart >= windowMs && sampleCount >= 12) {
      const missed = lateFrames / sampleCount;
      // uneven pacing on a fast display: drive it at half its rate, evenly, before touching resolution
      if (!halfRate && refresh < 1 / 80 && jitterFrames / sampleCount > .2) { halfRate = true; halfNative = refresh; halfSince = now; frameIndex = 0; lastChange = now; }
      // the display slowed down (a 60 Hz monitor, low power mode), or a while has passed: try full rate again
      else if (halfRate && (refresh > halfNative * 1.4 || now - halfSince > halfProbe)) {
        halfProbe = refresh > halfNative * 1.4 ? 30000 : Math.min(240000, halfProbe * 2);
        halfRate = false; frameIndex = 0; starved = 0; lastChange = now;   // a trial window never costs resolution
      }
      healthyWindows = missed < .035 ? healthyWindows + 1 : 0;
      const cap = pixelLimit();
      const floor = quality.ultra && post ? Math.min(cap, scenePixelRatio(ULTRA_FLOOR)) : Math.min(cap, quality.low ? .8 : 1);
      let next = renderScale;
      if (missed > (quality.ultra ? .12 : .23) && now - lastChange > (quality.ultra ? 1200 : 2800)) {
        quality.budget = Math.min(2, quality.budget + 1);
        next = Math.max(floor, renderScale * (quality.ultra ? .9 : .88));
        // already at the floor and still late on a fast display: settle for every second refresh instead
        if (Math.abs(next - renderScale) <= .035 && !halfRate && refresh <= 1 / 120 && ++starved >= 2) { halfRate = true; halfNative = refresh; halfSince = now; starved = 0; next = Math.min(cap, renderScale + .25); quality.budget = Math.max(0, quality.budget - 1); }
      } else if (healthyWindows >= (quality.ultra ? 3 : 4) && now - lastChange > (quality.ultra ? 4000 : 8000)) {
        quality.budget = Math.max(0, quality.budget - 1);
        next = Math.min(cap, renderScale + (quality.ultra ? .06 : .125));
        healthyWindows = 0;
      }
      if (Math.abs(next - renderScale) > (quality.ultra ? .02 : .035)) {
        renderScale = next; applyRenderScale(false); lastChange = now;
      }
      sampleStart = now; sampleCount = lateFrames = jitterFrames = 0;
    }
  }
  if (!document.hidden) drawFrame(dt, advanceSimulation(dt));
  else accumulator = 0;
  if (!Q.has('capture')) requestAnimationFrame(frame);
}

// ---------- start screen ----------
const startEl = document.getElementById('start');
new ResizeObserver(() => {
  const { width, height } = viewportSize();
  if (width === 0 || height === 0 || (width === viewWidth && height === viewHeight)) return;
  if (touch.state.active) clearInput();
  viewWidth = width; viewHeight = height;
  renderScale = Math.min(renderScale, pixelLimit());
  applyRenderScale(true);
  renderer.setSize(width, height, false);
  camera.aspect = width / height; camera.updateProjectionMatrix();
}).observe(document.body);
// The title art and the loading screen dissolve into the running game instead of cutting to it.
function fadeAway(element, ms = 850) {
  if (!element || element.dataset.leaving) return;
  element.dataset.leaving = 'true';
  element.style.pointerEvents = 'none';
  element.style.transition = `opacity ${ms}ms cubic-bezier(.4,0,.2,1)`;
  requestAnimationFrame(() => { element.style.opacity = '0'; });
  setTimeout(() => element.remove(), ms + 50);
}
function begin(event) {
  if (started && startEl.classList.contains('hidden')) return;
  started = true; startEl.classList.add('hidden');
  fadeAway(document.getElementById('openingArt'));
  touch.show(true);
  document.getElementById('hud').classList.remove('hidden');
  // this runs inside the click or key press that starts the drive, which is when a browser lets audio begin
  if (event?.isTrusted && settings.sound && !sound.on && !Q.has('capture')) sound.toggle();
  if (!Q.has('capture') && !Q.has('autostart')) {
    const controls = mode === 'foot' ? 'WASD walk · F enter vehicle · C camera · M map' : 'W/S drive · F get out · C camera · M map · Esc menu';
    hud.toast(touch.state.active ? 'Left thumb moves · drag to look around' : controls, 4);
  }
}
startEl.addEventListener('click', event => { if (event.target.closest('.go, .place.here')) begin(event); });
if ((unified || Q.has('autostart')) && !Q.has('capture')) {
  // Audio may start after any user gesture. The Play click or Enter on the title screen already counts in
  // browsers with sticky activation, so sound starts with the drive. WebKit only resumes a context inside a
  // gesture, so every click or key press (keyboard-only players too) tries again until the context runs.
  const unlock = (event) => {
    if ((event && !event.isTrusted) || !settings.sound) return;   // sound off by choice: N turns it on
    if (!sound.on) sound.toggle(); else sound.wake();
    if (sound.ctx?.state === 'running') { removeEventListener('pointerdown', unlock); removeEventListener('keydown', unlock); }
  };
  addEventListener('pointerdown', unlock);
  addEventListener('keydown', unlock);
  if (navigator.userActivation?.hasBeenActive) unlock();
}

applySettings(settings);
addEventListener('keydown', (e) => { if (!started && boot.ready && (e.code === 'Enter' || e.code === 'Space')) { begin(e); keys.clear(); once.clear(); } });


if (Q.get('cam')) camS.mode = Math.max(0, MODES.findIndex((m) => m.toLowerCase().startsWith(Q.get('cam'))));

// Compile shared programs once and let the district queue upload other geometry on approach.
async function prewarm() {
  const shown = [], unculled = [];
  // the crowd's avatar templates (pooled clones share their materials) stand in front of the camera for
  // this one pass, so their skinned colour and shadow programs exist before the first person spawns
  const guests = new THREE.Group();
  const rigs = A.templates || A.people;   // the legacy rigs, the pedestrian cast and district rigs
  const homes = rigs.map((p) => p.root.position.clone());
  rigs.forEach((p, i) => { p.root.position.set((i % 12 - 6) * 1.1, -1.5, -6 - Math.floor(i / 12) * 1.4); guests.add(p.root); });
  camera.add(guests); scene.add(camera);
  // streamed tiles: one per material is enough for its programs; the rest upload ahead of the camera
  const keepHidden = streaming ? chunks.representatives(camera.position) : null;
  scene.traverse((o) => {
    if (o.userData.districtProxy) return;
    // During streamed startup only representative tiles need an off-screen
    // upload. Other visible geometry follows the actual spawn camera frustum.
    const forceUpload = !keepHidden || keepHidden.has(o);
    if (forceUpload && !o.visible) { o.visible = true; shown.push(o); }
    if (forceUpload && o.frustumCulled && (o.isMesh || o.isPoints || o.isLine)) {
      o.frustumCulled = false; unculled.push(o);
    }
  });
  const previous = renderer.getRenderTarget();
  try {
    await compileForScene(scene);
    if (FADE_MATS.size) {
      const dummyGeo = new THREE.BufferGeometry();
      dummyGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0], 3));
      const fadeGrp = new THREE.Group();
      for (const fm of FADE_MATS) fadeGrp.add(new THREE.Mesh(dummyGeo, fm));
      scene.add(fadeGrp);
      await compileForScene(fadeGrp, scene);
      scene.remove(fadeGrp);
      dummyGeo.dispose();
    }
    renderer.setRenderTarget(sceneTarget);
    renderer.shadowMap.needsUpdate = true;
    await chunks.quietly(() => renderer.render(scene, camera));
  } finally {
    renderer.setRenderTarget(previous);
    for (const o of shown) o.visible = false;
    for (const o of unculled) o.frustumCulled = true;
    rigs.forEach((p, i) => { guests.remove(p.root); p.root.position.copy(homes[i]); });
    camera.remove(guests); scene.remove(camera);
  }
}
updateCamera(.016);
world.treeFocus(camera.position.x, camera.position.z);
world.updateScenery(camera, 0);
if (world.streetTiles) {
  const actor = mode === 'car' ? car : walker;
  loadProgress(.96, 'Loading nearby streets');
  const waitStart = performance.now();
  do {
    chunks.update(camera, 0);
    world.streetTiles.update(chunks.focus, actor);
    if (world.streetTiles.coreReady(camera.position, actor)) break;
    const elapsed = performance.now() - waitStart;
    if (elapsed > 3500) loadProgress(.96, 'Waiting for nearby streets');
    if (elapsed > 90000) startupFailed(new Error('Spawn street tiles could not be loaded'), 'load');
    await new Promise(resolve => setTimeout(resolve, 12));
  } while (true);
}
// The pedestrian cast downloads alongside the boot load. It joins the crowd under the loading screen, so its
// shaders compile in the warm-up below. On a slow link the drive starts after a short wait and the cast joins
// later, dressing only people not drawn up close.
{
  const castReady = streamPedestrians().then((added) => {
    if (added) for (const p of crowd.people) if (!p.av) crowd.dress(p);
    bootMark('cast');
    return added;
  }).catch((error) => { console.warn('[pedestrians]', error); return 0; });
  loadProgress(.965, 'Bringing the streets to life');
  await Promise.race([castReady, new Promise(resolve => setTimeout(resolve, 8000))]);
}
if (Q.get('warm') === '1' || (!isIOS && Q.get('warm') !== '0')) {
  loadProgress(.97, 'Preparing the city');
  await prewarm().catch(startupFailed);
  if (carProbe) {
    carProbe.attach(car);
    for (let face = 0; face < 6; face++) {
      carProbe.update(scene, .1);
      await new Promise(requestAnimationFrame);
    }
  }
  drawFrame(0);
}
bootMark('prewarmed');
if (Q.has('capture') || Q.has('debug')) {
  // deterministic stepping for headless checks (?debug exposes the same handles during normal play)
  window.__step = (dt, keysDown = [], draw = true) => { keys.clear(); keysDown.forEach((c) => keys.add(c)); step(dt,draw); };
  window.__advance = advanceSimulation;
  window.__press = (c) => once.add(c);
  window.__game = { scene, get car() { return car; }, get mode() { return mode; }, traffic, walker, world, weather, camS, camera, renderer, crowd, life, police, get hp() { return hp; }, set hp(v) { hp = v; }, interactions, get jack() { return interactions.active; }, get parked() { return parked; }, fullmap,
    // rx-light: headless camera checks (move the camera, refresh the shadow box, render with post)
    city, ENV, sun, post, sound, get pacing() { return { halfRate, refresh, renderScale }; },
    setSceneryFocus(point) {
      if (!Q.has('capture')) return;
      captureFocus = point ? { ...point, vx: 0, vz: 0, speed: 0 } : null;
      car.group.visible = !point;
      car.setDriven(!point && mode === 'car');
    },
    draw() {
      if (captureFocus) updateSunShadow(captureFocus.x, captureFocus.y, captureFocus.z);
      renderer.shadowMap.needsUpdate = true;
      drawFrame();
    },
    // one display frame of `seconds` through the real play path (blended poses, camera per frame)
    frame(seconds) { cameraInStep = false; drawFrame(seconds, advanceSimulation(seconds)); cameraInStep = Q.has('capture'); } };
}
if (!Q.has('capture')) {
  loadProgress(.985, 'Starting the engine');
  // Resolve and upload the first visible frame while the loading screen is still up.
  step(1 / 60);
  await new Promise(resolve => requestAnimationFrame(resolve));
  last = performance.now();
  requestAnimationFrame(frame);
}
loadProgress(1, 'Ready');
bootMark('ready');
if (unified || Q.has('autostart') || Q.has('capture')) begin();
if (Q.has('capture')) document.getElementById('loading')?.remove();
else fadeAway(document.getElementById('loading'), 1000);

