// Open-world streaming: the shared contracts. Everything that streams with the world (scenery tiles,
// traffic, crowd, props, assets) talks to these three objects, so each system can be built and tested on
// its own. The implementations live next to this file (chunks.js, state.js) and in src/core/asset-cache.js.
//
// Frame: x = metres north, z = metres east, y up (the same as every location). Chunks are a fixed square
// grid over that plane: chunk (cx, cz) covers x in [cx*S, (cx+1)*S), z in [cz*S, (cz+1)*S), S = CHUNK_SIZE.
// Regions (Marine Drive, Patna Junction, later Gandhi Maidan / Atal Path / Boring Road) share the grid
// and add their own items to it, so a new region is new items, not a new manager.

export const CHUNK_SIZE = 500;   // metres; matches the 500 m scenery tiles (src/realmap/batch.js Tiles)

export const chunkOf = (v) => Math.floor(v / CHUNK_SIZE);
export const chunkKey = (cx, cz) => cx + ':' + cz;
/** @returns {Bounds} */
export const chunkBounds = (cx, cz) => ({ x0: cx * CHUNK_SIZE, z0: cz * CHUNK_SIZE, x1: (cx + 1) * CHUNK_SIZE, z1: (cz + 1) * CHUNK_SIZE });

/**
 * @typedef {{ x0:number, z0:number, x1:number, z1:number }} Bounds   chunk rectangle in world metres
 */

// ---------------------------------------------------------------------------------------------------
// CHUNK MANAGER   (src/stream/chunks.js ChunkManager; one per world, world.chunks)
// ---------------------------------------------------------------------------------------------------
// A chunk is LOADED while it is inside the predicted working set: the camera's surroundings plus a
// look-ahead along the vehicle's velocity (longer at speed, wider for the drone, everything near the
// target at once after a teleport). Loaded means its GPU buffers are uploaded and its entities may exist.
// Unloaded chunks keep no GPU memory and only a compact copy of their geometry.
//
// Events fire on the main thread, between frames, at most a few per frame (the upload budget), and
// always in pairs: every onChunkLoad is followed by exactly one onChunkUnload before it can load again.
// A listener must be cheap (under ~1 ms): queue heavy work, or spread it over frames.
/**
 * @typedef {object} ChunkManagerAPI
 * @property {(fn:(cx:number, cz:number, bounds:Bounds) => void) => () => void} onChunkLoad
 *           subscribe; returns an unsubscribe function. Called right away for chunks already loaded.
 * @property {(fn:(cx:number, cz:number, bounds:Bounds) => void) => () => void} onChunkUnload
 * @property {(cx:number, cz:number) => boolean} isLoaded
 * @property {(x:number, z:number) => boolean} isLoadedAt     same, for a world position
 * @property {(x:number, z:number) => number} lodAt           0 near .. 3 far: distance tier of a point
 *           from the camera (thresholds in LOD_TIERS), for entity simulation / animation / audio tiers
 * @property {{ x:number, z:number, vx:number, vz:number, height:number, speed:number, teleported:boolean }} focus
 *           where the manager thinks the player is going (updated every frame)
 * @property {(object:THREE.Object3D, opts?:{ range?:number, dissolve?:boolean, keep?:boolean }) => void} add
 *           hand a static object (mesh / instanced mesh) to the manager: it is shown within `range` of the
 *           camera, its GPU buffers are uploaded before it is needed and released when its chunk unloads
 *           (keep: true never releases, e.g. objects shared by many chunks). Replaces realmap Streamer.add.
 * @property {() => object} stats   { loaded, resident MB, cold MB, uploads, evictions, budget ms, ... }
 */
export const LOD_TIERS = [150, 450, 1200];   // metres: tier 0 < 150 m < tier 1 < 450 m < tier 2 < 1200 m < tier 3

// ---------------------------------------------------------------------------------------------------
// STATE STORE   (src/stream/state.js StateStore; one per session, world.state)
// ---------------------------------------------------------------------------------------------------
// Persistent entity state that must survive its chunk unloading and loading again: a parked car the
// player moved or stole, a smashed stall, a knocked-down NPC, a door left open. Keys are stable strings
// chosen by the owning system, e.g. 'parked:1234', 'prop:stall:812:-4410', 'npc:ghat:17'. Values are
// plain JSON-safe objects (no THREE objects, no functions); the store copies nothing, so do not mutate a
// value after set() unless you set() it again.
/**
 * @typedef {object} StateStoreAPI
 * @property {(key:string) => any} get                      undefined when never set
 * @property {(key:string, value:any, at?:{x:number, z:number}) => void} set
 *           `at` files the entry under the chunk holding that position, so inChunk() can find it
 * @property {(key:string) => void} delete
 * @property {(key:string) => boolean} has
 * @property {(cx:number, cz:number, prefix?:string) => Array<[string, any]>} inChunk
 *           entries filed under a chunk (optionally only keys starting with prefix): what to restore on load
 * @property {() => string} save   JSON snapshot (session save)  @property {(json:string) => void} load
 */

// ---------------------------------------------------------------------------------------------------
// ASSET CACHE   (src/core/asset-cache.js, implemented by the assets stream; default export `assetCache`)
// ---------------------------------------------------------------------------------------------------
// Reference-counted shared assets. Every chunk / entity that uses a texture, GLB, material or geometry
// acquires it and releases it when its chunk unloads. The first acquire loads (or takes it from the
// cache); the last release schedules GPU disposal (after a short grace period, so a chunk that unloads
// and reloads quickly does not re-upload). Calls with the same url share one load and one GPU copy.
/**
 * @typedef {object} AssetCacheAPI
 * @property {(url:string, opts?:{ kind?:'texture'|'gltf'|'ktx2'|'json'|'bin', priority?:number }) => Promise<any>} acquire
 *           resolves to the shared asset (THREE.Texture, the GLTF result, parsed JSON, ArrayBuffer)
 * @property {(url:string) => void} release
 * @property {(url:string) => any|null} peek                the asset if loaded, without a reference
 * @property {() => { textures:number, geometries:number, gpuMB:number, refs:number }} stats
 */

// The stand-in used until src/core/asset-cache.js lands (and by worlds that do not stream): counts references,
// loads nothing itself, never disposes. Keeps callers working with one code path.
export function nullAssetCache(loader = async () => null) {
  const refs = new Map(), values = new Map();
  return {
    async acquire(url, opts) {
      refs.set(url, (refs.get(url) || 0) + 1);
      if (!values.has(url)) values.set(url, loader(url, opts));
      return values.get(url);
    },
    release(url) { const n = (refs.get(url) || 0) - 1; if (n > 0) refs.set(url, n); else refs.delete(url); },
    peek: (url) => values.get(url) ?? null,
    stats: () => ({ textures: 0, geometries: 0, gpuMB: 0, refs: [...refs.values()].reduce((a, b) => a + b, 0) }),
  };
}
