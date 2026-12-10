// Playable locations. Each one is a self-contained module in src/locations/<id>/index.js; the game
// (main.js) only knows this registry and the two interfaces below, so a new map anywhere is a new
// folder plus one line in LOCATIONS.
//
// ---------------------------------------------------------------------------------------------------
// LOCATION MODULE  (default export of src/locations/<id>/index.js)
// ---------------------------------------------------------------------------------------------------
/**
 * @typedef {object} Location
 * @property {string} id                 url-safe id, also the ?loc= value and the saved choice
 * @property {string} name               card / loading-screen title, e.g. 'Marine Drive'
 * @property {string} subtitle           second line, e.g. 'J.P. Ganga Path'
 * @property {string} [blurb]            one sentence for the title screen
 * @property {string} [thumbnail]        image url for the card (optional)
 * @property {string} [zone]             zone name used when zoneAt has nothing closer (full map)
 * @property {boolean} [corridor]       true for the J.P. Ganga Path corridor maps: the full map adds its setu /
 *           road / river labels. Other places get streets, buildings and named places from world.osm
 * @property {string} [hudLine]          line under the HUD zone name (default `${subtitle} · Patna`)
 * @property {{ centre:[number,number], bbox:[number,number,number,number], dir:string }} osm
 *           centre = [lat, lon] of the game origin (x = metres north, z = metres east, y up),
 *           bbox = [S, W, N, E] fetched by tools/osm (see tools/osm/locations.mjs), dir = baked data url
 * @property {{ perLane?:number, perLaneLow?:number }} [traffic]   traffic density (read from the registry entry, before the module loads)
 * @property {() => Promise<any>} loadData
 *           Fetch the baked data. Runs in parallel with the shared asset download, so keep CPU work
 *           for build().
 * @property {(scene:THREE.Scene, ctx:BuildContext) => Promise<World>} build
 *           Build the static world into `scene` and return its World API (below).
 * @property {(ctx:AttachContext) => Promise<{ crowd?:any, life?:any }|void>} [attach]
 *           Optional. Runs once the shared Traffic exists: hand it the location's lane paths, add
 *           location-only extras, and return the crowd / roadside life (src/realmap/life.js realLife()
 *           is the shared one). When omitted, main.js adopts world.lanePaths into traffic and runs
 *           realLife(scene, world, quality) itself. realLife walks the verges of a dual carriageway
 *           (world.cws[0..1]): a place without one must return its own { crowd, life } (crowd.js Crowd
 *           and fx.js LifeFX have the same shape).
 */
/**
 * @typedef {object} BuildContext
 * @property {{ high:boolean, low:boolean, ultra:boolean }} quality
 * @property {any} data                       what loadData() resolved to
 * @property {object} sky                     sky uniforms (water reflections)
 * @property {URLSearchParams} query          the page's URL parameters
 * @property {(label:string, phase:number) => void} progress   loading bar: phase 0..6
 */
/**
 * @typedef {object} AttachContext
 * @property {THREE.Scene} scene
 * @property {World} world
 * @property {import('../vehicles/traffic.js').Traffic} traffic
 * @property {object} quality
 */
//
// ---------------------------------------------------------------------------------------------------
// WORLD API  (what build() returns; the same object main.js, player.js, traffic, crowd, fullmap,
// minimap and HUD read. Frame: x = metres north, z = metres east, y up. Optional members marked ?)
// ---------------------------------------------------------------------------------------------------
/**
 * @typedef {object} World
 * @property {true} real
 * @property {object} location                 the Location module (set by main.js)
 * -- ground and collision --
 * @property {(x,z,y?) => number} heightAt     drivable surface height under (x, z) nearest to y
 * @property {(x,z) => number} groundAt        bare ground / terrain height
 * @property {(x,z,y?) => number} walkAt       surface a pedestrian stands on (steps, platforms)
 * @property {(x,z) => number|null} deckAt     raised deck (road / bridge / platform) height or null
 * @property {(x,z) => number|null} [overheadAt]  lowest structure above (x, z) (camera clearance)
 * @property {(x,z,r,foot,prevX,y?) => any} bounds   push-out against walls: returns corrected position
 * @property {(x,z) => boolean} offRoad        true on sand / grass (sound, grip)
 * @property {(x,z,y,margin?) => boolean} trafficSurfaceAt   true where vehicles drive (people step off)
 * @property {Array} obbs @property {Map} grid @property {Array} circles
 * @property {(x,z,hw,hl,yaw?) => void} addOBB  @property {(z) => Array} near   static colliders
 * -- road model --
 * @property {Array} cws                       carriageways (src/realmap/data.js Carriageway) or []
 * @property {object} index                    RoadIndex over cws (query(x,z,r,side,out), about(x,z))
 * @property {Array} lanePaths                 traffic lane paths (src/realmap/lanes.js shape)
 * @property {Array} [bridgeRoutes]            extra through-routes appended after lanePaths
 * @property {Array} parked                    parked vehicles specs for Traffic
 * -- places --
 * @property {(z,x) => string} zoneAt          HUD zone name at a point (NOTE argument order z, x)
 * @property {(x,z,lane?,shoulder?) => {x,y,z,yaw}} poseAt   a road pose near a point
 * @property {(params:URLSearchParams) => {x,y,z,yaw}} spawn  start pose (?at=<name>, ?s=<metres>)
 * @property {{x:number,y:number,z:number,yaw:number}} [playerParking]  park the starter car here and use spawn for the walker
 * @property {(car) => void} resetPose         put a vehicle back on the nearest road ('R')
 * @property {(g,S,px,pz,heading,traffic,parked) => void} drawMinimap
 * @property {object} osm                      decoded map data for the full map (M), see fullmap.js
 * -- frame updates --
 * @property {(t,dt) => void} update           animated scenery (water, trains, boats)
 * @property {(camera,dt) => void} updateScenery   streaming / LOD around the camera
 * @property {(x,z) => void} treeFocus         hero trees near the camera
 * -- lighting --
 * @property {(n:number) => void} setNight     0 day .. 1 night (street lamps, windows)
 * @property {(n,g,sunDir) => void} [setLight] @property {(w:number) => void} [setWetness]
 * @property {Array<[x,y,z,gain]>} lampPos     street lamp positions for the borrowed point lights
 * @property {Array} [ghatZones] @property {Array} [stallSpots] @property {Array} [vendorSteam]
 *           crowd placement hints read by src/realmap/life.js
 */

// The registry. `ready: false` shows the card as "coming soon"; flip it once the module exists.
export const LOCATIONS = [
  { id: 'marine-drive', name: 'Marine Drive', subtitle: 'J.P. Ganga Path', ready: true,
    blurb: 'Drive Patna’s J.P. Ganga Path from Digha toward Didarganj. Pull over by the chai stalls at LCT Ghat or switch to the drone for a view over the Ganga.',
    load: () => import('./marine-drive/index.js') },
  { id: 'patna-junction', name: 'Patna Junction', subtitle: 'Railway Station', ready: true, hudLine: 'Railway Station · Patna', traffic: { perLane: 60, perLaneLow: 36 },
    blurb: 'The station square, the platforms and the streets around Patna’s main railway station.',
    load: () => import('./patna-junction/index.js') },
];
// the compressed 3 km drive (src/world/compact/world.js) is not a location module; it keeps its own ?map=compact path
export const COMPACT = { id: 'compact', name: 'Compact drive', subtitle: '3 km · light', ready: true };

export const DEFAULT_LOCATION = 'marine-drive';
export const findLocation = (id) => LOCATIONS.find(l => l.id === id && l.ready) || null;

// The location for this visit: ?loc= wins, then ?map=compact, then the saved choice, then the default.
export function chooseLocation(query, saved, fallbackCompact = false) {
  const asked = query.get('loc');
  if (asked === 'compact' || query.get('map') === 'compact') return COMPACT;
  if (asked && findLocation(asked)) return findLocation(asked);
  if (query.has('map')) return findLocation(DEFAULT_LOCATION);
  if (saved === 'compact') return COMPACT;
  if (saved && findLocation(saved)) return findLocation(saved);
  return fallbackCompact ? COMPACT : findLocation(DEFAULT_LOCATION);
}

// Load a registry entry's module and merge it over the entry (the module's own fields win).
export async function loadLocation(entry) {
  const mod = await entry.load();
  return { ...entry, ...(mod.default || mod) };
}
