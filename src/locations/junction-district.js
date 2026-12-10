// First integrated district layer. Landmarks own their loaded GLTF instances;
// the decoder and renderer remain shared with the rest of the session.
import * as THREE from 'three';
import {buildPlayerHome} from '../gameplay/player-home.js';
import {ensureSceneryRows} from '../realmap/promenade.js';
import { stationContacts, stationEntrance } from './patna-junction/contacts.js';
import { Tiles } from '../realmap/batch.js';
import { GROUND } from '../realmap/data.js';
import { buildFlyovers } from './patna-junction/flyovers.js';
import { SpatialGrid, decodeStreets } from '../realmap/city.js';
import { buildForecourt, forecourtContains } from './patna-junction/forecourt.js';
import { cityTransform } from './patna-junction/geo.js';
import { loadLandmarks } from './patna-junction/landmarks.js';
export function junctionDistrict(scene, quality, world, materials) {
  const frame = new THREE.Group(), {origin,scaleZ}=cityTransform;
  frame.position.set(origin.x,world.terrainAt(origin.x,origin.z),origin.z);
  frame.scale.z=scaleZ;
  const localCamera = new THREE.Vector3();
  let timetable=null;
  let active=null, pending=null, wanted=false, night=0, retry=0;
  function release(group) {
    group.removeFromParent();
    const resources=new Set();
    group.traverse(o=>{
      if(!o.isMesh && !o.isLine && !o.isPoints)return;
      if(o.isInstancedMesh)o.dispose();
      if(o.userData.sharedParts)return;
      resources.add(o.geometry);
      for(const m of Array.isArray(o.material)?o.material:[o.material]){
        if(Object.values(materials).includes(m))continue;
        resources.add(m);
        for(const value of Object.values(m)) if(value?.isTexture) resources.add(value);
      }
    });
    for(const r of resources)r.dispose();
  }
  async function acquire(){

    const root=new THREE.Group(), unregister=[];
    try {
      const {stationProps,stationCrowdLayout}=await import('./patna-junction/life.js');
      const lighting=[];
      const [landmarks,map]=await Promise.all([
        loadLandmarks(root,{quality,groundY:frame.position.y}),
        fetch(new URL('../../assets/locations/patna-junction/map.json',import.meta.url)).then(r=>{
          if(!r.ok)throw Error('Station road data '+r.status);
          return r.json();
        }),
      ]);
      if(!wanted){release(root);return}
      const {buildRail}=await import('./patna-junction/rail.js');
      const rail=await buildRail(root,{quality,externalCamera:true,onNight:fn=>lighting.push(fn)});
      if(!wanted){release(root);return}
      const raised=decodeStreets(map.streets).flatMap((s,k)=>map.streetY[k] ?
        [{...s,y:map.streetY[k].map(v=>v/100),oneway:map.oneway[k]}] : []);
      const tiles=new Tiles(400);
      const {deckAt,muralMaterials,lampMeshes,lampPos:flyoverLamps}=buildFlyovers(raised,tiles,fn=>lighting.push(fn));
      for(const mesh of tiles.meshes({...materials,...muralMaterials},{shadow:{conc:true}})){
        mesh.position.y-=GROUND;
        mesh.updateMatrix();
        root.add(mesh);
      }
      for(const mesh of lampMeshes || []){
        mesh.position.y-=GROUND;
        mesh.updateMatrix();
        root.add(mesh);
      }
      const contacts=stationContacts(new SpatialGrid(40),(x,z)=>entrance.inCorridor(x,z));
      const entrance=stationEntrance(landmarks.placement.station,contacts.addCollider);
      const forecourt=buildForecourt(root,{quality,onNight:fn=>lighting.push(fn)});
      for(const c of [...landmarks.colliders,...forecourt.colliders]) contacts.addCollider(c);
      for(const c of rail.colliders) contacts.addCollider(c,c.top>rail.heights.DECK?rail.heights.DECK-.5:-1);
      ensureSceneryRows(world);
      const boxes=[];
      const local={
        lampPos:[], nightSet:lighting, tick:[], parked:[], state:world.state, cycleRickshaws:landmarks.cycleRickshaws,
        groundAt:(x,z)=>world.terrainAt(origin.x+x,origin.z+z*scaleZ)-frame.position.y,
        walkAt:()=>null,
        addOBB(x,z,hw,hl,yaw){const box={x,z,hw,hl,yaw};boxes.push(box);return box},
        sceneryRow(meshes,locations,distance){
          // Instanced rows borrow the global vehicle/cart geometry and materials.
          for(const mesh of meshes)mesh.userData.sharedParts=true;
          for(const p of locations)p.set(origin.x+p.x,frame.position.y+p.y,origin.z+p.z*scaleZ);
          const remove=world.sceneryRow(meshes,locations,distance);
          if(remove)unregister.push(remove);
        },
      };
      const stalls=stationProps(root,local);
      const home=buildPlayerHome(root,local,'patna-junction');
      for(const box of boxes)contacts.addCollider(box);
      const project=(x,z)=>[origin.x+x,origin.z+z*scaleZ];
      const inHome=(x,z,y)=>home.indoors(x-origin.x,(z-origin.z)/scaleZ,y-frame.position.y);
      const onLot=(x,z)=>{
        const lx=x-origin.x,lz=(z-origin.z)/scaleZ;
        return home.pavedAt(lx,lz) || forecourtContains(lx,lz,1);
      };
      world.stationHome={indoors:inHome,pavedAt:onLot};
      for(const v of local.parked){
        [v.x,v.z]=project(v.x,v.z); v.y+=frame.position.y; v.rl=false;
      }
      world.parked.push(...local.parked);
      landmarks.setNight(night);frame.add(root);scene.add(frame);
      world.stationCrowd=stationCrowdLayout(world,quality,{rail,baseY:frame.position.y,project},
        stalls.map(st=>{const [x,z]=project(st.x,st.z); return {...st,x,z}}));
      rail.trains.restore(timetable);
      const lamps=[...(landmarks.lampPos||[]),...rail.lampPos,...forecourt.lampPos,...(flyoverLamps||[]),...local.lampPos]
        .map(([x,y,z,k,s])=>[origin.x+x,frame.position.y+y,origin.z+scaleZ*z,k,s!==undefined?frame.position.y+s:undefined]);
      world.lampPos.push(...lamps);
      active={landmarks,root,rail,local,unregister,lighting,contacts,entrance,deckAt,lamps:new Set(lamps)};
      for(const fn of lighting)fn(night);
    } catch(error){for(const fn of unregister)fn();release(root);retry=performance.now()+5000;console.warn('Junction landmark load failed',error)}
    finally{pending=null}
  }
  return {
    zoneAt(x,z){
      const lx=x-origin.x,lz=(z-origin.z)/scaleZ;
      if(Math.hypot(lx-114.82,lz+39.15)<30)return 'Mahavir Mandir';
      if(Math.hypot(lx-170,lz-2)<32)return 'Patna Junction Golambar';
      if(forecourtContains(lx,lz,4) || Math.hypot(lx-47.01,lz+14.29)<135)return 'Patna Junction';
      return null;
    },
    async prepareSpawn(){
      wanted=true;
      if(!active)await (pending ||= acquire());
      if(!active)throw Error('The station spawn could not be loaded.');
    },
    setNight(n){night=n;active?.landmarks.setNight(n);for(const fn of active?.lighting || [])fn(n)},
    walkSurface(x,z,y){
      if(!active || Math.abs(x-origin.x)>800 || Math.abs(z-origin.z)>1000)return null;
      const lx=x-origin.x,lz=(z-origin.z)/scaleZ,ly=y===undefined?undefined:y-frame.position.y;
      const floor=active.local.walkAt(lx,lz,ly);
      if(floor!=null)return floor+frame.position.y;
      const hall=active.entrance.surface(lx,lz);
      const rail=active.rail.walkSurfaces(lx,lz,ly);
      const h=rail!=null && (ly===undefined || rail<=ly+1) ? Math.max(rail,hall??-Infinity) : hall;
      return h===null?null:h+frame.position.y;
    },
    deckAt(x,z,y){
      if(!active)return null;
      const h=active.deckAt(x-origin.x,(z-origin.z)/scaleZ,y===undefined?undefined:y-frame.position.y);
      return h===null?null:h+frame.position.y;
    },
    contact(x,z,r,foot,y){
      if(!active || Math.abs(x-origin.x)>900 || Math.abs(z-origin.z)>1200)return null;
      const push=active.contacts.pushOut(x-origin.x,(z-origin.z)/scaleZ,r,y-frame.position.y,foot);
      if(push)push.z*=scaleZ;
      return push;
    },
    simulate(dt,time){active?.rail.update(dt,time);for(const fn of active?.local.tick || [])fn(time)},
    update(camera,dt,actor){
      const distance=Math.hypot(camera.position.x-origin.x,camera.position.z-origin.z);
      const physical=actor?Math.hypot(actor.x-origin.x,actor.z-origin.z):Infinity;
      const predicted=actor?Math.hypot(actor.x+(actor.vx||0)*5-origin.x,
        actor.z+(actor.vz||0)*5-origin.z):Infinity;
      wanted=Math.min(distance,physical,predicted)<(wanted?1600:1250);
      if(wanted && !active && !pending && performance.now()>=retry) pending=acquire();
      if(!wanted && active){
        timetable=active.rail.trains.snapshot();
        world.lampPos=world.lampPos.filter(p=>!active.lamps.has(p));
        for(const fn of active.unregister)fn();
        for(const v of active.local.parked){const i=world.parked.indexOf(v);if(i>=0)world.parked.splice(i,1)}
        world.stationHome=null;
        release(active.root);frame.removeFromParent();world.stationCrowd=null;active=null;
      }
      if(active){
        localCamera.copy(camera.position).sub(frame.position);localCamera.z/=scaleZ;
        active.rail.updateLod(localCamera);
        active.landmarks.update(dt);
      }
    },
  };
}
