const S = 6915, U = 9.1;
const VIEW_YAW = -.13;

// The surface and all lights come from the real Collectorate promenade.
export function setupScanReview(game) {
  const names = game.crowd.pool.templates.filter(tpl => tpl.scan).map(tpl => tpl.name);
  if (names.length !== 5) throw new Error('The five photogrammetry review assets did not load.');
  return setupPedestrianReview(game, names);
}

export function setupPedestrianReview(game, names) {
  if (game.mode !== 'foot') throw new Error('The pedestrian review begins on foot.');
  const { world, crowd } = game;
  const { F, prom } = crowd.layout;
  if (!prom.runAt(S) || !prom.runAt(S + 28)) throw new Error('The Collectorate review site moved.');
  const actors = names.map(name => {
    const visualTpl = crowd.pool.templates.findIndex(tpl => tpl.name === name);
    if (visualTpl < 0) throw new Error('Review asset did not load: ' + name);
    return { tpl: crowd.pool.templates[visualTpl], visualTpl };
  });
  const people = actors.map(({ tpl, visualTpl }, i) => {
    const anchor = F.at(S + i * 5.4, U + (i % 2) * .48, {});
    const yaw = Math.atan2(anchor.tx, anchor.tz) + Math.PI;
    const person = {
      x: anchor.x, z: anchor.z, y: world.walkAt(anchor.x, anchor.z, anchor.y), yaw, look: yaw, mode: 'stand',
      // Controlled fixture paths stay available at night while the ordinary crowd follows ENV.
      zone: 'road', ar: 'prom', home: { x: anchor.x, z: anchor.z }, spd: 0, v: 1.26, s: 1, timer: 120000, path: [], hp: 3, scanQA: true,
    };
    crowd.initPerson(person);
    const gait = tpl.adults && (tpl.role === 'office' || tpl.role === 'police') ? 'walkF' : 'walk2';
    if (tpl.adults && (tpl.role === 'elder' || tpl.role === 'vendor')) person.v = 1.06;
    Object.assign(person, { visualTpl, appearance: tpl.name, itpl: tpl.card ?? visualTpl, role: tpl.role, keep: 0,
      palette: tpl.palettes?.[0],
      act: 'idle', idle: 'idle', gait, gait0: gait, ph: .12 + i * .141, tempo: tpl.adults ? .89 + .055 * i : 1 });
    return person;
  });
  stageSubjects(game, people);
  const document = game.renderer.domElement.ownerDocument;
  for (const id of ['hud', 'hpBar', 'playerHealth']) {
    const node = document.getElementById(id);
    if (node) node.style.visibility = 'hidden';
  }
  return people;
}

// Keep other review subjects out of the sight line for distance comparisons.
export function stageSubjects({ crowd }, subjects) {
  crowd.people = [...crowd.people.filter(p => !p.scanQA), ...subjects];
  crowd.away = crowd.away.filter(p => !p.scanQA);
}

export function atDistance(game, person, distance, { draw = true, overview = false, frameHead = false, dt = 1 / 60 } = {}) {
  const { world, walker, camS, camera } = game;
  const az = person.yaw + (distance >= 30 ? Math.PI : VIEW_YAW);
  const dx = Math.sin(az), dz = Math.cos(az);
  let x = person.x + dx * distance, z = person.z + dz * distance;
  const yaw = Math.atan2(-dx, -dz);
  Object.assign(walker, { x: x + dx * .14, z: z + dz * .14, y: world.walkAt(x, z, person.y),
    yaw, speed: 0, vx: 0, vz: 0 });
  Object.assign(camS, { mode: 5, init: false, yaw, uYaw: 0, uPitch: distance < 2 ? .24 : .09, departed: true });
  game.renderer.domElement.ownerDocument.defaultView.__step(dt, [], false);
  const head = frameHead && distance < 2 && person.av?.bones.Head;
  let eye = person.y + 1.54, target = distance < 2 ? person.y + 1.41 : person.y + .97;
  let aimX = person.x, aimZ = person.z;
  if (head) {
    const rest = person.av.tpl.root.getObjectByName(head.name);
    const reference = rest.getWorldQuaternion(camera.quaternion.clone()).invert();
    const forward = camera.position.clone().set(0, 0, 1).applyQuaternion(reference)
      .applyQuaternion(head.getWorldQuaternion(camera.quaternion.clone()));
    forward.y = 0;
    forward.normalize();
    const position = head.getWorldPosition(camera.position.clone());
    x = person.x + forward.x * distance;
    z = person.z + forward.z * distance;
    eye = position.y + .13;
    target = position.y + .065;
    aimX = position.x;
    aimZ = position.z;
  }
  camera.position.set(x, eye, z);
  camera.lookAt(aimX, target, aimZ);
  camera.fov = overview ? 64 : 45;
  camera.near = .07;
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  if (draw) game.draw();
  const nearDetail = person.av?.scanNear ?? person.av?.adultNear?.[0];
  const lowDetail = person.av?.scanFar ?? person.av?.adultCompact?.[0];
  return { lod: person.vat ? 'instanced' : nearDetail?.visible ? 'LOD1' : lowDetail?.visible ? 'LOD2'
    : person.av ? 'skinned' : 'card',
    metres: Math.hypot(camera.position.x - person.x, camera.position.z - person.z),
    sunHeight: game.ENV.sun.altitude, sceneFov: camera.fov };
}

export function startWalk(game, people) {
  const { F } = game.crowd.layout;
  for (const [i, person] of people.entries()) {
    const s = S + i * 5.4, lane = U + i % 2 * .48, q = F.at(s + 2, lane, {});
    Object.assign(person, { mode: 'walk', yaw: Math.atan2(q.x - person.x, q.z - person.z), timer: 120,
      path: game.crowd.layout.promPath(s, s + 16, lane) });
  }
}

export function frameDiagnostics(game) {
  const r = game.renderer;
  const old = r.info.autoReset;
  r.info.autoReset = false;
  r.info.reset();
  game.draw();
  r.info.autoReset = old;
  return {
    drawingBuffer: [r.domElement.width, r.domElement.height],
    drawCalls: r.info.render.calls, triangles: r.info.render.triangles,
    sceneTarget: game.post ? [game.post.uniforms.source.value.image.width, game.post.uniforms.source.value.image.height] : [r.domElement.width, r.domElement.height],
    textures: r.info.memory.textures,
    casts: game.crowd.pool.templates.filter(t => t.scan).map(t => t.name),
    far: game.crowd.pool.far?.stats() || null,
    device: r.getContext().getParameter(r.getContext().getExtension('WEBGL_debug_renderer_info')?.UNMASKED_RENDERER_WEBGL ?? r.getContext().RENDERER),
    viewport: [innerWidth, innerHeight],
  };
}
