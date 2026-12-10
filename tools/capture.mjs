// Fixed-bookmark screenshots and metrics, for before/after comparison.
//   node tools/capture.mjs <outDir> [--only=junction,drive,night,sunset,monsoon] [--ref] [--q=high] [--car=Swift] [--w=1280] [--h=720]
// Writes one JPEG per bookmark plus metrics.json. --ref also saves OpenStreetMap and satellite tiles of the
// same ground box as every top-down junction shot, to check the roads against the real place.
import fs from 'node:fs';
import path from 'node:path';
import { launch, openPage } from './headless.mjs';

const args = process.argv.slice(2), flag = (name, fallback) => (args.find((a) => a.startsWith('--' + name + '='))?.split('=')[1] ?? fallback);
const OUT = path.resolve(args.find((a) => !a.startsWith('--')) || 'capture-out');
const only = flag('only', args.some(arg => arg.startsWith('--at=')) ? '' : 'junction,drive,night,sunset,monsoon').split(',');
const quality = flag('q', 'high'), W = +flag('w', 1280), H = +flag('h', 720), withRef = args.includes('--ref');
fs.mkdirSync(OUT, { recursive: true });

// Junction centres in world metres (x north, z east of 25.62 N, 85.14 E), as built from OSM.
const JUNCTIONS = {
  'aiims-digha-join': [3425, -5648], 'digha-loop': [3515, -5020], 'kurji': [2460, -3103], 'atal-path': [1024, -3884],
  'rajapur': [1370, -1936], 'bans-ghat': [819, -1327], 'gandhi-maidan': [527, -469], 'pmch': [424, 95],
  'gai-ghat': [-812, 6333], 'kangan-ghat': [-2269, 9480], 'didarganj': [-5814, 12394], 'didarganj-end': [-6238, 12684],
};
const OBLIQUES = { 'loop-triangle': [3461, -5054], 'loop-top': [3601, -4953], 'didarganj-ramp': [-5827, 12387], 'west-join': [3485, -5520], 'gai-ghat-ramp': [-812, 6333] };
const DRIVE_S = [640, 3000, 6000, 9000, 12000, 15000, 18000, 21000];
const TOP_HEIGHT = 520, TOP_FOV = 50;

const helpers = () => {
  const g = window.__game;
  window.__hud = (on) => { document.getElementById('hud').style.display = on ? '' : 'none'; };
  // free camera looking at (x, z) from `h` metres away, tilted `tilt` degrees off vertical, north up when tilt = 0
  window.__aerial = async (x, z, h, tilt = 0, heading = 0, frames = 30) => {
    const cam = g.camera, y0 = g.world.heightAt(x, z), t = tilt * Math.PI / 180, hx = Math.cos(heading), hz = Math.sin(heading);
    const eyeX = x - hx * Math.sin(t) * h, eyeZ = z - hz * Math.sin(t) * h;
    g.setSceneryFocus({ x, z, y: y0 });
    const sky = g.scene.children.find((o) => o.renderOrder === 1000);
    g.freeCamera?.(true);
    for (let i = 0; i < frames + 24; i++) {
      window.__step(1 / 60, [], false);
      cam.up.set(tilt ? 0 : hx, tilt ? 1 : 0, tilt ? 0 : hz);
      cam.position.set(eyeX, y0 + Math.cos(t) * h, eyeZ);
      cam.lookAt(x, y0, z); cam.fov = 50; cam.updateProjectionMatrix(); cam.updateMatrixWorld();
      if (sky) sky.position.copy(cam.position);
      g.draw();
      await new Promise((resolve) => setTimeout(resolve, 12));
    }
  };
  // put the car `s` metres along the eastbound carriageway and run the normal camera for a while
  window.__drive = async (s, mode = 0, frames = 60, keys = []) => {
    g.setSceneryFocus(null);
    const eb = g.world.cws[0], i = Math.max(4, Math.min(eb.n - 5, Math.round(s / (eb.len / eb.n))));
    g.freeCamera?.(false);
    Object.assign(g.car, g.world.poseAt(eb.x[i], eb.z[i], 1, 0)); g.car.vx = g.car.vz = 0; g.car.speed = 0;
    g.camera.up.set(0, 1, 0);
    Object.assign(g.camS, { mode, init: false, yaw: g.car.yaw, uYaw: 0, uPitch: 0, departed: true, idle: 9 });
    for (let k = 0; k < frames; k++) { window.__step(1 / 60, keys, true); if (k % 6 === 0) await new Promise((r) => setTimeout(r, 8)); }
  };
  window.__metrics = () => {
    const r = g.renderer, times = [];
    for (let i = 0; i < 90; i++) { const a = performance.now(); window.__step(1 / 60, ['KeyW'], true); times.push(performance.now() - a); }
    times.sort((a, b) => a - b);
    r.info.autoReset = false; r.info.reset(); g.draw();
    const out = { stepDrawMsMedian: +times[45].toFixed(2), stepDrawMsP95: +times[85].toFixed(2), drawCalls: r.info.render.calls, triangles: r.info.render.triangles,
      geometries: r.info.memory.geometries, textures: r.info.memory.textures, programs: r.info.programs.length, heapMB: Math.round((performance.memory?.usedJSHeapSize || 0) / 1e6),
      sceneChildren: g.scene.children.length, world: g.world.stats || null, roads: g.world.roadAudit?.() ?? null };
    r.info.autoReset = true;
    return out;
  };
};

const { browser, context } = await launch({ width: W, height: H });
const metrics = { quality, size: [W, H], when: new Date().toISOString() }, problems = [];
async function load(query) {
  const car = encodeURIComponent(flag('car', 'Swift'));
  const started = Date.now(), opened = await openPage(context, `index.html?capture&start=drive&car=${car}&q=${quality}&live=0&${query}`);
  await opened.page.waitForFunction('window.__step', null, { timeout: 180000 });
  opened.loadMs = Date.now() - started;
  await opened.page.evaluate(helpers);
  return opened;
}
const shot = (page, name) => page.screenshot({ path: path.join(OUT, name + '.jpg'), type: 'jpeg', quality: 84 });

async function reference(page, name, [x, z]) {
  const lat = 25.62 + x / (6371008.8 * Math.PI / 180), lon = 85.14 + z / (6371008.8 * Math.PI / 180 * Math.cos(25.62 * Math.PI / 180));
  const horizontal = 2 * TOP_HEIGHT * Math.tan(TOP_FOV / 2 * Math.PI / 180) * W / H;
  const zoom = 18, n = 2 ** zoom, mpp = 156543.03392 * Math.cos(lat * Math.PI / 180) / n, scale = W / (horizontal / mpp);
  const px = (lon + 180) / 360 * n * 256, py = (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * n * 256;
  for (const kind of ['osm', 'sat']) {
    let html = '';
    for (let tx = Math.floor((px - W / 2 / scale) / 256); tx <= Math.floor((px + W / 2 / scale) / 256); tx++) for (let ty = Math.floor((py - H / 2 / scale) / 256); ty <= Math.floor((py + H / 2 / scale) / 256); ty++) {
      const url = kind === 'sat' ? `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${zoom}/${ty}/${tx}` : `https://tile.openstreetmap.org/${zoom}/${tx}/${ty}.png`;
      html += `<img src="${url}" style="position:absolute;left:${tx * 256 - px}px;top:${ty * 256 - py}px;width:256px;height:256px">`;
    }
    await page.setContent(`<body style="margin:0;background:#222;overflow:hidden"><div style="position:absolute;left:${W / 2}px;top:${H / 2}px;transform:scale(${scale});transform-origin:0 0">${html}</div></body>`);
    await page.waitForFunction(() => [...document.images].every((i) => i.complete), { timeout: 30000 }).catch(() => {});
    await shot(page, `top-${name}.${kind}`);
  }
}

// --at=x,z[,height,tilt,heading][;x,z,...]  ad-hoc aerial views, for looking at one place while fixing it
const at = process.argv.find((arg) => arg.startsWith('--at='));
if (at) {
  const { page, errors } = await load('time=' + flag('time', 'day') + '&weather=' + flag('weather', 'clear'));
  await page.evaluate(() => window.__hud(false));
  let index = 0;
  for (const view of at.slice(5).split(';')) {
    const [x, z, h = 95, tilt = 58, heading = 0] = view.split(',').map(Number);
    await page.evaluate(([x, z, h, tilt, heading]) => window.__aerial(x, z, h, tilt, heading), [x, z, h, tilt, heading]);
    await shot(page, `at-${index++}`);
  }
  problems.push(...errors);
  await page.close();
  if (args.includes('--ref')) {
    const tiles = await context.newPage(); index = 0;
    for (const view of at.slice(5).split(';')) { const [x, z] = view.split(',').map(Number); await reference(tiles, `at-${index++}`, [x, z]); }
    await tiles.close();
  }
}

if (!at && (only.includes('junction') || only.includes('drive'))) {
  const day = await load('time=day');
  const { page } = day;
  Object.assign(metrics, { loadMs: day.loadMs, downloadMB: +(day.net.bytes / 1e6).toFixed(1), requests: day.net.requests,
    largestFiles: day.net.files.sort((a, b) => b[1] - a[1]).slice(0, 12).map(([f, b]) => `${f} ${(b / 1e6).toFixed(1)}MB`) });
  Object.assign(metrics, await page.evaluate(() => window.__metrics()));
  if (only.includes('junction')) {
    await page.evaluate(() => window.__hud(false));
    for (const [name, [x, z]] of Object.entries(JUNCTIONS)) { await page.evaluate(([x, z, h]) => window.__aerial(x, z, h), [x, z, TOP_HEIGHT]); await shot(page, `top-${name}`); }
    for (const [name, [x, z]] of Object.entries(OBLIQUES)) for (const [tag, heading] of [['a', 0], ['b', 2.2]]) {
      await page.evaluate(([x, z, heading]) => window.__aerial(x, z, 95, 58, heading), [x, z, heading]); await shot(page, `oblique-${name}-${tag}`);
    }
    await page.evaluate(() => window.__hud(true));
  }
  if (only.includes('drive')) {
    for (const s of DRIVE_S) { await page.evaluate((s) => window.__drive(s, 0, 90, ['KeyW']), s); await shot(page, `day-drive-${String(s).padStart(5, '0')}`); }
    await page.evaluate(() => window.__drive(8000, 5, 60, ['KeyW'])); await shot(page, 'day-first-person');
    await page.evaluate(() => window.__drive(640, 3, 60)); await shot(page, 'day-drone');
    await page.evaluate(async () => { window.__press('KeyM'); for (let i = 0; i < 30; i++) { window.__step(1 / 60, [], true); await new Promise((r) => setTimeout(r, 30)); } }); await shot(page, 'full-map');
  }
  problems.push(...day.errors);
  await page.close();
}
for (const [tag, query] of [['night', 'time=night'], ['sunset', 'time=sunset'], ['monsoon', 'time=day&weather=monsoon']]) {
  if (!only.includes(tag)) continue;
  const { page, errors } = await load(query);
  for (let i = 0; i < 60; i++) await page.evaluate(() => window.__step(1 / 60, [], false));
  await page.evaluate(() => window.__drive(640, 0, 60)); await shot(page, `${tag}-drive-00640`);
  await page.evaluate(() => window.__drive(6000, 0, 90, ['KeyW'])); await shot(page, `${tag}-drive-06000`);
  await page.evaluate(() => window.__drive(640, 3, 60)); await shot(page, `${tag}-drone`);
  problems.push(...errors);
  await page.close();
}
if (withRef) {
  const page = await context.newPage();
  for (const [name, at] of Object.entries(JUNCTIONS)) await reference(page, name, at);
  await page.close();
}
metrics.errors = [...new Set(problems)].slice(0, 20);
fs.writeFileSync(path.join(OUT, 'metrics.json'), JSON.stringify(metrics, null, 2));
const { world, largestFiles, ...summary } = metrics;
console.log(JSON.stringify(summary, null, 2));
await browser.close();
