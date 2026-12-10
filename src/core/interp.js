// Render interpolation for the fixed-step simulation. The sim advances in 1/60 s ticks; the display may
// refresh at any rate, so each drawn frame shows a blend of the last two ticks. `remember` is called
// before a tick, `blendIn` just before drawing (it temporarily writes the blended pose into the object,
// so existing render code reads it unchanged) and `blendOut` right after, so the sim never sees it.
const JUMP = 25;   // squared metres: a larger move in one tick is a teleport (respawn, reset) and is not blended

export const turn = (from, to, t) => from + Math.atan2(Math.sin(to - from), Math.cos(to - from)) * t;

export function remember(o) {
  const was = o._was ||= {};
  was.x = o.x; was.y = o.y; was.z = o.z; was.yaw = o.yaw; was.set = true;
}

export function blendIn(o, alpha) {
  const was = o._was;
  if (!was?.set || alpha >= 1 || o._blended) return false;
  const dx = o.x - was.x, dz = o.z - was.z;
  if (dx * dx + dz * dz > JUMP || (dx === 0 && dz === 0 && o.y === was.y && o.yaw === was.yaw)) return false;
  const now = o._now ||= {};
  now.x = o.x; now.y = o.y; now.z = o.z; now.yaw = o.yaw;
  o.x = was.x + dx * alpha; o.y = was.y + (o.y - was.y) * alpha; o.z = was.z + dz * alpha; o.yaw = turn(was.yaw, o.yaw, alpha);
  return o._blended = true;
}

export function blendOut(o) {
  if (!o._blended) return;
  const now = o._now;
  o.x = now.x; o.y = now.y; o.z = now.z; o.yaw = now.yaw; o._blended = false;
}
