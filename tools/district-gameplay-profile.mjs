// Short, repeatable gameplay samples at both normal spawn points. Full-path
// physical continuity is checked separately by city-roundtrip.mjs.
import {launch,openPage} from './headless.mjs';
const {browser,context}=await launch({width:1280,height:720});
const settled = process.argv.includes('--settled');
await context.addInitScript(()=>{
  let seed=12345;
  Math.random=()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/4294967296);
});
try{
  for(const q of ['low','balanced','high','ultra']) for(const loc of ['marine-drive','patna-junction']){
    const start=performance.now();
    const {page,net,errors}=await openPage(context,'?debug&autostart&loc='+loc+'&q='+q+'&mode=custom&hour=15&weather=monsoon');
    await page.waitForFunction(()=>window.__game && !document.getElementById('loading'),null,{timeout:120000});
    const loadMs=performance.now()-start,loadMB=net.bytes/1e6;
    if (settled) {
      await page.evaluate(async () => {
        for (let i = 0; i < 90; i++) await new Promise(requestAnimationFrame);
      });
    }
    await page.keyboard.down("w");
    const result=await page.evaluate(async()=>{
      const g=window.__game,actor=g.mode==='car'?g.car:g.walker;
      const start=[actor.x,actor.z],ft=[],draws=[];
      g.renderer.info.autoReset=false;
      let t=performance.now(),missing=0,nearTraffic=0,nearPeople=0;
      g.renderer.info.reset();
      while(ft.length<360){
        await new Promise(requestAnimationFrame);
        if(!g.renderer.info.render.calls)continue;
        const now=performance.now();ft.push(now-t);t=now;
        draws.push(g.renderer.info.render.calls);
        g.renderer.info.reset();
        if(g.world.streetTiles && !g.world.streetTiles.coreReady(g.camera.position,actor))missing++;
        nearTraffic=Math.max(nearTraffic,g.traffic.near(actor.x,actor.z,120).length);
        nearPeople=Math.max(nearPeople,g.crowd.people.filter(p=>Math.hypot(p.x-actor.x,p.z-actor.z)<120).length);
      }
      const mean=a=>a.reduce((s,v)=>s+v,0)/a.length;
      ft.sort((a,b)=>a-b);
      return {fps:1000/mean(ft),low1:1000/mean(ft.slice(-Math.ceil(ft.length*.01))),
        p95:ft[Math.ceil(ft.length*.95)-1],p99:ft[Math.ceil(ft.length*.99)-1],drawCalls:mean(draws),
        missing,nearTraffic,nearPeople,distance:Math.hypot(actor.x-start[0],actor.z-start[1]),
        streamedMiB:g.world.streetTiles?g.world.streetTiles.bytes/1048576:null,rain:g.ENV.rain,workerError:g.world.streetTiles?.lastError};
    });
    await page.keyboard.up('w');
    const cdp=await context.newCDPSession(page);
    const heap=await cdp.send('Runtime.getHeapUsage');
    let retainedHeapMiB;
    if (settled) {
      await cdp.send('HeapProfiler.collectGarbage');
      retainedHeapMiB = (await cdp.send('Runtime.getHeapUsage')).usedSize / 1048576;
    }
    console.log(JSON.stringify({q,loc,loadMs,loadMB,heapMiB:heap.usedSize/1048576,retainedHeapMiB,...result,errors}));
    if(q==='high' && !settled)await page.screenshot({path:new URL('./results/'+loc+'-high.jpg',import.meta.url).pathname,type:'jpeg',quality:82});
    await page.close();
  }
}finally{await browser.close()}
