// The same mapped link graph supplies the mesh, height queries and junction boundaries.
import * as THREE from 'three';
import { roadFrame, STREET_WIDTHS } from './network.js';
import { pier } from './road.js';

const SLAB = 1.15;   // depth of an elevated link's deck slab
const BANK = 1.7;    // run per metre of fall on an earth bank
const CLEAR = 5.0;   // headroom under a link bridge over the Ganga Path

const blend=(a,b,t)=>a+(b-a)*t;
const pair=flat=>Array.from({length:flat.length/2},(_,i)=>[flat[i*2],flat[i*2+1]]);

// Stretches of a link between consecutive ground-level joins. Where the link is a street (it has a street
// class), the baked street surface covers these and the link's own ribbon is left out there. The same
// rule is applied by tools/osm/streetmesh.mjs when it adds those stretches to the street union.
export function groundSpans(joins) {
  const spans=[]; let from=-1;
  for(const [i,type] of [...joins].sort((a,b)=>a[0]-b[0])){
    if(type!=='ground'){from=-1;continue;}
    if(from>=0){ if(spans.length&&spans.at(-1)[1]===from) spans.at(-1)[1]=i; else spans.push([from,i]); }
    from=i;
  }
  return spans;
}

export function decodeLinks(records, terrainAt, bridgeHeight, mainHeight, overMain = () => null) {
  const points=new Map();
  const get=(id,p)=> {
    if(!points.has(id)) points.set(id,{p,edges:[],fixed:null,rank:0});
    return points.get(id);
  };
  const links=records.map(r=>{
    const p=pair(r.p), s=[0];
    const nodes=p.map((point,i)=>get(r.nodes?.[i]??point.join(','),point));
    const joins=r.joins||[];
    for(let i=1;i<p.length;i++){
      const d=Math.hypot(p[i][0]-p[i-1][0],p[i][1]-p[i-1][1]);
      s.push(s[i-1]+d);
      nodes[i-1].edges.push([nodes[i],d]); nodes[i].edges.push([nodes[i-1],d]);
    }
    for(const [i,type] of joins){
      const n=nodes[i], [x,z]=p[i], rank=type==='main'?3:type==='bridge'?2:1;
      const y=type==='main'?mainHeight(x,z):type==='bridge'?bridgeHeight(x,z,r.nodes[i]):terrainAt(x,z);
      if(Number.isFinite(y)&&rank>n.rank) { n.fixed=y;n.rank=rank; }
    }
    // vertices pinned to the deck a slip road runs beside (bridges-real.js besideDeck)
    for(const [i,y] of r.pins||[]) if(nodes[i].rank<2){nodes[i].fixed=y;nodes[i].rank=2;}
    const laneWidth = Math.max(1, r.lanes) * 1.75 + 1.75;   // IRC ramps: 3.5 m lanes plus ~1.75 m paved shoulder each side
    // a one-lane way that never meets the street grid is a slip ramp even when OSM tags it a street (the Kangan
    // Ghat ramps and the short link between them): at the street's 10 m width the parallel up and down ramps
    // overlapped by a metre at different heights, and a car on one slid onto the other's kerb
    const ramp = r.embankment || (r.lanes <= 1 && !joins.some(([, type]) => type === 'ground'));
    const surfaceWidth = ramp ? 0 : (STREET_WIDTHS[r.streetClass] || 0) / 2;
    const hw = Math.max(laneWidth, surfaceWidth);
    return {...r,p,s,hw,nodes,nodeIds:r.nodes||[],junctionNodes:new Set(r.nodes),joins,mainConnection:joins.some(([,type])=>type==='main'),
      streetSpans:r.streetKey&&r.streetClass!=null&&!r.br?groundSpans(joins):[]};
  });

  // A mapped bridge link that flies over the Ganga Path without joining it (the Digha loop ramp) must
  // clear the carriageway under it: pin its nodes at the deck height plus clearance, so the approaches
  // climb to it instead of averaging down into the embankment.
  for(const l of links){
    if(!l.br||l.joins.some(([,type])=>type==='main'||type==='bridge'))continue;
    let top=-Infinity;
    for(let i=0;i+1<l.p.length;i++){
      const [ax,az]=l.p[i],[bx,bz]=l.p[i+1],L=Math.hypot(bx-ax,bz-az);
      for(let t=0;t<=L;t+=2){const y=overMain(ax+(bx-ax)*t/L,az+(bz-az)*t/L);if(y!==null&&y>top)top=y;}
    }
    if(top===-Infinity)continue;
    const y=top+CLEAR+SLAB;
    for(const n of l.nodes) if(n.rank<2){n.fixed=y;n.rank=2;}
  }

  // Fit heights across the whole connected network. A split in the OSM way never makes a
  // second ramp profile. Ground and bridge junctions only participate when the node is shared.
  for(const n of points.values()) if(n.fixed===null&&n.edges.length===1){
    const l=links.find(l=>l.nodes[0]===n||l.nodes.at(-1)===n);
    if(l) n.fixed=terrainAt(...n.p)+(l.br?Math.max(1,l.layer)*5:0);
  }
  const profile=new Map();
  for(const anchor of points.values()) if(anchor.fixed!==null){
    const seen=new Map([[anchor,0]]), queue=[anchor];
    while(queue.length){
      const q=queue.shift(), d=seen.get(q);
      if(q!==anchor&&q.fixed!==null) continue;
      for(const [n,step] of q.edges) if(d+step<(seen.get(n)??Infinity)){
        seen.set(n,d+step);queue.push(n);
      }
    }
    for(const [n,d] of seen) if(n.fixed===null){
      const w=1/Math.max(d,.1), acc=profile.get(n)||[0,0];
      acc[0]+=anchor.fixed*w;acc[1]+=w;profile.set(n,acc);
    }
  }
  // Inverse-distance weights leave each anchor flat and bend sharply where two anchors' pulls meet: at a fork two
  // branches then leave one node at very different grades (the Digha loop bridge, 0.4-0.9 m kinks). Relax the free
  // nodes to the distance-weighted mean of their neighbours (a harmonic profile: constant grade along a chain, the
  // grade shared out evenly at a fork), starting from the IDW guess.
  const free=[...points.values()].filter(n=>n.fixed===null&&n.edges.length);
  for(const n of free) n.y=profile.has(n)?profile.get(n)[0]/profile.get(n)[1]:terrainAt(...n.p);
  for(let pass=0;pass<400;pass++){
    let moved=0;
    for(const n of free){
      let s=0,w=0;
      for(const [m,d] of n.edges){const k=1/Math.max(d,.5);s+=(m.fixed??m.y)*k;w+=k;}
      const y=s/w; moved=Math.max(moved,Math.abs(y-n.y)); n.y=y;
    }
    if(moved<.002)break;
  }
  for(const l of links){
    l.y=Float64Array.from(l.nodes,n=>n.fixed??n.y??terrainAt(...n.p));
    l.endConnected=[l.nodes[0],l.nodes.at(-1)].map((n,i)=>n.edges.length>1||l.joins.some(([j])=>j===(i?l.p.length-1:0)));
    delete l.nodes;
  }
  return links;
}

export class LinkIndex {
  constructor(links,cell=25) {
    this.cell=cell; this.map=new Map(); this.links=links;
    for(const l of links) for(let i=0;i+1<l.p.length;i++){
      const [ax,az]=l.p[i],[bx,bz]=l.p[i+1],pad=l.hw+16;
      const dx=bx-ax,dz=bz-az,L=Math.hypot(dx,dz);
      if(L<.05)continue;
      const seg={l,i,ax,az,dx,dz,L,inv:1/(L*L)};
      for(let gx=Math.floor((Math.min(ax,bx)-pad)/cell);gx<=Math.floor((Math.max(ax,bx)+pad)/cell);gx++)
        for(let gz=Math.floor((Math.min(az,bz)-pad)/cell);gz<=Math.floor((Math.max(az,bz)+pad)/cell);gz++){
          const key=gx*100003+gz;
          let list=this.map.get(key);
          if(!list)this.map.set(key,list=[]);
          list.push(seg);
        }
    }
  }
  candidates(x,z){return this.map.get(Math.floor(x/this.cell)*100003+Math.floor(z/this.cell));}
  sample(seg,x,z,out){
    const {l,i,ax,az,dx,dz,inv,L}=seg;
    const u=((x-ax)*dx+(z-az)*dz)*inv,t=Math.max(0,Math.min(1,u));
    const excess=(u-t)*L;
    if((i===0&&excess<-(l.endConnected?.[0]?1.6:.45))||
       (i===l.p.length-2&&excess>(l.endConnected?.[1]?1.6:.45)))return false;
    const px=ax+dx*t,pz=az+dz*t;
    out.l=l;out.i=i;out.t=t;out.px=px;out.pz=pz;out.d=Math.hypot(x-px,z-pz);
    out.y=blend(l.y[i],l.y[i+1],t);out.hw=l.hw;out.ex=Math.abs(excess);
    return true;
  }
  query(x,z,y,out={}) {
    const segs=this.candidates(x,z); if(!segs)return null;
    const t=this.temp||={};
    let best=Infinity;
    for(const seg of segs){
      if(!this.sample(seg,x,z,t)||t.d>t.hw+3)continue;
      const dy=y===undefined?0:Math.abs(t.y-y);
      if(dy>2.5)continue;
      // An overlapping ribbon on another level cannot win merely by being wider.
      // past a vertex the next segment of the same way carries the real height: a clamped segment end held
      // flat would win on a steep ramp and the car would drop a step at every vertex
      const score=Math.max(0,t.d-t.hw)*5+dy*1.4+t.d/(t.hw||1)*.8+t.ex*.6;
      if(score<best){best=score;Object.assign(out,t);}
    }
    return best===Infinity?null:out;
  }
  levelAt(x,z,y,margin,skip,tolerance=.7,allow=()=>true){
    const segs=this.candidates(x,z); if(!segs)return false;
    const t=this.clearanceTemp||={};
    return segs.some(s=>s.l!==skip&&this.sample(s,x,z,t)&&t.d<t.hw+margin&&Math.abs(t.y-y)<tolerance&&allow(s.l));
  }
  intersects(x,z,r,bottom,top,skip){
    const segs=this.candidates(x,z); if(!segs)return false;
    const t=this.clearanceTemp||={};
    return segs.some(s=>s.l!==skip&&this.sample(s,x,z,t)&&t.d<t.hw+r&&bottom<t.y+4.6&&top>t.y-.28);
  }
}

// Sweep a ring's island from the mapped inner kerb. The terrain grid is lower
// here, so leaving the centre open exposes the embankment as a crater.
export function roundaboutIslands(links) {
  const islands = [];
  for (const link of links) {
    if (link.br || link.p.length < 6 || link.nodeIds[0] !== link.nodeIds.at(-1)) continue;
    const ring = link.p.slice(0, -1);
    const x = ring.reduce((sum, p) => sum + p[0], 0) / ring.length;
    const z = ring.reduce((sum, p) => sum + p[1], 0) / ring.length;
    const y = link.y.reduce((sum, h) => sum + h, 0) / link.y.length;
    if (link.y.some(h => Math.abs(y - h) > 0.45)) continue;
    const frames = roadFrame(link.p);
    const edge = ring.map(([px, pz], i) => {
      const [nx, nz] = frames[i];
      const side = Math.sign((x - px) * nx + (z - pz) * nz);
      return [px + nx * side * (link.hw - 0.18), pz + nz * side * (link.hw - 0.18)];
    });
    const radius = Math.min(...edge.map(([px, pz]) => Math.hypot(x - px, z - pz)));
    if (radius > 4) islands.push({ link, x, z, y, edge, radius });
  }
  return islands;
}

function buildIsland(island, tiles, groundAt) {
  const { x, z, edge, y } = island;
  const grass = new THREE.Color(0x8d915c), concrete = new THREE.Color(0xaba79b);
  // Patna paints its golambar kerbs in black and yellow bands: uv.x = 2 asks the concrete shader for them,
  // uv.y the distance round the ring
  const top = [x, y + 0.2, z];
  let s = 0;
  for (let i = 0; i < edge.length; i++) {
    const [ax, az] = edge[i], [bx, bz] = edge[(i + 1) % edge.length];
    const a = [ax, top[1], az], b = [bx, top[1], bz], s1 = s + Math.hypot(bx - ax, bz - az);
    tiles.get(x, z, 'median').quad(top, a, b, b, [0, 1, 0], null, grass);
    tiles.get(x, z, 'conc').quad(a, b, [bx, Math.min(y, groundAt(bx, bz)), bz],
      [ax, Math.min(y, groundAt(ax, az)), az], [ax + bx - 2 * x, 0, az + bz - 2 * z], [[2, s], [2, s1], [2, s1], [2, s]], concrete);
    s = s1;
  }
}

function hull(points) {
  const turn = (a, b, c) => (b[0] - a[0]) * (c[2] - a[2]) - (b[2] - a[2]) * (c[0] - a[0]);
  points.sort((a, b) => a[0] - b[0] || a[2] - b[2]);
  const half = (input) => {
    const result = [];
    for (const p of input) {
      while (result.length > 1 && turn(result.at(-2), result.at(-1), p) <= 0) result.pop();
      result.push(p);
    }
    result.pop();
    return result;
  };
  return half(points).concat(half(points.slice().reverse()));
}

// streetSurface: the baked street union is drawn, so ground-level street stretches and the wedge fills at
// junctions with streets are left to it. streetAt(x, z) tells whether a street passes within reach.
// The earth banks that fall away from ramps on fill, as walkable triangles: a walker stepping off a ramp or
// along the foot of one stands on the bank that is drawn, not on the ground buried under it.
class BankIndex {
  constructor(cell = 16) { this.cell = cell; this.map = new Map(); }
  add(a, b, c) {
    const t = new Float32Array([a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]]), k = this.cell;
    const x0 = Math.floor(Math.min(a[0], b[0], c[0]) / k), x1 = Math.floor(Math.max(a[0], b[0], c[0]) / k);
    const z0 = Math.floor(Math.min(a[2], b[2], c[2]) / k), z1 = Math.floor(Math.max(a[2], b[2], c[2]) / k);
    for (let gx = x0; gx <= x1; gx++) for (let gz = z0; gz <= z1; gz++) {
      const key = gx * 100003 + gz; let list = this.map.get(key);
      if (!list) this.map.set(key, list = []);
      list.push(t);
    }
  }
  // highest bank surface at (x, z), or null
  at(x, z) {
    const list = this.map.get(Math.floor(x / this.cell) * 100003 + Math.floor(z / this.cell));
    if (!list) return null;
    let best = null;
    for (const t of list) {
      const ax = t[0], az = t[2], e0x = t[3] - ax, e0z = t[5] - az, e1x = t[6] - ax, e1z = t[8] - az;
      const det = e0x * e1z - e1x * e0z; if (Math.abs(det) < 1e-6) continue;
      const px = x - ax, pz = z - az, u = (px * e1z - e1x * pz) / det, v = (e0x * pz - px * e0z) / det;
      if (u < -1e-4 || v < -1e-4 || u + v > 1 + 1e-4) continue;
      const y = t[1] + u * (t[4] - t[1]) + v * (t[7] - t[1]);
      if (best === null || y > best) best = y;
    }
    return best;
  }
}

// The low concrete walls along raised ramps, as segments a walker cannot pass through (cars keep the ramp's
// own kerb limits): a walker coming down a ghat onto a ramp walked through the wall's end.
class WallIndex {
  constructor(cell = 16) { this.cell = cell; this.map = new Map(); }
  add(a, b, top) {
    const k = this.cell, seg = [a[0], a[2], b[0], b[2], top];
    for (let gx = Math.floor((Math.min(a[0], b[0]) - 1) / k); gx <= Math.floor((Math.max(a[0], b[0]) + 1) / k); gx++)
      for (let gz = Math.floor((Math.min(a[2], b[2]) - 1) / k); gz <= Math.floor((Math.max(a[2], b[2]) + 1) / k); gz++) {
        const key = gx * 100003 + gz; let list = this.map.get(key);
        if (!list) this.map.set(key, list = []);
        list.push(seg);
      }
  }
  // the push that keeps a body of radius r at height y clear of every wall it overlaps, or null
  push(x, z, r, y) {
    const list = this.map.get(Math.floor(x / this.cell) * 100003 + Math.floor(z / this.cell));
    if (!list) return null;
    let px = 0, pz = 0, hit = false;
    for (const [ax, az, bx, bz, top] of list) {
      if (y > top - 0.3 || y < top - 4) continue;   // stepping over a wall's top, or far below it
      const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1;
      const t = Math.max(0, Math.min(1, ((x + px - ax) * dx + (z + pz - az) * dz) / L2));
      const qx = x + px - (ax + dx * t), qz = z + pz - (az + dz * t), d = Math.hypot(qx, qz), clear = r + 0.12;
      if (d >= clear || d < 1e-5) continue;
      px += qx / d * (clear - d); pz += qz / d * (clear - d); hit = true;
    }
    return hit ? { x: px, z: pz } : null;
  }
}

export function buildLinks(links, tiles, terrainAt, network, islands, { streetSurface = false, streetAt = () => false } = {}) {
  const banks = new BankIndex(), walls = new WallIndex();
  const asphalt = new THREE.Color(0x5d5e61), wall = new THREE.Color(0xa9a59c), dark = new THREE.Color(0x85827c);
  // outward faces (slab edges, retaining walls) in the same fair-faced concrete as the parapet: in the shade of a
  // ramp the darker soffit tint read as a black wall (the Digha loop abutments); only soffits keep it
  const face = new THREE.Color(0xb3afa5);
  const joins = new Map(), islandLinks = new Set(islands.map(island => island.link));
  // Ways that end on a node another way runs through (the Flyover ramps on the Digha roundabout): the through way
  // leaves its side open around that node, on the side the ramp leaves from, so the ramp is a junction, not a wall.
  const endsAt = new Map();
  for (const m of links) for (const i of [0, m.p.length - 1]) {
    const id = m.nodeIds[i]; if (id == null) continue;
    const j = i ? i - 1 : 1; if (!m.p[j]) continue;
    const dx = m.p[j][0] - m.p[i][0], dz = m.p[j][1] - m.p[i][1], L = Math.hypot(dx, dz) || 1;
    if (!endsAt.has(id)) endsAt.set(id, []);
    endsAt.get(id).push({ m, dx: dx / L, dz: dz / L });
  }
  const sideJunctions = (l) => {
    const out = [];
    l.nodeIds.forEach((id, k) => { for (const e of endsAt.get(id) || []) if (e.m !== l && k > 0 && k < l.p.length - 1) out.push({ s: l.s[k], ...e, reach: e.m.hw * 2.5 + 6 }); });
    return out;
  };
  for (const island of islands) buildIsland(island, tiles, terrainAt);
  for (const l of links) {
    const frames = roadFrame(l.p), hw = l.hw, last = l.p.length - 1;
    const p = (i, u, y) => [l.p[i][0] + frames[i][0] * u, y, l.p[i][1] + frames[i][1] * u];
    const asphaltHeight = 0.008 + (l.id % 139) * 0.00005;
    // ramps and slip roads carry edge lines and lane dashes like the carriageway they leave
    const marked = l.embankment || l.marked || l.s[last] > 60;
    // ways that stand on piers; everything else that climbs is built on fill
    const elevated = !!l.br || (!l.embankment && /elevated|flyover|setu|bridge/i.test(l.n || ''));
    const laneData = marked ? new THREE.Color(hw / 16, l.ow ? 0 : 1, l.lanes / 8) : asphalt;
    const onStreet = (i, j) => streetSurface && l.streetSpans.some(([a, b]) => i >= a && j <= b);
    for (const i of [0, last]) {
      const id = l.nodeIds[i];
      if (id == null || !l.endConnected[Number(i === last)]) continue;
      if (streetSurface && (onStreet(i, i) || (Math.abs(l.y[i] - terrainAt(...l.p[i])) < 0.3 && streetAt(...l.p[i])))) continue;
      if (!joins.has(id)) joins.set(id, []);
      const y = l.y[i] + 0.006;
      joins.get(id).push([p(i, -hw, y), p(i, hw, y)]);
    }
    const island = islandLinks.has(l) ? islands.find(candidate => candidate.link === l) : null;
    const sideJoins = sideJunctions(l);
    for (let i = 0; i < last; i++) {
      const j = i + 1, length = l.s[j] - l.s[i];
      if (length < 0.08 || onStreet(i, j)) continue;
      const y0 = l.y[i] + asphaltHeight, y1 = l.y[j] + asphaltHeight;
      const [ax, az] = l.p[i], [bx, bz] = l.p[j], mx = (ax + bx) * 0.5, mz = (az + bz) * 0.5;
      const uv = marked ? [[-hw, l.s[i]], [hw, l.s[i]], [hw, l.s[j]], [-hw, l.s[j]]] : null;
      tiles.get(mx, mz, marked ? 'marked' : 'link').quad(p(i, -hw, y0), p(i, hw, y0), p(j, hw, y1), p(j, -hw, y1),
        [0, 1, 0], uv, laneData);
      const steps = Math.ceil(length / 4);
      for (let k = 0; k < steps; k++) {
        const f0 = k / steps, f1 = (k + 1) / steps, mid = (f0 + f1) * 0.5;
        const x = blend(ax, bx, mid), z = blend(az, bz, mid), y = blend(y0, y1, mid);
        const ga = terrainAt(blend(ax, bx, f0), blend(az, bz, f0));
        const gb = terrainAt(blend(ax, bx, f1), blend(az, bz, f1));
        const h0 = blend(y0, y1, f0), h1 = blend(y0, y1, f1), rise = Math.max(h0 - ga, h1 - gb);
        if (rise < 0.1) continue;
        const concrete = tiles.get(x, z, 'conc');
        const raised = rise >= 1;
        const crossing = raised && !network.check(x, z, hw, (ga + gb) * 0.5 + 0.1, y - 0.3, l);
        const deck = raised && (elevated || crossing);
        const at = (u, f, height) => [blend(ax + frames[i][0] * u, bx + frames[j][0] * u, f),
          height, blend(az + frames[i][1] * u, bz + frames[j][1] * u, f)];
        const s = l.s[i] + mid * length;
        const mouth = !l.embankment && ((l.endConnected[0] && s < 5) || (l.endConnected[1] && l.s[last] - s < 5));
        for (const side of [-1, 1]) {
          const edge = hw * side;
          let ex = blend(frames[i][0], frames[j][0], mid) * side, ez = blend(frames[i][1], frames[j][1], mid) * side;
          const scale = Math.hypot(ex, ez) || 1; ex /= scale; ez /= scale;
          if (island && (island.x - x) * ex + (island.z - z) * ez > 0) continue;
          const open = mouth || sideJoins.some(e => Math.abs(s - e.s) < e.reach && e.dx * ex + e.dz * ez > 0.15) || network.surfaceAt(x + ex * hw, z + ez * hw, y, l, 0.65);
          const top = open || !raised ? 0 : 0.86;
          if (top) {
            walls.add(at(edge * 1.03, f0, 0), at(edge * 1.03, f1, 0), Math.min(h0, h1) + top);
            concrete.quad(at(edge, f0, h0), at(edge, f1, h1), at(edge, f1, h1 + top),
              at(edge, f0, h0 + top), [-ex, 0, -ez], null, wall);
            concrete.quad(at(edge * 1.06, f0, h0 + top), at(edge * 1.06, f1, h1 + top),
              at(edge, f1, h1 + top), at(edge, f0, h0 + top), [0, 1, 0], null, wall);
          }
          if (deck) {
            // slab edge of a span on piers
            concrete.quad(at(edge * 1.06, f0, h0 + top), at(edge * 1.06, f1, h1 + top),
              at(edge * 1.06, f1, h1 - SLAB), at(edge * 1.06, f0, h0 - SLAB), [ex, 0, ez], null, face);
            continue;
          }
          if (open) continue;
          // An earth bank falls away from the road edge. Where the bank would bury another road, or the
          // way is a walled approach ramp, the side is a retaining wall instead.
          const run = (rise + 0.3) * BANK, mx = x + ex * (hw * 1.06 + run * 0.55), mz = z + ez * (hw * 1.06 + run * 0.55);
          const bank = !l.embankment && network.check(mx, mz, Math.max(1, run * 0.45), terrainAt(mx, mz) + 0.1, y - rise * 0.45, l);
          if (bank) {
            // the foot is placed along each vertex's own cross-section, so neighbouring steps share it exactly
            const foot = (f, h, g) => {
              const e = at(edge * 1.06, f, h), reach = (h - g + 0.3) * BANK;
              let dx = blend(frames[i][0], frames[j][0], f) * side, dz = blend(frames[i][1], frames[j][1], f) * side;
              const d = Math.hypot(dx, dz) || 1; dx /= d; dz /= d;
              const fx = e[0] + dx * reach, fz = e[2] + dz * reach;
              const n = Math.hypot(1, BANK);
              return [fx, Math.min(h, terrainAt(fx, fz)) - 0.3, fz, dx / n, BANK / n, dz / n];
            };
            const bank = tiles.get(x, z, 'slope'), first = bank.count, foot0 = foot(f0, h0, ga), foot1 = foot(f1, h1, gb);
            const top0 = at(edge * 1.06, f0, h0 + top), top1 = at(edge * 1.06, f1, h1 + top);
            bank.quad(top0, top1, foot1, foot0, [ex, 1.5, ez]);
            banks.add(top0, top1, foot1); banks.add(top0, foot1, foot0);
            // each cross-section has one normal, shared with the next step, so the bank is lit as a curved surface
            if (bank.count > first) [foot0, foot1, foot1, foot0].forEach((f, k) => { bank.nor[(first + k) * 3] = f[3]; bank.nor[(first + k) * 3 + 1] = f[4]; bank.nor[(first + k) * 3 + 2] = f[5]; });
            if (top) concrete.quad(at(edge * 1.06, f0, h0 + top), at(edge * 1.06, f1, h1 + top),
              at(edge * 1.06, f1, h1 - 0.25), at(edge * 1.06, f0, h0 - 0.25), [ex, 0, ez], null, face);
          } else {
            concrete.quad(at(edge * 1.06, f0, h0 + top), at(edge * 1.06, f1, h1 + top),
              at(edge * 1.06, f1, gb - 0.3), at(edge * 1.06, f0, ga - 0.3), [ex, 0, ez], null, face);
          }
        }
        if (deck) concrete.quad(at(-hw * 1.06, f0, h0 - SLAB), at(hw * 1.06, f0, h0 - SLAB),
          at(hw * 1.06, f1, h1 - SLAB), at(-hw * 1.06, f1, h1 - SLAB), [0, -1, 0], null, dark);
      }
    }
    // Piers under an elevated way, spaced by distance so they do not depend on how many nodes OSM has.
    if (elevated) for (let s = 14, k = 0; s < l.s[last] - 5; s += 24) {
      while (l.s[k + 1] < s) k++;
      const u = (s - l.s[k]) / (l.s[k + 1] - l.s[k]);
      const x = blend(l.p[k][0], l.p[k + 1][0], u), z = blend(l.p[k][1], l.p[k + 1][1], u);
      const base = terrainAt(x, z) - 0.35, top = blend(l.y[k], l.y[k + 1], u) - SLAB;
      if (top - base < 2.4 || !network.support(x, z, 0.99, base, top, l)) continue;
      const nx = blend(frames[k][0], frames[k + 1][0], u), nz = blend(frames[k][1], frames[k + 1][1], u);
      pier(tiles.get(x, z, 'conc'), x, z, Math.atan2(nx, nz), base, top, wall, dark,
        { r: Math.min(0.85, hw * 0.24), cap: Math.max(1.4, hw * 0.82), neck: Math.min(1.05, hw * 0.3), depth: 0.8, height: 1.05, pads: hw * 0.5 });
    }
  }
  // Fill the wedges between the cross-sections of ways ending on one OSM node.
  for (const sections of joins.values()) {
    if (sections.length < 2) continue;
    const ring = hull(sections.flat());
    if (ring.length < 3) continue;
    const [x, , z] = ring[0], road = tiles.get(x, z, 'link');
    for (let i = 1; i < ring.length - 1; i++) {
      road.quad(ring[0], ring[i], ring[i + 1], ring[i + 1], [0, 1, 0], null, asphalt);
    }
  }
  return { banks, walls };
}
