// Build QA fixtures inside the real simulator through its existing debug entry point.
const GANDHI_CORNER = [-65.48, 573.40];
const COLLECTORATE_PROMENADE = 6919;
const PROMENADE_INNER_LANE = 9;
const yawTo = (a, b) => Math.atan2(b.x - a.x, b.z - a.z);
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

function castAs(game, actor, name, palette = 0) {
  const visualTpl = game.crowd.pool.templates.findIndex(template => template.name === name);
  if (visualTpl < 0) return;
  const model = game.crowd.pool.templates[visualTpl];
  Object.assign(actor, { visualTpl, appearance: name + '-' + (palette + 1), role: model.role,
    palette: model.palettes[palette], itpl: model.card });
}

export function runScenario(game, site) {
  if (!game?.crowd.layout?.cityWalkers) throw new Error('The pedestrian scenario requires the real Marine Drive map.');
  const { crowd, world, walker, car, camS, camera } = game;
  crowd.people = crowd.people.filter(person => !person.qa);
  crowd.away = crowd.away.filter(person => !person.qa);
  const nav = crowd.layout.cityWalkers, fixtures = [];
  const add = (position, yaw, name, opts = {}) => {
    const person = { ...position, qa: true, yaw, look: yaw, s: 1, zone: 'qa', spd: 0, v: 1.25, mode: 'stand',
      timer: 45, path: [], hp: 3, keep: 0, ...opts };
    crowd.initPerson(person);
    castAs(game, person, name, opts.paletteIndex);
    fixtures.push(person);
    return person;
  };
  const look = { mode: 5, init: false, uYaw: 0, uPitch: 0, departed: true, idle: 9 };
  if (site === 'gandhi') {
    if (game.mode !== 'foot') throw new Error('The Gandhi Maidan scene starts on foot.');
    const anchor = { x: GANDHI_CORNER[0], z: GANDHI_CORNER[1] };
    const nodes = [...nav.points.values()].flat().filter(p => dist(p, anchor) < 15 && nav.usable(p));
    const curb = nodes.sort((a, b) => dist(a, anchor) - dist(b, anchor))[0];
    const crossing = nav.crossing(curb, 'prev') || nav.crossing(curb, 'next');
    if (!crossing) throw new Error('The mapped sidewalk crossing fixture moved.');
    const away = crossing.side === 'next' ? 'prev' : 'next';
    const start = curb[away][away];
    const yaw = yawTo(start, crossing.to);
    Object.assign(walker, { x: start.x, z: start.z, y: nav.height(start.x, start.z), yaw, speed: 0, vx: 0, vz: 0 });
    Object.assign(camS, look, { yaw, uPitch: .055 });
    const i = curb[away];
    add({ x: i.x, y: nav.height(i.x, i.z), z: i.z }, yaw + Math.PI, 'office-administrator',
      { sidewalk: i, footward: crossing.side, zone: 'sidewalk', ar: 'city', act: 'phoneI' });
    const waiting = add(crossing.from, crossing.yaw, 'traffic-constable',
      { sidewalk: curb, footward: crossing.side, zone: 'sidewalk', ar: 'city',
        streetCrossing: crossing, mode: 'crossWait', timer: 1.2 });
    const walking = add(crossing.to, crossing.yaw, 'retired-teacher',
      { sidewalk: crossing.target, footward: crossing.side, zone: 'sidewalk', ar: 'city',
        mode: 'walk', path: [crossing.target[crossing.side], crossing.target[crossing.side]?.[crossing.side]].filter(Boolean) });
    walking.palette = '#c3a6b4';
    crowd.qaCrossing = waiting;
  } else if (site === 'ganga') {
    if (game.mode !== 'car') throw new Error('The Ganga Path scene starts behind the wheel.');
    const { F, prom } = crowd.layout, s = COLLECTORATE_PROMENADE;
    if (!prom.runAt(s)) throw new Error('The Collectorate promenade fixture moved.');
    const r = F.at(s, 0, {}), pose = world.poseAt(r.x, r.z, 1, 1.45);
    Object.assign(car, pose, { speed: 0, vx: 0, vz: 0, spin: 0, steer: 0 });
    Object.assign(camS, look, { yaw: pose.yaw, uYaw: .18, uPitch: .035 });
    for (const [index, name, act] of [
      [0, 'campus-cyclist', 'idle'], [1, 'campus-reader', 'talk'], [2, 'retired-clerk', 'fold'],
      [3, 'office-commuter', 'phoneI'], [4, 'riverfront-walker', 'idle'],
    ]) {
      const u = PROMENADE_INNER_LANE + (index % 2) * .62;
      const start = s + 14 + index * 5, place = F.at(start, u, {});
      const path = crowd.layout.promPath(start, start - 11, u);
      add({ x: place.x, y: world.walkAt(place.x, place.z, place.y), z: place.z }, pose.yaw + Math.PI, name,
        { ar: 'prom', zone: 'prom', paletteIndex: index % 2, act,
          mode: index % 2 ? 'stand' : 'walk', path: index % 2 ? [] : path, timer: 30 });
    }
  } else throw new Error('Use gandhi or ganga.');
  const last = camera.position.clone();
  if (site === 'gandhi') last.set(walker.x, walker.y + 1.6, walker.z);
  else last.set(car.x, car.y + 1.6, car.z);
  camera.position.copy(last);
  camera.rotation.set(0, (site === 'gandhi' ? walker.yaw : car.yaw) + Math.PI, 0);
  camera.updateMatrixWorld();
  crowd.people.push(...fixtures);
  return { site, mode: game.mode, fixtures: fixtures.length, focus: last.toArray() };
}

export function portrait(game, name, distance = 2.1) {
  const actor = game.crowd.people.find(p => p.qa && p.appearance?.startsWith(name));
  if (!actor) throw new Error('Portrait subject missing from the scene.');
  window.__step(1 / 60, [], false);
  const head = actor.av?.bones.Head?.getWorldPosition(game.camera.position.clone());
  const y = (head?.y ?? actor.y + 1.55) - .065;
  game.camera.position.set(actor.x + Math.sin(actor.yaw + .24) * distance,
    y + .04, actor.z + Math.cos(actor.yaw + .24) * distance);
  game.camera.lookAt(actor.x, y, actor.z);
  game.camera.fov = 43;
  game.camera.updateProjectionMatrix();
  game.camera.updateMatrixWorld();
  game.draw();
}
