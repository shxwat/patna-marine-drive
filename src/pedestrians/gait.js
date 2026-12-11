// Keep the distance-driven pose selection identical in the skinned and instanced tiers.
export function gaitName(template, speed, preferred = 'walk') {
  if (speed > 3.85 && template.gaits.sprint) return 'sprint';
  if (speed > 2.55 && template.clips.run) return 'run';
  return template.gaits[preferred] ? preferred : 'walk';
}
