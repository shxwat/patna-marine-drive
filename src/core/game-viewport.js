// The canvas and controls use the body’s landscape axes even when a phone
// keeps its browser viewport in portrait. Match the rotation in index.html.
const rotated = matchMedia('(pointer: coarse) and (max-width: 600px) and (orientation: portrait)');

export function viewportSize() {
  return { width: document.body.clientWidth, height: document.body.clientHeight };
}

export function viewportPoint({ clientX, clientY }) {
  return rotated.matches
    ? { x: clientY, y: document.body.clientHeight - clientX }
    : { x: clientX, y: clientY };
}
