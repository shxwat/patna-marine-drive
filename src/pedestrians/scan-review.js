export const NEAR_SCAN = 'PhotogrammetryLOD1';
export const FAR_SCAN = 'PhotogrammetryLOD2';

/** Opt-in scan cast for evaluating the source assets with the regular pedestrian renderer. */
export async function loadScanReview(root, loader, loadMotion) {
  const folder = new URL('assets/pedestrians/scans/', root);
  const response = await fetch(new URL('roster.json', folder));
  if (!response.ok) throw new Error('Photogrammetry roster could not be loaded');
  const roster = await response.json();
  const motion = await loadMotion(new URL('motion.bin.gz', folder));
  return Promise.all(roster.map(async ({ id, pose, neck, role, card }) => {
    const { scene } = await loader.loadAsync(new URL(id + '.glb', folder).href);
    const detail = scene.getObjectByName(NEAR_SCAN);
    const compact = scene.getObjectByName(FAR_SCAN);
    if (!detail?.isSkinnedMesh || !compact?.isSkinnedMesh || !motion[id]?.gaits?.walk) {
      throw new Error('Missing scan mesh, lower-detail rig or gait for ' + id);
    }
    for (const mesh of [detail, compact]) {
      mesh.frustumCulled = false;
      mesh.receiveShadow = true;
      mesh.material.envMapIntensity = .74;
      mesh.material.map.anisotropy = 8;
    }
    compact.visible = false;
    finishCaptureMaterial(detail.material, neck);
    return { name: id, pose, root: scene, role, card, scan: true, pedestrian: true, ...motion[id] };
  }));
}

function finishCaptureMaterial(material, neck) {
  // Capture colour carries the actual freckles, hairline, creases and fabric.
  // Isolate likely exposed skin for a subtle roughness and warm diffuse response.
  // The unsegmented scan uses authored geometry normals and a nonmetal material.
  material.roughness = .82;
  material.onBeforeCompile = (shader) => {
    shader.uniforms.scanNeck = { value: neck };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 scanRest;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nscanRest = position;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 scanRest;\nuniform float scanNeck;')
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        vec3 captureColor = diffuseColor.rgb;
        float skinChroma = smoothstep(.027, .10, captureColor.r - captureColor.b)
                         * smoothstep(.11, .30, captureColor.r);
        float faceRegion = smoothstep(scanNeck - .08, scanNeck + .055, scanRest.y);
        float handRegion = smoothstep(.105, .175, abs(scanRest.x))
                         * smoothstep(.53, .68, scanRest.y) * (1.0 - smoothstep(.94, 1.12, scanRest.y));
        float skin = max(faceRegion, handRegion) * skinChroma;
        roughnessFactor = mix(roughnessFactor, .62, skin);`)
      .replace('#include <lights_fragment_end>', `#include <lights_fragment_end>
        #if NUM_DIR_LIGHTS > 0
          float wrap = 1.0 - clamp(dot(geometryNormal, directionalLights[0].direction), 0.0, 1.0);
          reflectedLight.indirectDiffuse += reflectedLight.directDiffuse * skin * wrap * vec3(.055, .020, .009);
        #endif`);
  };
  material.customProgramCacheKey = () => 'capture-skin-response';
}
