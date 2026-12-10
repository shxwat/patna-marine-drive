import * as THREE from 'three';

// rx-light: afternoon sun of the baked Poly Haven sky (qwantani_afternoon_puresky): 40.9 deg up, WSW.
// Frame: x north, z east. The sunset and moon keep the same azimuth family.
const SUN_ALT = 40.87 * Math.PI / 180, SUN_H = new THREE.Vector2(-.28, -.96).normalize();
export const SUN_DAY = new THREE.Vector3(SUN_H.x * Math.cos(SUN_ALT), Math.sin(SUN_ALT), SUN_H.y * Math.cos(SUN_ALT));
// env-core: the haze's forward-scatter direction follows the real sun. One plain {x,y,z} object is
// shared by every material (UniformsUtils.clone copies plain objects by reference), so a single
// write per frame moves the haze glow everywhere. Materials built without it (value 0) fall back.
export const FOG_SUN_DIR = { x: SUN_H.x, y: 0, z: SUN_H.y };
const FOG_SUN = `(dot(fogSunDir,fogSunDir)>.25?fogSunDir:vec3(${SUN_H.x.toFixed(4)},0.,${SUN_H.y.toFixed(4)}))`;

export function installAtmosphericDepth() {
  const chunks = THREE.ShaderChunk;
  // The shadow map covers a box around the camera. Shadows fade out towards its rim instead of
  // stopping on a line that slides over the ground as the camera moves.
  chunks.shadowmap_pars_fragment = chunks.shadowmap_pars_fragment.replace('return mix( 1.0, shadow, shadowIntensity );',
    'float shadowRim = max( abs( shadowCoord.x - 0.5 ), abs( shadowCoord.y - 0.5 ) ) * 2.0;\n\t\treturn mix( 1.0, shadow, shadowIntensity * ( 1.0 - smoothstep( 0.78, 0.98, shadowRim ) ) );');
  THREE.UniformsLib.fog.fogSunDir = { value: FOG_SUN_DIR };
  for (const shader of Object.values(THREE.ShaderLib)) if (shader.uniforms?.fogDensity) shader.uniforms.fogSunDir = { value: FOG_SUN_DIR };
  chunks.fog_pars_fragment = chunks.fog_pars_fragment.replace('#ifdef USE_FOG', '#ifdef USE_FOG\nuniform vec3 fogSunDir;\n#define FOG_SUN ' + FOG_SUN);
  for (const name of ['fog_pars_vertex','fog_pars_fragment']) {
    chunks[name] = chunks[name].replace('varying float vFogDepth;',
      'varying vec3 fogViewPosition; varying float fogAltitude;');
  }
  // Interpolate the position first. Interpolating radial distance would put the
  // inner pixels of the huge river plane almost as far away as its corners.
  chunks.fog_vertex = chunks.fog_vertex.replace('vFogDepth = - mvPosition.z;', `
    fogViewPosition=mvPosition.xyz;
    fogAltitude=cameraPosition.y+dot(mvPosition.xyz,viewMatrix[1].xyz);
  `);
  chunks.fog_fragment = chunks.fog_fragment.replace('#ifdef USE_FOG', `#ifdef USE_FOG
    float vFogDepth=length(fogViewPosition);
    #ifdef TILE_FADE
      // streamed tiles (Streamer in realmap/batch.js) thin out through a screen-door pattern before they are switched off
      if (vFogDepth > TILE_FADE - 220.) {
        float tileKeep = 1. - smoothstep(TILE_FADE - 220., TILE_FADE - 10., vFogDepth);
        if (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715)))) >= tileKeep) discard;
      }
    #endif`).replace(
    'float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );',
    `float lowAir=exp(-max(0.,(fogAltitude+cameraPosition.y)*.5+6.)*.008);
     float opticalDepth=fogDensity*vFogDepth*mix(.39,1.06,lowAir);
     float fogFactor=1.-exp(-opticalDepth*(.17+opticalDepth*.61));`).replace('gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, fogFactor );', `
    // rx-light: aerial perspective. Haze is brighter and warmer toward the sun (forward
    // scattering) and a touch cooler away from it, so distance reads as air, not paint.
    vec3 fogRay=normalize((vec4(fogViewPosition,0.)*viewMatrix).xyz);
    float fogSun=max(0.,dot(normalize(vec3(fogRay.x,max(fogRay.y,0.)*.5,fogRay.z)),FOG_SUN));
    vec3 hazeColor=fogColor*mix(vec3(.95,.985,1.04),vec3(1.10,1.05,.97),fogSun*fogSun)*(1.+.38*pow(fogSun,8.));
    gl_FragColor.rgb=mix(gl_FragColor.rgb,hazeColor,fogFactor);`);
}

const stages = ['day', 'dusk', 'night'];
const url = (stage, extension) => new URL('../../assets/hdri/patna-' + stage + extension, import.meta.url);
// rx-light: the day dome is a graded upper-hemisphere crop of Poly Haven's CC0
// qwantani_afternoon_puresky, rotated so its sun sits on SUN_DAY (texel = HDR radiance / 0.9).
const skyUrl = (stage) => stage === 'day' ? new URL('../../assets/hdri/day-sky.webp', import.meta.url) : url(stage, '.webp');

export async function makeSky() {
  const loader = new THREE.TextureLoader();
  const maps = await Promise.all(stages.map(stage => loader.loadAsync(skyUrl(stage).href)));
  for (const map of maps) {
    map.colorSpace = THREE.SRGBColorSpace;
    map.wrapS = THREE.RepeatWrapping;
    // the azimuth lookup jumps at due south; with mipmaps that column samples the smallest mip and shows as a seam
    map.generateMipmaps = false; map.minFilter = THREE.LinearFilter;
  }
  const uniforms = {
    uDay: { value: 1 }, uGold: { value: 1 }, uStorm: { value: 0 }, uFlash: { value: 0 },
    daySky: { value: maps[0] }, duskSky: { value: maps[1] }, nightSky: { value: maps[2] },
    uSun: { value: new THREE.Vector3() },
    // rx-light: the same haze colour the fog uses, so far ground melts into the horizon
    uHaze: { value: new THREE.Color(0xb7bcbc) }, uHazeAmount: { value: .7 }, uHazeFall: { value: 7.5 }, uSkyGain: { value: 1 },
    // env-core: real sky. uSkyRot turns the baked day/dusk domes so their sun sits at the real solar
    // azimuth; uNightRot turns the stars (sidereal); the baked night moon is masked out and the real
    // moon is drawn at its true position and phase. uCloud dims stars/moon; uFlashDir lights clouds.
    uSkyRot: { value: 0 }, uNightRot: { value: 0 }, uMoon: { value: new THREE.Vector3(0, -1, 0) },
    uMoonLit: { value: 1 }, uMoonCos: { value: 1 }, uCloud: { value: 0 }, uStars: { value: 1 },
    uFlashDir: { value: new THREE.Vector3(1, .3, 0) }, uSunDisc: { value: new THREE.Color(0, 0, 0) },
    // fair-weather cumulus drawn over the clear day dome: uCloudDrift is how far the wind has carried the
    // layer, uCloudSun the colour of the sunlight on it
    uCloudDrift: { value: new THREE.Vector2() }, uCloudSun: { value: new THREE.Color(1, .97, .92) },
    // monsoon deck: uDeck is how much of the sky the low nimbostratus covers (0 fair .. 1 solid),
    // uRain draws rain shafts under it, uCityGlow the sodium/LED light of the city on its base at night
    uDeck: { value: 0 }, uRain: { value: 0 }, uCityGlow: { value: new THREE.Color(0, 0, 0) },
  };
  const material = new THREE.ShaderMaterial({
    uniforms, side: THREE.BackSide, depthWrite: false, fog: false,
    vertexShader: `varying vec3 direction;
      void main() {
        direction = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
        gl_Position.z = gl_Position.w;
      }`,
    fragmentShader: `varying vec3 direction;
      uniform sampler2D daySky, duskSky, nightSky;
      uniform float uDay, uGold, uStorm, uFlash, uHazeAmount, uHazeFall, uSkyGain;
      uniform float uSkyRot, uNightRot, uMoonLit, uMoonCos, uCloud, uStars, uDeck, uRain;
      uniform vec3 uSun, uHaze, uMoon, uFlashDir, uSunDisc, uCloudSun, uCityGlow;
      uniform vec2 uCloudDrift;
      float cHash(vec2 p){ p = fract(p * vec2(.1031, .1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
      float cNoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
        return mix(mix(cHash(i), cHash(i + vec2(1., 0.)), f.x), mix(cHash(i + vec2(0., 1.)), cHash(i + vec2(1., 1.)), f.x), f.y); }
      float cFbm(vec2 p){ float a = .5, s = 0.; for (int i = 0; i < 5; i++) { s += a * cNoise(p); p = mat2(1.6, 1.2, -1.2, 1.6) * p + vec2(17.3, 9.1); a *= .5; } return s; }
      // the moon baked into patna-night.webp (u .5996, 17.9 deg up); masked so only the real one shows
      const vec3 BAKED_MOON = vec3(.5823,.3074,.7525);
      void main() {
        vec3 ray = normalize(direction);
        float altitude = asin(clamp(ray.y, -1., 1.));
        float az = atan(ray.z, ray.x) * .15915494;
        vec2 uv = vec2(az - uSkyRot + .90802, clamp(altitude * .63661977, .001, .999));
        vec3 sunDir = normalize(uSun);
        float mu = max(0., dot(ray, sunDir));
        float zen = clamp(ray.y, 0., 1.);
        float rayleigh = pow(1. - zen, 2.6);
        float mie = pow(mu, 8.) * .42 + pow(mu, 36.) * .55;

        vec3 day = vec3(0.);
        float cloudCover = 0.;
        if (uDay > .001 && uGold < .999) {
          vec3 texDay = texture2D(daySky, uv).rgb * uSkyGain;
          // Physically-inspired Rayleigh/Mie afternoon gradient: deep azure zenith -> warm dusty horizon
          vec3 dayZenith = vec3(.085, .28, .66);
          vec3 dayMid = vec3(.24, .50, .82);
          vec3 dayHorizon = vec3(.78, .80, .82) + vec3(.14, .09, .03) * pow(mu, 3.);
          vec3 physDay = mix(mix(dayMid, dayZenith, smoothstep(.18, .85, zen)), dayHorizon, rayleigh);
          physDay += vec3(1.0, .92, .76) * mie * (.45 + .55 * (1. - zen));
          day = mix(texDay, physDay, .62);
          if (ray.y > .004) {
            // one flat layer of cumulus a kilometre or two up; it packs together toward the horizon
            vec2 cp = ray.xz / (ray.y + .11) * .82 + uCloudDrift;
            float shape = cFbm(cp), puff = cFbm(cp * 3.3 + 5.);
            float edge = mix(.63, .36, uCloud);
            float dens = shape + (puff - .5) * .34;
            cloudCover = smoothstep(edge, edge + .2, dens) * smoothstep(.004, .06, ray.y) * (1. - uGold);
            if (cloudCover > 0.) {
              // thick middles are shaded from below, thin edges and the side facing the sun are bright
              vec2 toSun = normalize(uSun.xz + vec2(1e-4, 0.));
              float behind = smoothstep(edge, edge + .34, cFbm(cp + toSun * .16));
              float thick = smoothstep(edge + .05, edge + .42, dens);
              float glow = pow(max(0., dot(ray, sunDir)), 6.);
              vec3 lit = mix(uCloudSun, vec3(dot(uCloudSun, vec3(.34))), .45) * (1.15 + .5 * glow);
              vec3 shade = mix(day, vec3(dot(day, vec3(.33))), .6) * 1.02 + uCloudSun * .14;
              vec3 cloud = mix(lit, shade, clamp(thick * .62 + behind * .38, 0., 1.) * mix(.72, .95, uCloud));
              day = mix(day, cloud, cloudCover * mix(.92, 1., uCloud));
            }
          }
        }
        // Rich golden-amber horizon glow transitioning into deep twilight indigo overhead
        vec3 duskTex = texture2D(duskSky, uv).rgb;
        vec3 duskZenith = vec3(.045, .075, .20);
        vec3 duskMid = vec3(.22, .17, .37);   // violet-blue above the glow
        vec3 duskHorizon = mix(vec3(.62, .34, .22), vec3(1.12, .52, .16), pow(mu, 2.2));
        vec3 physDusk = mix(mix(duskMid, duskZenith, smoothstep(.14, .72, zen)), duskHorizon, pow(1. - zen, 2.8));
        physDusk += vec3(1.15, .58, .18) * pow(mu, 10.) * .55 * (1. - zen * .6);
        // the baked dome supplies the horizon glow; higher up the clear twilight sky deepens to violet-blue
        vec3 dusk = mix(duskTex, physDusk, mix(.58, .9, smoothstep(.12, .55, zen)));
        vec3 light;
        if (uGold > .999) light = dusk;
        else if (uGold < .001) light = day;
        else light = mix(day, dusk, uGold);
        if (uDay < .999) {
          float nu = az - uNightRot + .45446;
          // night dome turned for the stars; the baked moon and its halo are replaced by sky from
          // 40 deg further along the same altitude band
          vec3 nray = vec3(cos((nu-.45446)*6.2831853)*cos(altitude), ray.y, sin((nu-.45446)*6.2831853)*cos(altitude));
          float bake = smoothstep(.93,.995,dot(nray,BAKED_MOON));
          vec3 dark = texture2D(nightSky, vec2(nu, uv.y)).rgb;
          if (bake > 0.) dark = mix(dark, texture2D(nightSky, vec2(nu + .11, uv.y)).rgb, bake);
          // stars and sky glow fade under cloud, haze and moonlight; deep #070b14 indigo sky base
          vec3 nightBase = mix(vec3(.010, .016, .034), vec3(.004, .008, .018), smoothstep(.0, .6, zen));
          dark = max(nightBase, dark * mix(1., .55, uCloud) * uStars);
          light = mix(dark, light, uDay);
        }
        // Golden hour and dusk clouds. The fair-weather cumulus layer of the day branch hands over to the
        // same layer lit by the low sun, and a high cirrus / altocumulus veil streaked along the wind catches
        // the colour first and keeps it longest: gold and orange toward the sun, rose and mauve away from it,
        // fading to slate after the sun has gone.
        if (ray.y > .004 && uDay > .001 && uGold > .001) {
          vec3 sunDirN = normalize(uSun);
          float toward = pow(max(0., dot(normalize(vec3(ray.x, ray.y * .3, ray.z)), normalize(vec3(sunDirN.x, 0., sunDirN.z) + vec3(1e-4, 0., 0.)))), 3.);
          float lowSun = smoothstep(-.09, .02, sunDirN.y);                 // still catching light from below the horizon
          vec3 sunTint = mix(vec3(1.0, .52, .34), uCloudSun * vec3(1.15, .86, .70), .55);
          vec3 lit = mix(vec3(.86, .42, .50), vec3(1.25, .66, .32), toward) * mix(sunTint, vec3(1.), .25);
          lit *= (.55 + 1.35 * toward) * lowSun;
          vec3 shade = light * vec3(.62, .58, .72) + vec3(.035, .03, .05);    // underside: the twilight sky, darker and violet
          // cumulus, lit from the side by the low sun
          vec2 cp = ray.xz / (ray.y + .11) * .82 + uCloudDrift;
          float edge = mix(.63, .36, uCloud);
          float dens = cFbm(cp) + (cFbm(cp * 3.3 + 5.) - .5) * .34;
          float cum = smoothstep(edge, edge + .2, dens) * smoothstep(.004, .06, ray.y);
          float thick = smoothstep(edge + .05, edge + .42, dens);
          vec3 cumCol = mix(lit * 1.05, shade, thick * .78);
          // high cirrus: long thin streaks
          vec2 hp = ray.xz / (ray.y + .045) * .26 + uCloudDrift * .55;
          float ci = cFbm(vec2(hp.x * .45 + hp.y * .80, (hp.y * 2.7 - hp.x * .35)) + 3.1) * .75 + cFbm(hp * 2.2 + 9.4) * .35;
          float cir = smoothstep(.50, .80, ci) * smoothstep(.02, .14, ray.y) * mix(.75, 1., uCloud) * (1. - uStorm);
          vec3 cirCol = mix(lit * 1.2, shade * 1.1 + lit * .25, .25);
          vec3 withClouds = mix(light, cirCol, cir * .72);
          withClouds = mix(withClouds, cumCol, cum * .95);
          light = mix(light, withClouds, uGold * mix(.55, 1., uDay));
        }
        // Indo-Gangetic dust: a thick, warm-grey haze band over the plain (same model as the fog).
        float low = exp(-max(0.,ray.y)*uHazeFall);
        vec3 sunH = normalize(vec3(uSun.x,0.,uSun.z)+vec3(1e-4,0.,0.));
        float s = max(0.,dot(normalize(vec3(ray.x,max(ray.y,0.)*.5,ray.z)),sunH));
        vec3 haze = uHaze*mix(vec3(.95,.985,1.04),vec3(1.10,1.05,.97),s*s)*(1.+.38*pow(s,8.));
        light = mix(light, haze, (ray.y < 0. ? 1. : low) * uHazeAmount);
        float a = max(0., dot(ray,normalize(uSun)));
        float forward = pow(a,7.);
        light += vec3(.13,.058,.024)*forward*low*uDay*uGold;
        // the real moon: disc with phase terminator + halo, before the overcast hides it
        float md = dot(ray, uMoon);
        // the sun disc + aureole, coloured by the air it shines through (uSunDisc = 0 when hidden)
        float sd = dot(ray, normalize(uSun));
        if (sd > .96 && uSunDisc.r + uSunDisc.g > 0.) {
          float disc = smoothstep(.999955, .99998, sd);              // ~0.55 deg across
          float aure = exp(-(1.-sd)*2500.) * .5 + exp(-(1.-sd)*160.) * .06;
          light += uSunDisc * (disc * 6. + aure) * (1.-uStorm) * (1. - cloudCover * .8);
        }
        if (uMoon.y > -.02 && md > .9) {
          vec3 toSun = normalize(uSun - dot(uSun,uMoon)*uMoon + vec3(0.,1e-4,0.));
          vec3 side = cross(uMoon, toSun);
          vec3 off = ray - uMoon * md;
          const float R = .011;                        // ~2.5x true size, reads at game FOV
          vec2 q = vec2(dot(off,toSun), dot(off,side)) / R;
          float r2 = dot(q,q), above = smoothstep(-.02,.02,uMoon.y);
          float sinI = sqrt(max(0.,1.-uMoonCos*uMoonCos));
          if (r2 < 1.) {
            vec3 nrm = vec3(q, sqrt(1.-r2));
            float lit = smoothstep(-.06,.06,dot(nrm, vec3(sinI,0.,uMoonCos)));
            float edge = smoothstep(1.,.86,r2);
            vec3 moonC = vec3(1.,.96,.88) * (1.-uCloud*.85);
            float vis = edge * above * (1.-uStorm);
            // night: the disc hides the stars behind it and shows a faint earthshine. By day the lit air is
            // in front of the moon, so the unlit limb is simply sky and only the sunlit part adds to it.
            light = mix(light, light*.25 + moonC * .064, vis * (1.-uDay));
            light += moonC * lit * mix(1.6, .19, uDay) * vis;
          }
          float halo = exp(-(1.-md)*900.) * .35 + exp(-(1.-md)*90.) * .08;
          light += vec3(.62,.70,.82) * halo * uMoonLit * (1.-uDay) * above * (1.-uStorm*.8) * (1.-uCloud*.6);
        }
        // Monsoon nimbostratus: a low deck (~1 km) of slate cloud with darker, thicker bellies, paler thin
        // patches and ragged scud racing underneath. Light from the clear air beyond the deck's edge
        // brightens the horizon band, rain hangs from it in grey shafts, and at night the city lights
        // its base a dull orange. Replaces the flat overcast gradient.
        float deckDens = 0.;
        if (uDeck > .001) {
          float h = max(ray.y, 0.);
          vec2 dp = ray.xz / (h + .07) * .42 + uCloudDrift * 1.4;
          float base = cFbm(dp * .55);
          float detail = cFbm(dp * 2.3 + vec2(3.7, 1.3));
          deckDens = clamp(base * .95 + (detail - .5) * .55 - .12 + uStorm * .18, 0., 1.);
          vec2 sp = ray.xz / (h + .035) * 1.25 + uCloudDrift * 3.6;
          float scud = smoothstep(.56, .78, cFbm(sp + 11.3)) * smoothstep(.015, .2, h);
          float thick = smoothstep(.25, .85, deckDens);
          // daylight through the deck: grey-white where thin, slate in the bellies; storms go darker and bluer
          vec3 dayLit = mix(vec3(.50, .54, .58), uCloudSun * vec3(.50, .50, .52), uGold * .42);
          vec3 dayBelly = mix(vec3(.155, .18, .21), vec3(.085, .10, .125), uStorm) * mix(vec3(1.), uCloudSun * 1.1, uGold * .28);
          vec3 deckCol = mix(dayLit, dayBelly, thick) * mix(1., .62, uStorm * thick);
          deckCol = mix(deckCol, dayBelly * .78, scud * .8);
          // the horizon band: light that gets in under the deck from far away
          float under = exp(-h * 7.5);
          deckCol = mix(deckCol, uHaze * 1.05, under * .55);
          // at sunset the low sun finds the gap under the deck: a warm band on the horizon toward it
          deckCol += uCloudSun * vec3(1., .62, .32) * pow(s, 5.) * exp(-h * 10.) * uGold * uDay * (1. - uStorm * .7) * .55;
          deckCol = mix(deckCol, uHaze, exp(-h * 28.) * .7);   // melts into the haze at the horizon
          // night: no daylight, only the city on the base (brighter low over the city, patchy with thickness)
          vec3 nightCol = vec3(.012, .015, .021) + uCityGlow * (.55 + .45 * thick) * (.45 + .55 * under) + uCityGlow * scud * .25;
          deckCol = mix(nightCol, deckCol, uDay);
          // rain shafts: grey curtains hanging from the deck, densest low in the sky
          if (uRain > .02) {
            float shaft = smoothstep(.42, .75, cNoise(vec2(az * 46. + uCloudDrift.x * 9., h * 3.))) * smoothstep(.35, .7, cNoise(vec2(az * 11. - 3.1, 0.)));
            deckCol = mix(deckCol, mix(uHaze, deckCol, .45) * .92, shaft * exp(-h * 5.) * uRain * .7);
          }
          float cover = mix(smoothstep(.2, .55, deckDens + scud * .3), 1., smoothstep(.6, 1., uDeck));
          light = mix(light, deckCol, cover * smoothstep(0., .35, uDeck));
        }
        // clear nights: the city's light dome, an orange glow low over the rooftops
        light += uCityGlow * exp(-max(ray.y, 0.) * 6.5) * (1. - uDay) * .9 * (1. - smoothstep(.3, .8, uDeck));
        if (uFlash > 0.) {
          // lightning lights the cloud deck from inside: brightest toward the strike, shaped by the
          // deck (thick cloud) or, without one, the cloud forms of the dusk dome (whiter texels = cloud)
          vec3 cl = texture2D(duskSky, uv).rgb;
          float cloudy = mix(clamp((min(cl.r,min(cl.g,cl.b)) / max(.02,max(cl.r,max(cl.g,cl.b))) - .55) * 3., 0., 1.), deckDens, step(.001, uDeck));
          float toward = pow(max(0.,dot(ray, uFlashDir)), 3.);
          light += uFlash * vec3(.48,.59,.75) * ((.35+.25*low) + toward * (1.2 + 1.6*cloudy) * (.5+.5*uStorm));
        }
        gl_FragColor = vec4(light, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(4500, 48, 24), material);
  sky.frustumCulled = false;
  // Depth-test after the opaque world to shade only uncovered sky pixels.
  sky.renderOrder = 1000;
  return { sky, uniforms };
}

// rx-light: the day reflection/irradiance atlas comes from the same sky dome plus a
// sunlit dusty ground, so the image-based fill matches what the player sees. The sun
// disc itself is left to the shadow-casting DirectionalLight.
export function bakeDayEnvironment(renderer, sky, uniforms, ground) {
  const saved = { day: uniforms.uDay.value, gold: uniforms.uGold.value, storm: uniforms.uStorm.value, flash: uniforms.uFlash.value, deck: uniforms.uDeck.value };
  uniforms.uDay.value = 1; uniforms.uGold.value = 0; uniforms.uStorm.value = 0; uniforms.uFlash.value = 0; uniforms.uDeck.value = 0;
  const scene = new THREE.Scene();
  const dome = new THREE.Mesh(sky.geometry, sky.material); dome.frustumCulled = false; scene.add(dome);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(4000, 48).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: ground }));
  floor.position.y = -2; scene.add(floor);
  const cube = new THREE.WebGLCubeRenderTarget(128, { type: THREE.HalfFloatType });
  const camera = new THREE.CubeCamera(.5, 5000, cube);
  const tone = renderer.toneMapping; renderer.toneMapping = THREE.NoToneMapping;
  camera.update(renderer, scene);
  renderer.toneMapping = tone;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromCubemap(cube.texture);
  pmrem.dispose(); cube.dispose(); floor.geometry.dispose(); floor.material.dispose();
  uniforms.uDay.value = saved.day; uniforms.uGold.value = saved.gold;
  uniforms.uStorm.value = saved.storm; uniforms.uFlash.value = saved.flash; uniforms.uDeck.value = saved.deck;
  target.texture.colorSpace = THREE.LinearSRGBColorSpace;
  return target.texture;
}

export async function loadSkyLighting() {
  const entries = await Promise.all(['dusk', 'night'].map(async stage => {
    const response = await fetch(url(stage, '.env.gz'));
    if (!response.ok) throw new Error('Missing sky lighting for ' + stage);
    const stream = response.body.pipeThrough(new DecompressionStream('gzip'));
    const data = new Uint16Array(await new Response(stream).arrayBuffer());
    const texture = new THREE.DataTexture(data, 384, 512, THREE.RGBAFormat, THREE.HalfFloatType);
    texture.mapping = THREE.CubeUVReflectionMapping;
    texture.minFilter = texture.magFilter = THREE.LinearFilter;
    texture.colorSpace = THREE.LinearSRGBColorSpace;
    texture.needsUpdate = true;
    return [stage, texture];
  }));
  return Object.fromEntries(entries);
}

// Cross-fade the baked radiance atlases in linear light during time-of-day changes.
export function skyReflection(renderer, lighting) {
  const target = new THREE.WebGLRenderTarget(384, 512, { type: THREE.HalfFloatType,
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false });
  target.texture.mapping = THREE.CubeUVReflectionMapping;
  target.texture.colorSpace = THREE.LinearSRGBColorSpace;
  const material = new THREE.ShaderMaterial({
    uniforms: { day: { value: lighting.day }, dusk: { value: lighting.dusk },
      night: { value: lighting.night }, weights: { value: new THREE.Vector3() } },
    depthTest: false, depthWrite: false,
    vertexShader: 'varying vec2 sampleUv; void main(){ sampleUv=uv; gl_Position=vec4(position.xy,0.,1.); }',
    fragmentShader: `varying vec2 sampleUv; uniform sampler2D day,dusk,night; uniform vec3 weights;
      void main(){ gl_FragColor=vec4(texture2D(day,sampleUv).rgb*weights.x +
        texture2D(dusk,sampleUv).rgb*weights.y + texture2D(night,sampleUv).rgb*weights.z,1.); }`,
  });
  const scene = new THREE.Scene(), camera = new THREE.Camera();
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2,2),material));
  return (night, gold) => {
    if (night >= .999) return lighting.night;
    if (gold >= .999) return lighting.dusk;
    if (night <= .001 && gold <= .001) return lighting.day;
    const dusk = Math.min(1 - night, gold);
    material.uniforms.weights.value.set(1 - dusk - night, dusk, night);
    const previous = renderer.getRenderTarget();
    renderer.setRenderTarget(target); renderer.render(scene,camera); renderer.setRenderTarget(previous);
    return target.texture;
  };
}
