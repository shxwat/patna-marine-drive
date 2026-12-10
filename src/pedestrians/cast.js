import * as THREE from 'three';

const paletteMaterials = new WeakMap();

export async function loadPedestrianCast(root, loader, loadMotion, { adults = false } = {}) {
  const folder = new URL(adults ? 'assets/pedestrians/adults/' : 'assets/pedestrians/', root);
  const response = await fetch(new URL('roster.json', folder));
  if (!response.ok) throw new Error('Pedestrian roster could not be loaded');
  const entries = await response.json();
  const [motion, models] = await Promise.all([
    loadMotion(new URL('motion.bin.gz', folder)),
    Promise.allSettled(entries.map(({ id }) => loader.loadAsync(new URL(id + '.glb', folder).href))),
  ]);
  const sharedTextures = new Map();
  return models.flatMap((result, i) => {
    const { id, role, gender, palettes, card } = entries[i];
    if (result.status !== 'fulfilled' || !motion[id]?.clips?.idle || !motion[id]?.gaits?.walk) {
      console.warn('[pedestrians] skipped incomplete asset', id);
      return [];
    }
    const model = result.value.scene;
    model.traverse((mesh) => {
      if (!mesh.isSkinnedMesh) return;
      mesh.frustumCulled = false;
      if (adults) {
        mesh.userData.crowdDetail ??= mesh.parent?.userData.crowdDetail;
        if (mesh.userData.crowdDetail === 2) mesh.visible = false;
      }
      const material = mesh.material;
      material.envMapIntensity = .72;
      for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap']) {
        const texture = material[key];
        if (!texture?.name.startsWith('npc-')) continue;
        const signature = texture.name + ':' + texture.colorSpace;
        let shared = sharedTextures.get(signature);
        if (!shared) { shared = texture; sharedTextures.set(signature, texture); }
        shared.anisotropy = 4;
        material[key] = shared;
      }
      if (material.alphaTest > 0) material.alphaToCoverage = true;
      if (material.name === 'NPC_Skin') configureSkin(material);
    });
    return [{ name: id, root: model, role, gender, palettes, card, pedestrian: true, adults, ...motion[id] }];
  });
}

function configureSkin(material) {
  // A small wrapped direct term approximates dermal scattering at ears and noses.
  // It uses the existing sun and shadow contribution, with the original PBR term intact.
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
      #if NUM_DIR_LIGHTS > 0
        float skinWrap = max(0.0, dot(geometryNormal, directionalLights[0].direction) * 0.74 + 0.26);
        reflectedLight.indirectDiffuse += diffuseColor.rgb * reflectedLight.directDiffuse
          * vec3(0.075, 0.032, 0.019) * (1.0 - skinWrap);
      #endif`);
  };
  material.customProgramCacheKey = () => 'npc-skin-wrap';
}

export function applyWardrobe(avatar, palette) {
  if (!avatar.wardrobe || avatar.palette === palette) return;
  avatar.palette = palette;
  let materials = paletteMaterials.get(avatar.wardrobeBase);
  if (!materials) paletteMaterials.set(avatar.wardrobeBase, materials = new Map());
  if (!materials.has(palette)) {
    const material = avatar.wardrobeBase.clone();
    if (palette) material.color.multiply(new THREE.Color(palette));
    materials.set(palette, material);
  }
  avatar.wardrobe.material = materials.get(palette);
}

export function selectAppearance(person, cast, legacyCount, roll) {
  if (!cast.length || person.zone === 'kid' || person.s < .81 || person.exDriver) return;
  const role = person.role || (person.zone === 'keeper' ? 'vendor' : person.zone === 'jog' ? 'student'
    : roll < .13 ? 'elder' : roll < .30 ? 'student' : roll < .46 ? 'office' : 'everyday');
  // Keep traditional outfits and the scan-backed local wardrobe in circulation.
  if (!person.role && person.zone !== 'keeper' && (person.tpl === 2 || person.tpl === 1 || person.tpl === 6) && person.ph < .42) return;
  const gender = [2, 4].includes(person.tpl) ? 0 : 1;
  const candidates = cast.filter((model) => model.role === role && (person.role || model.gender === gender));
  const eligible = candidates.length ? candidates : cast.filter((model) => model.role === 'everyday' && model.gender === gender);
  if (!eligible.length) return;
  const model = eligible[Math.floor(person.ph * eligible.length) % eligible.length];
  const index = Math.min(model.palettes.length - 1, Math.floor(roll * 11) % model.palettes.length);
  person.visualTpl = legacyCount + cast.indexOf(model);
  person.role = model.role;
  person.palette = model.palettes[index];
  person.appearance = model.name + '-' + (index + 1);
  person.itpl = model.card;
  if (model.role === 'elder') person.v = Math.min(person.v, 1.12);
}

export function poseFace(avatar, motion, speed, act) {
  const { face, gt, seed } = avatar;
  if (!avatar.tpl.pedestrian || motion.facePhase === undefined) return;
  const time = gt + motion.facePhase * 11;
  const period = 3.9 + motion.facePhase * 2.1;
  const pulse = time % period;
  const blink = pulse < .19 ? Math.sin(pulse / .19 * Math.PI) ** 1.5 : 0;
  if (face) {
    const { Blink, Speak } = face.morphTargetDictionary;
    face.morphTargetInfluences[Blink] = blink;
    if (Speak !== undefined) {
      const speaks = /^(talk|phone|sitT|sitL|serve)/.test(act) && speed < .25;
      const syllable = .48 + Math.sin(time * 7.2) * .24 + Math.sin(time * 19.9 + seed) * .21;
      face.morphTargetInfluences[Speak] = speaks ? Math.max(0, syllable) * .28 : 0;
    }
  }
  if (speed < .25 && !motion.fighting) {
    avatar.bones.Spine2?.rotateX(Math.sin(time * (1.47 + motion.facePhase * .62)) * .012);
  }
}
