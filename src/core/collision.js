// Circle and oriented footprint tests shared by walking, driving and traffic.
// y (optional): the body's height; colliders with a top (ground props under a bridge deck) are skipped above it.
export function circleOBB(px, pz, r, o, out = {}, y) {
  if (y !== undefined && o.top !== undefined && y > o.top) return null;
  const dx = px - o.x, dz = pz - o.z;
  const u = dx * o.c - dz * o.s, w = dx * o.s + dz * o.c;
  const cu = Math.max(-o.hw, Math.min(o.hw, u)), cw = Math.max(-o.hl, Math.min(o.hl, w));
  const nu = u - cu, nw = w - cw, d2 = nu * nu + nw * nw;
  if (d2 >= r * r) return null;
  let pu, pw;
  if (d2 > 1e-8) {
    const d = Math.sqrt(d2), k = (r - d) / d;
    pu = nu * k; pw = nw * k;
  } else {
    const eu = o.hw - Math.abs(u), ew = o.hl - Math.abs(w);
    pu = eu < ew ? (eu + r) * Math.sign(u || 1) : 0;
    pw = eu < ew ? 0 : (ew + r) * Math.sign(w || 1);
  }
  out.x = pu * o.c + pw * o.s; out.z = -pu * o.s + pw * o.c;
  return out;
}

export function vehicleBox(v, out = {}) {
  out.x = v.x; out.z = v.z; out.hw = v.dims.W / 2; out.hl = v.dims.L / 2;
  out.c = Math.cos(v.yaw); out.s = Math.sin(v.yaw);
  return out;
}

export function sameLevel(y, h, other) {
  return y + h > other.y + 0.18 && other.y + other.dims.H > y + 0.18;
}

function overlap(a, b, c, s) {
  const distance = Math.abs((a.x - b.x) * c - (a.z - b.z) * s);
  const ac = a.c * c + a.s * s, as = a.s * c - a.c * s;
  const bc = b.c * c + b.s * s, bs = b.s * c - b.c * s;
  return a.hw * Math.abs(ac) + a.hl * Math.abs(as) + b.hw * Math.abs(bc) + b.hl * Math.abs(bs) - distance;
}

export function boxesOverlap(a, b, out) {
  const au = overlap(a, b, a.c, a.s);
  if (au <= 0) return false;
  const av = overlap(a, b, a.s, -a.c);
  if (av <= 0) return false;
  const bu = overlap(a, b, b.c, b.s);
  if (bu <= 0) return false;
  const bv = overlap(a, b, b.s, -b.c);
  if (bv <= 0) return false;
  if (out) {
    const d = Math.min(au, av, bu, bv);
    const c = d === au ? a.c : d === av ? a.s : d === bu ? b.c : b.s;
    const s = d === au ? a.s : d === av ? -a.c : d === bu ? b.s : -b.c;
    const direction = Math.sign((a.x - b.x) * c - (a.z - b.z) * s) || 1;
    out.x = (d + 0.005) * c * direction;
    out.z = -(d + 0.005) * s * direction;
  }
  return true;
}

// Keep the entire pedestrian footprint outside the shell. A fallen person's
// legs extend behind their hips, so their collision volume follows that pose.
export function separatePedestrian(person, cars, radius) {
  const box = {}, push = {};
  const length = (person.fall || 0) * 1.23;
  const fx = Math.sin(person.yaw), fz = Math.cos(person.yaw);
  let moved = false;
  for (let pass = 0; pass < 3; pass++) {
    let overlap = false;
    for (const car of cars) {
      if (!sameLevel(person.y, 1.65 * (person.s || 1), car)) continue;
      if (Math.abs(person.x - car.x) > car.dims.L / 2 + 3 || Math.abs(person.z - car.z) > car.dims.L / 2 + 3) continue;
      vehicleBox(car, box);
      for (let i = 0, points = length > 0.1 ? 3 : 1; i < points; i++) {
        const off = length * i * 0.5;
        const hit = circleOBB(person.x - fx * off, person.z - fz * off, radius, box, push);
        if (!hit || Math.abs(hit.x) + Math.abs(hit.z) < 0.0001) continue;
        person.x += hit.x; person.z += hit.z;
        overlap = moved = true;
      }
    }
    if (!overlap) break;
  }
  return moved;
}
