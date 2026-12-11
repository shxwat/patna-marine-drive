// node tools/pedestrians/scans/capture.mjs [output] [1920x1080,3024x1964] [--adults]
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launch, openPage } from '../../headless.mjs';

const adults = process.argv.includes('--adults');
const [destination, resolution] = process.argv.slice(2).filter(arg => arg !== '--adults');
const output = path.resolve(destination || (adults ? '.captures/adult-cast/verification' : '.captures/scan-review/verification'));
const sizes = (resolution || (adults ? '1920x1080' : '1920x1080,3024x1964')).split(',');
const lighting = ['daylight', 'sunset', 'night'];
const distances = [1, 3, 5, 10];
const report = { hardware: execFileSync('system_profiler', ['SPHardwareDataType', 'SPDisplaysDataType'], { encoding: 'utf8' })
  .split('\n').filter(line => /^\s*(Chip|Memory|Resolution):/.test(line)).map(line => line.trim()), trials: {} };
await mkdir(output, { recursive: true });

for (const size of sizes) {
  const [width, height] = size.split('x').map(Number);
  assert.ok(width > 0 && height > 0, 'Pass display dimensions as WIDTHxHEIGHT.');
  const location = path.join(output, size);
  await mkdir(location, { recursive: true });
  const { context, browser } = await launch({ width, height });
  try {
    const reviewedCast = adults ? 'adults' : 'scans';
    const { page, errors, net } = await openPage(context, 'index.html?capture&live=0&time=day&warm=0&q=ultra&npc=' + reviewedCast);
    await page.waitForFunction('window.__game', null, { timeout: 120_000 });
    const initialized = await page.evaluate(async adults => {
      const game = window.__game;
      window.scanQA = await import('/tools/pedestrians/scans/scene.js');
      const names = game.crowd.pool.templates.filter(tpl => adults ? tpl.adults : tpl.scan).map(tpl => tpl.name);
      if (names.length !== 5) throw new Error('Expected five loaded review subjects.');
      window.scanActors = window.scanQA.setupPedestrianReview(game, names);
      // Inspect actual native shading, even though Ultra normally upscales the world pass.
      game.post?.setScale(1);
      game.post?.setAO('half');
      for (let i = 0; i < 40; i++) window.scanQA.atDistance(game, window.scanActors[2], 3, { draw: false });
      return { ...window.scanQA.frameDiagnostics(game), casts: names };
    }, adults);
    if (adults) assert.ok(!net.files.some(([file]) => file.startsWith('assets/pedestrians/scans/')));
    assert.deepEqual(initialized.drawingBuffer, [width, height]);
    assert.deepEqual(initialized.sceneTarget, [width, height]);
    const trial = report.trials[size] = { display: initialized, shots: {}, errors };
    for (const [si, light] of lighting.entries()) {
      await page.evaluate((si) => {
        if (si === 0) return;
        window.__press('KeyT');
        for (let i = 0; i < 84; i++) window.scanQA.atDistance(window.__game, window.scanActors[2], 3, { draw: false });
      }, si);
      for (const id of initialized.casts) {
        for (const metres of distances) {
          const name = `${id}-${light}-${metres}m.jpg`;
          const frame = await page.evaluate(({ id, metres, adults }) => {
            const game = window.__game, p = window.scanActors.find(p => p.appearance === id);
            window.scanQA.stageSubjects(game, [p]);
            for (let i = 0; i < 12; i++) window.scanQA.atDistance(game, p, metres, { draw: false });
            const shot = window.scanQA.atDistance(game, p, metres, { frameHead: adults });
            const avatar = p.av;
            const soleGapsCm = avatar?.sole && avatar.feet.map((foot, i) => 100 * (avatar.soleY(i) - foot.ground));
            return { ...shot, soleGapsCm };
          }, { id, metres, adults });
          assert.ok(Math.abs(frame.metres - metres) < .01, name + ' camera distance');
          assert.ok(si === 0 ? frame.sunHeight > .15 : si === 1 ? Math.abs(frame.sunHeight) < .12 : frame.sunHeight < -.20,
            name + ' lighting condition');
          assert.equal(frame.lod, metres === 10 ? 'LOD2' : 'LOD1', name + ' mesh level');
          assert.ok(frame.soleGapsCm?.every(gap => Number.isFinite(gap) && Math.abs(gap) < 10),
            name + ' standing foot clearance: ' + frame.soleGapsCm);
          await page.screenshot({ path: path.join(location, name), type: 'jpeg', quality: 95 });
          trial.shots[name] = frame;
        }
      }
      console.log(size, light, Object.keys(trial.shots).length);
    }
    trial.motion = await page.evaluate(async adults => {
      const g = window.__game, qa = window.scanQA, actors = window.scanActors;
      qa.stageSubjects(g, actors);
      window.__press('KeyT'); // Return from night to the original daylight for gait evaluation.
      for (let i = 0; i < 70; i++) qa.atDistance(g, actors[2], 3, { draw: false });
      qa.startWalk(g, actors);
      const p = actors[2];
      const start = [p.x, p.z], totals = [], lifted = [], ankle = g.camera.position.clone();
      for (let i = 0; i < 185; i++) {
        qa.atDistance(g, p, 3, { draw: i % 4 === 0 });
        const a = p.av;
        if (!a?.sole || !(p.animSpeed > .3)) continue;
        for (const [index, foot] of a.feet.entries()) {
          if (!foot.planted || foot.weight < .83 || !Number.isFinite(foot.ground)) continue;
          foot.ankle.getWorldPosition(ankle);
          totals.push(100 * Math.hypot(ankle.x - foot.lock.x, ankle.z - foot.lock.z));
          lifted.push(100 * Math.abs(a.soleY(index) - foot.ground));
        }
      }
      const pct = values => values.length ? +values.sort((a, b) => a - b)[Math.floor(values.length * .95)].toFixed(2) : null;
      const sampleFrames = duration => new Promise(resolve => {
        const frames = [], costs = [];
        let start, prev;
        const loop = now => {
          if (start === undefined) start = prev = now;
          const elapsed = now - prev;
          if (elapsed > 0) {
            frames.push(elapsed);
            const begin = performance.now();
            g.frame(Math.min(.033, elapsed / 1000));
            costs.push(performance.now() - begin);
          }
          prev = now;
          if (now - start < duration) requestAnimationFrame(loop);
          else resolve({ fps: +((1000 * frames.length) / (now - start)).toFixed(1), frameMsP95: pct(frames),
            cpuMsP95: pct(costs), sampledFrames: frames.length,
            over16MsPercent: +(100 * frames.filter(ms => ms > 16.9).length / frames.length).toFixed(1) });
        };
        requestAnimationFrame(loop);
      });
      const cadence = await sampleFrames(adults ? 8500 : 3500);
      const gait = { walkedMeters: Math.hypot(p.x - start[0], p.z - start[1]), supportSamples: totals.length,
        ankleLockOffsetCmP95: pct(totals), soleHeightErrorCmP95: pct(lifted), cadence };
      if (adults) {
        g.post.setScale(.85);
        for (let i = 0; i < 4; i++) g.draw();
        const scene = g.post.uniforms.source.value.image;
        gait.scaled = { sceneTarget: [scene.width, scene.height], ...await sampleFrames(8500) };
        g.post.setScale(1);
      }
      // Move beyond the near meshes after warm-up to exercise the existing instanced far renderer.
      for (let i = 0; i < 200; i++) qa.atDistance(g, p, 42, { draw: false });
      const far = qa.atDistance(g, p, 42);
      const set = g.crowd.pool.far.sets[p.visualTpl];
      return { ...gait, instancing: far, instancedDraws: set.parts?.length || 0,
        instancedTriangles: (set.parts?.reduce((sum, part) => sum + part.mesh.geometry.index.count / 3, 0) || 0) };
    }, adults);
    const client = await context.newCDPSession(page);
    const heap = await client.send('Runtime.getHeapUsage');
    const cdp = await browser.newBrowserCDPSession();
    const processes = await cdp.send('SystemInfo.getProcessInfo');
    trial.jsHeapMiB = +(heap.usedSize / 1048576).toFixed(1);
    trial.processes = processes.processInfo.flatMap(process => {
      try {
        const rss = execFileSync('ps', ['-o', 'rss=', '-p', String(process.id)], { encoding: 'utf8' });
        return [{ type: process.type, rssMiB: +(Number(rss.trim()) / 1024).toFixed(1) }];
      } catch {
        return [];
      }
    });
    assert.ok(trial.motion.walkedMeters > 1 && trial.motion.supportSamples > 0, 'Scan walk must use simulated travel and foot locking');
    assert.equal(trial.motion.instancing.lod, 'instanced');
    if (adults) assert.ok(trial.motion.instancedDraws > 0);
    else assert.equal(trial.motion.instancedDraws, 1);
    assert.deepEqual(errors, []);
    if (size === sizes[0]) {
      for (const id of initialized.casts) {
        await page.evaluate(({ id, names }) => {
          const game = window.__game, qa = window.scanQA;
          const people = window.scanActors = qa.setupPedestrianReview(game, names);
          qa.startWalk(game, people);
          const p = people.find(p => p.appearance === id);
          for (let i = 0; i < 58; i++) qa.atDistance(game, p, 3, { draw: false });
          qa.atDistance(game, p, 3);
          if (!(p.animSpeed > .3)) throw new Error('Walking fixture blocked for ' + id);
        }, { id, names: initialized.casts });
        await page.screenshot({ path: path.join(location, id + '-walking-3m.jpg'), type: 'jpeg', quality: 95 });
      }
    }
    console.log(size, 'motion', JSON.stringify(trial.motion));
  } finally {
    await browser.close();
    await writeFile(path.join(output, 'review.json'), JSON.stringify(report, null, 2) + '\n');
  }
}
