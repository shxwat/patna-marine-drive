// One browser page and actor for the outbound and return journey. --fast
// batches physics ticks for obstruction diagnosis and omits timing statistics.
import { launch, openPage } from './headless.mjs';
const args = process.argv.slice(2);
const fast = args.includes('--fast');
const presets = args.filter(arg => !arg.startsWith('--'));
const {browser,context} = await launch({width:1280,height:720});
let failures = 0;
try {
  for (const q of presets.length ? presets : ['low','balanced','high','ultra']) {
    for (const mode of (args.includes('--drive') ? ['drive'] : args.includes('--walk') ? ['walk'] : ['drive','walk'])) {
      const loc = mode === 'drive' ? 'marine-drive' : 'patna-junction';
      const start = performance.now();
      const {page,errors} = await openPage(context,'?capture&cityPreview&mode=custom&hour=15&weather=monsoon&loc='+loc+'&q='+q);
      await page.waitForFunction(()=>window.__game,null,{timeout:120000});
      const loadingMs = performance.now()-start;
      const results = await page.evaluate(async ({mode,fast})=>{
        const g = window.__game;
        const data = await fetch('/assets/osm/city/routes.json').then(r=>r.json());
        const driving = mode==='drive';
        if(g.mode!==(driving?'car':'foot')) throw Error('Unexpected player mode');
        const actor = driving ? g.car : g.walker;
        const results = [];
        for(const leg of (driving?['out','back']:['back','out'])){
          const route = data.routes[mode+'-'+leg];
          const pts = route.map(([id,way],i)=>{
            const p=data.nodes[id];
            if(!driving || !i || i+1===route.length)return p;
            const tags=data.ways[way], a=data.nodes[route[i-1][0]], b=data.nodes[route[i+1][0]];
            const len=Math.hypot(b[0]-a[0],b[1]-a[1]);
            const offset=tags.highway==='motorway'?1.85:
              /^(primary|secondary|tertiary|residential)$/.test(tags.highway) && tags.oneway!=='yes'?1.25:0;
            return len?[p[0]+offset*(b[1]-a[1])/len,p[1]-offset*(b[0]-a[0])/len]:p;
          });
          if(results.length===0)pts.unshift([actor.x,actor.z]);
          let bypass=null, around=null, noPass=0, reverseTicks=0, lastRecovery=-500, sideTicks=0, stepSide=-1;
          let i=1, closest=Infinity, stuck=0, ticks=0, last=performance.now(), maxError=0;
          const intervals=[],calls=[];
          while(i<pts.length && stuck<2400 && ticks<600000){
            const [tx,tz]=pts[i], [ax,az]=pts[i-1];
            const dx=tx-actor.x,dz=tz-actor.z,d=Math.hypot(dx,dz);
            const len=Math.hypot(tx-ax,tz-az);
            const side=Math.abs((actor.x-ax)*(tz-az)-(actor.z-az)*(tx-ax))/(len||1);
            maxError=Math.max(maxError,side);
            if(d<(driving?2.8:0.7)){i++;closest=Infinity;stuck=0;continue}
            if(d<closest-.1){closest=d;stuck=0}else stuck++;
            let aimX=dx,aimZ=dz;
            if(driving && len>0){
              const ux=(tx-ax)/len,uz=(tz-az)/len;
              const along=(actor.x-ax)*ux+(actor.z-az)*uz;
              const ahead=Math.min(len,Math.max(0,along)+Math.max(5,actor.speed*.95));
              // parked cars (the kerb rows along the Ganga Path) are driven round like stopped traffic
              const PARK={W:2,L:4.6}, dimsOf=p=>p.dims||PARK;
              const nearby=[...g.traffic.near(actor.x,actor.z,28),...(g.world.parked||[]).filter(p=>p.parked&&Math.hypot(p.x-actor.x,p.z-actor.z)<28).map(p=>p.dims?p:Object.assign(Object.create(p),{dims:PARK}))];
              const parkedNear=(px,pz,skip)=>(g.world.parked||[]).some(p=>p.parked&&p!==skip&&(!skip||p!==Object.getPrototypeOf(skip))&&Math.hypot(p.x-px,p.z-pz)<(dimsOf(p).L+actor.dims.L)/2+.8);
              if(bypass && ((bypass.car.x-actor.x)*ux+(bypass.car.z-actor.z)*uz < -5 || !(bypass.car.active || bypass.car.parked)))bypass=null;
              if(!bypass){
                for(const other of nearby){
                  if(Math.abs(other.y-actor.y)>2 || other.speed>actor.speed+1)continue;
                  const ox=other.x-actor.x,oz=other.z-actor.z,forward=ox*ux+oz*uz;
                  if(forward<0 || forward>18 || Math.abs(ox*uz-oz*ux)>2.2)continue;
                  const sideOfLine=(other.x-ax)*uz-(other.z-az)*ux;
                  const offset=sideOfLine+(sideOfLine>=0?-1:1)*(actor.dims.W/2+other.dims.W/2+.65);
                  const px=ax+ahead*ux+offset*uz,pz=az+ahead*uz-offset*ux;
                  if(ticks>=noPass && !g.world.offRoad(px,pz) && !g.world.bounds(px,pz,actor.dims.W/2,false,actor.x,actor.y) && !parkedNear(px,pz,other))bypass={car:other,offset};
                  break;
                }
              }
              // a pass that runs into a parked car (or gets nowhere) is given up: back to the lane line
              if(bypass && (stuck>90 || parkedNear(ax+ahead*ux+bypass.offset*uz,az+ahead*uz-bypass.offset*ux,bypass.car))){bypass=null;noPass=ticks+240;}
              const off=bypass?.offset||0;
              aimX=ax+ahead*ux+off*uz-actor.x;aimZ=az+ahead*uz-off*ux-actor.z;
              if(bypass && along>=len-1 && side<4){i++;closest=Infinity;stuck=0;continue}
            }
            const yaw=Math.atan2(aimX,aimZ), delta=Math.atan2(Math.sin(yaw-actor.yaw),Math.cos(yaw-actor.yaw));
            const keys=[];
            if(driving){
              const next=pts[i+1]||pts[i];
              const bend=Math.abs(Math.atan2((tx-ax)*(next[1]-tz)-(tz-az)*(next[0]-tx),(tx-ax)*(next[0]-tx)+(tz-az)*(next[1]-tz)));
              const turnSpeed=bend>.5?2.5:8;
              const target=Math.min(bypass?3.5:10,Math.abs(delta)>.35?2.5:10,Math.sqrt(turnSpeed**2+3*Math.max(0,d-6)));
              if(actor.speed<target-.15)keys.push('KeyW');
              else if(actor.speed>target+.4)keys.push('KeyS');
              if(Math.abs(delta)>.025)keys.push(delta>0?'KeyA':'KeyD');
              if(stuck>70 && actor.speed<.5 && ticks-lastRecovery>180){
                reverseTicks=78;lastRecovery=ticks;
              }
              if(reverseTicks>0){
                keys.length=0;keys.push('KeyS');
                if(Math.abs(delta)>.1)keys.push(delta>0?'KeyD':'KeyA');
                reverseTicks--;
              }
            }else{
              // on foot, a car that stopped across the path (or a stall) is walked round, as a player would:
              // step to one side for a moment, then head for the route again (alternating sides)
              // a car waiting for the player (it yields to people in front of it) is walked round its far
              // corner, as a player would, instead of stepping out and straight back in front of it
              if(around && (ticks>around.until || !(around.car.active || around.car.parked)))around=null;
              if(around){
                const c=around.car, R=Math.hypot(c.dims?.L||4.6,c.dims?.W||2)/2+.9;
                const tl=Math.hypot(tx-c.x,tz-c.z)||1, ux=(tx-c.x)/tl, uz=(tz-c.z)/tl;
                const along=(actor.x-c.x)*ux+(actor.z-c.z)*uz;
                if(along>R*.6)around=null;
                else{const gx=c.x+ux*(along<0?0:R)+uz*around.side*R,gz=c.z+uz*(along<0?0:R)-ux*around.side*R;aimX=gx-actor.x;aimZ=gz-actor.z}
              }
              if(!around && stuck>60){
                const cars=[...g.traffic.near(actor.x,actor.z,6),...(g.world.parked||[]).filter(p=>p.parked&&Math.hypot(p.x-actor.x,p.z-actor.z)<6)];
                let best=null,bd=Infinity;
                for(const c of cars){const d=Math.hypot(c.x-actor.x,c.z-actor.z)-Math.hypot(c.dims?.L||4.6,c.dims?.W||2)/2;if(d<1.2&&d<bd){bd=d;best=c}}
                if(best){
                  const R=Math.hypot(best.dims?.L||4.6,best.dims?.W||2)/2+.9, tl=Math.hypot(tx-best.x,tz-best.z)||1, ux=(tx-best.x)/tl, uz=(tz-best.z)/tl;
                  const mine=Math.sign((actor.x-best.x)*uz-(actor.z-best.z)*ux)||1;
                  const clear=sd=>!g.world.bounds(best.x+uz*sd*R,best.z-ux*sd*R,.3,true,actor.x,actor.y);
                  const side=clear(mine)?mine:clear(-mine)?-mine:(stepSide=-stepSide);
                  around={car:best,side,until:ticks+600};stuck=0;closest=Infinity;
                }
              }
              const yawAim=Math.atan2(aimX,aimZ);
              if(!around && stuck>90 && ticks-lastRecovery>200){sideTicks=80;lastRecovery=ticks;stepSide=-stepSide}
              let walkYaw=yawAim;
              if(sideTicks>0 && !around){walkYaw=yawAim+stepSide*Math.PI/2;sideTicks--}
              g.camS.yaw=walkYaw;g.camS.uYaw=0;keys.push('KeyW')
            }
            const draw=!fast || ticks%24===0;
            window.__step(1/60,keys,draw);
            ticks++;
            if(draw){
              await new Promise(requestAnimationFrame);
              const now=performance.now();
              if(!fast){intervals.push(now-last);calls.push(g.renderer.info.render.calls)}
              last=now;
            }
          }
          const completed=i===pts.length;
          const row={leg,completed,node:i,total:pts.length,ticks,maxError,
            target:route[i],obstacles:!completed?g.traffic.near(actor.x,actor.z,16).map(o=>[o.variant,o.x,o.z,o.speed,o.lane,o.leadKind,o.lead?.variant,o.gap,o.stopT,o.lead?.x,o.lead?.z,g.traffic.paths[o.lane]?.name]):[],
            deckContact:!completed?g.world.deckBounds?.(actor.x,actor.z,1,actor.y):undefined,position:[actor.x,actor.y,actor.z],speed:actor.speed,
            contact:g.world.bounds(actor.x,actor.z,driving?1:.3,!driving,actor.x,actor.y),
            impactVehicle:actor.impactVehicle?.variant,hit:actor.impactContact,impact:actor.impact,yaw:actor.yaw,offRoad:g.world.offRoad(actor.x,actor.z),people:g.crowd.people.length,rain:g.ENV.rain};
          if(intervals.length){
            intervals.sort((a,b)=>a-b);
            const pct=p=>intervals[Math.floor((intervals.length-1)*p)];
            Object.assign(row,{p95:pct(.95),p99:pct(.99),fps:1000*intervals.length/intervals.reduce((a,b)=>a+b,0),drawCalls:calls.reduce((a,b)=>a+b,0)/calls.length});
          }
          results.push(row);
          if(!completed)break;
        }
        return results;
      },{mode,fast});
      console.log(JSON.stringify({q,mode,fast,loadingMs,results,errors}));
      if(results.length!==2 || results.some(r=>!r.completed) || errors.length)failures++;
      await page.close();
    }
  }
} finally {await browser.close()}
process.exitCode=failures?1:0;
