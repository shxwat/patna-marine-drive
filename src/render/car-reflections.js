// Live local reflections for the car you drive: a cube probe at the car captures the real street
// (lane paint, trees, buildings and the sky) a face at a time when the car changes position, and the
// car's paint, chrome and glass reflect it through PMREM. The global sky probe stays on everything else.
import * as THREE from 'three';

export class CarReflections {
  constructor(renderer, size = 192) {
    this.renderer = renderer;
    this.rt = new THREE.WebGLCubeRenderTarget(size, { type: THREE.HalfFloatType, generateMipmaps: false });
    this.cam = new THREE.CubeCamera(0.4, 240, this.rt);
    this.face = 0; this.cooldown = 0; this.ready = false; this.car = null; this.mats = [];
    this.origin = new THREE.Vector3();
    this.lastEnvironment = null;
    this._hidden = [];
  }

  // Give the driven car its own copies of its materials and point them at the probe.
  attach(car) {
    if (this.car === car) return;
    this.detach();
    this.car = car; this.ready = false; this.face = this.cooldown = 0; this.lastEnvironment = null;
    // lamp materials are driven live by PlayerVehicle.render(): leave them shared
    const own = new Map(), live = new Set([car.headMat, car.tailMat, car.beamMat]);
    car.group.traverse((o) => {
      if (!o.isMesh || !o.material || live.has(o.material) || o.material.isMeshBasicMaterial || o.material.envMapIntensity === undefined) return;
      // only surfaces that mirror the street (paint, chrome, glass, lenses); rough trim and the
      // cabin stay on the sky probe, so the interior isn't lit by the bright street capture
      const m0 = Array.isArray(o.material) ? o.material[0] : o.material;
      if (/(^|_)int(_|\d|$)|seat|interior|leather|lether/i.test(o.name + ' ' + m0.name)) return;
      if (!(m0.userData.paint || m0.clearcoat > 0 || m0.metalness > 0.5 || m0.roughness < 0.3 || m0.transparent)) return;
      const list = Array.isArray(o.material) ? o.material : [o.material];
      const out = list.map((m) => {
        if (!own.has(m)) { const c = m.clone(); c.userData = { ...m.userData, probeOf: m, envI: m.envMapIntensity };
          // clone() drops shader patches (tinted glass etc.): carry them over
          c.onBeforeCompile = m.onBeforeCompile; c.customProgramCacheKey = m.customProgramCacheKey; own.set(m, c); }
        return own.get(m);
      });
      o.material = Array.isArray(o.material) ? out : out[0];
    });
    this.mats = [...own.values()];
  }

  detach() {
    if (!this.car) return;
    this.car.group.traverse((o) => {
      if (!o.isMesh || !o.material) return;
      const back = (m) => m.userData?.probeOf || m;
      o.material = Array.isArray(o.material) ? o.material.map(back) : back(o.material);
    });
    for (const m of this.mats) m.dispose();
    this.mats = []; this.car = null;
  }

  // Keep one capture origin for all six faces so moving reflections do not tear at the seams.
  // A parked car reuses its probe until the time of day changes.
  update(scene, dt = 1 / 60, pressure = 0) {
    const car = this.car;
    if (!car) return;
    if (!this.face && this.ready && this.lastEnvironment === scene.environment) {
      const dx=car.x-this.origin.x, dy=car.y+.95-this.origin.y, dz=car.z-this.origin.z;
      if (dx*dx+dy*dy+dz*dz<22*22) return;
    }
    this.cooldown = Math.max(0, this.cooldown - dt);
    if (this.cooldown > 1e-6) return;
    this.cooldown = (1 + pressure) / 20;
    const r = this.renderer, cam = this.cam;
    if (!this.face) {
      this.origin.set(car.x,car.y+.95,car.z);
      cam.position.copy(this.origin);
      cam.updateMatrixWorld();
      this.lastEnvironment = scene.environment;
    }
    const shadowAuto = r.shadowMap.autoUpdate, shadowDirty = r.shadowMap.needsUpdate, xr = r.xr.enabled;
    const hidden = car.group.visible, target = r.getRenderTarget();
    r.shadowMap.autoUpdate = false; r.shadowMap.needsUpdate = false; r.xr.enabled = false;
    car.group.visible = false;
    // Hide tiny ground/crowd/foliage scatter and UI-scale meshes during blurry 128/192px reflection capture.
    const skip = this._hidden;
    skip.length = 0;
    const ch = scene.children;
    for (let i = 0; i < ch.length; i++) {
      const o = ch[i];
      if (o.visible && o.userData.noReflect) { o.visible = false; skip.push(o); }
    }
    if (cam.coordinateSystem !== r.coordinateSystem) { cam.coordinateSystem = r.coordinateSystem; cam.updateCoordinateSystem(); }
    try {
      r.setRenderTarget(this.rt, this.face);
      r.render(scene, cam.children[this.face]);
    } finally {
      for (let i = 0; i < skip.length; i++) skip[i].visible = true;
      skip.length = 0;
      r.setRenderTarget(target);
      car.group.visible = hidden;
      r.shadowMap.autoUpdate = shadowAuto;
      r.shadowMap.needsUpdate = shadowDirty;
      r.xr.enabled = xr;
    }
    this.face = (this.face+1)%6;
    if (this.face) return;
    this.rt.texture.needsPMREMUpdate = true;
    const k = scene.environmentIntensity ?? 1;
    for (const m of this.mats) m.envMapIntensity = m.userData.envI * k;
    if (!this.ready) {
      this.ready = true;
      for (const m of this.mats) { m.envMap = this.rt.texture; m.needsUpdate = true; }
    }
  }
}
