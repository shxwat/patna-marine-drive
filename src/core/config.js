// World layout. The road runs along Z. +X is the river (Ganga) side, -X is the city side.
// India drives on the left: +Z traffic uses the river-side carriageway (x > 0), -Z traffic the city side.
export const ZEND = 1500;                 // roundabout centres at z = ±ZEND
export const MED = 1.5;                   // half median width
export const CW_IN = 1.5, CW_OUT = 12.5;  // carriageway spans |x| 1.5 .. 12.5
export const LANE_X = [3.55, 7.25];       // lane centres (0 = fast lane by the median); 2 lanes + paved shoulder each way
export const RING_IN = 22, RING_OUT = 34; // roundabout carriageway radii
export const RING_R = [24.5, 29.0];
export const ROAD_END = ZEND - 28;        // straight carriageway ends (overlaps ring)
export const MEDIAN_END = ZEND - 36;
export const PROM_OUT = 22;               // river-side promenade railing
export const CITY_FP = -16;               // city footpath outer edge
export const CITY_WALL = -25;             // low boundary wall on city side
export const EAST_STUB = 530;
export const STUB_LEN = 260;              // road stub beyond each roundabout
export const stubLength = (z) => z > 0 ? EAST_STUB : STUB_LEN;
export const EMB = 10;                    // road sits on an embankment this high above the city and the floodplain
export const SLOPE_R = 22 + EMB * 2.2;    // river-side stone slope foot (x)
export const SLOPE_C = -16.3 - EMB * 2;   // city-side grass slope foot (x)
export const WATER_X = 175;               // Ganga edge beyond the sandy floodplain (x)
export const WATER_Y = -EMB - 0.7;
export const VIADUCT_START = -175;        // compressed alignment, starting near A.N. Sinha Institute
export function shoreAt(z) {
  return WATER_X + 22 + Math.sin(z * 0.0055 + 0.8) * 22 + Math.sin(z * 0.016) * 9;
}
function floodGrade(x, z) {
  const t = Math.max(0, (x - SLOPE_R) / (shoreAt(z) - SLOPE_R));
  const ripples = Math.sin(z * 0.048 + x * 0.07) * 0.13 * Math.max(0, 1 - t);
  return Math.max(WATER_Y - 1.0, -EMB - t * 0.7 - Math.max(0, t - 1) * 2.4 + ripples);
}
export const DIARA_POOLS = [
  [122,-952,18,29], [138,-878,13,25], [127,126,18,36], [134,214,20,30], [129,1321,17,36],
].map(([x,z,rx,rz])=>({x,z,rx,rz,y:floodGrade(x,z)-.26}));

export function poolRadius(x,z,pool) {
  const u=(x-pool.x)/pool.rx, v=(z-pool.z)/pool.rz;
  if (Math.abs(u)>1.55 || Math.abs(v)>1.55) return 2;
  const a=Math.atan2(v,u);
  return Math.hypot(u,v)/(1+.20*Math.sin(a*3+pool.z*.031)+.095*Math.sin(a*5+pool.x));
}

export function floodHeight(x,z) {
  let y=floodGrade(x,z);
  for (const pool of DIARA_POOLS) {
    const r=poolRadius(x,z,pool);
    const by=pool.y-.54+.85*r*r;
    if (r<1.28) y=Math.min(y,by);
  }
  return y;
}

export const GHAT_STEP = 0.34, GHAT_RUN = 0.72, GHAT_N = Math.ceil((EMB + 0.18) / 0.34);

export const ZONES = [   // real order, west -> east
  { z: -1500, name: 'Digha Golambar · JP Setu' },
  { z: -1080, name: 'Kurji' },
  { z: -820, name: 'LCT Ghat' },
  { z: -600, name: 'Collectorate Ghat' },
  { z: -200, name: 'Gandhi Maidan' },
  { z: 90, name: 'PMCH · Kali Ghat' },
  { z: 380, name: 'Gandhi Ghat · NIT' },
  { z: 900, name: 'Krishna Ghat' },
  { z: 1500, name: 'Gai Ghat · Gandhi Setu' },
  { z: 1910, name: 'Didarganj approach' },
];
export function zoneAt(z, x = 0) {
  if (x < -20 && x > PMCH_RAMP.end && Math.abs(z - pmchZ(x)) < PMCH_RAMP.halfWidth + 1) return 'PMCH access ramp';
  if (Math.abs(z + ZEND) < 20 && x > 60) return 'JP Setu → Sonpur';
  if (Math.abs(z + ZEND) < 20 && x < -60) return 'Atal Path → R Block';
  if (z < -ZEND - RING_OUT && Math.abs(x) < 12) return 'Patli Path → AIIMS';
  if (Math.abs(z - (ZEND - 64)) < 30 && (x > 60 || x < -60)) return 'Mahatma Gandhi Setu';
  let best = ZONES[0];
  for (const zn of ZONES) if (Math.abs(zn.z - z) < Math.abs(best.z - z)) best = zn;
  return best.name;
}

// Ghats: wide steps down to the river (railing opens here).
export const GHATS = [
  { z: -600, len: 40, name: 'COLLECTORATE GHAT' },
  { z: 380, len: 46, name: 'GANDHI GHAT' },
  { z: -824, len: 26, name: 'LCT GHAT', access: true },
];
// Night market stretch on the promenade.
export const MARKET = [-1400, -745];
export const MARKET_BAYS = [[-1395, -1260], [-1150, -1100], [-990, -770], [-642, -630], [327, 352]];
export const PARKING_BAYS = [[-1422, -1398], [-1190, -1152], [-955, -910], [-866, -848], [-699, -650]];

// Floodplain life below each ghat: a row of small stalls on the sand and a drift patch further out.
export const SAND_STALLS = [];
for (const g of GHATS.filter((g) => !g.access)) for (const s of [-1, 1]) for (let i = 0; i < 4; i++) SAND_STALLS.push({ x: SLOPE_R + 13 + (i % 2) * 0.6, z: g.z + s * (g.len / 2 + 3 + i * 5.2), yaw: -Math.PI / 2, g });
export const DRIFT = [
  { x: SLOPE_R + 58, z: GHATS[0].z + 95, r: 11, car: 'Thar', dir: 1 },
  { x: SLOPE_R + 52, z: GHATS[1].z - 100, r: 10, car: 'Fortuner', dir: -1 },
  { x: SLOPE_R + 70, z: GHATS[1].z - 70, r: 9, car: 'Thar', dir: 1 },
];
// Traffic-police checkpoints: barricades on the shoulders + cones, a police Bolero parked.
export const CHECKPOINTS = [-730, 610];

// ---------- real connections at the two ends ----------
// Digha roundabout (west, z = -ZEND): four arms like the real one.
//   +z Ganga Path, +x JP Setu (Digha–Sonpur rail-cum-road bridge: road on top of a steel truss, railway inside),
//   -x Atal Path flyover toward R Block, -z compressed Patli Path approach toward AIIMS.
export const JP_HW = 5.6;                 // half width of the JP Setu road deck (2 lanes + kerbs)
export const JP_DECK = 10;                // road level on the truss (embankment top = 0, river = WATER_Y)
export const JP_TRUSS0 = 300;             // truss starts here; the approach viaduct climbs from the ring
export const JP_END = 2250;               // drivable end (far bank barricade)
export const JP_LANE = 2.0;               // lane centre offset from the deck centre
export const jpY = (x) => { if (x <= 40) return 0; if (x >= JP_TRUSS0) return JP_DECK; const t = (x - 40) / (JP_TRUSS0 - 40); return JP_DECK * t * t * (3 - 2 * t); };
export const ATAL_HW = 8.2;               // Atal Path flyover half width (2+2 lanes, median)
export const ATAL_END = -1150;
export const ATAL_LANE = 3.6;
// Gai Ghat (east): Mahatma Gandhi Setu crosses high over the road, steel through-trusses over the river.
export const SETU_Z = ZEND - 64;
export const SETU_DECK = 13.2;
export const SETU_LANE = 5.4;             // carriageway centres at SETU_Z -/+ 5.4 (two separate bridges)
export const SETU_FOOT = -430;            // ramp lands in the city here
export const setuY = (x) => { if (x >= 40) return SETU_DECK; if (x <= SETU_FOOT) return -EMB; const t = (x - SETU_FOOT) / (40 - SETU_FOOT); return -EMB + (SETU_DECK + EMB) * t * t * (3 - 2 * t); };


export const PMCH_RAMP = {
  from: -12.9, end: -207, z: 92, halfWidth: 3.8,
};

export function pmchZ(x) {
  const t = unitInterval((PMCH_RAMP.from - x) / (PMCH_RAMP.from - PMCH_RAMP.end));
  return PMCH_RAMP.z + t * 78 - 22 * Math.sin(t * Math.PI);
}

function unitInterval(t) { return Math.max(0, Math.min(1, t)); }

export function pmchY(x) {
  const t = unitInterval((PMCH_RAMP.from - x) / (PMCH_RAMP.from - PMCH_RAMP.end));
  return -EMB * t * t * (3 - 2 * t);
}
