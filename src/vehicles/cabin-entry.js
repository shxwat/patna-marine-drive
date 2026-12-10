// Shared driver-door geometry for getting in and out, in the vehicle body's frame
// (x = left, z = forward, metres above the ground). Seat positions themselves come from
// occupants() in assets.js (player.driver.position); this table only adds what the body
// shell needs: how wide the cabin is at the sill, how high the sill is, and where the door
// aperture runs. Rigged doors refine the aperture from their hinge and latch.
const TABLE = {
  // matches FORTUNER_CABIN.doorOpening in car-interior.js (x .80 at the frame, sill .50, z .74 .. -.15)
  Fortuner:   { body: .86, sill: .50, rear: -.15, front: .74 },
  ScorpioS11: { body: .98, sill: .60 },
  Thar:       { body: .90, sill: .62 },
  Roxx:       { body: .93, sill: .62 },
};

export function cabinAperture(v) {
  const seat = v.driver?.position, door = v.getDoor?.(-1);
  const known = TABLE[v.variant];
  const hip = seat?.y ?? v.dims.H * .46;
  const body = known?.body ?? (door ? Math.abs(door.pivot.position.x) + .09 : v.dims.W * .5 - .1);
  const sill = known?.sill ?? Math.max(.32, hip - .34);
  // The latch edge of the closed door is the B-pillar; the hinge is the A-pillar's foot.
  const rear = known?.rear ?? (door ? door.pivot.position.z - door.length : (seat?.z ?? 0) - .3);
  const front = known?.front ?? (door ? door.pivot.position.z - .12 : (seat?.z ?? 0) + .75);
  return { body, sill, floor: sill - .12, rear, front, hip };
}
