import * as THREE from 'three';
import { box, merge, paint, rng } from '../core/geo.js';

// Break up close building silhouettes with real geometry. Distant blocks keep the window atlas.
export function detailFacades(scene, world, front, cityOffset) {
  const random = rng(2708), along = (a,b) => a+(b-a)*random();
  const groups = new Map();
  const material = new THREE.MeshStandardMaterial({ vertexColors:true,roughness:.86 });
  for (const {x,z,w,d,h,color} of front) {
    const tile = Math.floor(z / 170);
    if (!groups.has(tile)) groups.set(tile,[]);
    const parts = groups.get(tile), facade = x + w/2 + cityOffset.x;
    const base = cityOffset.y, dark = new THREE.Color(color).multiplyScalar(.64);
    const warm = new THREE.Color(color).lerp(new THREE.Color(0xc2a289),.35);
    const bayCount = Math.max(2,Math.floor(d/4.5)), bay = d/bayCount;
    const add = (geo,col)=>parts.push(paint(geo,col));
    // Low roof parapets and buttresses break the long, perfectly straight roof line.
    for (const side of [-1,1]) {
      add(box(.17,.55,d,facade-(side<0?w:0),base+h+.275,z),dark);
      add(box(w,.55,.17,facade-w*.5,base+h+.275,z+side*(d*.5-.09)),warm);
    }
    const style = Math.floor(random()*3);
    for (let f=1; f<Math.floor(h/3.12); f++) {
      const y=base+f*3.12+.04;
      for (let b=0; b<bayCount; b++) {
        const mid=z-d*.5+bay*(b+.5);
        const recess = Math.min(2.25,bay*.72);
        if ((b+style)%3!==2 && (style!==0 || f%2)) {
          const projection=style===1 ? 1.12 : .83;
          add(box(.045,1.95,recess,facade+.035,y+1.02,mid),0x2c302f);
          add(box(projection+.12,.17,recess+.32,facade+projection/2,y,mid),warm);
          add(box(projection+.07,.075,.04,facade+projection/2,y+.72,mid-recess*.5),0x49504f);
          add(box(projection+.07,.075,.04,facade+projection/2,y+.72,mid+recess*.5),0x49504f);
          add(box(.055,.07,recess,facade+projection,y+.75,mid),0x424747);
          for (let j=0;j<5;j++) add(box(.035,.70,.032,facade+projection,y+.37,mid+recess*(j/4-.5)),0x4c5554);
        }
        if (random()<.36) {
          const acZ=mid+Math.min(bay*.32,1.55), acY=y+along(.79,1.42);
          add(box(.34,.42,.72,facade+.18,acY,acZ),0xbfc1b6);
          add(box(.015,.28,.30,facade+.355,acY,acZ-.11),0x545b57);
          add(box(.36,.045,.66,facade+.19,acY-.245,acZ),0x6c665c);
        }
      }
    }
  }
  for (const geometry of groups.values()) {
    const mesh = new THREE.Mesh(merge(geometry),material);
    mesh.name='Balconies, parapets and AC units';
    mesh.receiveShadow=true; scene.add(mesh); world.sceneryPatch(mesh,285);
  }
}

const shape = (x,z) => 1 - THREE.MathUtils.smoothstep(Math.hypot(x,z),.15,1);
function contactTexture() {
  const size=48, data=new Uint8Array(size*size*4);
  for (let j=0;j<size;j++) for(let i=0;i<size;i++){
    const value = shape((i+.5-size*.5)/(size*.5),(j+.5-size*.5)/(size*.5));
    const k=(j*size+i)*4;
    data[k]=data[k+1]=data[k+2]=255;
    data[k+3]=Math.round(124*value**1.7);
  }
  const map = new THREE.DataTexture(data,size,size);
  map.magFilter=THREE.LinearFilter;map.minFilter=THREE.LinearMipmapLinearFilter;
  map.generateMipmaps=true;map.needsUpdate=true;return map;
}

// A batched near-ground pass under feet and cart wheels. Vehicle contact shadows are handled separately.
export function streetContacts(scene, world, quality) {
  const count=quality.low?22:58, cap=world.vendorSteam.length+count+1;
  const quad = new THREE.PlaneGeometry(1,1).rotateX(-Math.PI/2);
  const mat = new THREE.MeshBasicMaterial({ color:0x251f1a,map:contactTexture(),transparent:true,depthWrite:false,
    polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-3 });
  const mesh = new THREE.InstancedMesh(quad,mat,cap), pose=new THREE.Object3D();
  mesh.count=0;mesh.name='Street contact occlusion';mesh.frustumCulled=false;mesh.userData.noReflect=true;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);scene.add(mesh);
  const visibleAt=(p,cam,d)=>Math.abs(p.x-cam.x)<d&&Math.abs(p.z-cam.z)<d&&Math.abs(p.y-cam.y)<d;
  const place=(i,x,y,z,w,l,yaw=0)=>{
    pose.position.set(x,y,z);pose.scale.set(w,1,l);pose.rotation.y=yaw;
    pose.updateMatrix();mesh.setMatrixAt(i,pose.matrix);
  };
  return (camera, people, walker)=>{
    const view=camera.position;let n=0, actors=0;
    for (const p of world.vendorSteam) if(visibleAt(p,view,52)) {
      const y=world.heightAt(p.x,p.z,p.y-1.4);
      place(n++,p.x+.17,y+.025,p.z,1.5,2.8);
    }
    if(walker?.ground && visibleAt(walker,view,35)) place(n++,walker.x,walker.y+.021,walker.z,.76,.91,walker.yaw);
    for (const p of people) {
      if(actors>=count) break;
      if(!p.av || !visibleAt(p,view,32)) continue;
      const y=world.heightAt(p.x,p.z,p.y);
      if(Math.abs(y-p.y)>.27) continue;
      place(n++,p.x,y+.023,p.z,.73,p.mode==='down'?1.49:.84,p.yaw);actors++;
    }
    mesh.count=n;mesh.visible=n>0;mesh.instanceMatrix.needsUpdate=true;
  };
}

const windCommon = `
  uniform float streetWind, windMoisture;
  vec3 treeBend(vec3 p,vec3 root) {
    float h=max(0.,p.y);
    float top=smoothstep(.55,6.,h);
    float phase=streetWind*.97+root.x*.049+root.z*.026;
    float gust=sin(phase)+.36*sin(phase*1.64+.78)+.19*sin(root.z*.06+streetWind*2.45);
    return p+vec3(gust*.15,0.,gust*.092)*top*(.77+min(h,12.)*.045)*(1.+1.5*windMoisture);
  }`;

export function foliageWind(material, time, wet) {
  material.onBeforeCompile=shader=>{
    shader.uniforms.streetWind=time; shader.uniforms.windMoisture=wet;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>','#include <common>'+windCommon)
      .replace('#include <begin_vertex>',`#include <begin_vertex>
        #ifdef USE_INSTANCING
          transformed=treeBend(transformed,instanceMatrix[3].xyz);
        #endif`);
  };
  material.customProgramCacheKey=()=> 'roadside-wind';
}

// Paint and road repairs are evaluated on the asphalt surface. Area-filter thin
// markings so the coverage survives grazing angles without crawling between pixels.
export function roadPatina(mat, wet, highway) {
  const previous = mat.onBeforeCompile;
  const oldKey = mat.customProgramCacheKey();
  mat.onBeforeCompile = function(shader, renderer) {
    previous.call(this,shader,renderer);
    shader.uniforms.roadWetness = wet;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        uniform float roadWetness;
        float coverage(float d, float radius, float footprint) {
          float px = max(.002,footprint);
          return clamp((min(d+px*.5,radius)-max(d-px*.5,-radius))/px,0.,1.);
        }
        float roadNoise(vec2 p) {
          vec2 i=floor(p), f=fract(p); f=f*f*(3.-2.*f);
          vec4 h=fract(sin(vec4(dot(i,vec2(127.1,311.7)))+vec4(0.,127.1,311.7,438.8))*43758.5453);
          return mix(mix(h.x,h.y,f.x),mix(h.z,h.w,f.x),f.y);
        }`)
      .replace('#include <metalnessmap_fragment>', `
        vec2 pa = vPW.xz;
        float ax=abs(pa.x), dx=fwidth(pa.x), dz=fwidth(pa.y);
        float resurfacing=roadNoise(pa*vec2(.72,.071)), age=roadNoise(pa*vec2(.24,.019)+4.);
        float distanceFade=1.-smoothstep(70.,260.,length(vViewPosition));
        float grit=roadNoise(pa*3.7)*distanceFade;
        float dirt=(.22+.44*age)*.31;
        float rubber=0., yellow=0., white=0., joint=0.;
        ${highway && !highway.ring ? `
          dirt += smoothstep(8.4,12.35,ax)*(.32+.34*resurfacing) + (1.-smoothstep(1.56,2.4,ax))*.26;
          float track=min(min(abs(ax-2.76),abs(ax-4.35)),min(abs(ax-6.44),abs(ax-8.05)));
          rubber=exp(-track*track*11.)*(.22+.68*age);
          float dash=mix(coverage(mod(pa.y+4.,8.)-4.,1.85,dz),.4625,smoothstep(4.,8.,dz));
          white=max(max(coverage(ax-9.17,.063,dx),coverage(ax-12.22,.058,dx)),coverage(ax-5.40,.072,dx)*dash);
          yellow=coverage(ax-1.72,.073,dx);
          float z=pa.y-(${(highway.start+30).toFixed(1)});
          joint=coverage(mod(z+23.5,47.)-23.5,.052,dz)*step(0.,z)*step(pa.y,${(highway.end-26).toFixed(1)});
          ` : ''}
        ${highway?.ring ? `
          vec2 radial=vec2(pa.x,abs(pa.y)-${highway.ring.toFixed(1)});
          float r=length(radial), arc=(atan(radial.y,radial.x)+3.1415927)*26.8;
          float radialPx=fwidth(r), arcPx=fwidth(arc);
          float segmented=mix(coverage(mod(arc+2.05,4.10)-2.05,.91,arcPx),.444,smoothstep(1.8,4.1,arcPx));
          white=coverage(r-26.8,.067,radialPx)*segmented;
          yellow=coverage(r-22.23,.064,radialPx);
        ` : ''}
        float repair=(smoothstep(.59,.63,resurfacing)-smoothstep(.78,.81,resurfacing))*.17;
        float seam=coverage(ax-(4.92+roadNoise(vec2(17.,pa.y*.12))*.91),.009,dx)
          *smoothstep(.53,.81,age)*distanceFade;
        vec3 blacktop=diffuseColor.rgb*(.73+age*.36+grit*.14-repair-rubber*.18-joint*.52-seam*.64);
        blacktop=mix(blacktop,vec3(.14,.105,.066),min(dirt*.28,.30));
        float worn=(.78+.18*resurfacing+.05*grit)*(1.-joint*.63);
        blacktop=mix(blacktop,vec3(.60,.60,.55),white*worn);
        blacktop=mix(blacktop,vec3(.64,.41,.075),yellow*worn);
        float puddle=smoothstep(.46,.74,.55*resurfacing+.45*age);
        float damp=roadWetness*(.52+.48*puddle);
        diffuseColor.rgb=blacktop*(1.-damp*(.37-.18*max(white,yellow)));
        roughnessFactor=mix(clamp(roughnessFactor+dirt*.08-rubber*.11,.42,1.),.28+puddle*.075,damp);
        #include <metalnessmap_fragment>`);
  };
  mat.customProgramCacheKey = () => oldKey + (highway?.ring ? '|rotary-surface' : highway ? '|expressway-surface' : '|wet-asphalt');
}

export function filterRoadDecals(mat) {
  mat.onBeforeCompile=shader=>{
    shader.vertexShader=shader.vertexShader.replace('#include <common>','#include <common>\nvarying vec3 decalWorld;')
      .replace('#include <begin_vertex>','#include <begin_vertex>\ndecalWorld=(modelMatrix*vec4(position,1.)).xyz;');
    shader.fragmentShader=shader.fragmentShader.replace('#include <common>','#include <common>\nvarying vec3 decalWorld;')
      .replace('#include <color_fragment>',`#include <color_fragment>
        float subtended=max(length(dFdx(decalWorld.xz)),length(dFdy(decalWorld.xz)));
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.069,.068,.063),smoothstep(.21,1.05,subtended)*.84);`);
  };
  mat.customProgramCacheKey=()=> 'filtered-road-geometry-paint';
}

export function riverfrontFurniture(scene, world) {
  const parts = [];
  const add = (geometry,color) => parts.push(paint(geometry,color));
  const board = (text, bg, width, height, x,y,z, rotation) => {
    const canvas=document.createElement('canvas'); canvas.width=512; canvas.height=128;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle=bg; ctx.fillRect(0,0,512,128);
    ctx.fillStyle='#fff8e7'; ctx.textAlign='center'; ctx.textBaseline='middle';
    ctx.font='bold 42px "Kohinoor Devanagari", Arial';
    ctx.fillText(text,256,67,478);
    const map=new THREE.CanvasTexture(canvas); map.colorSpace=THREE.SRGBColorSpace; map.anisotropy=4;
    const mesh=new THREE.Mesh(new THREE.PlaneGeometry(width,height),new THREE.MeshStandardMaterial({map,roughness:.74}));
    mesh.position.set(x,y,z); mesh.rotation.y=rotation; scene.add(mesh);
  };
  // Small cooperative dairy kiosks by the viewing and walking bays.
  for (const z of [-1268,-894,-614]) {
    const x=20.45;
    add(box(2.0,.16,2.6,x,.26,z),0x807a6b);
    add(box(1.83,2.1,2.42,x,1.37,z),0xadc2c4);
    add(box(2.26,.16,2.8,x-.12,2.48,z),0x335769);
    add(box(.038,.83,1.79,x-.929,1.46,z),0x343a38);
    add(box(.37,.085,1.92,x-1.09,1.02,z),0x999691);
    add(box(1.5,.11,.12,x-.05,.56,z-1.216),0x346887);
    board('सुधा  |  SUDHA','#186690',2.36,.38,x-.953,2.17,z,-Math.PI/2);
    world.addOBB(x,z,1.03,1.24);
  }
  // Barricades sit by access points and parking bays off the traffic lanes.
  for (const [x,z] of [[12.97,-1408],[13.61,-887],[13.45,-615]]) {
    add(box(.34,.08,1.95,x,.26,z),0x80702b);
    for (const side of [-1,1]) {
      add(box(.43,.08,.20,x,.32,z+side*.84),0x9f801d);
      add(box(.08,.96,.09,x,.74,z+side*.80),0xe0ab26);
    }
    add(box(.075,.40,1.55,x,.91,z),0xd9a42c);
    board('बिहार पुलिस','#9e362c',1.49,.27,x-.045,.91,z,-Math.PI/2);
    world.addOBB(x,z,.24,.88);
  }
  const fixtures=new THREE.Mesh(merge(parts),new THREE.MeshStandardMaterial({vertexColors:true,roughness:.81}));
  fixtures.name='Sudha booths and Bihar Police barricades'; fixtures.castShadow=true; fixtures.receiveShadow=true;
  scene.add(fixtures);
}
