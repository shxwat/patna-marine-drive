import * as THREE from 'three';
import { GTAOPass } from '../lib/addons/GTAOPass.js';
import { WU, WET_DECL, WET_GLSL } from './env/wet.js';   // [wet] rain rings in puddle reflections

// The frame after the world is drawn. One multisampled HDR render of the scene, then:
//   1. ambient occlusion (three's GTAOPass at half resolution, joined back with a depth-aware filter);
//   2. bloom: the bright part of the image blurred down a chain of half-size targets and added back,
//      so lamps, headlights and the low sun glow instead of ending at a hard edge;
//   3. wet-road reflections, only on surfaces that asked for them (see WET_MASK);
//   4. camera grade, tone mapping and conversion to display colour;
//   5. FXAA, lens falloff and fine grain, drawn to the screen at the canvas' own resolution.
// The scene itself may be drawn smaller than the canvas (draw.setScale) when frames run late; step 5
// scales it back up, so the canvas never changes size.
//
// options.ao: false, 'half' or 'full'. options.samples: MSAA samples of the scene target.

// A road material marks itself as reflective when wet by ending its fragment shader with this line.
// [wet] Alpha 1..2 = how reflective a wet film makes it (scaled by the wetness), 2..3 = standing water
// (a puddle: an almost clean mirror, rippled by the rain). Alpha is otherwise 1 everywhere, blended decals on top pull the mark back towards 1 and additive
// light pools leave it alone, so the mark survives exactly where bare asphalt shows.
export const WET_MASK = 'gl_FragColor.a = 2.0;';

const VERTEX = 'varying vec2 screenUV; void main(){ screenUV = uv; gl_Position = vec4(position.xy, 0., 1.); }';
const BLOOM_LEVELS = 4;

export function screenEffects(renderer, compact, force, options = {}) {
  const target = new THREE.WebGLRenderTarget(1, 1, {
    type: THREE.HalfFloatType, depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType),
    samples: options.samples ?? 4, stencilBuffer: false,
  });
  target.depthTexture.minFilter = target.depthTexture.magFilter = THREE.NearestFilter;
  const display = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false, stencilBuffer: false });
  const glow = Array.from({ length: BLOOM_LEVELS }, () => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, stencilBuffer: false }));
  let aoMode = options.ao ?? 'half', scale = 1;
  let gtao = null, gtaoCamera = null;
  const white = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); white.needsUpdate = true;
  const pass = (fragmentShader, uniforms, extra = {}) => new THREE.ShaderMaterial({ uniforms, vertexShader: VERTEX, fragmentShader, depthTest: false, depthWrite: false, toneMapped: false, ...extra });

  // ---------------------------------------------------------------- bloom
  const bright = { source: { value: target.texture }, pixel: { value: new THREE.Vector2() }, exposure: { value: 1 }, threshold: { value: 1 } };
  const brightPass = pass(`
    varying vec2 screenUV; uniform sampler2D source; uniform vec2 pixel; uniform float exposure, threshold;
    void main(){
      // four bilinear taps cover 4x4 texels; weighting by brightness keeps one sparkling pixel from flashing
      vec3 sum = vec3(0.); float weight = 0.;
      for (int i = 0; i < 4; i++) {
        vec2 o = vec2(i == 0 || i == 2 ? -1. : 1., i < 2 ? -1. : 1.);
        vec3 c = clamp(texture2D(source, screenUV + o * pixel).rgb, 0., 96.) * exposure;
        float w = 1. / (1. + max(c.r, max(c.g, c.b)));
        sum += c * w; weight += w;
      }
      vec3 c = sum / weight;
      float peak = max(c.r, max(c.g, c.b)), knee = threshold * .5;
      float soft = clamp(peak - threshold + knee, 0., 2. * knee); soft = soft * soft / (4. * knee + 1e-4);
      gl_FragColor = vec4(c * max(soft, peak - threshold) / max(peak, 1e-4), 1.);
    }`, bright);
  const shrink = { source: { value: null }, pixel: { value: new THREE.Vector2() } };
  const shrinkPass = pass(`
    varying vec2 screenUV; uniform sampler2D source; uniform vec2 pixel;
    void main(){
      vec2 p = pixel * 1.1;
      vec3 c = texture2D(source, screenUV).rgb * 4.
        + (texture2D(source, screenUV + vec2(p.x, 0.)).rgb + texture2D(source, screenUV - vec2(p.x, 0.)).rgb
         + texture2D(source, screenUV + vec2(0., p.y)).rgb + texture2D(source, screenUV - vec2(0., p.y)).rgb) * 2.
        + texture2D(source, screenUV + p).rgb + texture2D(source, screenUV - p).rgb
        + texture2D(source, screenUV + vec2(p.x, -p.y)).rgb + texture2D(source, screenUV - vec2(p.x, -p.y)).rgb;
      gl_FragColor = vec4(c / 16., 1.);
    }`, shrink);
  const blur = { source: { value: null }, step: { value: new THREE.Vector2() } };
  const blurPass = pass(`
    varying vec2 screenUV; uniform sampler2D source; uniform vec2 step;
    void main(){
      vec3 c = texture2D(source, screenUV).rgb * .14533
        + (texture2D(source, screenUV + step * 1.4523).rgb + texture2D(source, screenUV - step * 1.4523).rgb) * .24895
        + (texture2D(source, screenUV + step * 3.3902).rgb + texture2D(source, screenUV - step * 3.3902).rgb) * .13424
        + (texture2D(source, screenUV + step * 5.3316).rgb + texture2D(source, screenUV - step * 5.3316).rgb) * .04414;
      gl_FragColor = vec4(c, 1.);
    }`, blur);

  // ---------------------------------------------------------------- lighting, grade, tone map
  const uniforms = {
    source: { value: target.texture }, depth: { value: target.depthTexture }, aoMap: { value: white },
    glow0: { value: glow[0].texture }, glow1: { value: glow[1].texture }, glow2: { value: glow[2].texture },
    pixel: { value: new THREE.Vector2() }, aoPixel: { value: new THREE.Vector2(1, 1) },
    glow1Pixel: { value: new THREE.Vector2() },
    projection: { value: new THREE.Matrix4() }, inverseProjection: { value: new THREE.Matrix4() }, inverseView: { value: new THREE.Matrix4() },
    ...WU, wet: { value: 0 }, aoStrength: { value: 0 }, exposure: { value: 1 }, bloom: { value: .4 }, grade: { value: 1 }, warmth: { value: 0 },
  };
  const material = pass(`
    varying vec2 screenUV;
    uniform sampler2D source, depth, aoMap, glow0, glow1, glow2;
    uniform vec2 pixel, aoPixel, glow1Pixel;
    uniform mat4 projection, inverseProjection, inverseView;
    uniform float wet, aoStrength, exposure, bloom, grade, warmth;
    ${WET_DECL}
    ${WET_GLSL}

    vec3 viewAt(vec2 uv, float d){
      vec4 p = inverseProjection * vec4(uv * 2. - 1., d * 2. - 1., 1.);
      return p.xyz / p.w;
    }
    // For this perspective camera, clip x/y do not contribute to the
    // view-space depth. The ray only needs a scalar depth at each sample.
    float viewDepth(float depthValue){
      float z = depthValue * 2. - 1.;
      return (inverseProjection[2][2] * z + inverseProjection[3][2]) /
             (inverseProjection[2][3] * z + inverseProjection[3][3]);
    }
    float hash(vec2 p){ p = fract(p * vec2(443.897, 441.423)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }
    float noise(vec2 p){
      vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
      return mix(mix(hash(i), hash(i + vec2(1., 0.)), f.x), mix(hash(i + vec2(0., 1.)), hash(i + vec2(1., 1.)), f.x), f.y);
    }
    // Occlusion was computed at a lower resolution: take the four nearest samples and trust the ones
    // at the same depth, so a car's shade does not leak onto the road seen past its edge.
    float occlusion(vec2 uv, float dist){
      vec2 at = uv / aoPixel - .5, cell = floor(at), f = at - cell;
      float sum = 0., weight = 0.;
      for (int i = 0; i < 4; i++) {
        vec2 o = vec2(i == 1 || i == 3 ? 1. : 0., i > 1 ? 1. : 0.);
        vec2 q = (cell + o + .5) * aoPixel;
        float w = (o.x > .5 ? f.x : 1. - f.x) * (o.y > .5 ? f.y : 1. - f.y);
        w = (w + .02) / (.03 * dist + abs(-viewDepth(texture2D(depth, q).r) - dist));
        sum += texture2D(aoMap, q).r * w; weight += w;
      }
      return sum / weight;
    }
    vec3 reflectionRay(vec3 p, vec3 normal, float jitter, float sharp, out float amount){
      vec3 ray = reflect(normalize(p), normal);
      float stepSize = .2 + length(p) * .014;
      vec3 r = p + normal * .1 + ray * stepSize * jitter, before = r;
      float prior = 0.;
      amount = 0.;
      for (int i = 0; i < 20; i++) {
        before = r; r += ray * stepSize; stepSize *= 1.16;
        if (r.z > -.10) break;
        vec4 clip = projection * vec4(r, 1.);
        vec2 uv = clip.xy / clip.w * .5 + .5;
        if (any(lessThan(uv, vec2(.004))) || any(greaterThan(uv, vec2(.996)))) break;
        float offset = r.z - viewDepth(texture2D(depth, uv).r);
        if (i > 0 && offset < 0. && prior >= 0. && offset > -(stepSize * 1.5 + .2)) {
          // close in on the surface between the last two steps, so the reflection is not a ladder of blocks
          vec3 a = before, b = r;
          for (int k = 0; k < 4; k++) {
            vec3 m = (a + b) * .5;
            vec4 mc = projection * vec4(m, 1.);
            if (m.z - viewDepth(texture2D(depth, mc.xy / mc.w * .5 + .5).r) < 0.) b = m; else a = m;
          }
          clip = projection * vec4(b, 1.); uv = clip.xy / clip.w * .5 + .5;
          vec2 border = smoothstep(vec2(.004), vec2(.10), min(uv, 1. - uv));
          amount = border.x * border.y * (1. - float(i) / 26.);
          // wet asphalt smears what it mirrors along the line of sight
          vec2 smear = vec2(0., pixel.y * (2. + float(i) * .9)) * (1. - sharp * .75);
          return (texture2D(source, uv).rgb * 2. + texture2D(source, uv + smear).rgb + texture2D(source, uv - smear).rgb
            + texture2D(source, uv + smear * 2.2).rgb * .5 + texture2D(source, uv - smear * 2.2).rgb * .5) / 5.;
        }
        prior = offset;
      }
      return vec3(0.);
    }
    vec3 agxContrast(vec3 x){
      vec3 x2 = x * x, x4 = x2 * x2;
      return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + .4298 * x2 + .1191 * x - .00232;
    }
    // AgX, as three.js applies it when it draws straight to the screen
    vec3 toneMap(vec3 color){
      const mat3 toRec2020 = mat3(vec3(.6274, .0691, .0164), vec3(.3293, .9195, .0880), vec3(.0433, .0113, .8956));
      const mat3 fromRec2020 = mat3(vec3(1.6605, -.1246, -.0182), vec3(-.5876, 1.1329, -.1006), vec3(-.0728, -.0083, 1.1187));
      const mat3 inset = mat3(vec3(.856627153315983, .137318972929847, .11189821299995), vec3(.0951212405381588, .761241990602591, .0767994186031903), vec3(.0482516061458583, .101439036467562, .811302368396859));
      const mat3 outset = mat3(vec3(1.1271005818144368, -.1413297634984383, -.14132976349843826), vec3(-.11060664309660323, 1.157823702216272, -.11060664309660294), vec3(-.016493938717834573, -.016493938717834257, 1.2519364065950405));
      color = inset * (toRec2020 * (color * exposure));
      color = clamp((log2(max(color, 1e-10)) + 12.47393) / 16.5, 0., 1.);
      color = outset * agxContrast(color);
      return clamp(fromRec2020 * pow(max(vec3(0.), color), vec3(2.2)), 0., 1.);
    }
    void main(){
      vec2 uv = screenUV;
      vec4 scene = texture2D(source, uv);
      vec3 color = scene.rgb;
      if (aoStrength > .001 || wet > .001) {
        float d = texture2D(depth, uv).r;
        if (d < .999995) {
          vec3 p = viewAt(uv, d);
          float dist = -p.z;
          if (aoStrength > .001) {
            float fade = 1. - smoothstep(60., 180., dist);
            if (fade > 0.) color *= mix(1., occlusion(uv, dist), aoStrength * fade);
          }
          float pud = clamp(scene.a - 2., 0., 1.) * step(.001, wet);
          float mask = max(clamp(scene.a - 1., 0., 1.) * wet, pud);
          if (mask > .03 && dist < 110.) {
            vec3 px = dFdx(p), py = dFdy(p);
            vec3 n = normalize(cross(px, py) + vec3(0., 0., 1e-10));
            if (dot(n, p) > 0.) n = -n;
            // only ground that faces the sky holds a film of water: a soffit, a wall or a kerb face that carries
            // the mark (a decal, an edge pixel) must not mirror the street below it upside down
            float facing = smoothstep(.62, .85, (inverseView * vec4(n, 0.)).y);
            float stable = 1. - smoothstep(.12, .7, (length(px) + length(py)) / max(1., dist * .06));
            float gate = facing * stable * mask * (1. - smoothstep(70., 110., dist));
            if (gate > .005) {
              // the film of water is not flat: wobble the mirror with the same pattern every frame
              vec3 world = (inverseView * vec4(p, 1.)).xyz;
              vec2 wobble = (vec2(noise(world.xz * 2.3), noise(world.zx * 2.3 + 7.)) - .5) * .05 * (1. - pud * .8);
              // [wet] standing water: the mirror is flat but the rain rings and the wind ruffle break it up
              if (pud > .02) { vec2 s = wetPuddleSlope(world.xz, dist); wobble += vec2(dot(s, inverseView[0].xz), dot(s, inverseView[2].xz)) * .5 * pud; }
              vec3 right = normalize(vec3(inverseView[0][0], inverseView[1][0], inverseView[2][0]));
              vec3 tilted = normalize(n + right * wobble.x + cross(n, right) * wobble.y);
              float confidence;
              vec3 glossy = reflectionRay(p, tilted, hash(gl_FragCoord.xy), pud, confidence);
              float f = pow(1. - max(0., dot(n, normalize(-p))), 3.);
              float film = mix(.55 + .45 * noise(world.xz * .23), 1., pud);
              float strength = mix(.05 + .62 * f, .3 + .62 * f, pud);
              color = mix(color, glossy, gate * confidence * strength * film);
            }
          }
        }
      }
      vec3 g1 = texture2D(glow1, uv).rgb * .34
        + (texture2D(glow1, uv + vec2(glow1Pixel.x, 0.)).rgb + texture2D(glow1, uv - vec2(glow1Pixel.x, 0.)).rgb
         + texture2D(glow1, uv + vec2(0., glow1Pixel.y)).rgb + texture2D(glow1, uv - vec2(0., glow1Pixel.y)).rgb) * .165;
      vec3 glowSum = texture2D(glow0, uv).rgb * .18 + g1 * .34 + texture2D(glow2, uv).rgb * .48;
      color += glowSum * (bloom * .62) / exposure;
      // camera white balance: a touch warm
      color = mix(color, color * vec3(1.025, 1., .965), grade);
      // golden hour: the low sun's amber over everything, more in the shadows' lift than in the highlights
      color *= mix(vec3(1.), vec3(1.12, .99, .8), warmth);
      color = toneMap(color);
      // AgX leaves the picture flat: an S-curve for contrast, then colour brought back, the muted colours most
      color = mix(color, color * color * (3. - 2. * color), .3 * grade);
      float luma = dot(color, vec3(.2126, .7152, .0722));
      float chroma = max(color.r, max(color.g, color.b)) - min(color.r, min(color.g, color.b));
      color = max(vec3(0.), mix(vec3(luma), color, 1. + grade * (.06 + .16 * (1. - smoothstep(0., .5, chroma)))));
      color = mix(color * 12.92, 1.055 * pow(color, vec3(1. / 2.4)) - .055, step(vec3(.0031308), color));
      gl_FragColor = vec4(color, dot(color, vec3(.299, .587, .114)));
    }`, uniforms);

  // ---------------------------------------------------------------- to the screen
  const finish = { source: { value: display.texture }, pixel: { value: new THREE.Vector2() }, time: { value: 0 }, grade: { value: 1 }, sharpen: { value: 0 } };
  const finishPass = pass(`
    varying vec2 screenUV; uniform sampler2D source; uniform vec2 pixel; uniform float time, grade, sharpen;
    float hash(vec2 p){ p = fract(p * vec2(443.897, 441.423)); p += dot(p, p.yx + 19.19); return fract((p.x + p.y) * p.x); }
    void main(){
      // FXAA: find the local edge from the luminance kept in alpha and blend along it
      vec4 middle = texture2D(source, screenUV);
      float nw = texture2D(source, screenUV + vec2(-1., -1.) * pixel).a, ne = texture2D(source, screenUV + vec2(1., -1.) * pixel).a;
      float sw = texture2D(source, screenUV + vec2(-1., 1.) * pixel).a, se = texture2D(source, screenUV + vec2(1., 1.) * pixel).a;
      float low = min(middle.a, min(min(nw, ne), min(sw, se))), high = max(middle.a, max(max(nw, ne), max(sw, se)));
      vec3 color = middle.rgb;
      if (high - low > max(.035, high * .11)) {
        vec2 dir = vec2(-((nw + ne) - (sw + se)), (nw + sw) - (ne + se));
        float reduce = max((nw + ne + sw + se) * .03125, .0078125);
        dir = clamp(dir / (min(abs(dir.x), abs(dir.y)) + reduce), vec2(-8.), vec2(8.)) * pixel;
        vec4 a = .5 * (texture2D(source, screenUV + dir * (1. / 3. - .5)) + texture2D(source, screenUV + dir * (2. / 3. - .5)));
        vec4 b = a * .5 + .25 * (texture2D(source, screenUV - dir * .5) + texture2D(source, screenUV + dir * .5));
        color = b.a < low || b.a > high ? a.rgb : b.rgb;
      } else if (sharpen > 0.) {
        // the world was drawn below the canvas resolution: contrast-adaptive sharpening restores the
        // texture detail lost to the upscale (weaker where the neighbourhood is already contrasty)
        vec3 n = texture2D(source, screenUV + vec2(0., -pixel.y)).rgb, s = texture2D(source, screenUV + vec2(0., pixel.y)).rgb;
        vec3 w = texture2D(source, screenUV + vec2(-pixel.x, 0.)).rgb, e = texture2D(source, screenUV + vec2(pixel.x, 0.)).rgb;
        vec3 mn = min(color, min(min(n, s), min(w, e))), mx = max(color, max(max(n, s), max(w, e)));
        vec3 amp = sqrt(clamp(min(mn, 1. - mx) / max(mx, 1e-4), 0., 1.));
        vec3 k = -amp * (.04 + .1 * sharpen);
        color = clamp((color + (n + s + w + e) * k) / (1. + 4. * k), 0., 1.);
      }
      // faint lens falloff and sensor grain; the grain also hides banding in the sky
      vec2 q = screenUV - .5;
      color *= 1. - grade * .16 * smoothstep(.25, .95, dot(q, q) * 2.1);
      color += (.004 + grade * .010) * (hash(gl_FragCoord.xy + fract(time) * vec2(97., 57.)) - .5);
      gl_FragColor = vec4(color, 1.);
    }`, finish);

  const composite = new THREE.Scene(), view = new THREE.Camera();
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false; composite.add(quad);
  const size = new THREE.Vector2();
  const run = (passMaterial, output) => { quad.material = passMaterial; renderer.setRenderTarget(output); renderer.render(composite, view); };

  function ensureAO(camera, w, h) {
    if (!aoMode) return null;
    const div = aoMode === 'full' ? 1 : 2;
    const aw = Math.max(1, Math.round(w / div)), ah = Math.max(1, Math.round(h / div));
    if (!gtao || gtaoCamera !== camera || gtao.mode !== aoMode) {
      gtao?.dispose();
      gtaoCamera = camera;
      gtao = new GTAOPass(null, camera, aw, ah, { depthTexture: target.depthTexture });
      gtao.output = GTAOPass.OUTPUT.Off; gtao.mode = aoMode;
      // metres: a car's skirt, a kerb, a person's feet, a barrier's foot
      const n = options.aoSamples ?? (aoMode === 'full' ? 16 : 8);
      gtao.updateGtaoMaterial({ radius: .9, distanceExponent: 1.6, thickness: 1.4, distanceFallOff: 1, scale: 1.1, samples: n });
      gtao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: aoMode === 'full' ? 6 : n > 8 ? 5 : 4, rings: 2, samples: n });
      // Pack computed viewNormal in .gba of gtaoRenderTarget and skip AO past 182m fadeout, saving ~117 depth fetches/px in denoise
      gtao.gtaoMaterial.defines.FRAGMENT_OUTPUT = 'vec4(ao, viewNormal * 0.5 + 0.5)';
      gtao.gtaoMaterial.fragmentShader = gtao.gtaoMaterial.fragmentShader
        .replace(/vec3\s+viewNormal\s*=\s*getViewNormal\(\s*vUv\s*\);/, 'if (-viewPos.z > 182.) { gl_FragColor = vec4(1., 0.5, 0.5, 1.); return; }\nvec3 viewNormal = getViewNormal(vUv);');
      gtao.gtaoMaterial.needsUpdate = true;
      gtao.pdMaterial.defines.SAMPLE_LUMINANCE = 'a.r';
      gtao.pdMaterial.defines.FRAGMENT_OUTPUT = 'vec4(vec3(denoised.r), 1.)';
      gtao.pdMaterial.fragmentShader = gtao.pdMaterial.fragmentShader
        .replace(
          /vec4\s+sampleTexel[\s\S]*?vec3\s+neighborColor\s*=\s*sampleTexel\.rgb;/,
          'float sampleDepth = getDepth(sampleUv);\nif (sampleDepth >= 1.) return;\nvec4 sampleTexel = textureLod(tDiffuse, sampleUv, 0.0);\nvec3 sampleNormal = normalize(sampleTexel.gba * 2.0 - 1.0);\nvec3 neighborColor = vec3(sampleTexel.r);'
        )
        .replace(
          /float\s+depth\s*=\s*getDepth[\s\S]*?vec3\s+viewPos\s*=\s*getViewPosition\(\s*vUv,\s*depth\s*\);/,
          'float depth = getDepth(vUv.xy);\nif (depth >= 1.) { gl_FragColor = vec4(1.); return; }\nvec3 viewPos = getViewPosition(vUv, depth);\nif (-viewPos.z > 182.) { gl_FragColor = vec4(1.); return; }\nvec4 texel = textureLod(tDiffuse, vUv, 0.0);\nvec3 viewNormal = normalize(texel.gba * 2.0 - 1.0);\nvec3 center = vec3(texel.r);'
        );
      gtao.pdMaterial.needsUpdate = true;
    }
    if (gtao.width !== aw || gtao.height !== ah) gtao.setSize(aw, ah);
    return gtao;
  }

  const draw = (scene, camera, wet, budget) => {
    renderer.getDrawingBufferSize(size);
    const w = Math.max(2, Math.round(size.x * scale)), h = Math.max(2, Math.round(size.y * scale));
    if (w !== target.width || h !== target.height) {
      target.setSize(w, h); display.setSize(w, h);
      const gw0 = Math.max(1, w >> 1), gh0 = Math.max(1, h >> 1);
      const gw1 = Math.max(1, Math.round(gw0 / 3)), gh1 = Math.max(1, Math.round(gh0 / 3));
      const gw2 = Math.max(1, Math.round(gw1 / 3)), gh2 = Math.max(1, Math.round(gh1 / 3));
      glow[0].setSize(gw0, gh0); glow[1].setSize(gw1, gh1);
      glow[2].setSize(gw2, gh2); glow[3].setSize(gw2, gh2);
      uniforms.glow1Pixel.value.set(1.25 / gw1, 1.25 / gh1);
    }
    uniforms.pixel.value.set(1 / w, 1 / h);
    uniforms.projection.value.copy(camera.projectionMatrix);
    uniforms.inverseProjection.value.copy(camera.projectionMatrixInverse);
    uniforms.inverseView.value.copy(camera.matrixWorld);
    uniforms.wet.value = budget > 1 && !force ? 0 : wet;
    uniforms.exposure.value = bright.exposure.value = renderer.toneMappingExposure;
    finish.time.value = performance.now() * .001;
    const previous = renderer.getRenderTarget(), cleared = renderer.autoClear;
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.shadowMap.needsUpdate = false;
    // Under sustained frame drops the AO goes first; the grade stays so the look is stable.
    const ao = (force || budget === 0) ? ensureAO(camera, w, h) : null;
    if (ao) {
      ao.render(renderer, null, target);
      uniforms.aoMap.value = ao.gtaoMap; uniforms.aoStrength.value = .85;
      uniforms.aoPixel.value.set(1 / ao.width, 1 / ao.height);
    } else uniforms.aoStrength.value = 0;
    renderer.autoClear = false;
    bright.pixel.value.set(1 / w, 1 / h);
    run(brightPass, glow[0]);
    for (let i = 1; i < 3; i++) {
      shrink.source.value = glow[i - 1].texture; shrink.pixel.value.set(1 / glow[i - 1].width, 1 / glow[i - 1].height);
      run(shrinkPass, glow[i]);
    }
    blur.source.value = glow[2].texture; blur.step.value.set(1 / glow[2].width, 0);
    run(blurPass, glow[3]);
    blur.source.value = glow[3].texture; blur.step.value.set(0, 1 / glow[2].height);
    run(blurPass, glow[2]);
    run(material, display);
    finish.pixel.value.set(1 / w, 1 / h);
    run(finishPass, previous);
    renderer.autoClear = cleared;
  };
  draw.setAO = (mode) => { aoMode = mode; return aoMode; };
  // fraction of the canvas resolution the world is drawn at (the last step scales it back up)
  draw.setScale = (value) => { scale = Math.max(.3, Math.min(1, value)); finish.sharpen.value = scale < .97 ? Math.min(1, (1 - scale) * 2.4) : 0; };
  draw.uniforms = uniforms; draw.bright = bright;
  Object.defineProperty(draw, 'ao', { get: () => aoMode });
  Object.defineProperty(draw, 'warmth', { get: () => uniforms.warmth.value, set: (value) => { uniforms.warmth.value = value; } });
  Object.defineProperty(draw, 'bloom', { get: () => uniforms.bloom.value, set: (value) => { uniforms.bloom.value = value; } });
  // vignette and grain on the finished picture (0 off, 1 on)
  Object.defineProperty(draw, 'lens', { get: () => finish.grade.value, set: (value) => { finish.grade.value = value; } });
  Object.defineProperty(draw, 'threshold', { get: () => bright.threshold.value, set: (value) => { bright.threshold.value = value; } });
  return draw;
}
