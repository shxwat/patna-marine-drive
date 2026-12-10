import * as THREE from 'three';

const dotGeometry = new THREE.SphereGeometry(.053,8,6);
const markerColors = [0xffc44c,0xff7676,0x50e4ff,0x80fc8a,0xf692ff,0xffa15c];

export function createInspector(scene, renderer, walker, crowd, interactions, getCar) {
  let enabled = false, previous = 0, frameMs = 0, cpuMs = 0, gpuMs = null, panel, skeleton, boundary, labels, marks;
  const gl = renderer.getContext();
  let activeQuery, pendingQuery, timer;
  const scratch = new THREE.Vector3();
  function toggle(value = !enabled) {
    enabled = value;
    if (!panel) {
      panel = document.createElement('pre');
      panel.id = 'inspection';
      panel.style.cssText='position:fixed;left:14px;top:13px;padding:10px 13px;z-index:45;pointer-events:none;background:#10191bed;color:#d8f8ef;font:12px/1.5 monospace;border:1px solid #6f8f8d';
      document.body.appendChild(panel);
      skeleton = new THREE.SkeletonHelper(walker.group); skeleton.material.depthTest=false; skeleton.renderOrder=50;
      boundary = new THREE.Box3Helper(new THREE.Box3(),0x63aeea); boundary.material.depthTest=false; boundary.renderOrder=49;
      marks=markerColors.map(color => {
        const m = new THREE.InstancedMesh(dotGeometry,new THREE.MeshBasicMaterial({color,depthTest:false}),24);
        m.frustumCulled=false; m.renderOrder=51; scene.add(m); return m;
      });
      labels = new THREE.Object3D();
      scene.add(skeleton,boundary);
    }
    panel.hidden = !enabled;
    skeleton.visible = enabled;
    boundary.visible = enabled;
    marks.forEach(m=>m.visible=enabled);
    if (enabled && timer === undefined) timer = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    if (!enabled && pendingQuery) { gl.deleteQuery(pendingQuery); pendingQuery=null; }
  }
  function renderStart() {
    if (!enabled) return;
    const now=performance.now();
    if (previous) frameMs+=(now-previous-frameMs)*.1;
    previous=now;
    if (!timer) return;
    if (pendingQuery && gl.getQueryParameter(pendingQuery,gl.QUERY_RESULT_AVAILABLE)) {
      if (!gl.getParameter(timer.GPU_DISJOINT_EXT)) gpuMs=gl.getQueryParameter(pendingQuery,gl.QUERY_RESULT)/1e6;
      gl.deleteQuery(pendingQuery); pendingQuery=null;
    }
    if (!pendingQuery) {
      activeQuery=gl.createQuery();
      gl.beginQuery(timer.TIME_ELAPSED_EXT,activeQuery);
    }
  }
  function renderEnd() {
    if (!activeQuery) return;
    gl.endQuery(timer.TIME_ELAPSED_EXT);
    pendingQuery=activeQuery;
    activeQuery=null;
  }
  function update(ms) {
    if (!enabled) return;
    const now=performance.now();
    cpuMs+=(ms-cpuMs)*.16;
    const j=interactions.active, v=j?.pv || getCar(), a=walker.av;
    v.group.updateWorldMatrix(true,false);
    const {W,L,H}=v.dims;
    boundary.box.min.set(-W*.5,0,-L*.5);
    boundary.box.max.set(W*.5,H,L*.5);
    boundary.box.applyMatrix4(v.group.matrixWorld);
    const points=[
      a.feet.filter(f=>f.planted).map(f=>f.lock),
      [...v.doors.values()].flatMap(({pivot})=>[pivot.localToWorld(new THREE.Vector3(0,-.34,0)),pivot.getWorldPosition(new THREE.Vector3()),pivot.localToWorld(new THREE.Vector3(0,.50,0))]),
      [...v.doors.values()].flatMap(d=>[d.grip(new THREE.Vector3()),d.grip(new THREE.Vector3(),true)]),
      v.driver ? [v.driver.getWorldPosition(scratch).clone()] : [],
      [...crowd.pool.active].flatMap(p=>p.av.reaction?.valid ? p.av.reaction.nodes.map(n=>n.position) : []).slice(0,24),
      a.doorContact ? [a.doorContact.target,a.doorContact.actual] : [],
    ];
    for (const [i,mesh] of marks.entries()) {
      mesh.count=points[i].length;
      points[i].forEach((p,k)=>{
        labels.position.copy(p); labels.updateMatrix(); mesh.setMatrixAt(k,labels.matrix);
      });
      mesh.instanceMatrix.needsUpdate=true;
    }
    if (now-(update.textAt||0)<160) return;
    update.textAt=now;
    const people=crowd.nearby(walker.x,walker.z,walker.y,8).slice(0,6).map(p=>p.mode+'/'+(p.personality?.[0]||'default'));
    panel.textContent=[
      (frameMs>0 ? (1000/frameMs).toFixed(0)+' FPS' : 'FPS —')+'   CPU '+cpuMs.toFixed(1)+'ms   GPU '+(gpuMs?.toFixed(1) ?? '—')+'ms',
      'Pose '+a.cur+'   '+Object.entries(a.w).filter(([,w])=>w>.02).map(([name,w])=>name+' '+w.toFixed(2)).join(' · '),
      'Interaction '+(j?.phase ?? interactions.last)+'   '+(j?.side ?? '—')+'   '+(j?.progress.toFixed(2) ?? '—'),
      'Door '+(j?.door?.state ?? '—')+'   grip error '+(a.doorContact ? Math.round(a.doorContact.error*1000)+' mm' : '—'),
      'Constraints '+a.feet.map(f=>f.planted?'plant':'swing').join(' / ')+'   seats '+(j?.pv?.interaction?'reserved':'open'),
      'Nearby '+(people.join('  ') || '—'),
      'Yellow feet   Pink hinge axis   Cyan pulls   Orange wrist target and actual',
    ].join('\n');
  }
  return {toggle,update,renderStart,renderEnd,get enabled(){return enabled;}};
}
