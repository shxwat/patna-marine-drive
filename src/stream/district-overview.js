import * as THREE from 'three';

// Six int32s per box (one per building, a few for one too big to box off the roads). Only this coarse footprint index stays resident for
// map drawing, distant skylines and conservative contacts while a tile downloads.
export class DistrictOverview {
  constructor(records) {
    this.records = records;
    this.cells = new Map();
    for (let i = 0; i < records.length; i += 6) {
      if (records[i + 4] === 0) continue;
      for (let x = Math.floor(records[i]/1000); x <= Math.floor(records[i+2]/1000); x++)
        for (let z = Math.floor(records[i+1]/1000); z <= Math.floor(records[i+3]/1000); z++) {
          const key = x * 100003 + z;
          if (!this.cells.has(key)) this.cells.set(key, []);
          this.cells.get(key).push(i);
        }
    }
  }
  // One shared box geometry; a coarse skyline covers cold districts and swaps
  // atomically with their baked facades when the full tile is ready.
  skyline(scene, districts, material, ground, clusters) {
    const geometry = new THREE.BoxGeometry(1,1,1);
    for (const [field, r] of [['proxy',this.records], ['coarse',clusters]]) {
      const groups = new Map();
      for (let i = 0; i < r.length; i += 6) {
        if (r[i + 4] <= 0) continue;
        const code = r[i+5], key = (code >> 16) + ':' + ((code << 16) >> 16);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(i);
      }
      const matrix = new THREE.Matrix4(), color = new THREE.Color(0xafa69a);
      for (const [key, rows] of groups) {
        const tile = districts.byKey.get(key);
        if (!tile) continue;
        const mesh = new THREE.InstancedMesh(geometry,material,rows.length);
        rows.forEach((i,j) => {
          const x=(r[i]+r[i+2])/20, z=(r[i+1]+r[i+3])/20, h=r[i+4]/10;
          matrix.makeScale(Math.max(1,(r[i+2]-r[i])*.08),h,Math.max(1,(r[i+3]-r[i+1])*.08));
          matrix.setPosition(x,ground+h/2,z);
          mesh.setMatrixAt(j,matrix); mesh.setColorAt(j,color);
        });
        mesh.computeBoundingSphere(); mesh.visible = false; mesh.name = 'Distant district';
        mesh.userData.districtProxy = true;
        tile[field] = mesh; scene.add(mesh);
      }
    }
  }
  contains(x,z,pad = 0) {
    const r = this.records;
    for (const i of this.cells.get(Math.floor(x/100)*100003 + Math.floor(z/100)) || [])
      if (x >= r[i]/10-pad && x <= r[i+2]/10+pad && z >= r[i+1]/10-pad && z <= r[i+3]/10+pad) return true;
    return false;
  }
  near(x,z,range,out) {
    for (let i = Math.floor((x-range)/100); i <= Math.floor((x+range)/100); i++)
      for (let j = Math.floor((z-range)/100); j <= Math.floor((z+range)/100); j++)
        for (const index of this.cells.get(i*100003+j) || []) out.add(index);
    return out;
  }
}
