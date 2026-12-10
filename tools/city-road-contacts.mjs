// Check the same mapped lane before and after its detailed district publishes.
import { launch, openPage } from './headless.mjs';

const samples = [
  ['Bailey Road through', -1667.6244, -2659.8870],
  ['Bailey Road surface', -1390.6080, -2144.7534],
  ['Ashok Rajpath', -182.5079, 2568.7056],
  ['Fraser Road', -994, -195],
  ['Exhibition Road', -643, 399],
  ['Boring Road', 375.2871, -1532.2563],
  ['Rajendra Path', -1415.2072, 337.3060],
  ['Station Road', -1891.7290, -652.0515],
];
const { browser, context } = await launch({ width: 768, height: 432 });
try {
  const { page, errors } = await openPage(context, '?capture&loc=patna-junction&q=low');
  await page.waitForFunction(() => window.__game, null, { timeout: 120000 });
  let coldCases = 0;
  for (const [road, x, z] of samples) {
    const result = await page.evaluate(async ({ x, z }) => {
      const g = window.__game, world = g.world;
      const y = world.terrainAt(x, z) + .045;
      const contact = () => world.bounds(x, z, .35, false, x, y);
      const tile = world.streetTiles.byKey.get(Math.floor(x / 500) + ':' + Math.floor(z / 500));
      const initiallyPublished = tile.published === true;
      const before = contact();
      g.setSceneryFocus({ x, z, y });
      g.camera.position.set(x, y + 9, z - 7);
      g.camera.lookAt(x, y, z + 15);
      const deadline = performance.now() + 20000;
      while (!tile.published && performance.now() < deadline) {
        g.draw();
        await new Promise(requestAnimationFrame);
      }
      return { initiallyPublished, before, ready: tile.published === true, after: contact() };
    }, { x, z });
    if (!result.initiallyPublished) coldCases++;
    console.log(JSON.stringify({ road, ...result }));
    if (!result.ready || result.before || result.after) process.exitCode = 1;
  }
  if (!coldCases) throw Error('All contact samples were already resident');
  if (errors.length) {
    console.error(errors.join('\n'));
    process.exitCode = 1;
  }
} finally {
  await browser.close();
}
