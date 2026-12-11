import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { launch, openPage } from '../../headless.mjs';

const { browser, context } = await launch({ width: 1920, height: 1080 });
const report = {};
const output = '.captures/adult-cast';
await mkdir(output, { recursive: true });
try {
  for (const mode of ['default', 'adults']) {
    const { page, errors, net } = await openPage(context, 'index.html?capture&live=0&time=day&warm=0&q=high' + (mode === 'adults' ? '&npc=adults' : ''));
    await page.waitForFunction('window.__game', null, { timeout: 120_000 });
    report[mode] = await page.evaluate(async mode => {
      const g = window.__game;
      const { A } = await import('/src/core/assets.js');
      const templates = g.crowd.pool.templates;
      const list = {
        original: A.people.map(t => t.name), standard: A.pedestrians.map(t => t.name),
        extra: templates.filter(t => t.adults).map(t => t.name), player: A.hero.name,
      };
      if (mode === 'default') return list;
      const qa = await import('/tools/pedestrians/scans/scene.js');
      const { Avatar } = await import('/src/people/people.js');
      const { gaitName } = await import('/src/pedestrians/gait.js');
      const fixtures = qa.setupPedestrianReview(g, list.extra);
      const finite = a => Object.values(a.bones).every(b => b.position.toArray().every(Number.isFinite) && b.quaternion.toArray().every(Number.isFinite));
      const acts = ['idle', 'idle2', 'talk', 'talkI', 'phone', 'phoneI', 'pace', 'sitC', 'sitG', 'sitI', 'sitT', 'sitL', 'fold', 'no', 'yes', 'agree', 'headShake', 'rail', 'railC', 'eat', 'crouch', 'selfie', 'serve'];
      const rows = [];
      for (const p of fixtures) {
        const t = templates[p.visualTpl];
        const avatar = new Avatar(t);
        const checks = {};
        const tracks = Object.entries(t.clips).map(([name, clip]) => ({
          clip: name, tracks: clip.tracks.length,
          targets: clip.tracks.every(track => Boolean(avatar.root.getObjectByName(track.name.split('.')[0]))),
        }));
        const props = {};
        for (const act of acts) {
          for (let i = 0; i < 32; i++) avatar.move(0, 1 / 60, act, 'walk2', 0, { facePhase: i / 300 });
          const expected = ['selfie', 'serve'].includes(act) ? 'idle' : act;
          checks[act] = expected === avatar.cur && finite(avatar) && avatar.act[expected].getEffectiveWeight() > .8;
          if (act.startsWith('phone') || act === 'pace') props[act] = !!avatar.callPhone?.visible;
          if (act === 'selfie' || act === 'serve') props[act] = !!avatar.heldProp?.visible;
        }
        checks.blink = false;
        for (let i = 0; i < 390; i++) {
          avatar.move(0, 1 / 60, 'idle', 'walk2', 0, { facePhase: .3 });
          checks.blink ||= avatar.face?.morphTargetInfluences[avatar.face.morphTargetDictionary.Blink] > .2;
        }
        checks.talkMorph = false;
        for (let i = 0; i < 15; i++) {
          avatar.move(0, 1 / 60, 'talk', 'walk2', 0, { facePhase: .3 });
          checks.talkMorph ||= avatar.face?.morphTargetInfluences[avatar.face.morphTargetDictionary.Speak] > .01;
        }
        for (const [key, speed] of [['walk', 1.15], ['run', 3.0], ['sprint', 4.3]]) {
          for (let i = 0; i < 32; i++) avatar.move(speed, 1 / 60, 'idle', 'walk', 0);
          checks[key] = avatar.cur === key && finite(avatar);
        }
        for (const key of ['roll', 'fall', 'knock', 'getup']) {
          for (let i = 0; i < 32; i++) avatar.move(0, 1 / 60, 'idle', 'walk', 0, { down: [key, i / 120] });
          checks[key] = avatar.cur === key && finite(avatar);
        }
        checks.punchPose = avatar.punch(1);
        for (let i = 0; i < 30; i++) avatar.move(0, 1 / 60, 'idle', 'walk', 0, { fighting: true });
        checks.punchPose &&= finite(avatar);
        avatar.dispose();

        qa.stageSubjects(g, [p]);
        for (let i = 0; i < 50; i++) qa.atDistance(g, p, 3, { draw: false });
        const oldStart = [p.x, p.z];
        const turn = p.yaw;
        p.mode = 'walk';
        p.path = [{ x: p.x + Math.sin(turn) * 8, z: p.z + Math.cos(turn) * 8 }];
        for (let i = 0; i < 125; i++) qa.atDistance(g, p, 3, { draw: false });
        const travelled = Math.hypot(p.x - oldStart[0], p.z - oldStart[1]);
        checks.worldWalk = travelled > 1 && p.av?.tpl === t && p.av?.cur === gaitName(t, p.animSpeed, p.gait);
        const time = Number.isFinite(p.listenAfter) ? p.listenAfter + 1 : 100000;
        g.crowd.hearHorn(p.x + 2, p.y, p.z + 2, time);
        checks.horn = Boolean(p.attention);
        for (const [act, mode] of [['phone', 'stand'], ['sitC', 'sit'], ['talk', 'stand']]) {
          Object.assign(p, { act, mode, look: p.yaw, timer: 50, path: [], animSpeed: 0, spd: 0, attention: null });
          for (let i = 0; i < 45; i++) qa.atDistance(g, p, 3, { draw: false });
          checks['world_' + act] = p.av?.cur === act && finite(p.av);
          if (act === 'phone') checks.world_phoneProp = !!p.av?.callPhone?.visible;
        }
        checks.existingNearby = g.crowd.people.some(candidate =>
          !candidate.scanQA && (candidate.visualTpl ?? candidate.tpl) < A.people.length + A.pedestrians.length);
        p.act = 'agree';
        for (let i = 0; i < 190; i++) qa.atDistance(g, p, 41, { draw: false });
        let actual = qa.atDistance(g, p, 41);
        const far = g.crowd.pool.far.sets[p.visualTpl];
        const key = far.keys?.agree;
        const frame = far.parts?.[0]?.poses.getX(0);
        checks.farGesture = actual.lod === 'instanced' && key?.n > 1 && far.keys.headShake?.n > 1 &&
          frame >= key.start && frame < key.start + key.n;
        for (let i = 0; i < 48; i++) actual = qa.atDistance(g, p, 3, { draw: false });
        checks.nearReturn = actual.lod === 'LOD1' && p.av?.tpl === t && p.av?.cur === 'agree';
        rows.push({ id: t.name, clips: tracks.length, missingBindings: tracks.filter(x => !x.targets).map(x => x.clip), travelled, checks, props });
      }
      qa.stageSubjects(g, []);
      const anyNewAmbient = g.crowd.people.some(p => !p.scanQA && templates[p.visualTpl ?? p.tpl]?.adults);
      const { runScenario } = await import('/tools/pedestrians/scenario.js');
      runScenario(g, 'gandhi');
      const p = g.crowd.qaCrossing, { from, to } = p.streetCrossing;
      const officer = templates.find(t => t.name === 'patna-traffic-officer');
      Object.assign(p, { visualTpl: templates.indexOf(officer), palette: officer.palettes[0] });
      const dx = to.x - from.x, dz = to.z - from.z, length = Math.hypot(dx, dz);
      const approaching = {
        x: (from.x + to.x) / 2 - dz / length * 25, z: (from.z + to.z) / 2 + dx / length * 25,
        y: from.y, vx: dz / length * 8, vz: -dx / length * 8, dims: { L: 4.2, W: 1.9 },
      };
      const trafficNear = g.traffic.near;
      let blocked = true, waited, crossed, animated = false;
      try {
        g.traffic.near = function (x, z, radius, out) {
          if (radius !== 125) return trafficNear.call(this, x, z, radius, out);
          out.length = 0;
          if (blocked) out.push(approaching);
          return out;
        };
        for (let i = 0; i < 110; i++) window.__step(1 / 60, [], false);
        waited = p.mode === 'crossWait';
        blocked = false;
        for (let i = 0; i < 330; i++) {
          window.__step(1 / 60, [], false);
          animated ||= p.av?.tpl === officer && p.animSpeed > .35 &&
            p.av.cur === gaitName(officer, p.animSpeed, p.gait);
        }
        crossed = !p.streetCrossing && Math.hypot(p.x - from.x, p.z - from.z) > length - .7;
      } finally {
        g.traffic.near = trafficNear;
      }
      return { ...list, rows, anyNewAmbient, crossing: { waited, crossed, animated } };
    }, mode);
    report[mode].adultAssetRequests = net.files.filter(([path]) => path.startsWith('assets/pedestrians/adults/')).length;
    report[mode].errors = errors;
    assert.deepEqual(errors, []);
    await page.close();
  }

  const { page, errors } = await openPage(context, 'tools/pedestrians/scans/review.html?npc=adults');
  await page.waitForFunction(() => document.querySelector('#status').textContent.includes('LOD1'), null, { timeout: 120_000 });
  const play = page.getByRole('button', { name: 'Play action' });
  const action = page.getByLabel('Action');
  for (const [value, clip] of [['talk', 'talk'], ['phone', 'phone'], ['sitG', 'sitG'], ['jog', 'run']]) {
    await action.selectOption(value);
    await play.click();
    await page.waitForFunction(({ clip, value }) => {
      const game = document.querySelector('iframe').contentWindow.__game;
      const person = game.crowd.people.find(p => p.appearance === 'patna-saree-shopper');
      return person?.av?.cur === clip && (value !== 'phone' || person.av.callPhone?.visible);
    }, { clip, value });
    await page.getByRole('button', { name: 'Return to portrait' }).click();
  }
  report.review = { actions: ['talk', 'phone', 'sitG', 'jog'], errors };
  assert.deepEqual(errors, []);
} finally {
  await writeFile(output + '/action-report.json', JSON.stringify(report, null, 2) + '\n');
  await browser.close();
}
assert.deepEqual(report.default.original, report.adults.original);
assert.deepEqual(report.default.standard, report.adults.standard);
assert.equal(report.default.player, report.adults.player);
assert.equal(report.default.adultAssetRequests, 0);
assert.equal(report.adults.extra.length, 5);
assert.equal(report.adults.anyNewAmbient, false);
assert.deepEqual(report.adults.crossing, { waited: true, crossed: true, animated: true });
for (const row of report.adults.rows) {
  assert.deepEqual(row.missingBindings, [], row.id + ' animation bindings');
  for (const [action, passed] of [...Object.entries(row.checks), ...Object.entries(row.props)]) {
    assert.equal(passed, true, row.id + ' ' + action);
  }
  console.log(row.id + ': ' + row.clips + ' clips bind to the rig. Action, prop, and LOD checks passed.');
}
console.log('Original player and ambient rosters match in both modes.');
console.log('Adult crossing at Gandhi Maidan and the action selector passed.');
