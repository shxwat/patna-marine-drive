import * as THREE from 'three';
import { PlayerVehicle } from './player.js';
import { occupants, seatedPerson } from '../core/assets.js';
import { signTexture } from '../core/tex.js';

const UNITS = [0, 1, 2, 2, 3, 4];
const LABELS = ['', 'Dispatch', 'Pursuit', 'Pursuit', 'Priority pursuit', 'Priority pursuit'];

export class Police {
  constructor(scene, traffic) {
    this.scene = scene;
    this.traffic = traffic;
    this.units = [];
    this.events = new Map();
    this.level = 0;
    this.time = 0;
    this.charge = 0;
    this.status = '';
    this.releaseAt = 0;
    this.active = [];
  }

  get detained() { return this.time < this.releaseAt; }

  report(reason, minimum = 1) {
    if (this.detained || (this.events.get(reason) ?? -Infinity) > this.time) return;
    this.events.set(reason, this.time + (reason === 'checkpoint' ? 5 : 2.3));
    const before = this.level;
    this.level = Math.min(5, Math.max(minimum, this.level + 1));
    this.lastReport = this.time;
    this.charge = 0;
    this.hold = 0;
    if (!before) this.nextDispatch = this.time + 1.4;
    this.status = LABELS[this.level];
  }

  closestRoute(target, yaw) {
    let best = null, score = 88 ** 2;
    for (const path of this.traffic.paths) {
      const step = Math.round(10 / path.spacing);
      for (let i = 0; i < path.n; i += step) {
        const dy = (path.y?.[i] ?? 0) - target.y;
        if (Math.abs(dy) > 3.8) continue;
        const d = (path.x[i]-target.x)**2 + (path.z[i]-target.z)**2;
        const facing = yaw === undefined ? 0 : (1-Math.cos(yaw-path.yaw[i]))*90;
        if (d + facing >= score) continue;
        score = d + facing;
        best = { path, s:i * path.spacing };
      }
    }
    if (best) best.s = best.path.nearest(target.x,target.z,best.s);
    return best;
  }

  createUnit() {
    const pcol = new THREE.Color(0xe3e6e6);
    const model = new PlayerVehicle(this.scene,'suv','Bolero',{ traffic:true, detailed:false, paint:pcol });
    const { W,H,L } = model.dims;
    const mount = new THREE.Mesh(new THREE.BoxGeometry(W*.66,.075,.24),new THREE.MeshStandardMaterial({color:0x161c21,roughness:.46}));
    const roof = new THREE.Box3().setFromObject(model.body).max.y;
    mount.position.set(0,Math.min(H+.09,roof)+.045,-L*.14);
    const lights = [];
    const lamp = new THREE.BoxGeometry(W*.265,.115,.192);
    for (const [side,color] of [[-1,0xf71a28],[1,0x2558ff]]) {
      const mat = new THREE.MeshStandardMaterial({color,emissive:color,emissiveIntensity:.15,roughness:.26});
      const mesh = new THREE.Mesh(lamp,mat);
      mesh.position.set(side*W*.162,.095,0); mount.add(mesh); lights.push(mat);
    }
    model.body.add(mount);
    const map = this.livery ||= signTexture(['बिहार पुलिस','BIHAR POLICE'],{
      w:512,h:208,bg:'#13345c',font:i=>i?'bold 66px Arial':'bold 66px "Kohinoor Devanagari","Noto Sans Devanagari",Arial'
    });
    const doorLabel = new THREE.MeshStandardMaterial({map,roughness:.66,polygonOffset:true,polygonOffsetFactor:-1});
    for (const side of [-1,1]) {
      // Raycast the door panel so the decal follows each side of the actual Bolero shell.
      model.body.updateMatrixWorld(true);
      const z = .12*L, y = H*.5;
      const ray = new THREE.Raycaster(new THREE.Vector3(side*W,y,z),new THREE.Vector3(-side,0,0),0,W*1.15);
      const surface = ray.intersectObject(model.body,true).find(hit=>hit.object.material && !hit.object.material.transparent &&
        Math.abs(hit.face?.normal.x ?? 0) > .52);
      if (!surface) continue;
      const plaque = new THREE.Mesh(new THREE.PlaneGeometry(.67,.27),doorLabel);
      plaque.rotation.y = side*Math.PI/2;
      plaque.position.set(surface.point.x + side*.025,y,z);
      model.body.add(plaque);
    }
    const driver = occupants('Bolero','suv',model.dims,this.units.length)[0];
    if (driver) {
      const seat = new THREE.Group();
      seat.position.set(driver.x,driver.y,driver.z); seat.scale.setScalar(driver.scale);
      for (const mesh of seatedPerson(driver.who,'drive')) seat.add(mesh.clone());
      model.body.add(seat);
    }
    model.group.visible = false;
    const unit = { model, lights, pcol, dims:model.dims, speed:0, v:{}, active:false, distance:0 };
    this.units.push(unit);
    return unit;
  }

  dispatch(route, solids, camera, focus) {
    const path = route.path;
    const order = this.active.length;
    for (const distance of [105+order*32, 145+order*28, 185+order*26]) {
      const s = path.wrap(route.s-distance);
      if (path.open && route.s-s < 58) continue;
      const pose = path.sample(s,{});
      const dims = this.units[0]?.dims ?? {W:1.85,L:4.35,H:1.96};
      if (Math.hypot(pose.x-focus.x,pose.z-focus.z)<63 || this.traffic.inView({...pose,dims}) &&
          Math.hypot(pose.x-camera.position.x,pose.z-camera.position.z)<88) continue;
      if (!this.traffic.roomAt({...pose,dims},[...solids,...this.active],2)) continue;
      const unit = this.units.find(u=>!u.active) ?? this.createUnit();
      Object.assign(unit,pose,{path,s,active:true,speed:13,distance:0,accel:0,braking:false});
      unit.model.group.visible = true;
      this.active.push(unit);
      return;
    }
  }

  retire(unit) {
    unit.active = false; unit.model.group.visible = false; unit.speed = 0;
    this.active.splice(this.active.indexOf(unit),1);
  }

  update(dt, focus, carMode, solids, camera) {
    this.time += dt;
    if (!this.level) {
      if (!this.detained && this.status) this.clear();
      return null;
    }
    if (!this.routeAt || this.time >= this.routeAt) {
      this.route = this.closestRoute(focus,carMode && focus.speed>2 ? focus.yaw : undefined);
      this.routeAt = this.time + .45;
    }
    const route = this.route;
    const wanted = UNITS[this.level];
    if (route && this.time >= this.nextDispatch && this.active.length < wanted) {
      this.dispatch(route,solids,camera,focus);
      this.nextDispatch = this.time + Math.max(2,5-this.level*.5);
    }
    let near = null, nearest = Infinity;
    for (const u of this.active.slice()) {
      const d = Math.hypot(focus.x-u.x,focus.z-u.z);
      if (d > 390 || (u.path.open && u.s >= u.path.len-1)) {
        this.retire(u);
        continue;
      }
      const gap = route?.path===u.path ? this.traffic.rel(u.path,route.s-u.s) : d;
      let target = route ? 16 + this.level*2.8 : 9;
      if (route?.path===u.path && gap>=-5) target = Math.min(target,Math.max(0,(gap-10)*.56)+(carMode?focus.speed*.75:0));
      const fx = Math.sin(u.yaw), fz = Math.cos(u.yaw);
      for (const v of [...solids,...this.active,...this.traffic.near(u.x,u.z,42)]) {
        if (v===u || Math.abs(v.y-u.y)>1.85) continue;
        const x = v.x-u.x, z = v.z-u.z, ahead = x*fx+z*fz;
        const w = v.dims?.W ?? 1, l = v.dims?.L ?? 1;
        if (ahead<=0 || ahead>40 || Math.abs(x*fz-z*fx)>(w+u.dims.W)*.52) continue;
        const safe = Math.max(0,ahead-(l+u.dims.L)*.5-2.2);
        target = Math.min(target,Math.sqrt(8*safe));
      }
      if (!u.path.straight(u.s)) target = Math.min(target,9.5);
      const oldSpeed=u.speed, desired=THREE.MathUtils.clamp((target-u.speed)*1.9,-8,4.5);
      u.accel += THREE.MathUtils.clamp(desired-u.accel,-22*dt,16*dt);
      u.speed = Math.max(0,u.speed+u.accel*dt);
      const s = u.path.wrap(u.s+(oldSpeed+u.speed)*.5*dt);
      const pose = u.path.sample(s,u.v);
      if (this.traffic.roomAt({...pose,dims:u.dims},[...solids,...this.active.filter(v=>v!==u)],.06,true)) {
        u.distance += Math.hypot(pose.x-u.x,pose.z-u.z);
        const turn = Math.atan2(Math.sin(pose.yaw-u.yaw),Math.cos(pose.yaw-u.yaw));
        u.steer = THREE.MathUtils.lerp(u.steer??0,Math.atan2(turn*u.dims.L*.65,Math.max(.07,u.speed*dt)),1-Math.exp(-8*dt));
        Object.assign(u,pose,{s});
      } else { u.speed=0; u.accel=0; }
      u.braking = u.speed < oldSpeed-.045 || target < 1;
      u.model.showTraffic(u,this.traffic.night);
      const pulse=Math.floor(this.time*12)%12, strong=1.5+this.traffic.night*3;
      u.lights[0].emissiveIntensity = pulse===0 || pulse===2 ? strong : .15;
      u.lights[1].emissiveIntensity = pulse===6 || pulse===8 ? strong : .15;
      if (Math.abs(focus.y-u.y)<2 && d<nearest) { nearest=d; near=u; }
    }

    const inContact = nearest < 53+9*this.level;
    if (nearest < (carMode ? 14 : 19) && focus.speed < (carMode ? 1.75 : .75)) {
      this.hold = (this.hold ?? 0)+dt;
      this.status = 'Police stop';
      if (this.hold > 3.8) {
        this.level=0;
        this.status='Stopped by police';
        this.nearest=null;
        this.releaseAt=this.time+2.5;
        for (const unit of this.active) {
          unit.speed=0;unit.accel=0;unit.braking=true;
          unit.model.showTraffic(unit,this.traffic.night);
          for (const light of unit.lights) light.emissiveIntensity=.55;
        }
        return 'detained';
      }
    } else {
      this.hold=0;
      this.status = inContact ? (this.level===1 ? 'Police responding' : LABELS[this.level]) :
        this.time-this.lastReport>7 ? 'Searching' : LABELS[this.level];
    }
    if (this.time-this.lastReport > 7) this.charge = inContact ? Math.max(0,this.charge - dt*2) : this.charge+dt;
    if (this.charge > 8+this.level*2) {
      this.level--;
      this.charge=0;
      while (this.active.length>UNITS[this.level]) this.retire(this.active.at(-1));
      if (!this.level) { this.clear(); return 'cleared'; }
    }
    this.nearest = near;
    return null;
  }

  clear() {
    while (this.active.length) this.retire(this.active.at(-1));
    this.level=0; this.charge=0; this.hold=0; this.status=''; this.routeAt=0; this.nearest=null;
  }
}
