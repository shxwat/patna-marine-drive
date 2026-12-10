import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { launch, openPage } from '../../headless.mjs';

// Existing models used for the wardrobe and close-up audit.
const baseline = ['campus-reader', 'man_pattern', 'woman_saree', 'tea-vendor', 'beat-constable'];
const names = process.argv.slice(2);
const models = names.length ? names : baseline;
assert.ok(models.length === 5 && new Set(models).size === 5, 'Provide five distinct loaded template names.');
const output = path.resolve('.captures/patna-cast', names.length ? 'candidates' : 'baseline');
await mkdir(output, { recursive: true });
const width = 1920, height = 1080;
const { context, browser } = await launch({ width, height });

try {
  const { page, errors, net } = await openPage(context, 'index.html?capture&live=0&time=day&weather=clear&warm=0&q=ultra');
  await page.waitForFunction('window.__game', null, { timeout: 120_000 });
  const display = await page.evaluate(async models => {
    const game = window.__game;
    window.pedestrianReview = await import('/tools/pedestrians/scans/scene.js');
    game.post?.setScale(1);
    window.reviewSubjects = window.pedestrianReview.setupPedestrianReview(game, models);
    window.pedestrianReview.atDistance(game, window.reviewSubjects[0], 3);
    const canvas = game.renderer.domElement;
    return { framebuffer: [canvas.width, canvas.height],
      renderTarget: [game.post.uniforms.source.value.image.width, game.post.uniforms.source.value.image.height] };
  }, models);
  assert.deepEqual(display.framebuffer, [width, height]);
  assert.deepEqual(display.renderTarget, [width, height]);
  const shots = [];
  for (const id of models) {
    for (const distance of [1, 3, 10]) {
      const frame = await page.evaluate(({ id, distance }) => {
        const game = window.__game, review = window.pedestrianReview;
        const subject = window.reviewSubjects.find(person => person.appearance === id);
        review.stageSubjects(game, [subject]);
        for (let i = 0; i < 40; i++) review.atDistance(game, subject, distance, { draw: false });
        const view = review.atDistance(game, subject, distance, { frameHead: true });
        return { ...view, subject: subject.av?.tpl.name };
      }, { id, distance });
      assert.equal(frame.subject, id);
      assert.ok(Math.abs(frame.metres - distance) < .01);
      assert.ok(frame.sunHeight > .15);
      const file = id + '-' + distance + 'm.jpg';
      await page.screenshot({ path: path.join(output, file), type: 'jpeg', quality: 95 });
      shots.push({ file, ...frame });
    }
  }
  assert.deepEqual(errors, []);
  assert.ok(!net.files.some(([file]) => file.startsWith('assets/pedestrians/scans/')),
    'The normal game must stay independent of the previous scan cast.');
  await writeFile(path.join(output, 'review.json'), JSON.stringify({ display, shots, errors }, null, 2) + '\n');
  console.log('Captured ' + shots.length + ' checked images in ' + output);
} finally {
  await browser.close();
}
