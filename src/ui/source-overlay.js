// Source-data comparison overlay and building provenance inspector.
//   O  overlay: the live OpenStreetMap main roads (assets/osm/city/source-audit.json) drawn over the world,
//      white where the game has the road within 8 m, magenta where it does not; and every loaded building's
//      footprint outlined by where its height comes from:
//        green  recorded (OSM height / levels tags)     cyan  Google Open Buildings 2.5D (model estimate)
//        amber  estimated (no height data)              red   procedural infill (no footprint data either)
//      and, a metre higher, the original source outline of every footprint the bake changed
//      (assets/osm/city/footprint-audit.json.gz, tools/osm/footprint-audit.py):
//        violet shifted (moved off a lane)   yellow trimmed or split   pink removed
//   I  inspector: the building straight ahead (up to 120 m) - its footprint source and height source
import * as THREE from 'three';

const AUDIT = new URL('../../assets/osm/city/source-audit.json', import.meta.url).href;
const FOOTPRINT_AUDIT = new URL('../../assets/osm/city/footprint-audit.json.gz', import.meta.url).href;
const CHANGE_COLOR = { shifted: 0xb07cff, trimmed: 0xfff06a, split: 0xfff06a, removed: 0xff6ad5 };
const HEIGHT_COLOR = { recorded: 0x3ee06a, gob25: 0x35c8ff, estimated: 0xffb02e, procedural: 0xff3b3b };
const HEIGHT_LABEL = {
  recorded: 'recorded height (OSM tags)',
  gob25: 'Google Open Buildings 2.5D height (model estimate)',
  estimated: 'estimated height (no data)',
};

export function heightSource(b) {
  if (b.infill || b.estimated) return 'procedural';
  return b.hsrc || (b.tagged === 1 ? 'recorded' : 'estimated');
}

export function createSourceOverlay(scene, world) {
  const group = new THREE.Group(); group.name = 'source overlay'; group.visible = false; group.renderOrder = 999;
  scene.add(group);
  const mat = (color) => new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.92 });
  let roads = null, footprints = null, audit = null, loading = null, lastRefresh = -1e9, changes = [];
  const y = (x, z) => world.terrainAt(x, z) + 0.6;

  async function loadRoads() {
    audit = await (await fetch(AUDIT)).json();
    const pos = [[], []];
    for (const w of audit.ways) for (let i = 0; i + 1 < w.p.length / 2; i++) {
      const [ax, az, bx, bz] = w.p.slice(i * 2, i * 2 + 4), lift = w.br ? 6 : 0;
      pos[w.m[i]].push(ax, y(ax, az) + lift, az, bx, y(bx, bz) + lift, bz);
    }
    roads = new THREE.Group();
    pos.forEach((p, k) => {
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
      roads.add(new THREE.LineSegments(g, mat(k ? 0xff2bd6 : 0xffffff)));
    });
    group.add(roads);
    // original outlines of the footprints the bake changed (optional: the overlay works without it)
    try {
      const res = await fetch(FOOTPRINT_AUDIT);
      const text = await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).text();
      changes = JSON.parse(text).items.map((it) => {
        let x = 0, z = 0; for (const [px, pz] of it.pts) { x += px; z += pz; }
        return { ...it, x: x / it.pts.length, z: z / it.pts.length };
      });
    } catch (e) { console.warn('footprint audit unavailable', e); }
  }
  function refreshFootprints(focus) {
    if (footprints) { group.remove(footprints); footprints.traverse((o) => o.geometry?.dispose()); }
    footprints = new THREE.Group();
    const by = {};
    for (const t of world.streetTiles?.tiles || []) {
      if (!t.published || !t.records) continue;
      const cx = (t.x + .5) * world.streetTiles.size, cz = (t.z + .5) * world.streetTiles.size;
      if (Math.hypot(cx - focus.x, cz - focus.z) > 900) continue;
      for (const b of t.records) {
        const k = heightSource(b), a = (by[k] ||= []), top = (b.base ?? -10.4) + 0.4 + 0.3;
        for (let i = 0; i < b.pts.length; i++) {
          const p = b.pts[i], q = b.pts[(i + 1) % b.pts.length];
          a.push(p[0], top, p[1], q[0], top, q[1]);
        }
      }
    }
    for (const [k, p] of Object.entries(by)) {
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
      footprints.add(new THREE.LineSegments(g, mat(HEIGHT_COLOR[k])));
    }
    const was = {};
    for (const c of changes) {
      if (Math.abs(c.x - focus.x) > 900 || Math.abs(c.z - focus.z) > 900) continue;
      const a = (was[c.c] ||= []), top = world.terrainAt(c.x, c.z) + 1.7;
      for (let i = 0; i < c.pts.length; i++) {
        const p = c.pts[i], q = c.pts[(i + 1) % c.pts.length];
        a.push(p[0], top, p[1], q[0], top, q[1]);
      }
    }
    for (const [k, p] of Object.entries(was)) {
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3));
      footprints.add(new THREE.LineSegments(g, mat(CHANGE_COLOR[k])));
    }
    group.add(footprints);
  }
  return {
    get visible() { return group.visible; },
    async toggle(focus) {
      group.visible = !group.visible;
      if (group.visible) {
        if (!roads) await (loading ||= loadRoads());
        refreshFootprints(focus); lastRefresh = performance.now();
      }
      return group.visible;
    },
    update(focus) {
      if (group.visible && performance.now() - lastRefresh > 3000) { refreshFootprints(focus); lastRefresh = performance.now(); }
    },
    // the building ahead of the camera, described for a toast
    inspect(camera) {
      const d = new THREE.Vector3(); camera.getWorldDirection(d); d.y = 0; d.normalize();
      for (let s = 2; s < 120; s += 1) {
        const x = camera.position.x + d.x * s, z = camera.position.z + d.z * s, lm = world.landmarkAt?.(x, z);
        if (lm) return `${lm.n} - reconstructed landmark · verified: ${lm.verified} · approximated: ${lm.approx}`;
        const b = world.buildingAt?.(x, z);
        if (!b) continue;
        const hs = heightSource(b);
        const foot = hs === 'procedural' ? 'procedural infill - no footprint data' : (b.src || (b.tagged >= 2 ? 'Microsoft ML Buildings' : 'OpenStreetMap')) + ' footprint';
        const h = hs === 'procedural' ? 'estimated height' : HEIGHT_LABEL[hs] || hs;
        return `${b.name ? b.name + ' - ' : ''}${foot} · ${b.h.toFixed(1)} m, ${h}${b.ovt ? ' · Overture ' + b.ovt.slice(0, 8) : ''}`;
      }
      return 'No building within 120 m ahead';
    },
  };
}
