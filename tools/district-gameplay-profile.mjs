// Sample the normal game loop at both spawn points with traffic and monsoon rain.
// Use city-roundtrip.mjs to check physics and road continuity over the full journey.
import { launch, openPage } from './headless.mjs';

const settled = process.argv.includes('--settled');
const allPresets = ['low', 'balanced', 'high', 'ultra'];
const requested = process.argv.slice(2).filter(arg => !arg.startsWith('--'));
if (requested.some(preset => !allPresets.includes(preset))) throw Error('Unknown quality preset');
const presets = requested.length ? requested : allPresets;
const { browser, context } = await launch({ width: 1280, height: 720 });
let failures = 0;
await context.addInitScript(() => {
  let seed = 12345;
  Math.random = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
});

try {
  for (const q of presets) for (const loc of ['marine-drive', 'patna-junction']) {
    const start = performance.now();
    const query = new URLSearchParams({ debug: '', autostart: '', loc, q, mode: 'custom', hour: '15', weather: 'monsoon' });
    const { page, net, errors } = await openPage(context, '?' + query);
    try {
      await page.waitForFunction(() => window.__game && !document.getElementById('loading'), null, { timeout: 120000 });
      const loadMs = performance.now() - start, loadMB = net.bytes / 1e6;
      if (settled) {
        await page.evaluate(async () => {
          for (let i = 0; i < 90; i++) await new Promise(requestAnimationFrame);
        });
      }
      await page.keyboard.down('w');
      const result = await page.evaluate(async () => {
        const g = window.__game, actor = g.mode === 'car' ? g.car : g.walker;
        const startX = actor.x, startZ = actor.z;
        const times = [], draws = [];
        const renderer = g.renderer, originalRender = renderer.render;
        const autoReset = renderer.info.autoReset;
        let rendered = false;
        renderer.info.autoReset = false;
        renderer.render = function (scene, camera) {
          if (scene === g.scene && camera === g.camera) rendered = true;
          return originalRender.call(this, scene, camera);
        };
        let previous = performance.now(), missing = 0, nearTraffic = 0, nearPeople = 0;
        const deadline = previous + 60000;
        try {
          renderer.info.reset();
          while (times.length < 360 && performance.now() < deadline) {
            await new Promise(requestAnimationFrame);
            if (g.world.streetTiles && !g.world.streetTiles.coreReady(g.camera.position, actor)) missing++;
            // Streaming uploads also issue draws when the old image is held.
            if (!rendered) continue;
            const now = performance.now();
            times.push(now - previous);
            draws.push(renderer.info.render.calls);
            previous = now;
            rendered = false;
            renderer.info.reset();
            if (times.length % 15 === 1) {
              nearTraffic = Math.max(nearTraffic, g.traffic.near(actor.x, actor.z, 120).length);
              nearPeople = Math.max(nearPeople, g.crowd.people.filter(p => Math.hypot(p.x - actor.x, p.z - actor.z) < 120).length);
            }
          }
        } finally {
          renderer.render = originalRender;
          renderer.info.autoReset = autoReset;
        }
        if (times.length < 360) throw Error('Fewer than 360 gameplay frames rendered in 60 seconds');
        const gl = renderer.getContext(), gpu = gl.getExtension('WEBGL_debug_renderer_info');
        const mean = values => values.reduce((total, value) => total + value, 0) / values.length;
        times.sort((a, b) => a - b);
        return {
          fps: 1000 / mean(times), low1: 1000 / mean(times.slice(-Math.ceil(times.length * .01))),
          p95: times[Math.ceil(times.length * .95) - 1], p99: times[Math.ceil(times.length * .99) - 1],
          drawCalls: mean(draws), missing, nearTraffic, nearPeople,
          distance: Math.hypot(actor.x - startX, actor.z - startZ),
          streamedMiB: g.world.streetTiles ? g.world.streetTiles.bytes / 1048576 : null,
          rain: g.ENV.rain, workerError: g.world.streetTiles?.lastError,
          gpu: gpu ? gl.getParameter(gpu.UNMASKED_RENDERER_WEBGL) : null,
        };
      });
      await page.keyboard.up('w');
      const cdp = await context.newCDPSession(page);
      const heap = await cdp.send('Runtime.getHeapUsage');
      let retainedHeapMiB;
      if (settled) {
        await cdp.send('HeapProfiler.collectGarbage');
        retainedHeapMiB = (await cdp.send('Runtime.getHeapUsage')).usedSize / 1048576;
      }
      console.log(JSON.stringify({ q, loc, loadMs, loadMB, heapMiB: heap.usedSize / 1048576, retainedHeapMiB, ...result, errors }));
      if (q === 'high' && !settled) {
        await page.screenshot({ path: new URL('./results/' + loc + '-high.jpg', import.meta.url).pathname, type: 'jpeg', quality: 82 });
      }
      if (errors.length || result.missing || result.workerError) failures++;
    } catch (error) {
      const loading = await page.locator('#loading').textContent({ timeout: 1000 }).catch(() => null);
      console.log(JSON.stringify({ q, loc, error: error.message, loading, errors }));
      failures++;
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
process.exitCode = failures ? 1 : 0;
