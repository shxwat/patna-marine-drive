// On-screen controls for phones and tablets, plus the first touch on hybrid devices. They feed the same input
// the keyboard and gamepad do: main.js reads touch.state every tick and receives one-shot presses
// through `press(code)` with the key code the action already has (KeyF, KeyC, ...).
//
// Left thumb: a stick that appears where the thumb lands (steer in a vehicle, walk on foot).
// Right thumb: gas and brake (or jump and punch on foot) and the handbrake.
// Dragging anywhere else looks around, which main.js already handles for any pointer.
import { viewportPoint } from '../core/game-viewport.js';

const STICK = 62;   // px the thumb travels for full deflection

export function createTouch({ enabled, press, onFirstTouch }) {
  const state = { active: false, x: 0, y: 0, gas: 0, brake: 0, hand: false, crouch: false };
  let root = null, mode = 'car', stick = null, knob = null, base = null, visible = false, labels = {};
  const held = new Map();
  function reset() {
    stick = null;
    state.x = state.y = state.gas = state.brake = 0;
    state.hand = false;
    base?.classList.add('hidden');
    for (const button of held.keys()) button.classList.remove('down');
    held.clear();
  }

  function build() {
    root = document.createElement('div');
    root.id = 'touch';
    root.classList.toggle('hidden', !visible);
    root.innerHTML = `
      <div class="zone"><span>Steer</span></div>
      <div class="base hidden"><i></i></div>
      <div class="pedals">
        <button data-hold="hand" class="small">Brake<br>hand</button>
        <button data-hold="brake" class="mid">Brake</button>
        <button data-hold="gas" class="big">Gas</button>
      </div>
      <div class="taps">
        <button data-tap="KeyF">Get out</button>
        <button data-tap="KeyC">Cam</button>
        <button data-tap="KeyH">Horn</button>
        <button data-tap="Pause">Pause</button>
      </div>`;
    document.body.append(root);
    document.body.classList.add('touch');
    base = root.querySelector('.base'); knob = base.firstElementChild;
    labels = { gas: root.querySelector('[data-hold="gas"]'), brake: root.querySelector('[data-hold="brake"]'), hand: root.querySelector('[data-hold="hand"]') };
    relabel();

    const zone = root.querySelector('.zone');
    zone.addEventListener('pointerdown', (event) => {
      if (stick) return;
      zone.setPointerCapture(event.pointerId);
      const p = viewportPoint(event);
      stick = { id: event.pointerId, x: p.x, y: p.y };
      base.classList.remove('hidden'); base.style.left = p.x + 'px'; base.style.top = p.y + 'px';
      knob.style.transform = '';
    });
    zone.addEventListener('pointermove', (event) => {
      if (!stick || event.pointerId !== stick.id) return;
      const p = viewportPoint(event);
      let dx = (p.x - stick.x) / STICK, dy = (p.y - stick.y) / STICK;
      const length = Math.hypot(dx, dy);
      if (length > 1) { dx /= length; dy /= length; }
      state.x = dx; state.y = dy;
      knob.style.transform = `translate(${dx * STICK}px, ${dy * STICK}px)`;
    });
    const release = (event) => {
      if (!stick || event.pointerId !== stick.id) return;
      stick = null; state.x = state.y = 0; base.classList.add('hidden');
    };
    zone.addEventListener('pointerup', release); zone.addEventListener('pointercancel', release);
    zone.addEventListener('lostpointercapture', release);

    for (const button of root.querySelectorAll('[data-hold]')) {
      const key = button.dataset.hold;
      const set = (down) => (event) => {
        event.preventDefault();
        if (down) {
          if (held.has(button)) return;
          button.setPointerCapture(event.pointerId);
          held.set(button, event.pointerId);
        } else {
          if (held.get(button) !== event.pointerId) return;
          held.delete(button);
        }
        button.classList.toggle('down', down);
        // on foot the pedals are one-shot actions
        if (mode === 'foot') { if (down) { if (key === 'hand') state.crouch = !state.crouch; else press(key === 'gas' ? 'Space' : 'KeyE'); } return; }
        state[key] = key === 'hand' ? down : down ? 1 : 0;
      };
      button.addEventListener('pointerdown', set(true));
      button.addEventListener('pointerup', set(false)); button.addEventListener('pointercancel', set(false));
      button.addEventListener('lostpointercapture', set(false));
    }
    for (const button of root.querySelectorAll('[data-tap]')) button.addEventListener('pointerdown', (event) => { event.preventDefault(); press(button.dataset.tap); });
    root.addEventListener('contextmenu', (event) => event.preventDefault());
  }
  function relabel() {
    if (!root) return;
    root.querySelector('.zone span').textContent = mode === 'foot' ? 'Move' : 'Steer';
    root.querySelector('[data-tap="KeyF"]').textContent = mode === 'foot' ? 'Get in' : 'Get out';
    labels.gas.textContent = mode === 'foot' ? 'Jump' : 'Gas';
    labels.brake.textContent = mode === 'foot' ? 'Punch' : 'Brake';
    labels.hand.innerHTML = mode === 'foot' ? 'Crouch' : 'Hand<br>brake';
  }

  function activate() {
    if (state.active) return;
    state.active = true; build(); onFirstTouch?.();
  }
  if (enabled) activate();
  else addEventListener('touchstart', activate, { passive: true, once: true });

  return {
    state,
    reset,
    setMode(next) { if (next !== mode) { reset(); mode = next; state.crouch = false; relabel(); } },
    show(value) { visible = value; root?.classList.toggle('hidden', !visible); if (!visible) reset(); },
  };
}
