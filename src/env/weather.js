import * as THREE from 'three';
import { ENV } from './env.js';
import { updateWet, createSpray } from './wet.js';   // [wet] wet surfaces, puddles, river level, tyre spray

// Weather FX driven by the shared ENV (src/env/core.js owns the numbers; this only draws them).
// Rain: camera-centred volume of line streaks. Drop count follows intensity (light rain is sparse,
// not just faint), streaks slant with the real wind relative to the falling drop, length follows
// drop size/speed, and each streak fades with depth so near drops read as streaks and far ones as
// a soft curtain. Lit by the sky/lamp colour so night rain isn't grey-blue paint.
// [wet] update() also drives src/env/wet.js (the shared wet-surface / river uniforms) and splash() throws
// tyre spray from the player's wheels and close traffic.
const presets = ['clear', 'monsoon', 'fog'];
const labels = { clear: 'Clear skies', monsoon: 'Monsoon rain', fog: 'Winter river fog', storm: 'Thunderstorm' };

export function createWeather(scene, quality) {
  const count = quality.low ? 900 : quality.ultra ? 3600 : 2400;
  const positions = new Float32Array(count * 6);
  for (let i = 0; i < count; i++) positions[i * 6 + 3] = 1;   // second vertex of each segment = the tail
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: {
      time: { value: 0 }, strength: { value: 0 }, focus: { value: new THREE.Vector3() },
      wind: { value: new THREE.Vector2() }, tint: { value: new THREE.Color(.55, .64, .72) }, flash: { value: 0 },
    },
    vertexShader: `
      uniform float time, strength, flash;
      uniform vec3 focus;
      uniform vec2 wind;
      varying float alpha;
      float h(float x){return fract(sin(x*91.83)*4375.86);}
      void main(){
        float seed=float(gl_VertexID/2);
        float keep=h(seed+3.7);
        // light rain = fewer drops; heavy rain = all of them
        float present=step(keep, strength*1.15);
        float x=h(seed+.2), z=h(seed+11.2), y=h(seed+52.8), size=h(seed+13.2);
        float speed=6.5+3.5*size+2.5*strength;          // m/s, bigger drops fall faster
        vec3 vel=vec3(wind.x,-speed,wind.y)*.85;         // drops drift with the wind
        vec3 volume=vec3(60.,24.,60.);
        vec3 world=vec3(x,y,z)*volume+vel*time;
        vec3 local=mod(world-focus+volume*.5,volume)-volume*.5;
        vec3 p=focus+local;
        // streak = motion over a ~1/30 s exposure, varied per drop
        float len=(.045+.035*size)*(.6+.8*h(seed+21.))*position.x;
        p-=vel*len;
        vec4 view=viewMatrix*vec4(p,1.);
        float d=length(view.xyz);
        vec3 edge=smoothstep(vec3(12.,8.,12.),volume*.5,abs(local));
        float depth=smoothstep(1.2,4.,d)*(1.-smoothstep(16.,30.,d));
        // near streaks are crisp, far ones a faint curtain; the head is brighter than the tail
        alpha=present*depth*(.18+.30*size)*(1.-.6*position.x)*(1.-max(edge.x,max(edge.y,edge.z)))*(.55+.45*strength);
        alpha*=1.+flash*3.;
        gl_Position=projectionMatrix*view;
      }`,
    fragmentShader: `
      uniform vec3 tint;
      varying float alpha;
      void main(){
        gl_FragColor=vec4(tint,alpha*.62);
        #include <colorspace_fragment>
      }`,
  });
  const lines = new THREE.LineSegments(geometry, material);
  lines.name = 'Monsoon rain'; lines.frustumCulled = false; lines.renderOrder = 5; lines.visible = false; lines.userData.noReflect = true;
  scene.add(lines);
  let presetIndex = 0, onCycle = null, time = 0, cam = null;
  const spray = createSpray(scene, quality);
  return {
    get name() { return ENV.storm > .3 ? 'storm' : ENV.rain > .05 ? 'monsoon' : ENV.fog > .3 ? 'fog' : 'clear'; },
    get rain() { return ENV.rain; },
    get fog() { return ENV.fog; },
    get wetness() { return ENV.wetness; },
    get flash() { return ENV.lightning; },
    // Y key: step through the presets in Custom mode (main wires onCycle to the env core)
    set onCycle(f) { onCycle = f; },
    cycle() { presetIndex = (presetIndex + 1) % presets.length; onCycle?.(presets[presetIndex]); return labels[presets[presetIndex]]; },
    update(dt, t, camera, tint) {
      updateWet(dt); cam = camera;
      if (tint) spray.tint = tint;
      const s = ENV.rain;
      lines.visible = s > .02;
      if (lines.visible) {
        time += dt;                                   // own clock: no jump when the game clock resets
        if (time > 3600) time -= 3600;
        const u = material.uniforms;
        u.time.value = time; u.strength.value = s; u.flash.value = ENV.lightning;
        u.focus.value.copy(camera.position);
        u.wind.value.set(ENV.wind[0], ENV.wind[1]);
        if (tint) u.tint.value.copy(tint);
      }
    },
    // state: { car, carActive, walker, traffic, renderer } (after the simulation step moved them)
    splash(dt, state) {
      if (state.renderer && cam) spray.setPixelScale(state.renderer, cam);
      state.tint = spray.tint; spray.update(dt, state);
    },
    get spray() { return spray; },
    dispose() { scene.remove(lines); geometry.dispose(); material.dispose(); spray.dispose(); },
  };
}
