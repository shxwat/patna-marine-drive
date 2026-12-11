import { settings } from '../core/settings.js';
import * as THREE from 'three';
import { streetLiftAt } from '../realmap/street-surface.js';

export class StreetTiles {
  constructor(scene, material, manifest, base, terrain, land, river, budget, courtModel) {
    this.base = base; this.scene = scene; this.materials = material; this.size = manifest.size; this.budget = budget;
    this.tiles = manifest.tiles.map(t => ({ ...t, url: t.file && new URL(t.file, base).href, buildings: t.buildings && new URL(t.buildings, base).href, key: t.x + ':' + t.z }));
    this.byKey = new Map(this.tiles.map(t => [t.key,t]));
    this.walk = new Map();
    this.liftAt = streetLiftAt(this.walk, this.size);
    const { nx, nz, x0, z0, G, h } = terrain;
    this.workerInit = { grid: { nx, nz, x0, z0, G, h }, river, courtModel,
      land: { x0: land.x0, z0: land.z0, h: land.h, w: land.w, cell: land.cell, data: land.data } };
    this.running = new Map(); this.queue = []; this.ready = [];
    this.serial = this.bytes = this.evictions = this.retryAt = 0;
    this.failed = 0;
    this.startWorker();
  }
  startWorker() {
    this.worker = new Worker(new URL('./street-worker.js', import.meta.url), { type: 'module' });
    this.worker.postMessage(this.workerInit);
    this.worker.onerror = event => {
      this.lastError = event.message;
      for (const tile of this.running.values()) { tile.pending = false; tile.retryAt = performance.now() + 3000; }
      this.running.clear(); this.failed++; this.worker.terminate(); this.worker = null;
      this.restartAt = performance.now() + 3000;
    };
    this.worker.onmessage = ({ data }) => {
      const tile = this.running.get(data.id);
      if (!tile) return;
      this.running.delete(data.id); tile.pending = false; tile.cancelling = false;
      if (tile.wanted && !data.error) { tile.pending = true; this.ready.push({ tile, data }); }
      else if (tile.wanted && data.error) {
        tile.retryAt = performance.now() + 3000; this.lastError = data.error; this.failed++;
      }
    };
  }
  plan(focus, actor) {
    const now = performance.now(), size = this.size;
    // Distance to the tile bounds, with one anchor at the player even in drone mode.
    const dist = (tile, x, z) => Math.hypot(Math.max(tile.x * size - x, x - (tile.x + 1) * size, 0),
      Math.max(tile.z * size - z, z - (tile.z + 1) * size, 0));
    for (const t of this.tiles) {
      t.distance = Math.min(dist(t, focus.x, focus.z), dist(t, actor.x, actor.z),
        dist(t, focus.px, focus.pz) + 150,
        dist(t, actor.x + (actor.vx || 0) * 4, actor.z + (actor.vz || 0) * 4) + 150);
      const viewDistance = Math.max(1, Math.hypot(dist(t,focus.x,focus.z), Math.max(0,focus.height-20)));
      const pixels = (t.error || 12) * (this.focalPixels || 600) / viewDistance;
      const radius = t.mesh ? 1450 : 1150;
      t.wanted = t.distance < 420 || (t.distance < radius && pixels > (t.mesh ? 4 : 6) * (1 + .15 * (this.pressure || 0)));
      t.coarseOnly = pixels < (t.coarseOnly ? 12 : 9);
      this.showFallback(t);
      if (!t.wanted && t.mesh) this.drop(t);
    }
    for (const [id, t] of this.running) if (!t.wanted && !t.cancelling) {
      t.cancelling = true; this.worker.postMessage({ id, cancel: true });
    }
    this.queue = this.tiles.filter(t => t.wanted && !t.mesh && !t.pending && !(t.retryAt > now))
      .sort((a, b) => a.distance - b.distance);
  }
  showFallback(tile) {
    if (tile.proxy) tile.proxy.visible = !tile.published && !tile.coarseOnly && tile.distance < 3500;
    if (tile.coarse) tile.coarse.visible = !tile.published && tile.coarseOnly && tile.distance < 5500;
  }
  // Whether the drawn street surface (liftAt) is known here: outside every tile, or its tile is published.
  readyAt(x, z) {
    const tile = this.byKey.get(Math.floor(x/this.size) + ':' + Math.floor(z/this.size));
    return !tile || !!tile.published;
  }
  coreReady(camera, actor) {
    return [camera,actor].every(p => {
      const tile = this.byKey.get(Math.floor(p.x/this.size) + ':' + Math.floor(p.z/this.size));
      return !tile || tile.published;
    });
  }
  update(focus, actor) {
    if (!this.worker && performance.now() >= this.restartAt) this.startWorker();
    if (!this.worker) return;
    if (!this.last || focus.teleported || Math.hypot(focus.x - this.last.x, focus.z - this.last.z) > 35 ||
        performance.now() >= this.retryAt) {
      this.last = { x: focus.x, z: focus.z }; this.retryAt = performance.now() + 750;
      this.plan(focus, actor);
    }
    if (this.warming) {
      const tile = this.warming;
      if (!tile.mesh) this.warming = null;
      else {
        const part = tile.mesh.children[tile.warmIndex++];
        if (part && this.prewarm) this.prewarm(part);
        if (tile.warmIndex >= tile.mesh.children.length) {
          for (const mesh of tile.mesh.children) mesh.visible = true;
          if (tile.contact) this.walk.set(tile.key,tile.contact);
          this.onInstall?.(tile, tile.records, tile.trees);
          if (tile.proxy) tile.proxy.visible = false;
          if (tile.coarse) tile.coarse.visible = false;
          tile.trees = null; tile.published = true; this.onCoverage?.(tile); this.warming = null;
        }
      }
    }
    const next = !this.warming && this.ready.shift();
    if (next) {
      const { tile, data } = next; tile.pending = false;
      if (tile.wanted) this.install(tile, data);
    }
    while (this.running.size + this.ready.length < 2 && this.queue.length) {
      const t = this.queue.shift();
      if (t.pending || t.mesh || !t.wanted) continue;
      const id = ++this.serial; t.pending = true; t.cancelling = false; this.running.set(id, t);
      const foliageFile = t[this.low ? 'low' : 'high'];
      this.worker.postMessage({ id, foliage: foliageFile && new URL(foliageFile, this.base).href, url: t.url, buildings: t.buildings, size: this.size, hideEstimated: !settings.estimatedBuildings });
    }
  }
  install(tile, { parts, contact, buildings, foliage }) {
    // Count both the retained typed arrays and their WebGL buffers.
    const bytes = parts.reduce((sum, { arrays }) => sum + Object.values(arrays).reduce((n, a) => n + 2 * a.byteLength, 0), 0)
      + (contact ? contact.X.byteLength + contact.Z.byteLength + contact.layer.byteLength + contact.tris.byteLength + contact.indices.byteLength + contact.offsets.byteLength : 0)
      + foliage.byteLength * 5
      + buildings.reduce((sum, b) => sum + 512 + b.pts.length * 80, 0);
    if (this.bytes + bytes > this.budget) {
      const distant = this.tiles.filter(t => t.mesh && t.distance > tile.distance).sort((a,b) => b.distance - a.distance);
      for (const t of distant) { this.drop(t); if (this.bytes + bytes <= this.budget) break; }
      if (this.bytes + bytes > this.budget) { tile.retryAt = performance.now() + 1500; return; }
    }
    const group = new THREE.Group();
    for (const {kind, arrays, center, radius} of parts) {
      const g = new THREE.BufferGeometry();
      for (const [name, array] of Object.entries(arrays)) {
        if (name === 'index') g.setIndex(new THREE.BufferAttribute(array, 1));
        else g.setAttribute(name, new THREE.BufferAttribute(array, name === 'uv' ? 2 : 3));
      }
      g.boundingSphere = new THREE.Sphere(new THREE.Vector3().fromArray(center), radius);
      const mesh = new THREE.Mesh(g, this.materials[kind]);
      mesh.receiveShadow = true; mesh.castShadow = kind === 'bld'; mesh.matrixAutoUpdate = false;
      mesh.visible = false; group.add(mesh);
    }
    tile.contact = contact;
    this.scene.add(group);
    const trees = [];
    for (let i = 0; i < foliage.length; i += 20) trees.push(foliage.subarray(i,i+20));
    tile.trees = trees; tile.warmIndex = 0; this.warming = tile;
    tile.records = buildings;
    tile.mesh = group; tile.cost = bytes; this.bytes += bytes;
  }
  drop(tile) {
    if (tile.published) this.onDrop?.(tile, tile.records);
    tile.published = false; this.showFallback(tile); this.onCoverage?.(tile); tile.records = tile.trees = tile.contact = null;
    this.walk.delete(tile.key); tile.mesh.removeFromParent();
    for (const m of tile.mesh.children) m.geometry.dispose();
    this.bytes -= tile.cost; tile.mesh = null; this.evictions++;
  }
}
