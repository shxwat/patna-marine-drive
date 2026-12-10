// Offline synthesis of every ambience sample: noise beds, rain drop textures, birds, insects, frogs,
// dogs, water lapping and oars. Rendered once into AudioBuffers when sound is first enabled
// (no recordings, nothing downloaded). Event buffers use a low sample rate to keep init cheap.
const TAU = Math.PI * 2;

// small deterministic PRNG so a session sounds the same each load (mulberry32)
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const buf = (ctx, sec, rate, ch = 1) => ctx.createBuffer(ch, Math.max(1, Math.round(sec * rate)), rate);
const normalize = (d, peak = 0.9) => { let m = 0; for (let i = 0; i < d.length; i++) m = Math.max(m, Math.abs(d[i])); if (m > 0) { const k = peak / m; for (let i = 0; i < d.length; i++) d[i] *= k; } };
// make a looped buffer seamless: crossfade the tail into the head
const loopFade = (d, n) => { n = Math.min(n, d.length >> 2); for (let i = 0; i < n; i++) { const k = i / n; d[i] = d[i] * k + d[d.length - n + i] * (1 - k); } return d; };
const loopCut = (ctx, d, rate, n) => { loopFade(d, n); const b = buf(ctx, (d.length - n) / rate, rate); b.getChannelData(0).set(d.subarray(0, d.length - n)); return b; };

// ---------------------------------------------------------------- noise beds (stereo, decorrelated)
export function noiseBeds(ctx) {
  const R = rng(11), rate = ctx.sampleRate, sec = 4, n = Math.round(rate * sec), x = 2048;
  const make = (kind) => {
    const b = buf(ctx, (n) / rate, rate, 2);
    for (let c = 0; c < 2; c++) {
      const d = new Float32Array(n + x);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, br = 0;
      for (let i = 0; i < d.length; i++) {
        const w = R() * 2 - 1;
        if (kind === 'white') d[i] = w;
        else if (kind === 'pink') { // Paul Kellet's pink filter
          b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852;
          b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
          d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11; b6 = w * 0.115926;
        } else { br = (br + 0.02 * w) / 1.02; d[i] = br * 3.5; }
      }
      loopFade(d, x); normalize(d, 0.8);
      b.getChannelData(c).set(d.subarray(0, n));
    }
    return b;
  };
  return { white: make('white'), pink: make('pink'), brown: make('brown') };
}

// ---------------------------------------------------------------- rain drop textures (loops)
// surface: 'road' = splats on asphalt, 'water' = Minnaert bubbles on the river, 'leaf' = soft taps on
// leaves and earth, 'roof' = drumming on a car roof / tin canopy (modal resonator bank)
export function rainDrops(ctx, surface, perSec, seed) {
  const R = rng(seed), rate = 24000, sec = 5, extra = 2400, n = rate * sec + extra, d = new Float32Array(n);
  const count = Math.round(perSec * sec);
  const modes = surface === 'roof' ? [[182, 0.16, 1], [395, 0.09, 0.7], [688, 0.05, 0.55], [1130, 0.03, 0.4], [1720, 0.02, 0.3]] : null;
  for (let k = 0; k < count; k++) {
    const t0 = Math.floor(R() * rate * sec), a = Math.pow(R(), 2.2) * (0.4 + R() * 0.6);
    if (surface === 'water') {
      // a drop hitting water: tiny click then an upward-chirping bubble (Minnaert resonance)
      const f0 = 900 + R() * 2600, dec = 0.004 + R() * 0.012, L = Math.round(rate * dec * 6);
      let ph = 0;
      for (let i = 0; i < L && t0 + i < n; i++) { const t = i / rate, f = f0 * (1 + t * 40); ph += TAU * f / rate; d[t0 + i] += a * Math.sin(ph) * Math.exp(-t / dec) * (R() < 0.5 ? 1 : 0.9); }
      for (let i = 0; i < 40 && t0 + i < n; i++) d[t0 + i] += a * 0.35 * (R() * 2 - 1) * Math.exp(-i / 8);
    } else if (surface === 'roof') {
      const L = Math.round(rate * 0.18), j = 0.85 + R() * 0.3;
      for (const [f, dec, g] of modes) { const ff = f * j, ph0 = R() * TAU; for (let i = 0; i < L && t0 + i < n; i++) { const t = i / rate; d[t0 + i] += a * g * Math.sin(ph0 + TAU * ff * t) * Math.exp(-t / dec * (0.8 + a)); } }
      for (let i = 0; i < 30 && t0 + i < n; i++) d[t0 + i] += a * 0.8 * (R() * 2 - 1) * Math.exp(-i / 5);
    } else {
      // splat: band-limited noise burst (road brighter and shorter, leaves softer and duller)
      const road = surface === 'road', L = Math.round(rate * (road ? 0.012 : 0.03)), lp = road ? 0.55 : 0.18;
      let y = 0;
      for (let i = 0; i < L && t0 + i < n; i++) { y += lp * ((R() * 2 - 1) - y); d[t0 + i] += a * y * Math.exp(-i / (L * 0.25)) * (road ? 1.6 : 2.4); }
    }
  }
  normalize(d, 0.85);
  return loopCut(ctx, d, rate, extra);
}

// ---------------------------------------------------------------- bird calls (one-shots)
// Calls are built from tonal "syllables": a frequency contour, an amplitude envelope and a timbre
// (harmonics, FM, noise). Shapes follow published spectrograms of each species' common call.
function syllable(d, rate, R, t0, dur, f0, f1, o = {}) {
  const n0 = Math.round(t0 * rate), L = Math.round(dur * rate), harm = o.harm || [1], fm = o.fm || 0, fmr = o.fmr || 30;
  const rasp = o.rasp || 0, curve = o.curve ?? 1, amp = o.amp ?? 1, att = o.att ?? 0.12, trill = o.trill || 0, tr = o.tr || 0;
  let ph = 0, nz = 0;
  for (let i = 0; i < L && n0 + i < d.length; i++) {
    const u = i / L, t = i / rate;
    const f = f0 + (f1 - f0) * Math.pow(u, curve) + fm * Math.sin(TAU * fmr * t);
    ph += TAU * f / rate;
    let s = 0; for (let h = 0; h < harm.length; h++) s += harm[h] * Math.sin(ph * (h + 1));
    if (rasp) { nz += 0.3 * ((R() * 2 - 1) - nz); s *= 1 + rasp * nz * 3; }
    let env = Math.min(1, u / att) * Math.min(1, (1 - u) / 0.25);
    if (trill) env *= 0.5 + 0.5 * Math.sin(TAU * trill * t) ** 2 * (1 - tr) + tr;
    d[n0 + i] += amp * s * env;
  }
}

export function birdCalls(ctx) {
  const R = rng(77), rate = 24000, out = {};
  const make = (name, sec, draw, variants = 3) => {
    out[name] = [];
    for (let v = 0; v < variants; v++) { const b = buf(ctx, sec, rate), d = b.getChannelData(0); draw(d, v); normalize(d, 0.9); out[name].push(b); }
  };
  const r = (a, b) => a + R() * (b - a);
  // House crow: 2-4 harsh nasal "kaaw", ~0.3 s, fundamental ~600 Hz, rich harmonics, slight fall
  make('crow', 1.8, (d) => {
    const k = 2 + Math.floor(R() * 3); let t = 0.02;
    for (let i = 0; i < k; i++) { const dur = r(0.22, 0.34), f = r(560, 700); syllable(d, rate, R, t, dur, f, f * 0.86, { harm: [0.5, 1, 0.8, 0.6, 0.45, 0.3, 0.2], rasp: 0.55, curve: 1.6, att: 0.08 }); t += dur + r(0.12, 0.25); }
  });
  // Common myna: a varied medley of gurgles, whistles, clicks and croaks
  make('myna', 2.2, (d) => {
    let t = 0.02; const k = 5 + Math.floor(R() * 5);
    for (let i = 0; i < k; i++) {
      const kind = R(), dur = r(0.06, 0.2);
      if (kind < 0.35) syllable(d, rate, R, t, dur, r(1500, 3200), r(1800, 3800), { harm: [1, 0.2], fm: r(80, 300), fmr: r(20, 60) });
      else if (kind < 0.6) syllable(d, rate, R, t, dur * 1.3, r(700, 1000), r(500, 800), { harm: [0.6, 1, 0.6, 0.3], rasp: 0.6, amp: 0.8 });
      else if (kind < 0.8) syllable(d, rate, R, t, 0.02, r(3000, 4500), r(2000, 3000), { harm: [1], att: 0.05, amp: 0.9 });
      else syllable(d, rate, R, t, dur, r(2400, 3000), r(1200, 1600), { harm: [1, 0.15], curve: 0.7 });
      t += dur + r(0.03, 0.14); if (t > 2) break;
    }
  });
  // Red-vented bulbul: cheery liquid 3-4 note phrase, ~1.8-3 kHz glides
  make('bulbul', 1.2, (d) => {
    let t = 0.02; const k = 3 + Math.floor(R() * 2);
    for (let i = 0; i < k; i++) { const dur = r(0.08, 0.16), a = r(1700, 2600), b = a * r(0.8, 1.35); syllable(d, rate, R, t, dur, a, b, { harm: [1, 0.12, 0.05], fm: 40, fmr: 45, curve: 0.8 }); t += dur + r(0.04, 0.09); }
  });
  // Black kite: thin whinnying "ewe-wir-r-r-r", descending trill ~2.5-3.5 kHz
  make('kite', 1.8, (d) => {
    syllable(d, rate, R, 0.02, 0.35, r(3000, 3400), r(3400, 3700), { harm: [1, 0.1], curve: 0.6 });
    syllable(d, rate, R, 0.42, r(0.9, 1.2), r(3300, 3600), r(2300, 2700), { harm: [1, 0.08], fm: 120, fmr: 13, trill: 13, tr: 0.15 });
  }, 2);
  // Dog bark (distant, city side): short noisy bursts with formants, 1-3 woofs
  make('dog', 1.6, (d) => {
    const k = 1 + Math.floor(R() * 3); let t = 0.02;
    for (let i = 0; i < k; i++) { const f = r(330, 520); syllable(d, rate, R, t, r(0.1, 0.16), f * 1.2, f * 0.8, { harm: [1, 0.9, 0.7, 0.5, 0.35, 0.2], rasp: 0.9, att: 0.05, curve: 0.5 }); t += r(0.3, 0.5); }
  }, 2);
  return out;
}

// ---------------------------------------------------------------- loops: crickets, frogs, parakeet roost
export function insectLoops(ctx) {
  const R = rng(5), rate = 24000, r = (a, b) => a + R() * (b - a);
  // field crickets: 3-4 pulse chirps at ~4.5 kHz; several individuals at their own rates
  const cr = new Float32Array(rate * 6 + 2400);
  for (let ind = 0; ind < 5; ind++) {
    const f = r(4200, 5200), per = r(0.42, 0.75), pulses = 3 + Math.floor(R() * 2), amp = r(0.35, 1);
    for (let t = r(0, per); t < cr.length / rate - 0.1; t += per * r(0.95, 1.05)) for (let p = 0; p < pulses; p++) {
      const n0 = Math.round((t + p * 0.032) * rate), L = Math.round(0.018 * rate);
      for (let i = 0; i < L && n0 + i < cr.length; i++) { const u = i / L; cr[n0 + i] += amp * Math.sin(TAU * f * i / rate) * Math.sin(Math.PI * u); }
    }
  }
  normalize(cr, 0.8);
  // frogs: Indian bullfrog "grunts" (low, ~250 Hz pulsed) + toad trills (20 Hz pulse trains, ~1.4 kHz)
  const fr = new Float32Array(rate * 8 + 2400);
  for (let ind = 0; ind < 6; ind++) {
    const bull = ind < 3, f = bull ? r(180, 320) : r(1100, 1700), amp = r(0.4, 1);
    for (let t = r(0, 2); t < fr.length / rate - 1.6; t += bull ? r(1.2, 3) : r(2.5, 5)) {
      const dur = bull ? r(0.25, 0.45) : r(0.8, 1.5), n0 = Math.round(t * rate), L = Math.round(dur * rate), pr = bull ? r(55, 80) : r(17, 24);
      for (let i = 0; i < L && n0 + i < fr.length; i++) {
        const tt = i / rate, u = i / L, env = Math.sin(Math.PI * u) ** 0.6, pulse = Math.max(0, Math.sin(TAU * pr * tt)) ** (bull ? 1 : 3);
        const s = Math.sin(TAU * f * tt) + (bull ? 0.6 * Math.sin(TAU * f * 2 * tt) + 0.3 * Math.sin(TAU * f * 3 * tt) : 0.2 * Math.sin(TAU * f * 2 * tt));
        fr[n0 + i] += amp * s * env * pulse;
      }
    }
  }
  normalize(fr, 0.8);
  // rose-ringed parakeets coming in to roost: many overlapping shrill "kee-ak" screeches
  const pk = new Float32Array(rate * 8 + 2400);
  for (let k = 0; k < 70; k++) {
    const t = r(0, pk.length / rate - 0.3), f = r(2800, 4000), amp = r(0.2, 1);
    syllable(pk, rate, R, t, r(0.1, 0.18), f, f * r(0.75, 0.95), { harm: [1, 0.5, 0.25], rasp: 0.35, fm: 200, fmr: 70, amp, att: 0.1 });
    if (R() < 0.6) syllable(pk, rate, R, t + r(0.16, 0.24), r(0.08, 0.12), f * 1.05, f * 0.8, { harm: [1, 0.4], rasp: 0.3, amp: amp * 0.8 });
  }
  normalize(pk, 0.85);
  return { crickets: loopCut(ctx, cr, rate, 2400), frogs: loopCut(ctx, fr, rate, 2400), parakeets: loopCut(ctx, pk, rate, 2400) };
}

// ---------------------------------------------------------------- water: lapping at the bank, oar strokes
export function waterLoops(ctx) {
  const R = rng(23), rate = 24000, r = (a, b) => a + R() * (b - a);
  // lapping: wavelets slapping the bank/steps (lowpassed noise swells) with small gurgles
  const lp = new Float32Array(rate * 9 + 2400);
  { let y = 0, y2 = 0; for (let t = r(0, 0.5); t < lp.length / rate - 1; t += r(0.45, 1.4)) {
    const n0 = Math.round(t * rate), L = Math.round(r(0.25, 0.6) * rate), a = r(0.3, 1), cut = r(0.03, 0.09);
    for (let i = 0; i < L && n0 + i < lp.length; i++) { const u = i / L; y += cut * ((R() * 2 - 1) - y); y2 += 0.5 * (y - y2); lp[n0 + i] += a * y2 * (u < 0.08 ? u / 0.08 : Math.exp(-(u - 0.08) * 5)) * 4; }
    if (R() < 0.6) syllable(lp, rate, R, t + r(0.05, 0.25), r(0.02, 0.05), r(300, 700), r(700, 1400), { harm: [1], amp: a * 0.25 });
  } }
  normalize(lp, 0.8);
  // oar stroke cycle (~2.8 s): wooden creak at the thole pin, blade dip (bubbly splash), drips
  const oar = new Float32Array(Math.round(rate * 2.8) + 2400);
  {
    syllable(oar, rate, R, 0.0, 0.22, 160, 120, { harm: [1, 0.7, 0.5, 0.3, 0.2], rasp: 0.7, trill: 45, tr: 0.1, amp: 0.4 });
    let y = 0; const n0 = Math.round(0.25 * rate), L = Math.round(0.5 * rate);
    for (let i = 0; i < L; i++) { const u = i / L; y += 0.12 * ((R() * 2 - 1) - y); oar[n0 + i] += y * 3 * Math.sin(Math.PI * Math.min(1, u * 3)) * Math.exp(-u * 3); }
    for (let k = 0; k < 9; k++) syllable(oar, rate, R, r(0.6, 2.2), 0.03, r(800, 1600), r(1500, 2800), { harm: [1], amp: r(0.1, 0.35) });
  }
  normalize(oar, 0.8);
  return { lapping: loopCut(ctx, lp, rate, 2400), oars: loopCut(ctx, oar, rate, 2400) };
}

// short room impulse for the car cabin (small, damped, bright early reflections)
export function cabinIR(ctx) {
  const R = rng(3), rate = ctx.sampleRate, b = buf(ctx, 0.12, rate, 2);
  for (let c = 0; c < 2; c++) { const d = b.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] = (R() * 2 - 1) * Math.exp(-i / (rate * 0.018)) * (i < 30 ? 2 : 1); }
  return b;
}
