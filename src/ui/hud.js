import * as C from '../core/config.js';

const $ = (id) => document.getElementById(id);

export class HUD {
  constructor() {
    this.map = $('minimap'); this.mg = this.map.getContext('2d');
    // drawn in CSS pixels on a backing store at the display's density, so it is sharp on retina screens
    this.mapSize = this.map.width;
    const density = Math.min(2, window.devicePixelRatio || 1);
    this.map.width = this.map.height = Math.round(this.mapSize * density); this.mg.scale(density, density);
    this.zoneEl = $('zone'); this.zoneSub = $('zoneSub'); this.speedEl = $('spd'); this.unitEl = $('spdBar'); this.speedoEl = $('speedo');
    this.clockEl = $('clock'); this.promptEl = $('prompt'); this.toastEl = $('toast'); this.modeEl = $('vehName');
    this.wantedEl = $('wanted'); this.wantedState = $('wantedState'); this.wantedStars = [...$('wantedStars').children];
    this.lastZone = ''; this.zoneT = 0; this.toastT = 0;
    // env-core: the clock shows the environment's IST time (the same instant that places the sun)
    this.clockTime = $('clockTime'); this.envBtn = $('envBtn'); this.lastClock = ''; this.lastBadge = '';
    this.onEnvButton = null;
    this.envBtn?.addEventListener('click', (e) => { e.stopPropagation(); this.onEnvButton?.(); });
  }
  envBadge(b) {
    const key = b.cls + b.text + b.detail;
    if (key === this.lastBadge || !this.envBtn) return;
    this.lastBadge = key; this.envBtn.textContent = b.text; this.envBtn.dataset.state = b.cls; this.envBtn.title = b.detail + ' · G: environment';
  }
  zone(name, dt) {
    if (name !== this.lastZone) {
      this.lastZone = name; this.zoneT = 4.5;
      this.zoneEl.textContent = name; this.zoneSub.textContent = this.place || 'J.P. Ganga Path · Patna';
    }
    this.zoneT -= dt;
    this.fade(this.zoneEl.parentElement, this.zoneT > 0 ? Math.min(1, this.zoneT) : 0);
  }
  toast(msg, t = 2.2) { this.text(this.toastEl, msg); this.toastT = t; }
  tick(dt) { this.toastT -= dt; this.fade(this.toastEl, this.toastT > 0 ? Math.min(1, this.toastT * 2) : 0); }
  // The DOM is only touched when a shown value changes: these run every simulation tick.
  fade(el, opacity) {
    const value = Math.round(opacity * 50) / 50;
    if (el._opacity !== value) { el._opacity = value; el.style.opacity = value; }
  }
  text(el, value) { if (el._text !== value) { el._text = value; el.textContent = value; } }
  // The speedometer belongs to the car: on foot it is hidden.
  speedo(on) { if (this.speedoEl._on !== on) { this.speedoEl._on = on; this.speedoEl.style.display = on ? '' : 'none'; } }
  speed(kmh, maxKmh, label) {
    this.text(this.speedEl, Math.round(kmh));
    const bar = Math.round(Math.min(100, kmh / maxKmh * 100));
    if (this.unitEl._bar !== bar) { this.unitEl._bar = bar; this.unitEl.style.width = bar + '%'; }
    this.text(this.modeEl, label);
  }
  clock(label) {
    if (label === this.lastClock) return;
    this.lastClock = label; (this.clockTime || this.clockEl).textContent = label;
  }
  prompt(text) {
    // touch players have an In · Out button, not an F key
    if (text && document.body.classList.contains('touch')) text = text.replace(/^F\s+(.)/, (_, c) => c.toUpperCase());
    this.text(this.promptEl, text || ''); this.fade(this.promptEl, text ? 1 : 0);
  }

  wanted(level, status) {
    if (this.lastWanted===level && this.lastPoliceStatus===status) return;
    this.lastWanted=level; this.lastPoliceStatus=status;
    this.wantedEl.classList.toggle('hidden',!level && !status);
    this.wantedEl.dataset.state = status;
    this.wantedStars.forEach((star,i)=>star.classList.toggle('lit',i<level));
    this.wantedState.textContent=status;
    this.wantedEl.setAttribute('aria-label',level ? `${level} wanted ${level===1?'star':'stars'}. ${status}` : status);
  }

  minimap(px, pz, heading, traffic, parked, walker, police = []) {
    const g = this.mg, S = this.mapSize, sc = 0.6; // px per metre
    g.save();
    g.clearRect(0, 0, S, S);
    g.beginPath(); g.arc(S / 2, S / 2, S / 2 - 2, 0, Math.PI * 2); g.clip();
    g.fillStyle = '#1d2a1f'; g.fillRect(0, 0, S, S);
    g.translate(S / 2, S / 2);
    g.rotate(heading);             // heading-up
    g.scale(-sc, -sc);             // world +x to the left so the map matches the view
    g.translate(-px, -pz);
    // river
    g.fillStyle = '#16384a'; g.fillRect(26, pz - 400, 600, 800);
    g.fillStyle = '#5f5a4c'; g.fillRect(12.5, pz - 400, 9.5, 800);
    // city blocks
    g.fillStyle = '#2b2b30'; g.fillRect(-400, pz - 400, 375, 800);
    // carriageways
    g.fillStyle = '#5b5e66';
    g.fillRect(-12.5, -C.ROAD_END, 25, C.ROAD_END * 2);
    for (const cz of [-C.ZEND, C.ZEND]) {
      g.beginPath(); g.arc(0, cz, C.RING_OUT, 0, Math.PI * 2); g.fill();
      g.fillRect(-11, cz + Math.sign(cz) * C.RING_OUT - (cz > 0 ? 4 : C.stubLength(cz) - 4), 22, C.stubLength(cz));
    }
    // JP Setu + Atal Path off the Digha roundabout, Gandhi Setu over Gai Ghat
    g.fillRect(C.RING_OUT - 2, -C.ZEND - C.JP_HW, C.JP_END + 400, C.JP_HW * 2);
    g.fillRect(C.ATAL_END - 400, -C.ZEND - C.ATAL_HW, -C.ATAL_END + 400 - C.RING_OUT + 2, C.ATAL_HW * 2);
    g.strokeStyle = '#777773'; g.lineWidth = C.PMCH_RAMP.halfWidth * 2;
    g.beginPath(); g.moveTo(C.PMCH_RAMP.from,C.PMCH_RAMP.z);
    for (let x = -18; x >= C.PMCH_RAMP.end; x -= 6) g.lineTo(x,C.pmchZ(x));
    g.stroke();
    g.fillStyle = '#7a7466'; g.fillRect(C.SETU_FOOT - 400, C.SETU_Z - 10, 3000, 20);
    g.fillStyle = '#2f5a2c';
    g.fillRect(-1.5, -C.MEDIAN_END, 3, C.MEDIAN_END * 2);
    for (const cz of [-C.ZEND, C.ZEND]) { g.beginPath(); g.arc(0, cz, C.RING_IN, 0, Math.PI * 2); g.fill(); }
    // ghats
    g.fillStyle = '#c9ab80'; for (const gh of C.GHATS) g.fillRect(22, gh.z - gh.len / 2, 12, gh.len);
    // traffic
    for (const v of traffic.vehicles) {
      if (!v.active || Math.abs(v.z - pz) > 320) continue;
      g.fillStyle = v.type === 'bike' ? '#c9d3e0' : v.type === 'bus' || v.type === 'truck' ? '#f0b040' : '#e8e8e8';
      g.fillRect(v.x - 1, v.z - 2, 2, 4);
    }
    g.fillStyle = '#58c4ff';
    for (const p of parked) g.fillRect(p.x - 1.2, p.z - 2.2, 2.4, 4.4);
    for (const unit of police) {
      g.fillStyle = '#2e8cff'; g.fillRect(unit.x-2,unit.z-2.75,2,5.5);
      g.fillStyle = '#ef4f4d'; g.fillRect(unit.x,unit.z-2.75,2,5.5);
    }
    g.restore();
    // player arrow (always up)
    g.save(); g.translate(S / 2, S / 2);
    g.fillStyle = '#ffffff'; g.strokeStyle = '#000'; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(0, -9); g.lineTo(6, 7); g.lineTo(0, 3); g.lineTo(-6, 7); g.closePath(); g.fill(); g.stroke();
    g.restore();
    // north-ish marker: river direction
    g.save(); g.translate(S / 2, S / 2); g.rotate(heading - Math.PI / 2);
    g.fillStyle = '#7fd0ff'; g.font = 'bold 11px system-ui'; g.textAlign = 'center'; g.fillText('GANGA', 0, -S / 2 + 16);
    g.restore();
    void walker;
  }
}
