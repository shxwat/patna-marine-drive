// node tools/pedestrians/verify.mjs [.captures/pedestrian-qa] [gandhi|ganga|all] [high|balanced]
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { launch, openPage } from '../headless.mjs';

const output = path.resolve(process.argv[2] || '.captures/pedestrian-qa');
const selection = process.argv[3] || 'all';
const quality = process.argv[4] || 'high';
const sites = selection === 'all' ? ['gandhi', 'ganga'] : [selection];
const width = 1280, height = 720;
await mkdir(output, { recursive: true });
const { browser, context } = await launch({ width, height });
const chrome = await browser.newBrowserCDPSession();
const system = await chrome.send('SystemInfo.getInfo');
const hardware = execFileSync('system_profiler', ['SPHardwareDataType'], { encoding: 'utf8' })
  .split('\n').filter(line => /^\s*(Chip|Memory):/.test(line)).map(line => line.trim());

function inspect() {
  const g = window.__game, gl = g.renderer.getContext();
  const debug = gl.getExtension('WEBGL_debug_renderer_info');
  const close = [...g.crowd.pool.active];
  const info = g.renderer.info;
  const auto = info.autoReset;
  info.autoReset = false;
  info.reset();
  g.draw();
  info.autoReset = auto;
  return {
    backend: gl.getParameter(gl.VERSION),
    gpu: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : null,
    cast: g.crowd.pool.templates.filter(t => t.pedestrian).map(t => t.name),
    live: g.crowd.people.length,
    sidewalk: g.crowd.people.filter(p => p.sidewalk).length,
    rigs: close.length,
    footIkReady: close.filter(p => p.av.sole && p.av.tpl.pedestrian).length,
    far: g.crowd.pool.far?.stats() || null,
    cards: g.crowd.mesh.count,
    renders: { ...g.renderer.info.render },
    resources: { ...g.renderer.info.memory },
  };
}

async function bench(page, site) {
  return page.evaluate(async ({ site }) => {
    const g = window.__game, frames = [], cpu = [], rendered = [];
    const next = () => new Promise(resolve => requestAnimationFrame(resolve));
    const focus = g.mode === 'foot' ? g.walker : g.car;
    const initial = [focus.x, focus.z];
    const settle = await next();
    let time = settle;
    while (time - settle < 2400) {
      const tick = await next();
      g.frame(Math.max(0.001, Math.min(.05, (tick - time) / 1000)));
      time = tick;
    }
    const start = time;
    while (time - start < 8500) {
      const tick = await next(), gap = tick - time, elapsed = tick - start;
      const inputs = (site === 'ganga' ? elapsed < 2900 : elapsed > 1200 && elapsed < 2350) ? ['KeyW'] : [];
      if (site === 'ganga' && time - start < 1200 && elapsed >= 1200) window.__press('KeyH');
      const before = performance.now();
      window.__step(Math.max(.001, Math.min(.05, gap / 1000)), inputs, true);
      cpu.push(performance.now() - before);
      frames.push(gap);
      rendered.push(g.crowd.pool.active.size + g.crowd.pool.farPeople.size + g.crowd.mesh.count);
      time = tick;
    }
    const pct = (values, p) => +values.toSorted((a, b) => a - b)[Math.floor((values.length - 1) * p)].toFixed(2);
    const sum = frames.reduce((a, b) => a + b, 0);
    return { samples: frames.length, durationMs: Math.round(sum), meanFps: +(1000 * frames.length / sum).toFixed(1),
      frameMsP50: pct(frames, .5), frameMsP95: pct(frames, .95), frameMsP99: pct(frames, .99),
      cpuMsP50: pct(cpu, .5), cpuMsP95: pct(cpu, .95), maxVisible: Math.max(...rendered),
      travelledMeters: +Math.hypot(initial[0] - focus.x, initial[1] - focus.z).toFixed(2),
      from: initial, to: [focus.x, focus.z], camera: g.camS.mode };
  }, { site });
}

const report = { hardware, browser: browser.version(), quality, screen: [width, height],
  devices: system.gpu.devices.map(({ vendorString, deviceString, driverVendor, driverVersion }) => ({
    vendorString, deviceString, driverVendor, driverVersion,
  })), scenarios: {} };
try {
  for (const site of sites) {
    const query = 'capture&live=0&time=day&warm=0&car=Fortuner&q=' + quality + (site === 'ganga' ? '&start=drive' : '');
    const { page, errors, net } = await openPage(context, 'index.html?' + query);
    await page.waitForFunction('window.__step', null, { timeout: 120_000 });
    const client = await context.newCDPSession(page);
    const scene = await page.evaluate(async site => {
      window.npcScenario = await import('/tools/pedestrians/scenario.js');
      return window.npcScenario.runScenario(window.__game, site);
    }, site);
    const sampling = await bench(page, site);
    const state = await page.evaluate(inspect);
    const heap = await client.send('Runtime.getHeapUsage');
    const { processInfo } = await chrome.send('SystemInfo.getProcessInfo');
    const memory = processInfo.flatMap(p => {
      try {
        const rss = execFileSync('ps', ['-o', 'rss=', '-p', String(p.id)], { encoding: 'utf8' }).trim();
        return [{ type: p.type, residentMiB: +(Number(rss) / 1024).toFixed(1) }];
      } catch { return []; }
    });
    const metric = report.scenarios[site] = {
      scene, sampling, state, jsHeapMiB: +(heap.usedSize / 1048576).toFixed(1), processes: memory,
      npcBytes: net.files.filter(([p]) => p.startsWith('assets/pedestrians/')).reduce((sum, [, bytes]) => sum + bytes, 0), errors,
    };
    assert.equal(state.cast.length, 15, 'The complete replacement cast must load.');
    assert.equal(sampling.camera, 5, 'Benchmark must use first-person camera.');
    assert.ok(sampling.travelledMeters > .7, 'The player must move through the real map.');
    assert.ok(sampling.maxVisible >= 3, 'The scene must render pedestrians.');
    assert.ok(state.footIkReady > 0, 'At least one new near rig must provide a measured shoe sole for IK.');
    if (site === 'gandhi') {
      metric.crossing = await page.evaluate(async () => {
        const { clearCrossing } = await import('/src/pedestrians/sidewalks.js');
        const g = window.__game;
        window.npcScenario.runScenario(g, 'gandhi');
        const p = g.crowd.qaCrossing, { from, to } = p.streetCrossing;
        const dx = to.x - from.x, dz = to.z - from.z, length = Math.hypot(dx, dz);
        const mid = { x: (from.x + to.x) * .5, z: (from.z + to.z) * .5, y: from.y };
        const approaching = { x: mid.x - dz / length * 25, z: mid.z + dx / length * 25,
          y: mid.y, vx: dz / length * 8, vz: -dx / length * 8, dims: { L: 4.2, W: 1.9 } };
        const trafficNear = g.traffic.near;
        const soles = [], slips = [], ankle = g.camera.position.clone();
        let waited, cleared;
        try {
          g.traffic.near = function (x, z, radius, out) {
            if (radius !== 125) return trafficNear.call(this, x, z, radius, out);
            out.length = 0;
            out.push(approaching);
            return out;
          };
          for (let i = 0; i < 110; i++) window.__step(1 / 60, [], false);
          waited = p.mode === 'crossWait';
          g.traffic.near = function (x, z, radius, out) {
            if (radius !== 125) return trafficNear.call(this, x, z, radius, out);
            out.length = 0;
            return out;
          };
          for (let i = 0; i < 330; i++) {
            window.__step(1 / 60, [], false);
            const a = p.av;
            if (!a?.sole || !(p.animSpeed > .3)) continue;
            for (const [index, foot] of a.feet.entries()) {
              if (!foot.planted || foot.weight < .8 || !Number.isFinite(foot.ground)) continue;
              foot.ankle.getWorldPosition(ankle);
              slips.push(100 * Math.hypot(ankle.x - foot.lock.x, ankle.z - foot.lock.z));
              soles.push(100 * Math.abs(a.soleY(index) - foot.ground));
            }
          }
          cleared = !p.streetCrossing && (p.sidewalk === undefined || Math.hypot(p.x - from.x, p.z - from.z) > length - .7);
        } finally { g.traffic.near = trafficNear; }
        const p95 = values => values.length ? +values.toSorted((a, b) => a - b)[Math.floor(values.length * .95)].toFixed(2) : null;
        return { waited, cleared, pathMeters: length, supportSamples: soles.length, soleHeightErrorCmP95: p95(soles),
          ankleLockOffsetCmP95: p95(slips), rejectsApproach: !clearCrossing(from, to, 1.35, [approaching]),
          ignoresOtherLevel: clearCrossing(from, to, 1.35, [{ ...approaching, y: mid.y + 5 }]) };
      });
      for (const check of ['waited', 'cleared', 'rejectsApproach', 'ignoresOtherLevel']) {
        assert.equal(metric.crossing[check], true, check);
      }
    }
    assert.deepEqual(errors, [], site + ' browser errors');
    await page.close();
    console.log(site, JSON.stringify({ sampling, state, heap: metric.jsHeapMiB, crossing: metric.crossing }));
  }
} finally {
  await writeFile(path.join(output, 'metrics-' + quality + '.json'), JSON.stringify(report, null, 2) + '\n');
  await browser.close();
}
