import * as THREE from 'three';
import { box, cyl, merge, paint } from '../../core/geo.js';
import { tex } from '../../core/tex.js';
import * as C from '../../core/config.js';

import { FONT_DEVA, FONT_HWY, weatherSign } from '../../realmap/highway-signs.js';   // [rx-road] OFL highway fonts + weathering
const DEV = FONT_DEVA;
const PLACES = {
  path: ['जे. पी. गंगा पथ','J.P. Ganga Path'],
  digha: ['दीघा गोलंबर','Digha Golambar'],
  jp: ['जेपी सेतु · सोनपुर','J.P. Setu · Sonpur'],
  atal: ['अटल पथ · आर ब्लॉक','Atal Path · R Block'],
  patli: ['पाटलि पथ · एम्स','Patli Path · AIIMS'],
  maidan: ['गांधी मैदान','Gandhi Maidan'],
  sinha: ['ए. एन. सिन्हा संस्थान','A. N. Sinha Institute'],
  lct: ['एल. सी. टी. घाट','LCT Ghat'],
  pmch: ['पटना मेडिकल कॉलेज','PMCH'],
  krishna: ['कृष्णा घाट','Krishna Ghat'],
  gaighat: ['गायघाट','Gaighat'],
  gandhi: ['गांधी सेतु · हाजीपुर','Gandhi Setu · Hajipur'],
  kangan: ['कंगन घाट','Kangan Ghat'],
  didar: ['दीदारगंज','Didarganj'],
  kurji: ['कुर्जी मोड़','Kurji More'],
  sadar: ['सभ्यता द्वार','Sabhyata Dwar'],
  feet: ['पैदल पथ','Riverfront Walkway'],
};

function arrow(g,x,y,rotation,size) {
  g.save();g.translate(x,y);g.rotate(rotation);g.scale(size,size);
  g.beginPath();
  const shape=[[-.11,.38],[-.11,-.01],[-.28,-.01],[0,-.38],[.28,-.01],[.11,-.01],[.11,.38]];
  for (const [i,p] of shape.entries()) {
    if(i===0) g.moveTo(...p); else g.lineTo(...p);
  }
  g.closePath();g.fill();g.restore();
}

function boardTexture(rows, bg, title) {
  const c=document.createElement('canvas');c.width=1024;c.height=title?304:rows.length===1?256:rows.length*182;
  const g=c.getContext('2d'), w=c.width,h=c.height;
  const base=g.createLinearGradient(0,0,0,h);base.addColorStop(0,bg);base.addColorStop(1,bg==='#0b4f91'?'#103a66':'#124433');
  g.fillStyle=base;g.fillRect(0,0,w,h);
  g.strokeStyle='#eef1e9';g.lineWidth=6;g.beginPath();g.roundRect(14,13,w-28,h-26,19);g.stroke();
  const span=h/rows.length;
  rows.forEach(([key,turn],i)=>{
    const [hi,en]=PLACES[key], mid=(i+.5)*span, left=turn==='left';
    g.fillStyle='#f2f2e9';g.textBaseline='middle';
    g.textAlign=title?'center':'left';
    const x=title?w*.5:left?147:62;
    g.font=`700 ${title?91:65}px ${DEV}`;
    g.fillText(hi,x,mid-span*.205,title?920:755);
    g.font=`700 ${title?75:57}px ${FONT_HWY}`;
    g.fillText(en,x,mid+span*.212,title?920:755);
    if(turn) arrow(g,left?81:w-85,mid,{left:-Math.PI/2,right:Math.PI/2,up:0,exit:-Math.PI/4}[turn],102);
    if(i>0){
      g.strokeStyle='#eef1e994';g.lineWidth=3;g.beginPath();g.moveTo(28,i*span);g.lineTo(w-28,i*span);g.stroke();
    }
  });
  g.fillStyle='#d1d4d3';
  for(const x of [25,w-25]) for(const y of [23,h-23]){
    g.beginPath();g.arc(x,y,3.4,0,2*Math.PI);g.fill();
  }
  weatherSign(g,w,h);   // [rx-road]
  const texture=tex(c,{repeat:false,aniso:8});return texture;
}

export function addRouteSigns(world,{add,onNight}) {
  const frames=[], galvanized=new THREE.MeshStandardMaterial({vertexColors:true,color:0xaab0b1,metalness:.48,roughness:.55});
  const boards=new Map();
  const facing=(p,yaw,x,y,z)=>p.rotateY(yaw).translate(x,y,z);
  const build=({x,z,y=0,yaw,rows,kind='gantry',bg='#0b4f91',width,height,title=false})=>{
    const pole=kind!=='gantry', w=width??(pole?(title?7.4:3.7):9.2);
    const h=height??(title?2.15:rows.length===1?1.65:rows.length*1.35);
    const key=JSON.stringify([rows,bg,title]);
    if(!boards.has(key)) {
      const texture=boardTexture(rows,bg,title);
      const material=new THREE.MeshStandardMaterial({
        map:texture,emissiveMap:texture,emissive:0xd9e6ff,emissiveIntensity:.13,roughness:.62,metalness:.06
      });
      onNight(n=>{material.emissiveIntensity=.13+n*.57;});
      boards.set(key,{material,faces:[]});
    }
    const centerY=y+(pole?kind==='hoarding'?6.25:2.45+h*.5:5.38+h*.5);
    const face=facing(new THREE.PlaneGeometry(w,h),yaw,x,centerY,z);
    boards.get(key).faces.push(face);
    frames.push(paint(facing(box(w+.035,h+.035,.105,0,0,-.065),yaw,x,centerY,z),0x777f84));
    const posts=pole ? kind==='hoarding'?[0]:[-w*.37,w*.37]:[-w*.60,w*.60];
    for(const at of posts){
      const px=x+Math.cos(yaw)*at-Math.sin(yaw)*.24, pz=z-Math.sin(yaw)*at-Math.cos(yaw)*.24;
      const g=kind==='hoarding'?.24:pole?.05:.135,hp=centerY-y+h*.39;
      frames.push(paint(cyl(g,g,hp,8,px,y+hp/2,pz),0xbac0be));
      frames.push(paint(box(g*3.9,.18,g*3.9,px,y+.09,pz),0x9d9b8c));
      world.addOBB(px,pz,g+.02,g+.02);
    }
    if(!pole){
      for(const yoff of [h*.35,-h*.35]) frames.push(paint(facing(box(w*1.23,.14,.22,0,yoff,-.25),yaw,x,centerY,z),0xaeb6b9));
    }
  };
  const along=(z,dir,rows,opts={})=>build({x:dir*7.05,z,yaw:dir>0?Math.PI:0,rows,...opts});
  along(-1384,1,[['path']],{title:true,width:9.2});
  along(-892,1,[['lct','up'],['maidan','up']]);
  along(-388,1,[['sinha','up'],['pmch','up']]);
  along(490,1,[['krishna','up'],['gaighat','up'],['didar','up']]);
  along(1360,1,[['gandhi','exit'],['kangan','up'],['didar','up']],{bg:'#15583d'});
  along(1060,-1,[['pmch','up'],['maidan','up']]);
  along(176,-1,[['pmch','left'],['maidan','up']],{bg:'#15583d'});
  along(-1160,-1,[['kurji','up'],['digha','up']]);
  along(-1418,-1,[['atal','left'],['patli','up'],['jp','right']],{bg:'#15583d'});
  build({x:26,z:-C.ZEND+46,y:-1.7,yaw:-Math.PI*.35,rows:[['path']],kind:'hoarding',title:true});
  build({x:23.5,z:C.GHATS.find(g=>g.access).z+15,y:-.1,yaw:-Math.PI*.73,rows:[['lct'],['feet']],kind:'post',width:3.9});
  build({x:-17.8,z:-232,y:-.37,yaw:Math.PI*.62,rows:[['sadar']],kind:'hoarding',title:true,width:6.8});
  build({x:-18.4,z:C.PMCH_RAMP.z-8,y:-.2,yaw:Math.PI*.19,rows:[['pmch','left']],kind:'post'});
  build({x:0,z:-C.ZEND+13,y:.28,yaw:0,rows:[['digha']],kind:'post',width:6});
  build({x:0,z:C.ZEND-15,y:.28,yaw:Math.PI,rows:[['gaighat']],kind:'post',width:5.5});
  build({x:56,z:C.ZEND-5.2,y:.22,yaw:-Math.PI/2,rows:[['gandhi','up']],kind:'post',width:4,bg:'#15583d'});
  for(const {faces,material} of boards.values()) add(new THREE.Mesh(merge(faces),material));
  add(new THREE.Mesh(merge(frames),galvanized),{shadow:true});
}

// Lane markings and islands use the compact junction footprint and existing flyover collision paths.
export function detailRotaries(world,{add,lineMat,metal,asphMat}) {
  const marks=[], shoulders=[], kerbs=[], hardware=[];
  const quad=(pts,y=.063)=> {
    const g=new THREE.BufferGeometry();
    g.setAttribute('position',new THREE.Float32BufferAttribute(pts.flatMap(([x,z])=>[x,y,z]),3));
    g.setAttribute('uv',new THREE.Float32BufferAttribute(pts.flatMap(([x,z])=>[x/18,z/18]),2));
    g.setIndex([0,1,2,0,2,3]);g.computeVertexNormals();
    if(g.attributes.normal.getY(0)<0){g.setIndex([0,2,1,0,3,2]);g.computeVertexNormals();}
    return g;
  };
  function arm(cz,dx,dz,half,refuge) {
    const point=(s,u)=>[dx*s+dz*u,cz+dz*s-dx*u];
    const edge=(t,u,w)=>quad([point(t,u),point(t+w,u),point(t+w,u+.13),point(t,u+.13)]);
    // Flared shoulders meet the circulatory lanes tangentially at each approach.
    const shoulderAt=(t)=>{
      const ring=Math.sqrt(Math.max(0,(C.RING_OUT+.4)**2-t*t));
      const edge=Math.max(ring,half);
      const flare=half+(Math.max(0,52-t)/20)**2*5.7;
      return [edge,Math.max(edge,flare)];
    };
    for(const side of [-1,1]) for(let t=29;t<52;t+=.92) {
      const next=Math.min(52,t+.92);
      const [a,b]=shoulderAt(t),[c,d]=shoulderAt(next);
      if (b-a<.02 && d-c<.02) continue;
      shoulders.push(quad([point(t,a*side),point(t,b*side),point(next,d*side),point(next,c*side)],.047));
      marks.push(quad([point(t,(b-.2)*side),point(t,(b-.07)*side),point(next,(d-.07)*side),point(next,(d-.2)*side)]));
    }
    for(const u of [-half+.46,half-.59]) marks.push(edge(52,u,5));
    const approach=33.7;
    const incomingSide = -1;
    for(let u=.8;u<half-.7;u+=1.48) {
      const a=incomingSide*u,b=a+incomingSide*.89;
      marks.push(quad([point(approach,a),point(approach+.34,a),point(approach+.34,b),point(approach,b)]));
    }
    for(let i=0;i<6;i++){
      const t=34.3+i*2.33, w=1.48*(1-i/6);
      marks.push(quad([point(t,-w),point(t+1.15,0),point(t+1.43,0),point(t+.27,-w)]),
        quad([point(t,w),point(t+1.15,0),point(t+1.43,0),point(t+.27,w)]));
    }
    if(refuge){
      const [x,z]=point(45,0), yaw=Math.atan2(dx,dz);
      for(let j=0;j<7;j++){
        const [cx,cz0]=point(41+j*1.45,0), h=1.28*(1-j*.09);
        kerbs.push(paint(box(h,.16,1.47,cx,.083,cz0,yaw),j%2?0xe1bd45:0x29282a));
      }
      world.addOBB(x,z,.60,5.1,yaw);
    }
  }
  arm(-C.ZEND,0,1,11.8,false); arm(-C.ZEND,0,-1,10.7,true);
  arm(-C.ZEND,1,0,C.JP_HW,false); arm(-C.ZEND,-1,0,C.ATAL_HW,false);
  arm(C.ZEND,0,-1,11.8,false); arm(C.ZEND,0,1,10.7,false);
  arm(C.ZEND,1,0,3.88,false);
  // The Digha reference shows a low metal fence behind the striped island kerb.
  for(let i=0;i<64;i++){
    const a=i*Math.PI/32,b=(i+1)*Math.PI/32,r=21.28;
    const x=Math.cos(a)*r,z=-C.ZEND+Math.sin(a)*r;
    const nx=Math.cos(b)*r,nz=-C.ZEND+Math.sin(b)*r;
    hardware.push(paint(cyl(.027,.03,.66,7,x,.60,z),0x707d7b));
    for(const y of [.53,.8]) hardware.push(paint(box(.027,.028,Math.hypot(nx-x,nz-z),(nx+x)/2,y,(nz+z)/2,Math.atan2(nx-x,nz-z)),0xa2a9a2));
  }
  add(new THREE.Mesh(merge(shoulders),asphMat),{receive:true});
  add(new THREE.Mesh(merge(marks),lineMat));
  if(kerbs.length)add(new THREE.Mesh(merge(kerbs),new THREE.MeshStandardMaterial({vertexColors:true,roughness:.84})),{receive:true});
  add(new THREE.Mesh(merge(hardware),metal));
}
