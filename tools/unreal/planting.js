import { STREET_WIDTHS } from '../../src/realmap/network.js';
import { SpatialGrid } from '../../src/realmap/city.js';
import { pointIn } from '../../src/realmap/houses.js';

export function streetTreeLocations(world, frame, existing) {
  const buildings = new SpatialGrid(25);
  for (const { pts } of world.allB) {
    const x = pts.map((p) => p[0]), z = pts.map((p) => p[1]);
    buildings.addBox(Math.min(...x) - 3, Math.min(...z) - 3, Math.max(...x) + 3, Math.max(...z) + 3, pts);
  }
  const locations = [], occupied = [...existing];
  const roads = world.streets.filter((street) => !street.y && street.cls < 4);
  roads.sort((a, b) => a.cls - b.cls);
  for (const street of roads) {
    const spacing = 27;
    let remaining = 12;
    for (let i = 1; i < street.pts.length && locations.length < 34; i++) {
      const [ax, az] = street.pts[i - 1], [bx, bz] = street.pts[i];
      const dx = bx - ax, dz = bz - az, length = Math.hypot(dx, dz);
      if (length < 0.01) continue;
      for (; remaining < length && locations.length < 34; remaining += spacing) {
        const side = (locations.length + i) % 2 ? 1 : -1;
        const setback = STREET_WIDTHS[street.cls] / 2 + 2.4;
        const x = ax + (dx * remaining - dz * setback * side) / length;
        const z = az + (dz * remaining + dx * setback * side) / length;
        if (x <= frame[0] || x >= frame[2] || z <= frame[1] || z >= frame[3]) continue;
        if (!world.offRoad(x, z) || world.overheadAt(x, z) != null) continue;
        if (occupied.some(([ox, oz]) => Math.hypot(x - ox, z - oz) < 12)) continue;
        if ([...buildings.around(x, z, 2)].some((pts) => pointIn(pts, x, z))) continue;
        const kind = locations.length % 3 ? 2 : 3;
        const tree = [x, z, 0.58 + (locations.length % 5) * 0.045, kind];
        locations.push(tree);
        occupied.push(tree);
      }
      remaining -= length;
    }
    if (locations.length >= 34) break;
  }
  return locations;
}
