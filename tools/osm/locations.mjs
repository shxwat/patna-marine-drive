// Map extents for the OSM tools, one entry per playable location (src/locations/<id>/).
//   node tools/osm/fetch.mjs --loc patna-junction [layers…]   -> tools/osm/cache/<id>/  (marine-drive: tools/osm/cache/)
//   node tools/osm/build.mjs --loc patna-junction             -> assets/locations/<id>/osm/ (marine-drive: assets/osm/)
// centre = [lat, lon] of the game origin (x = metres north, z = metres east). bbox = [S, W, N, E].
// `layers` limits what fetch.mjs downloads (default: all). `corridor` is the main road traced into
// road.json (two carriageways, endpoints as [lat, lon] pairs); a location without one gets an empty road.
import path from 'path';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const ROOT = path.resolve(HERE, '../..');

export const LOCATIONS = {
  'marine-drive': {
    // Digha Ghat (85.07E) to Kacchi Dargah (85.27E), Ganga to Ashok Rajpath
    bbox: [25.555, 85.06, 25.668, 85.28], centre: [25.62, 85.14],
    out: 'assets/osm', cache: 'tools/osm/cache',
    corridor: {
      name: /Ganga Path|Marine Drive/i, exclude: /AIIMS|Kacchi|Bidupur/i,
      eb: [[25.65135, 85.08505], [25.56834, 85.26404]], wb: [[25.56839, 85.26396], [25.65126, 85.08491]],
    },
  },
  'patna-junction': {
    // Patna Junction (25.6030N 85.1376E): the station, its yard and roughly 1 km of streets around it
    bbox: [25.594, 85.126, 25.612, 85.150], centre: [25.603, 85.1376],
    out: 'assets/locations/patna-junction/osm', cache: 'tools/osm/cache/patna-junction',
    layers: ['streets', 'buildings', 'poi', 'land', 'rail'],
    // the game's own bake (fetch-location.mjs / build-location.mjs -> assets/locations/patna-junction/map.json):
    // its smaller box and its frame origin, which src/locations/patna-junction/geo.js uses
    gameBbox: [25.5975, 85.129, 25.6085, 85.145], lat0: 25.6030, lon0: 85.1370,
  },
  'central-patna': {
    // Fraser Road, Dak Bunglow and Exhibition Road up to the Ashok Rajpath frontage.
    bbox: [25.6075, 85.1265, 25.6205, 85.166], centre: [25.614, 85.146],
    out: 'tools/osm/cache/central-patna', cache: 'tools/osm/cache/central-patna',
    layers: ['buildings'],
    lat0: 25.62, lon0: 85.14,
  },
  'bailey-road': {
    // Not a start location: the Bailey Road / Boring Road belt between the Ganga Path band and Patna Junction,
    // whose footprints tools/osm/corridor-buildings.mjs adds to the streamed city (city frame, 25.62 N 85.14 E)
    bbox: [25.600, 85.094, 25.6165, 85.1265], centre: [25.608, 85.11],
    out: 'tools/osm/cache/bailey-road/out', cache: 'tools/osm/cache/bailey-road',
    layers: ['buildings', 'poi'],
    gameBbox: [25.600, 85.094, 25.6165, 85.1265], lat0: 25.62, lon0: 85.14,
  },
};

// --loc <id> from argv (default marine-drive), with absolute out / cache paths.
export function locationFromArgs(argv = process.argv) {
  const i = argv.indexOf('--loc'), id = i >= 0 ? argv[i + 1] : 'marine-drive';
  const cfg = LOCATIONS[id];
  if (!cfg) throw new Error(`unknown location "${id}" (tools/osm/locations.mjs knows: ${Object.keys(LOCATIONS).join(', ')})`);
  return { id, ...cfg, outDir: path.resolve(ROOT, cfg.out), cacheDir: process.env.PATNA_OSM_CACHE || path.resolve(ROOT, cfg.cache) };
}
// argv without the --loc pair (positional layer names)
export const positional = (argv = process.argv.slice(2)) => argv.filter((a, k) => !a.startsWith('--') && argv[k - 1] !== '--loc');
