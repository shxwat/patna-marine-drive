// env-core: fills the shared ENV (src/env/env.js) once per frame from
//   live      real IST now + Open-Meteo current/hourly data (cached / stale / simulated fallbacks)
//   custom    the user's sliders (time, rain, fog, cloud, wind, temp, season)
//   timelapse x60..x3600 from now or a chosen date; Open-Meteo hourly where it covers, else the
//             Patna climate model (labelled per value)
// Everything written to ENV is damped; nothing here allocates per frame.
import { ENV, listeners } from './env.js';
import { sunPosition, moonPosition, moonIllumination, sunTimes, toDir, istParts, istToMs, fmtIST, phaseName, IST_OFFSET } from './astro.js';
import { createLive, sampleHourly } from './live.js';

// Linear lighting and exposure settings shared by the weather-driven render rig.
export const PATNA_LIGHTING = Object.freeze({
  skyFill: 0x6b93c9,
  groundBounce: 0x524538,
  dayExposure: 0.98,
  duskExposure: 1.06,
  nightExposure: 1.02,
});

export function aerialDensity(visibility, haze, gold, night, storm, fog, scale) {
  const measured = Math.min(.02, 2.26 / Math.max(50, visibility));
  return (Math.max(.000105, measured * (.68 + .32 * haze)) + gold * .00011
    + night * .00086 + storm * .0021 + fog * .0012) * scale;
}

const DEG = Math.PI / 180;
const clamp01 = (x) => x < 0 ? 0 : x > 1 ? 1 : x;
const smooth = (a, b, x) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const damp = (cur, target, rate, dt) => cur + (target - cur) * (1 - Math.exp(-rate * dt));
const fin = (v, fallback) => Number.isFinite(v) ? v : fallback;
const hash = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };

// ---------- Patna climate normals (IMD 1991-2020, rounded) for the SIMULATED fallback ----------
//                Jan   Feb   Mar   Apr   May   Jun   Jul   Aug   Sep   Oct   Nov   Dec
const T_MEAN  = [16.4, 19.6, 25.0, 30.0, 32.0, 31.4, 29.6, 29.4, 29.0, 26.6, 21.8, 17.6];
const T_RANGE = [10.5, 11.5, 13.0, 13.0, 11.0,  8.0,  6.0,  5.5,  6.0,  8.5, 11.5, 11.0];
const RH      = [  72,   62,   46,   40,   52,   68,   82,   83,   81,   75,   69,   72];
const CLOUD   = [ .18,  .20,  .18,  .22,  .35,  .62,  .80,  .78,  .66,  .32,  .12,  .14];
const RAINDAY = [ .06,  .07,  .06,  .08,  .16,  .38,  .62,  .58,  .45,  .14,  .02,  .03]; // chance of a rain spell per day
const FOGDAY  = [ .55,  .25,  .03,  .00,  .00,  .00,  .00,  .00,  .00,  .02,  .15,  .50]; // dense morning fog chance
const HAZE    = [ .62,  .52,  .45,  .48,  .45,  .25,  .12,  .12,  .18,  .40,  .66,  .68]; // dust + smoke haze
const WIND    = [ 1.8,  2.3,  2.9,  3.2,  3.0,  2.9,  2.6,  2.3,  2.0,  1.6,  1.4,  1.5]; // m/s
const monthly = (arr, doy) => { // smooth through the month midpoints
  const f = (doy - 15.5) / 30.44, i = Math.floor(f), t = f - i;
  const a = arr[((i % 12) + 12) % 12], b = arr[(((i + 1) % 12) + 12) % 12];
  return a + (b - a) * (t * t * (3 - 2 * t));
};

// Ganga at Patna (Gandhi Ghat gauge): lowest around mid-May, rises with the monsoon to a late
// August / September peak ~6-7 m higher, then recedes through winter. SIMULATED seasonal model.
export function gangaLevel(doy) {
  const low = 135, peak = 248;
  if (doy >= low && doy <= peak) { const t = (doy - low) / (peak - low); return 6.6 * t * t * (3 - 2 * t); }
  const span = 365 - (peak - low), t = ((doy - peak + 365) % 365) / span; // recession, fast then slow
  return 6.6 * Math.pow(1 - t, 2.2);
}

// WMO weather codes -> what the sky is doing
const CODE = {
  rainMin(c) {
    if (c == null) return 0;
    if (c >= 95) return c >= 96 ? .75 : .5;     // thunderstorm (with hail)
    if (c >= 80) return [.25, .5, .85][c - 80] ?? .3;  // rain showers slight/moderate/violent
    if (c >= 61 && c <= 67) return [.18, 0, .4, 0, .75][c - 61] ?? .3; // rain slight/moderate/heavy (+freezing)
    if (c >= 51 && c <= 57) return .08;          // drizzle
    return 0;
  },
  storm: (c) => c == null ? 0 : c === 95 ? .65 : c >= 96 ? 1 : 0,
  fog: (c) => c === 45 ? .7 : c === 48 ? .85 : 0,
  label(c) {
    if (c == null) return '';
    if (c === 0) return 'Clear'; if (c === 1) return 'Mainly clear'; if (c === 2) return 'Partly cloudy'; if (c === 3) return 'Overcast';
    if (c === 45 || c === 48) return 'Fog'; if (c >= 51 && c <= 57) return 'Drizzle'; if (c >= 61 && c <= 67) return 'Rain';
    if (c >= 80 && c <= 82) return 'Rain showers'; if (c >= 95) return 'Thunderstorm'; if (c >= 71 && c <= 77) return 'Snow';
    return 'Code ' + c;
  },
};
// mm/h -> 0..1 intensity (0.5 light ~ .07, 2.5 moderate ~ .3, 10 heavy ~ .76, 20+ ~ 1)
const rainIntensity = (mm) => mm > 0 ? 1 - Math.exp(-mm / 7) : 0;

// ---------- simulated weather from the climate model (deterministic per hour) ----------
function climate(ms, out) {
  const p = istParts(ms, climateParts), doy = p.dayOfYear, hr = p.hour;
  const day = Math.floor((ms + IST_OFFSET) / 86400000);
  // daily max ~14:30, min ~06:00
  const phase = Math.cos((hr - 14.5) / 24 * 2 * Math.PI);
  out.temp = monthly(T_MEAN, doy) + monthly(T_RANGE, doy) * .5 * phase + (hash(day) - .5) * 2;
  out.humidity = Math.min(100, monthly(RH, doy) - phase * 12 + (hash(day + 3) - .5) * 8);
  let cloud = monthly(CLOUD, doy) + (hash(day + 7) - .5) * .35;
  // rain spells: afternoon/evening convection in the monsoon, a few hours long
  const wet = hash(day + 11) < monthly(RAINDAY, doy);
  const start = 13 + hash(day + 13) * 7, len = 1 + hash(day + 17) * 3;
  const into = (hr - start + 24) % 24;
  let mm = 0, code = cloud > .7 ? 3 : cloud > .4 ? 2 : cloud > .15 ? 1 : 0;
  if (wet && into < len) {
    const shape = Math.sin(Math.PI * into / len);
    mm = shape * (2 + hash(day + 19) * 14) * (doy > 150 && doy < 280 ? 1 : .4);
    cloud = Math.max(cloud, .85);
    code = mm > 8 && hash(day + 23) < .5 ? 95 : mm > 6 ? 82 : mm > 2 ? 81 : 80;
  }
  const foggy = hash(day + 29) < monthly(FOGDAY, doy);
  let vis = 9000 - monthly(HAZE, doy) * 5000;
  if (foggy && (hr > 21 || hr < 10.5)) {
    const f = hr > 21 ? smooth(21, 24, hr) * .7 : 1 - smooth(8, 10.5, hr);
    vis = Math.min(vis, 3000 - 2850 * f); if (f > .5) code = 45;
  }
  if (mm > 0) vis = Math.min(vis, 8000 / (1 + mm * .6));
  out.cloud = clamp01(cloud) * 100; out.precipitation = mm; out.rain = mm; out.code = code; out.visibility = vis;
  out.windSpeed = monthly(WIND, doy) * (.6 + .8 * hash(day + 31)) * (1 + .35 * Math.sin((hr - 9) / 24 * 2 * Math.PI)) + (code >= 95 ? 7 : 0);
  out.windDir = (doy > 160 && doy < 280 ? 90 : 285) + (hash(day + 37) - .5) * 80; // monsoon easterlies, winter westerlies (FROM)
  out.gusts = out.windSpeed * 1.8;
  return out;
}
const climateParts = {};

// living-city curves by fractional IST hour (0..1)
function crowdCurve(h) {
  const walk = Math.exp(-(((h - 6.4) / 1.1) ** 2)) * .55;             // morning walkers 5-8
  const day = smooth(8, 11, h) * (1 - smooth(20, 23, h)) * .35;
  const eve = Math.exp(-(((h - 19) / 1.7) ** 2)) * .75;               // evening riverfront 17-21
  return Math.min(1, .05 + walk + day + eve);
}
function trafficCurve(h) {
  const am = Math.exp(-(((h - 10) / 1.2) ** 2)) * .55, pm = Math.exp(-(((h - 18.5) / 1.6) ** 2)) * .6; // 9-11, 17-20
  const day = smooth(6.5, 9, h) * (1 - smooth(21, 23.5, h)) * .45;
  return Math.min(1, .08 + day + am + pm);
}

// ---------- the core ----------
const S = { // raw targets for this frame, before smoothing (reused)
  temp: 26, humidity: 60, cloud: 20, mm: 0, code: 0, vis: 10000, windSpeed: 2, windDir: 270, gusts: 3,
};
const hourly = {}, hourlyAtObs = {}, clim = {}, climObs = {};
const sunOut = {}, moonOut = {}, illum = {}, parts = {};
let dayKey = -1, times = null, labelMinute = -1;

export function createEnvCore(opts = {}) {
  const Q = opts.query || new URLSearchParams(location.search);
  const live = createLive({ autostart: Q.get('live') !== '0' });
  // custom slider settings (hour is IST 0..24, month 1..12)
  const custom = { hour: 16.33, rain: 0, fog: 0, cloud: .15, wind: 2, temp: 28, month: istParts(Date.now()).month, active: false };
  const lapse = { rate: 600, simMs: Date.now(), startMs: Date.now(), paused: false };
  let lastWall = 0, mode = 'live', displayMs = Date.now(), elapsed = 0, nextStrike = 4, strikeT = -1, strikePower = 0, warm = false;
  const sim = { wet: 0, puddle: 0 }; // simulated surface water (state)

  const setMode = (m) => {
    if (m === mode) return;
    if (m === 'custom') seedCustom();
    if (m === 'timelapse') { lapse.simMs = lapse.startMs = displayMs; }
    mode = m; ENV.mode = m;
  };
  function seedCustom() { // start the sliders from what's on screen, so switching never pops
    const p = istParts(displayMs);
    Object.assign(custom, { hour: p.hour, rain: ENV.rain, fog: ENV.fog, cloud: ENV.cloud, wind: ENV.windSpeed, temp: ENV.temp, month: p.month });
  }
  // query: ?mode=live|custom|timelapse (not ?env=, that is the IBL intensity), ?time=day|sunset|night, ?weather=clear|monsoon|fog, ?hour=, ?date=YYYY-MM-DD, ?rate=
  const T0 = Q.get('time'), W0 = Q.get('weather');
  if (Q.get('date')) { const [y, mo, d] = Q.get('date').split('-').map(Number); if (y && mo && d) lapse.startMs = lapse.simMs = displayMs = istToMs(y, mo, d, +(Q.get('hour') ?? 12)); }
  if (Q.get('rate')) lapse.rate = Math.min(3600, Math.max(1, +Q.get('rate') || 600));
  const envQ = Q.get('mode') || (T0 || W0 || Q.has('hour') ? 'custom' : Q.get('date') ? 'timelapse' : 'live');
  if (envQ === 'custom') {
    mode = 'custom'; ENV.mode = 'custom';
    custom.hour = Q.has('hour') ? +Q.get('hour') : T0 === 'night' ? 21.67 : T0 === 'day' ? sunsetHour() - 2.3 : T0 ? sunsetHour() : istParts(Date.now()).hour;
    if (W0) applyPreset(W0);
    if (Q.get('date')) { const mo = +Q.get('date').split('-')[1]; if (mo >= 1 && mo <= 12) custom.month = mo; }   // [wet] ?date= picks the season in custom mode too
    displayMs = customTargetMs();
  } else if (envQ === 'timelapse') { mode = 'timelapse'; ENV.mode = 'timelapse'; }

  function sunsetHour() { const t = sunTimes(Date.now()); return istParts(t.sunset - 12 * 60000).hour; }
  const afternoonHour = () => sunsetHour() - 2.3;
  function applyPreset(name) {
    if (name === 'monsoon') Object.assign(custom, { rain: .72, fog: 0, cloud: .95, wind: 6, temp: 27 });
    else if (name === 'storm') Object.assign(custom, { rain: 1, fog: 0, cloud: 1, wind: 11, temp: 26 });
    else if (name === 'fog') Object.assign(custom, { rain: 0, fog: .85, cloud: .5, wind: .8, temp: 12 });
    else Object.assign(custom, { rain: 0, fog: 0, cloud: .12, wind: 2.2, temp: 29 });
  }
  function customTargetMs() {
    const now = istParts(Date.now(), parts);
    // same IST calendar day as today, but in the chosen month (for season/sun path)
    const day = Math.min(now.day, 28);
    return istToMs(now.year, custom.month, day, 0, 0) + custom.hour * 3600000;
  }

  // warm-start wetness from the real rain of the last 12 h (hourly history), so a rainy morning
  // starts with wet ground instead of drying from zero
  function warmStart(endMs) {
    const h = live.state.reading?.hourly;
    if (!h) return;
    sim.wet = sim.puddle = 0;
    for (let t = endMs - 12 * 3600000; t < endMs; t += 600000) {
      if (!sampleHourly(h, t, hourly)) continue;
      integrateSurface(600, rainIntensity(hourly.precipitation ?? 0), hourly.temp ?? 26, hourly.windSpeed ?? 2, hourly.humidity ?? 60, sunPosition(t, undefined, undefined, sunOut).altitude, (hourly.cloud ?? 30) / 100);
    }
    warm = true;
  }
  // simulated surface water: wets in minutes, dries in 1-4 h depending on sun, wind, heat, humidity
  function integrateSurface(simDt, rain, temp, wind, hum, sunAlt, cloud) {
    const sun = Math.max(0, Math.sin(sunAlt)) * (1 - .7 * cloud);
    const dry = (.00007 + .00045 * sun + .00004 * wind + .00001 * Math.max(0, temp - 15)) * (1.25 - hum / 100);
    const wetUp = rain * .006;
    const k = wetUp + Math.max(1e-6, dry);
    const target = wetUp / k;
    sim.wet = target + (sim.wet - target) * Math.exp(-k * simDt);
    const pTarget = rain > .25 ? smooth(.25, .9, rain) * sim.wet : 0;
    const pk = pTarget > sim.puddle ? .0012 * rain : dry * .55;
    sim.puddle = pTarget + (sim.puddle - pTarget) * Math.exp(-pk * simDt);
  }

  // provenance per value, for the panel: 'measured' | 'forecast' | 'simulated' | 'custom'
  const src = ENV.sources;

  function readWeather(ms) {
    const r = live.state.reading, status = live.refreshStatus();
    if (mode === 'custom') {
      S.temp = custom.temp; S.humidity = 60 + custom.rain * 35 + custom.fog * 30; S.cloud = custom.cloud * 100;
      S.mm = custom.rain > 0 ? -7 * Math.log(1 - Math.min(.995, custom.rain)) : 0;
      S.code = custom.rain > .8 && custom.cloud > .8 ? 95 : custom.fog > .5 ? 45 : custom.rain > .02 ? 63 : custom.cloud > .6 ? 3 : 0;
      S.vis = custom.fog > 0 ? 10000 * Math.pow(1 - custom.fog, 2.2) + 60 : 10000 / (1 + S.mm * .5);
      S.windSpeed = custom.wind; S.windDir = 285; S.gusts = custom.wind * 1.6;
      for (const k in src) src[k] = 'custom';
      ENV.provenance = 'custom';
      return;
    }
    // live now, or time-lapse inside the hourly window
    const hasHourly = r && sampleHourly(r.hourly, ms, hourly);
    // a reading up to 6 h old still drives live mode (badge says STALE past 45 min); older -> climate model
    const nearObs = r && mode === 'live' && Math.abs(ms - r.observedAt) < 6 * 3600000;
    if (nearObs) {
      // the measured current block, advanced between refreshes by the hourly trend
      const trend = hasHourly && sampleHourly(r.hourly, r.observedAt, hourlyAtObs);
      climate(ms, clim);
      if (!trend) climate(r.observedAt, climObs);   // no hourly series: carry the diurnal trend from the climate model
      const adv = (k, cur) => cur == null ? (hasHourly ? hourly[k] : null)
        : trend && hourly[k] != null && hourlyAtObs[k] != null ? cur + (hourly[k] - hourlyAtObs[k])
        : !trend && (k === 'temp' || k === 'humidity') ? cur + (clim[k] - climObs[k]) : cur;
      S.temp = fin(adv('temp', r.temp), clim.temp); S.humidity = fin(adv('humidity', r.humidity), clim.humidity);
      S.cloud = fin(adv('cloud', r.cloud), clim.cloud);
      const cur = r.precipitation ?? ((r.rain ?? 0) + (r.showers ?? 0));
      S.mm = Math.max(0, fin(adv('precipitation', cur), 0));
      S.code = r.code ?? (hasHourly ? hourly.code : null) ?? clim.code;
      S.windSpeed = Math.max(0, fin(adv('windSpeed', r.windSpeed), clim.windSpeed));
      S.windDir = fin(r.windDir ?? (hasHourly ? hourly.windDir : null), clim.windDir);
      S.gusts = fin(adv('gusts', r.gusts), S.windSpeed * 1.7);
      const vis = adv('visibility', r.visibility);
      S.vis = vis == null ? -1 : Math.max(20, vis);   // -1 = unknown: derived below and labelled
      src.temp = r.temp != null ? 'measured' : 'forecast'; src.humidity = src.cloud = src.rain = src.wind = 'measured';
      src.visibility = r.visibility != null ? 'measured' : 'simulated';
      ENV.provenance = status === 'stale' ? 'stale' : 'live';
    } else if (hasHourly) {
      S.temp = fin(hourly.temp, 26); S.humidity = fin(hourly.humidity, 60); S.cloud = fin(hourly.cloud, 20);
      S.mm = Math.max(0, fin(hourly.precipitation, 0)); S.code = hourly.code ?? 0;
      S.windSpeed = fin(hourly.windSpeed, 2); S.windDir = fin(hourly.windDir, 270); S.gusts = fin(hourly.gusts, S.windSpeed * 1.7);
      S.vis = hourly.visibility == null ? -1 : Math.max(20, hourly.visibility);
      const kind = ms <= (r.observedAt ?? Date.now()) ? 'measured' : 'forecast';
      src.temp = src.humidity = src.cloud = src.rain = src.wind = kind; src.visibility = S.vis < 0 ? 'simulated' : kind;
      ENV.provenance = mode === 'timelapse' ? 'live' : status === 'stale' ? 'stale' : 'live';
    } else {
      climate(ms, clim);
      S.temp = clim.temp; S.humidity = clim.humidity; S.cloud = clim.cloud; S.mm = clim.precipitation; S.code = clim.code;
      S.windSpeed = clim.windSpeed; S.windDir = clim.windDir; S.gusts = clim.gusts; S.vis = clim.visibility;
      for (const k in src) src[k] = 'simulated';
      ENV.provenance = 'simulated';
    }
    src.wetness = src.puddles = src.waterLevel = src.crowd = src.traffic = src.haze = 'simulated';
  }

  // -------- per-frame update --------
  function updateEnv(dtReal) {
    dtReal = fin(dtReal, 0);
    // tab was hidden / long stall (the game loop skips hidden frames, so also check the wall clock)
    const wall = performance.now(), gap = lastWall ? (wall - lastWall) / 1000 : 0; lastWall = wall;
    const big = dtReal > .5 || gap > 2;
    const dt = Math.min(dtReal, .1);
    elapsed += dt; ENV.t = elapsed;

    // 1. the instant
    let targetMs;
    if (mode === 'live') targetMs = Date.now();
    else if (mode === 'custom') targetMs = customTargetMs();
    else {
      if (!lapse.paused) lapse.simMs += Math.min(dtReal, .25) * lapse.rate * 1000; // rate = sim seconds per real second
      targetMs = lapse.simMs;
    }
    const diff = targetMs - displayMs;
    // smooth sweep through the sky on slider / mode changes; snap for time-lapse, resumes, >1 day jumps
    if (mode === 'timelapse' || big || Math.abs(diff) > 86400000 || Math.abs(diff) < 50 || !Number.isFinite(displayMs)) displayMs = targetMs;
    else displayMs += diff * (1 - Math.exp(-2.6 * dt));
    const ms = displayMs;
    ENV.time.date.setTime(ms);
    ENV.time.rate = mode === 'timelapse' ? (lapse.paused ? 0 : lapse.rate) : 1;
    const p = istParts(ms, ENV.time.ist);
    const minute = Math.floor(ms / 60000);
    if (minute !== labelMinute) { labelMinute = minute; ENV.time.label = fmtIST(ms); }

    // 2. astronomy
    sunPosition(ms, undefined, undefined, sunOut);
    moonPosition(ms, undefined, undefined, moonOut);
    moonIllumination(ms, illum);
    const key = Math.floor((ms + IST_OFFSET) / 86400000);
    if (key !== dayKey) { dayKey = key; times = sunTimes(istToMs(p.year, p.month, p.day, 12)); }
    const sun = ENV.sun, moon = ENV.moon;
    sun.altitude = sunOut.altitude; sun.azimuth = sunOut.azimuth; toDir(sun.altitude, sun.azimuth, sun.dir);
    sun.sunrise = times.sunrise; sun.sunset = times.sunset; sun.solarNoon = times.solarNoon; sun.dawn = times.dawn; sun.dusk = times.dusk;
    sun.daylight = smooth(-1 * DEG, 6 * DEG, sun.altitude);
    sun.twilight = smooth(-12 * DEG, -.5 * DEG, sun.altitude) * (1 - smooth(2 * DEG, 14 * DEG, sun.altitude));
    moon.altitude = moonOut.altitude; moon.azimuth = moonOut.azimuth; toDir(moon.altitude, moon.azimuth, moon.dir);
    moon.phase = illum.phase; moon.illumination = illum.fraction; moon.name = phaseName(illum.phase);

    // 3. weather targets
    readWeather(ms);
    const sdt = mode === 'timelapse' ? dt * Math.max(1, ENV.time.rate) : mode === 'custom' ? dt * 90 : dt;
    // damping rates (per real second). In time-lapse the hourly data itself moves fast, so follow it closely.
    const r1 = mode === 'timelapse' ? 4 : .8, r2 = mode === 'timelapse' ? 4 : .45;
    // first seconds (loading, first fetch) and resumes after a hidden tab: jump, don't sweep
    const snap = (big && mode === 'live') || elapsed < 3 ? 60 : 1;
    const rainT = Math.max(rainIntensity(S.mm), mode === 'custom' ? 0 : CODE.rainMin(S.code) * (S.mm > 0 || S.code >= 51 ? 1 : 0));
    const stormT = mode === 'custom' ? smooth(.65, .95, custom.rain) * smooth(.6, .9, custom.cloud) : CODE.storm(S.code) * Math.max(.4, rainT);
    // visibility: measured when available; else from fog/rain/humidity (labelled simulated)
    const doy = p.dayOfYear;
    let vis = S.vis;
    if (vis < 0) vis = S.humidity > 95 && sun.altitude < 15 * DEG ? 800 : 10000 * (1 - .55 * monthly(HAZE, doy)) / (1 + S.mm * .5);
    const fogCode = mode === 'custom' ? custom.fog : CODE.fog(S.code);
    // fog = humid low visibility; dry low visibility is haze (dust/smoke)
    const humidFog = smooth(70, 95, S.humidity) * smooth(2500, 300, vis);
    const fogT = mode === 'custom' ? custom.fog : Math.max(fogCode, humidFog);
    const hazeT = clamp01(monthly(HAZE, doy) * .55 + smooth(12000, 3000, vis) * .45 * (1 - fogT) + (S.humidity > 80 ? .08 : 0)) * (1 - rainT * .6);

    ENV.temp = damp(ENV.temp, S.temp, r2 * snap, dt);
    ENV.humidity = damp(ENV.humidity, S.humidity / 100, r2 * snap, dt);
    ENV.cloud = damp(ENV.cloud, clamp01(S.cloud / 100), r1 * .6 * snap, dt);
    ENV.rain = damp(ENV.rain, rainT, r1 * .7 * snap, dt);
    ENV.rainMm = damp(ENV.rainMm, S.mm, r1 * snap, dt);
    ENV.storm = damp(ENV.storm, stormT, r1 * .5 * snap, dt);
    ENV.fog = damp(ENV.fog, fogT, r2 * .6 * snap, dt);
    ENV.visibility = damp(ENV.visibility, Math.min(vis, 30000), r2 * snap, dt);
    ENV.haze = damp(ENV.haze, hazeT, r2 * .5 * snap, dt);
    ENV.windSpeed = damp(ENV.windSpeed, S.windSpeed, r1 * snap, dt);
    ENV.gusts = damp(ENV.gusts, S.gusts, r1 * snap, dt);
    ENV.code = S.code; ENV.condition = CODE.label(S.code) || (ENV.cloud > .7 ? 'Overcast' : 'Clear');
    // wind: FROM direction (met) -> TOWARDS vector in world frame (x north, z east); damp the vector
    const to = (S.windDir + 180) * DEG;
    ENV.wind[0] = damp(ENV.wind[0], Math.cos(to) * S.windSpeed, r1 * snap, dt);
    ENV.wind[1] = damp(ENV.wind[1], Math.sin(to) * S.windSpeed, r1 * snap, dt);
    ENV.windDir = Math.atan2(ENV.wind[1], ENV.wind[0]);
    // heat haze: hot, sunny, dry ground
    ENV.heatHaze = damp(ENV.heatHaze, smooth(32, 40, ENV.temp) * smooth(10 * DEG, 35 * DEG, sun.altitude) * (1 - ENV.cloud * .8) * (1 - smooth(.1, .4, sim.wet)), r2, dt);

    // 4. simulated surface water + seasonal river
    if (!warm && mode === 'live' && live.state.reading?.hourly) warmStart(ms);
    integrateSurface(Math.min(sdt, 3600), ENV.rain, ENV.temp, ENV.windSpeed, ENV.humidity * 100, sun.altitude, ENV.cloud);
    ENV.wetness = damp(ENV.wetness, sim.wet, 3, dt);
    ENV.puddles = damp(ENV.puddles, sim.puddle, 3, dt);
    const lvl = mode === 'custom' ? gangaLevel(Math.round((custom.month - .5) * 30.44)) : gangaLevel(doy);
    ENV.waterLevel = damp(ENV.waterLevel, lvl, mode === 'live' && !big ? .5 : 3, dt);
    ENV.traction = 1 - .3 * smooth(.05, .6, ENV.wetness) - .12 * ENV.puddles;

    // 5. living city
    const darkness = 1 - smooth(-3 * DEG, 8 * DEG, sun.altitude);   // Patna's street lights come on by timer around sunset, not at full dark
    ENV.lightsOn = damp(ENV.lightsOn, clamp01(Math.max(darkness, ENV.storm * .8, ENV.fog * .7, smooth(.75, 1, ENV.cloud) * ENV.rain * .6)), 1.5 * snap, dt);
    const hr = p.hour, weatherDamp = 1 - .75 * smooth(.05, .6, ENV.rain) - .4 * ENV.storm;
    const heat = 1 - .45 * smooth(36, 43, ENV.temp) * smooth(10, 13, hr) * (1 - smooth(16, 18, hr));
    ENV.crowdLevel = damp(ENV.crowdLevel, clamp01(crowdCurve(hr) * Math.max(.1, weatherDamp) * heat * (1 - .4 * ENV.fog)), r2, dt);
    ENV.trafficLevel = damp(ENV.trafficLevel, clamp01(trafficCurve(hr) * (1 - .3 * smooth(.2, .8, ENV.rain)) * (1 - .25 * ENV.fog)), r2, dt);

    // 6. lightning (real seconds; thunder at the speed of sound)
    ENV.lightning = 0;
    if (ENV.storm > .08) {
      nextStrike -= dt;
      if (nextStrike <= 0) {
        const dist = 600 + 7400 * Math.pow(Math.random(), 1.4);   // metres
        strikePower = Math.min(1, 1.6 * ENV.storm * (1.2 - dist / 9000));
        strikeT = 0;
        // at = when the thunder is HEARD, on the performance.now()/1000 clock (what env-audio reads)
        ENV.thunderQueue.push({ at: performance.now() / 1000 + dist / 343, power: strikePower, dist });
        nextStrike = (7 + Math.random() * 22) / (.4 + ENV.storm);
      }
    } else nextStrike = Math.max(nextStrike, 3);
    if (strikeT >= 0) { // a few return strokes, then decay
      strikeT += dt;
      const s = strikeT;
      ENV.lightning = s > .55 ? 0 : Math.min(1, strikePower * Math.max(0, Math.sin(s * 47) * Math.exp(-s * 5.5) + (s < .06 ? .6 : 0) + (s > .18 && s < .24 ? .5 : 0)));
      if (s > .55) strikeT = -1;
    }
    const nowS = performance.now() / 1000; // prune only entries well past due (audio ignores > 10 s overdue)
    for (let i = ENV.thunderQueue.length - 1; i >= 0; i--) if (ENV.thunderQueue[i].at < nowS - 12) ENV.thunderQueue.splice(i, 1);

    // 7. data summary + stuck-NaN guard
    const rd = live.state.reading;
    ENV.data = rd ? dataView(rd) : null;
    ENV.live.status = live.state.status; ENV.live.error = live.state.error; ENV.live.nextAt = live.state.nextAt; ENV.live.storage = live.state.storage;
    ENV.timelapse.rate = lapse.rate; ENV.timelapse.paused = lapse.paused; ENV.timelapse.startMs = lapse.startMs;
    guard();
    ENV.driven = true;   // env-life: city systems follow ENV once the core is filling it (field declared on env-life)
    for (const f of listeners) f(ENV);
    return ENV;
  }

  const view = {};
  let viewOf = -1, viewDay = -1;
  function dataView(r) {
    const today = istParts(Date.now(), parts).day;
    if (viewOf === r.fetchedAt && viewDay === today) return view;
    viewOf = r.fetchedAt; viewDay = today;
    view.fetchedAt = r.fetchedAt; view.observedAt = r.observedAt; view.temp = r.temp; view.humidity = r.humidity;
    view.rain = r.precipitation; view.cloud = r.cloud; view.windSpeed = r.windSpeed; view.windDir = r.windDir; view.gusts = r.gusts;
    view.visibility = r.visibility; view.code = r.code; view.isDay = r.isDay;
    view.sunrise = r.sunrise?.[0] ?? null; view.sunset = r.sunset?.[0] ?? null;
    if (r.sunrise) { const i = r.sunrise.findIndex(t => Math.abs(t - Date.now()) < 86400000 && new Date(t + IST_OFFSET).getUTCDate() === today); if (i >= 0) { view.sunrise = r.sunrise[i]; view.sunset = r.sunset[i]; } }
    return view;
  }

  const DEFAULTS = { temp: 26, humidity: .6, cloud: .2, rain: 0, rainMm: 0, storm: 0, fog: 0, visibility: 10000, haze: .3, heatHaze: 0, windSpeed: 2, windDir: 0, gusts: 3, wetness: 0, puddles: 0, waterLevel: 0, lightning: 0, lightsOn: 0, crowdLevel: 1, trafficLevel: 1, traction: 1 };
  let nanCount = 0;
  function guard() {
    let bad = false;
    for (const k in DEFAULTS) if (!Number.isFinite(ENV[k])) { ENV[k] = DEFAULTS[k]; bad = true; }
    if (!Number.isFinite(ENV.wind[0]) || !Number.isFinite(ENV.wind[1])) { ENV.wind[0] = ENV.wind[1] = 0; bad = true; }
    for (const v of [ENV.sun.dir, ENV.moon.dir]) if (!v.every(Number.isFinite)) { v[0] = 0; v[1] = 1; v[2] = 0; bad = true; }
    if (!Number.isFinite(sim.wet) || !Number.isFinite(sim.puddle)) { sim.wet = sim.puddle = 0; bad = true; }
    if (!Number.isFinite(displayMs)) { displayMs = Date.now(); bad = true; }
    if (bad && nanCount++ < 3) console.warn('env: non-finite value reset to default');
  }

  return {
    updateEnv, live, custom, lapse,
    get mode() { return mode; }, setMode, sunsetHour, afternoonHour,
    preset(name) { if (mode !== 'custom') setMode('custom'); applyPreset(name); },
    setCustom(k, v) { if (mode !== 'custom') setMode('custom'); custom[k] = v; },
    setRate(r) { lapse.rate = Math.min(3600, Math.max(60, r)); },
    lapseFrom(ms) { displayMs = ms; mode = 'custom'; setMode('timelapse'); lapse.startMs = lapse.simMs = ms; },
    get displayMs() { return displayMs; },
    dispose() { live.dispose(); },
  };
}
