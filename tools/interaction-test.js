import { runEngineChecks } from './engine-checks.js';

const game = document.querySelector('#game');
const scenario = document.querySelector('#scenario');
const result = document.querySelector('#result');
const button = document.querySelector('#run');
const assert = (value, message) => { if (!value) throw new Error(message); };
const breathe = () => new Promise(resolve=>setTimeout(resolve,0));

async function fixture(name) {
  const vehicles = { bike: 'Motorbike_02', scooter: 'Motorbike_03', fortuner: 'Fortuner', rickshaw: 'Erick', sealed: 'Thar' };
  const vehicle = vehicles[name] || 'ScorpioS11';
  const real = name.startsWith('simulation-') && name !== 'simulation-police';
  const density = name === 'simulation-bailey' ? 44 : name === 'simulation-traffic' ? 28 : name === 'takeover' ? 24 : 0;
  game.src='../?capture=1&map='+(real?'real':'compact')+'&mode=custom&time=day&q=low&traffic='+density+'&z=-946&car='+vehicle;
  await new Promise((resolve,reject)=>{
    const start=performance.now();
    const poll=setInterval(()=>{
      if(game.contentWindow?.__game) { clearInterval(poll); resolve(); }
      else if(performance.now()-start>45000) { clearInterval(poll); reject(new Error('The scene did not load')); }
    },80);
  });
  return game.contentWindow;
}

button.addEventListener('click',async()=>{
  button.disabled=true; result.textContent='Loading test fixture…';
  try {
    const name=scenario.value, win=await fixture(name), g=win.__game, v=g.car, player=g.walker.av;
    if (name.startsWith('simulation-')) {
      result.textContent='Passed '+name+'\n'+await runEngineChecks(win,name);
      return;
    }
    const phases=new Set(), doorStates=new Set();
    let maxGrip=0, count=0;
    const step=(low=false)=>{
      if(low) win.__advance(.082); else win.__step(1/60,[],false);
      const j=g.jack;
      if(j) phases.add(j.phase);
      if(j?.door) doorStates.add(j.door.state);
      const contact=player.doorContact;
      if(contact?.weight>.98 && (j?.phase==='open'||j?.door?.state==='closing')) maxGrip=Math.max(maxGrip,contact.error);
    };
    const advance=(n,low=false)=>{for(let i=0;i<n;i++) step(low);};
    const press=()=>win.__press('KeyF');
    const use=(expected,spam=false,low=false)=>{
      press();
      step(low);
      assert(g.jack,'The interaction did not start from '+g.mode);
      let n=0;
      while(g.jack && n++<390) {
        if(spam&&n%3===0) press();
        step(low);
      }
      assert(g.mode===expected && !g.jack && !v.interaction,'The interaction did not settle in '+expected);
      advance(16);
      assert(g.walker.av===player,'Player rig was replaced');
      for(const d of v.doors.values()) assert(d.state==='closed'&&!d.owner,'Door state or reservation leaked');
    };
    for(const agent of g.traffic.vehicles) {
      if(Math.abs(agent.z-v.z)<90) {g.traffic.hide(agent); agent.respawn=360;}
    }
    step();

    if(name==='door') {
      const walls=[-1,1].map(side=>{
        const box=g.world.addOBB(v.x+side*(v.dims.W*.5+.80),v.z,.28,3);
        box.top=3; return box;
      });
      press(); step();
      assert(!g.jack&&g.mode==='car','Exit was accepted between two walls');
      advance(15); walls[1].top=-15;
      press(); step();
      assert(g.jack?.side===1,'Passenger side was not selected');
      win.__press('Escape'); advance(15);
      assert(!g.jack&&!v.interaction,'Cancellation left a reservation');
      walls.forEach(w=>w.top=-15);
      advance(15);
      press();
      while(g.jack?.phase!=='transfer'&&count++<140) step();
      assert(g.jack?.phase==='transfer','Exit did not reach the committed transfer');
      walls[0].top=3; press(); advance(130);
      assert(g.mode==='car'&&!v.interaction,'Obstructed exit failed to recover into the seat');
      walls[0].top=-15;
      v.speed=3; v.vz=3; press(); step();
      assert(!g.jack&&g.mode==='car','Moving exit was accepted');
      v.speed=v.vz=0; advance(18);
      const neighbors=[-1,1].map(side=>({x:v.x+side*(v.dims.W+.63),z:v.z,y:v.y,yaw:v.yaw,dims:v.dims,speed:0}));
      g.world.parked.push(...neighbors);
      press(); step();
      assert(!g.jack,'Exit was accepted between adjacent vehicles');
      g.world.parked.splice(-neighbors.length);
      advance(16);
      const ground=g.world.heightAt;
      g.world.heightAt=(x,z,y)=>ground(x,z,y)+(Math.abs(x-v.x)>v.dims.W*.5+.35?.7:0);
      press(); step();
      assert(!g.jack,'Exit was accepted across an unsafe height change');
      g.world.heightAt=ground;
      advance(16);
      const d=v.getDoor(-1), fixtureOwner={};
      d.request(fixtureOwner,true);
      while(d.state==='opening') d.step(1/60);
      d.release(fixtureOwner);
      use('foot'); use('car');
      assert(phases.has('recover'),'Recovery was not observed');
    } else if(name==='takeover') {
      use('foot');
      const w=g.walker;
      w.z+=7; w.vx=w.vz=0;
      const original=g.traffic.vehicles.find(q=>q.variant==='ScorpioS11'&&q.seats.length);
      const staged={...original,cell:undefined,x:w.x+1.68,y:w.y,z:w.z+.24,yaw:0,speed:0,active:true};
      g.traffic.reindex(staged);
      assert(g.interactions.start({kind:'ai',v:staged}),'Could not reserve the stopped occupied Scorpio');
      let actor, previous, maxStep=0;
      for(let n=0;n<390&&g.jack;n++) {
        step();
        const j=g.jack;
        if(j?.pv?.npc) actor=j.pv.npc.avatar;
        if(j?.phase==='vacate'&&actor) {
          const {x,z}=actor.root.position;
          if(previous) maxStep=Math.max(maxStep,Math.hypot(x-previous.x,z-previous.z));
          previous={x,z};
        }
      }
      assert(g.crowd.people.some(p=>p.exDriver&&p.av===actor),'The NPC rig was replaced or did not exit');
      assert(g.mode==='car'&&!g.jack&&!staged.jacked&&maxStep<.15,'Takeover did not complete cleanly');
    } else if(name==='bike' || name==='scooter') {
      use('foot'); v.tipped=1; advance(90);
      assert(v.lean>.52,'Unsupported bike did not fall');
      use('car');
    } else if (name === 'sealed') {
      // no door parts: fade at the driver door, stand clear of the body, opacity restored afterwards
      use('foot');
      const c=Math.cos(v.yaw), s=Math.sin(v.yaw), dx=g.walker.x-v.x, dz=g.walker.z-v.z;
      assert(Math.abs(dx*c-dz*s)-v.dims.W/2>=g.walker.r-.01,'Sealed-cabin exit left the walker overlapping the body');
      assert(!g.walker.av.faded && !g.walker.av.fadeMats?.on,'Walker stayed faded after getting out');
      use('car');
      assert(!g.walker.av.fadeMats?.on,'Walker stayed faded after getting in');
    } else {
      const cycles = name==='stress' ? 50 : 3;
      for(let i=0;i<cycles;i++) {
        if (name==='stress' && i%10===0) {
          press(); advance(6);
          win.__press('Escape'); advance(24);
          assert(g.mode==='car'&&!g.jack&&!v.interaction,'Cancelled interaction left a lock at cycle '+i);
        }
        use('foot',i%4===0,i%3===0);
        use('car',i%4===0,i%3===0);
        result.textContent='Running '+name+' · '+(i+1)+' / '+cycles+' cycles';
        if(i%4===0) await breathe();
      }
      count=cycles;
    }
    assert(maxGrip<.045,'The wrist lost contact by more than 45 mm');
    win.__step(1/60);
    result.textContent='Passed '+name+(name==='stress'||name==='fortuner'?' · '+count+' consecutive cycles':'')+
      '\nPhases observed · '+[...phases].join(' → ')+'\nDoor states · '+[...doorStates].join(' → ')+
      '\nLargest fully engaged wrist error · '+Math.round(maxGrip*1000)+' mm';
  } catch(error) {
    result.textContent='Failed · '+error.message;
  } finally { button.disabled=false; }
});
