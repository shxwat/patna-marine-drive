const assert = (condition, message) => { if (!condition) throw new Error(message); };
const finitePose = (object) => [...object.position.toArray(), ...object.quaternion.toArray()].every(Number.isFinite);

export async function runEngineChecks(win, scenario) {
  const g = win.__game, { world, walker, traffic, car } = g;
  const step = (n = 1, keys = []) => { for (let i = 0; i < n; i++) win.__step(1 / 60, keys, false); };
  const press = (code) => { win.__press(code); step(); };
  const notes = [];
  if (scenario === 'simulation-camera') {
    const start = { x: car.x, y: car.y, z: car.z };
    for (let pass = 0; pass < 6; pass++) {
      press('KeyC'); step(25);
      const { position, fov } = g.camera;
      const distance = Math.hypot(position.x - start.x, position.z - start.z);
      assert(finitePose(g.camera) && fov > 15 && fov < 100, 'Camera has invalid projection or pose');
      assert(distance < 350, 'Camera left the local road');
      if (g.camS.mode === 4) {
        assert(g.camS.cine.t > 0.3, 'Cinematic camera keeps restarting its shot');
        assert(distance > 30 && distance < 95, 'Cinematic camera is outside its roadside range');
      }
      if (g.camS.mode === 5) assert(!walker.group.visible, 'First-person camera shows the player model');
    }
    assert(walker.group.visible, 'Returning to chase did not restore the player model');
    step(36, ['KeyW']);
    const spin = car.wheels.map(w => w.mesh.rotation.x);
    step(60, ['KeyW']);
    assert(car.speed > 3 && car.wheels.some((w, i) => Math.abs(w.mesh.rotation.x - spin[i]) > 0.1), 'Acceleration or wheel animation failed');
    const { renderer, scene, camera } = g;
    const render = renderer.render, casterPosition = car.group.position.clone();
    renderer.render = function (renderScene, renderCamera) {
      if (renderScene === scene && renderCamera === camera) {
        if (renderer.shadowMap.needsUpdate) casterPosition.copy(car.group.position);
        assert(car.group.position.distanceTo(casterPosition) <= 0.045, 'The moving car outran its displayed shadow');
      }
      return render.call(this, renderScene, renderCamera);
    };
    try {
      g.draw();
      for (let i = 0; i < 24; i++) g.frame(1 / 120);
    } finally {
      renderer.render = render;
    }
    press('KeyM');
    const before = [car.x, car.z];
    step(34, ['KeyW']);
    assert(g.fullmap.open && car.x === before[0] && car.z === before[1], 'Full map did not pause driving');
    press('Escape');
    assert(!g.fullmap.open, 'Escape did not close the map');
    press('KeyR');
    assert(car.speed < 0.2 && Number.isFinite(car.y), 'Reset retained vehicle motion');
    notes.push('Six camera modes, wheel rotation, moving shadow at 120 Hz, map pause, reset');
  } else if (scenario === 'simulation-walk') {
    press('KeyF');
    for (let i = 0; i < 360 && g.jack; i++) step();
    assert(g.mode === 'foot', 'The driver could not exit on the real map');
    const c = world.cws[0], index = Math.round(810 / (c.len / c.n));
    const pad = world.poseAt(c.x[index], c.z[index], 0);
    Object.assign(walker, pad, { vx: 0, vz: 0, speed: 0, vy: 0, ground: true });
    g.camS.yaw = walker.yaw; g.camS.uYaw = 0;
    const initial = [walker.x, walker.z, walker.phase];
    step(55, ['KeyW']);
    assert(Math.hypot(walker.x - initial[0], walker.z - initial[1]) > 0.7, 'Walk moved too little');
    assert(walker.phase !== initial[2], 'Gait did not advance with distance');
    step(55, ['KeyW', 'ShiftLeft']);
    assert(walker.speed > 2.6 && ['run', 'sprint'].includes(walker.av.cur), 'Sprint did not select a running cycle');
    step(47, ['ControlLeft']);
    assert(walker.av.cur === 'crouch', 'Crouch did not select the crouch pose');
    press('Space');
    assert(!walker.ground, 'Jump did not leave the ground');
    step(72);
    assert(walker.ground && finitePose(walker.group), 'Jump did not land on a finite pose');
    for (let i = 0; i < 13; i++) win.__advance(0.045);
    assert(finitePose(walker.group), 'Character pose failed after slow frames');
    notes.push('Real-map exit, distance-based gait, sprint, crouch, jump and slow frames');
  } else if (scenario === 'simulation-weather') {
    const { core, ENV } = win.__env;
    core.preset('clear'); core.setCustom('hour', 14);
    step(100);
    const bright = g.sun.intensity, clearFog = g.scene.fog.density;
    core.preset('monsoon'); core.setCustom('hour', 22);
    step(160);
    const rain = g.scene.getObjectByName('Monsoon rain');
    assert(rain?.visible && g.weather.wetness > 0.5, 'Monsoon did not show rain and wet surfaces');
    assert(g.sun.intensity < bright && ENV.lightsOn > 0.65, 'Night lighting did not transition');
    core.preset('fog'); core.setCustom('hour', 7);
    step(160);
    assert(g.scene.fog.density > clearFog * 2.5, 'Fog preset did not reduce visibility');
    core.preset('clear'); core.setCustom('hour', 14);
    // Wait through the rain particles' normal easing tail before checking visibility.
    step(570);
    assert(!rain.visible && ENV.lightsOn < 0.35 && Number.isFinite(ENV.visibility), 'Clear weather did not restore consistent state');
    notes.push('Day, monsoon, night lamps, fog, and recovery to clear');
  } else if (scenario === 'simulation-traffic') {
    const road = world.lanePaths[0], q = road.sample(655, {});
    assert(world.trafficSurfaceAt(q.x, q.z, q.y) && !world.trafficSurfaceAt(q.x, q.z, q.y - 8), 'Road obstacle query mixed stacked levels');
    const person = { x: q.x, y: q.y, z: q.z };
    const below = { ...person, y: q.y - 8 };
    const oldUpdate = g.crowd.update, updateTraffic = traffic.update;
    let observed;
    g.crowd.people.push(person, below);
    g.crowd.update = () => [];
    traffic.update = function(dt, obstacles, focus) {
      observed = [...obstacles];
      return updateTraffic.call(this, dt, obstacles, focus);
    };
    try { step(); } finally {
      g.crowd.people.splice(-2);
      g.crowd.update = oldUpdate;
      traffic.update = updateTraffic;
    }
    assert(observed.some(p => p.x === q.x && p.z === q.z && p.y === q.y && p.r === 0.5), 'Real-map traffic ignored a pedestrian in the lane');
    assert(!observed.some(p => p.x === q.x && p.z === q.z && p.y === below.y && p.r === 0.5), 'Traffic reacted to a pedestrian below the road');
    assert(traffic.vehicles.some(v => v.active), 'Traffic did not spawn');
    for (const v of traffic.vehicles) if (v.active) {
      assert(v.s >= 0 && v.s <= traffic.paths[v.lane].len, 'Car escaped its mapped route');
      assert([v.x, v.y, v.z, v.yaw, v.speed].every(Number.isFinite), 'Traffic produced a non-finite pose');
    }
    notes.push('Real-map pedestrian obstacles, stacked road levels, and traffic route bounds');
  } else if (scenario === 'simulation-bailey') {
    const source = { x: car.x, y: car.y, z: car.z };
    const x = -1417, z = -2212;
    const onBailey = v => traffic.paths[v.lane].localSpeed;
    g.setSceneryFocus({ x, z, y: world.terrainAt(x, z) });
    step(120);
    // walkers only take a pavement slot once its street tile has streamed in (the drawn surface says where the
    // asphalt is): give the jump a few seconds of real time, as a player would get, then let the crowd fill in
    const tiles = world.streetTiles, ready = () => !tiles?.readyAt || [-150, 0, 150].every(dx => [-150, 0, 150].every(dz => tiles.readyAt(x + dx, z + dz)));
    // streaming runs with the drawn frame (__step with draw), as in play
    for (let t = 0; t < 300 && !ready(); t++) { win.__step(1 / 60, [], true); await new Promise(r => setTimeout(r, 40)); }
    assert(ready(), 'Bailey Road street tiles did not stream in');
    step(60);
    const moving = traffic.vehicles.filter(v => v.active && onBailey(v) && v.speed > 1);
    const aboveGround = v => v.y > world.terrainAt(v.x, v.z) + 2.5;
    assert(moving.some(aboveGround) && moving.some(v => !aboveGround(v)), 'Bailey Road did not have traffic on both levels');
    assert(moving.some(v => v.type === 'bike') && moving.some(v => v.type === 'auto'), 'Bailey Road traffic lost its two- and three-wheelers');
    assert(!moving.some(v => v.variant === 'Fortuner'), 'A Fortuner was assigned to Bailey Road local traffic');
    assert(!moving.some(v => world.audioBlockedAt(v.x, v.y + .65, v.z)), 'Bailey Road traffic entered a building');
    const people = g.crowd.people.filter(p => p.sidewalk);
    assert(people.length > 0, 'Bailey Road sidewalks were empty');
    assert(!people.some(p => world.trafficSurfaceAt(p.x, p.z, p.y, .1)), 'Bailey Road sidewalk crowd occupied a travel lane');
    g.setSceneryFocus(source);
    step(30);
    assert(!traffic.vehicles.some(onBailey), 'Bailey Road did not return borrowed vehicles to the main pool');
    assert(![...g.crowd.people, ...g.crowd.away].some(p => p.sidewalk), 'Bailey Road crowd was retained after leaving');
    g.setSceneryFocus(null);
    notes.push('Mixed traffic on both road levels, sidewalk clearance, and pool reuse');
  } else if (scenario === 'simulation-junction') {
    const { bridges } = world;
    assert(!bridges.decks.some(deck => deck.ids.some(id => [315616230, 477642226, 1195991823].includes(id))),
      'An ordinary street was built as a flyover');
    assert(bridges.links.filter(link => link.streetKey).length >= 2, 'The junction and street layers did not deduplicate');
    const overpass = bridges.gsList[0];
    assert(overpass, 'Gandhi Setu is absent');
    const i = overpass.p.findIndex(([x, z], i) => overpass.y[i] > 6 && world.deckAt(x, z) === 0);
    assert(i >= 0, 'Gai Ghat crossing is absent');
    const [x, z] = overpass.p[i], deckY = overpass.y[i];
    assert(Math.abs(world.heightAt(x, z, 0)) < 0.1, 'Underpass snapped onto the upper deck');
    assert(Math.abs(world.heightAt(x, z, deckY) - deckY) < 0.15, 'The upper deck snapped to the highway');
    for (const id of [1290835645, 1393755918]) {
      const link = bridges.links.find(l => l.id === id);
      assert(link?.joins.some(([, kind]) => kind === 'main'), 'Ramp lost its shared junction node');
      let surface = link.y[0];
      for (let i = 1; i < link.p.length; i++) {
        const [ax, az] = link.p[i - 1], [bx, bz] = link.p[i];
        const n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az)));
        for (let j = 1; j <= n; j++) {
          const t = j / n;
          const next = world.heightAt(ax + (bx - ax) * t, az + (bz - az) * t, surface);
          assert(Math.abs(next - surface) < 0.6, 'A junction contains a discontinuous driving surface');
          surface = next;
        }
      }
    }
    assert(bridges.network.blocked.length > 0, 'Support clearance did not run');
    notes.push('Separate deck levels, two connected ramp profiles, and support clearance');
  } else if (scenario === 'simulation-rail') {
    const { rail, jp } = world.bridges;
    assert(rail.tracks.length === 2, 'J.P. Setu is missing a mapped track');
    assert(jp.truss[1] - jp.truss[0] > 4400, 'The road truss stops before the north rail landing');
    for (const track of rail.tracks) {
      assert(track.trussEnd - track.trussStart > 4500, 'A rail alignment ends before the north landing');
      assert(track.points[0][0] < 3000 && track.points.at(-1)[0] > 7400, 'A rail approach was cut off');
      for (let i = 1; i < track.points.length; i++) {
        const length = track.distance[i] - track.distance[i - 1];
        const maxSpacing = track.kinds[i - 1] === 'truss' ? 16.01 : 4.01;
        assert(length > 0 && length <= maxSpacing, 'A rail alignment has a gap or repeated sample');
        assert(Math.abs(track.heights[i] - track.heights[i - 1]) <= length * 0.0451, 'Rail grade changes abruptly');
      }
    }
    const train = g.scene.getObjectByName('J.P. Setu passenger train');
    assert(train?.children.every(mesh => mesh.count > 0), 'The complete train was not initialized');
    const loco = train.children.find(mesh => mesh.count === 1);
    const from = loco.instanceMatrix.array[12];
    step(90);
    assert(Math.abs(loco.instanceMatrix.array[12] - from) > 12, 'The train did not advance along the rail');
    const interval = 7;
    for (let i = 0; i < 80; i++) world.bridges.update(i * interval, interval);
    for (const mesh of train.children) {
      const positions = new Set();
      for (let i = 0; i < mesh.count; i++) {
        const matrix = mesh.instanceMatrix.array.slice(i * 16, i * 16 + 16);
        assert(matrix.every(Number.isFinite), 'The train wrote an invalid instance transform');
        const at = matrix.slice(12, 15).join(',');
        assert(!positions.has(at), 'Coaches stacked up at a route end');
        positions.add(at);
      }
    }
    notes.push('Both tracks, continuous approaches, full crossing, moving train, and coach cleanup');
  } else if (scenario === 'simulation-police') {
    const police = g.police;
    assert(police, 'Police system is absent in compact mode');
    police.report('checkpoint', 2);
    police.report('checkpoint', 2);
    assert(police.level === 2, 'Repeated incident bypassed its cooldown');
    step(240);
    assert(police.active.length >= 1 && police.active.every(unit => finitePose(unit.model.group)), 'Dispatch failed to create a valid patrol');
    police.report('patrol', 5);
    assert(police.level === 5, 'Wanted-state escalation failed');
    police.clear();
    assert(police.level === 0 && police.active.length === 0, 'Clearing the wanted state left a patrol active');
    notes.push('Dispatch, duplicate-incident cooldown, escalation and cleanup');
  }
  win.__step(1 / 60);
  return notes.join('\n');
}
