import { LOCATIONS, COMPACT } from '../locations/index.js';

// The city picker resolves a spawn before the shared world starts. Legacy maps use their own entry point.
export function createLocationPicker({ current, query, remember, onSpawn }) {
  const start = document.getElementById('start');
  const list = document.getElementById('places');
  // the loading screen names the place being built
  const where = document.getElementById('loadPlace');
  // the separate-locations menu (?legacyLocations, the compact map) lists places instead of one Play button
  start?.querySelectorAll('.play, .press').forEach(node => node.remove());
  list?.removeAttribute('hidden'); document.getElementById('locationLabel')?.removeAttribute('hidden');
  if (where) where.textContent = current === COMPACT ? 'Compact drive · Marine Drive' : `${current.name} · ${current.subtitle}`;
  if (!start || !list) return { cards: [] };

  const go = (entry) => {
    if (entry === current || entry.id === current.id) return false;
    if (!entry.ready) return true;
    remember(entry.id);
    const next = new URL(location.href);
    // the URL carries the choice too, so it holds without site storage (private mode)
    next.searchParams.delete('map');
    next.searchParams.set('loc', entry.id);
    next.searchParams.set('autostart', '1');
    location.href = next.href;
    return true;
  };

  const cards = [];
  const make = (entry) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'place';
    b.dataset.loc = entry.id;
    const here = entry.id === current.id, soon = !entry.ready;
    if (here) b.classList.add('here');
    if (soon) { b.classList.add('soon'); b.setAttribute('aria-disabled', 'true'); }
    if (here) b.setAttribute('aria-current', 'location');
    b.innerHTML = '<span class="nm"></span><span class="sb"></span>';
    b.querySelector('.nm').textContent = entry.name;
    b.querySelector('.sb').textContent = entry.subtitle;
    b.setAttribute('aria-label', `${entry.name}, ${entry.subtitle}${here ? ' (loaded, press to start)' : soon ? ' (coming soon)' : ''}`);
    b.addEventListener('click', (event) => {
      // the loaded place lets the click reach #start, which starts the drive
      if (onSpawn && entry.ready) { event.stopPropagation(); remember(entry.id); onSpawn(entry.id); }
      else if (!here) { event.stopPropagation(); go(entry); }
    });
    cards.push(b);
    return b;
  };
  LOCATIONS.forEach(entry => list.append(make(entry)));


  // keyboard: arrows move focus between the cards; Enter / Space on another place switches to it
  addEventListener('keydown', (e) => {
    if (start.classList.contains('hidden')) return;
    const at = cards.indexOf(document.activeElement);
    if (/^Arrow(Left|Right|Up|Down)$/.test(e.code)) {
      const step = e.code === 'ArrowLeft' || e.code === 'ArrowUp' ? -1 : 1;
      const from = at < 0 ? cards.findIndex(c => c.classList.contains('here')) : at;
      cards[(from + step + cards.length) % cards.length].focus();
      e.preventDefault(); e.stopPropagation();
      return;
    }
    if ((e.code === 'Enter' || e.code === 'Space') && at >= 0 && !cards[at].classList.contains('here')) {
      e.preventDefault(); e.stopImmediatePropagation();
      const entry = LOCATIONS[at];
      if (onSpawn && entry.ready) { remember(entry.id); onSpawn(entry.id); } else go(entry);
    }
  }, true);
  return { cards };
}

// The connected city has one starting point, so its title screen is a single Play button (Enter or Space start
// it too). The world keeps loading behind it; pressing Play shows whatever loading is left.
export function createTitleScreen({ onPlay }) {
  const start = document.getElementById('start'), menu = start?.querySelector('.menu');
  if (!menu) { onPlay(); return; }
  menu.querySelector('h2')?.remove();
  document.getElementById('places')?.remove();
  let play = menu.querySelector('.play'), hint = menu.querySelector('.press');
  if (!play) { play = document.createElement('button'); play.type = 'button'; play.className = 'play'; play.textContent = 'Play'; menu.prepend(play); }
  if (!hint) { hint = document.createElement('div'); hint.className = 'press'; play.after(hint); }
  hint.textContent = matchMedia('(pointer: coarse)').matches ? 'Tap to start' : 'Press Enter to start';
  let started = false;
  const key = (e) => { if (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space') go(e); };
  function go(e) {
    e?.preventDefault(); e?.stopImmediatePropagation();
    if (started) return;
    started = true; play.disabled = true;
    removeEventListener('keydown', key, true);
    onPlay();
  }
  play.addEventListener('click', go);
  addEventListener('keydown', key, true);
  play.focus({ preventScroll: true });
}
