// When nobody is using it, the drone performs by itself and small hand
// pictures show the movement that causes each thing.

const figure = document.getElementById('signs');
const [left, right] = ['left', 'right'].map(id => document.getElementById('sign-' + id));
const smooth = k => { k = Math.min(1, Math.max(0, k)); return k * k * (3 - 2 * k); };
const mix = (a, b, k) => a + (b - a) * k;
const LENGTH = 25;

// Hand place: x sideways and y down from the chest, s size, o visible.
function pose(el, x, y, s, o) {
  el.setAttribute('transform', `translate(${100 + x} ${100 + y}) scale(${(el === left ? -1 : 1) * s} ${s})`);
  el.style.opacity = o;
}

// t: seconds into the show. Returns what the drone should do.
export function showFrame(t) {
  t %= LENGTH;
  figure.classList.add('on');
  const on = (a, b) => smooth((t - a) / 0.5) * (1 - smooth((t - b + 0.5) / 0.5));
  const both = on(0.3, 6) + on(12.3, 15), single = on(6, 12.3) + on(15, 24);
  // Two hands: apart (open), wait, and later together (close).
  let gap = mix(14, 74, smooth((t - 1) / 2.6));
  if (t > 12.3) gap = mix(74, 14, smooth((t - 12.8) / 1.5));
  // After pointing, the right hand returns to its side before both close in.
  const home = t > 12.3 ? smooth((t - 12.3) / 0.5) : 1;
  let x = mix(34, gap, home), y = -14 * (1 - home), s = 1, open = 0, turn = 0, zoom = 0, part = null;
  open = t < 12.8 ? smooth((t - 1) / 2.8) : 1 - smooth((t - 12.8) / 1.7);
  if (t > 6 && t < 12.3) { // one hand points at parts
    const k = t - 6.4;
    part = k < 0 ? null : k < 1.9 ? 'motor_4' : k < 3.8 ? 'camera' : k < 5.6 ? 'battery' : null;
    x = mix(mix(74, 52, smooth(k / 0.6)), 34, smooth((k - 3.6) / 0.6));
    y = mix(mix(0, 22, smooth((k - 1.7) / 0.6)), -14, smooth((k - 3.6) / 0.6));
  } else if (t >= 15) { // one hand turns, then pushes forward
    const go = smooth((t - 15.6) / 1.6), back = smooth((t - 17.8) / 1.8);
    x = mix(14, 34, smooth((t - 15) / 0.5)) + 40 * go - 40 * back; turn = 1.3 * (go - back);
    const push = smooth((t - 20.4) / 1.3) * (1 - smooth((t - 22.3) / 1.2));
    s = 1 + 0.75 * push; zoom = push;
  }
  pose(right, x, y, s, Math.min(1, both + single));
  pose(left, -gap, 0, 1, Math.min(1, both));
  return { open, turn, zoom, part };
}
export function hideShow() { figure.classList.remove('on'); }
