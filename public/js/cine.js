// [cine] Shared film overlay for the cutscenes (police pull-over, crashes, the stray dog): letterbox bars, fade to and
// from black, film subtitles (English + Urdu, speaker tag), and a handheld camera helper. Uses the #cine element and
// the styles in css/police.css (the police cutscene shares the same element).
let el = null, subT = 0;
function ensure() {
  el ||= document.getElementById('cine');
  if (!el) {
    el = document.createElement('div');
    el.id = 'cine';
    el.innerHTML = '<div class="bar top"></div><div class="bar bot"></div><div class="fade"></div><div class="sub"></div>';
    document.body.appendChild(el);
  }
  return el;
}
export const film = {
  active: false,
  on() {
    ensure();
    this.active = true;
    document.body.classList.add('cine-on');
  },
  off() {
    ensure();
    this.active = false;
    document.body.classList.remove('cine-on');
    el.querySelector('.sub').classList.remove('show');
    this.fade(0);
  },
  // k: 0 = clear, 1 = black; secs: transition time
  fade(k, secs = 0) {
    const f = ensure().querySelector('.fade');
    f.style.transition = secs ? `opacity ${secs}s ease` : 'none';
    f.style.opacity = k;
  },
  // secs <= 0 keeps the line up until the next sub() or off()
  sub(en, ur = '', who = '', secs = 3.2) {
    const s = ensure().querySelector('.sub');
    const html = `${who ? `<i>${who}</i>` : ''}<span>${en}</span>${ur ? `<span class="ur">${ur}</span>` : ''}`;
    if (s.innerHTML !== html) s.innerHTML = html;
    s.classList.add('show');
    clearTimeout(subT);
    subT = 0;
    if (secs > 0) subT = setTimeout(() => s.classList.remove('show'), secs * 1000);
  },
};

// handheld camera: place, aim, add a little operator wobble (k = how shaky), return the fov
let avoid = null; // (x, y, z) => [x, y, z]: keeps the camera out of cars / hedges (set by main.js)
export const setAvoid = (f) => (avoid = f);
export function shot(camera, t, [x, y, z], [lx, ly, lz], fov, k = 1) {
  if (avoid) [x, y, z] = avoid(x, y, z);
  const hx = (Math.sin(t * 1.3) * 0.035 + Math.sin(t * 3.1) * 0.012) * k, hy = Math.sin(t * 1.7 + 1) * 0.025 * k;
  camera.position.set(x + hx, y + hy, z);
  camera.lookAt(lx, ly, lz);
  return fov;
}
export const ease = (u) => ((u = Math.max(0, Math.min(1, u))), u * u * (3 - 2 * u));
