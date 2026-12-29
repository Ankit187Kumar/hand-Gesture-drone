// Propeller hum and part clicks, made in the browser: no sound files.
// Browsers stay silent until the first click or key press.

let ctx = null, master, hum, motors = [], air, muted = false, lastOpen = 0;

function build() {
  ctx = new (window.AudioContext || window.webkitAudioContext)();
  const limiter = ctx.createDynamicsCompressor();
  master = ctx.createGain(); master.gain.value = 0;
  master.connect(limiter).connect(ctx.destination);

  // Four motors, slightly out of tune with each other, give the drone its beat.
  hum = ctx.createBiquadFilter(); hum.type = 'lowpass'; hum.frequency.value = 520; hum.Q.value = 0.6;
  const level = ctx.createGain(); level.gain.value = 0.05;
  hum.connect(level).connect(master);
  motors = [118, 119.6, 121.1, 122.9].map(f => {
    const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.connect(hum); o.start();
    return { o, f };
  });

  // Moving air: soft filtered noise.
  const n = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate), d = n.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  const src = ctx.createBufferSource(); src.buffer = n; src.loop = true;
  const band = ctx.createBiquadFilter(); band.type = 'bandpass'; band.frequency.value = 900; band.Q.value = 0.5;
  air = ctx.createGain(); air.gain.value = 0.03;
  src.connect(band).connect(air).connect(master); src.start();
  build.noise = n;
}

function fade() { if (ctx) master.gain.setTargetAtTime(muted || document.hidden ? 0 : 0.6, ctx.currentTime, 0.25); }

export function wakeSound() {
  try { if (!ctx) build(); ctx.resume().then(fade).catch(() => {}); } catch { ctx = null; }
}
export function toggleSound() { muted = !muted; fade(); }
document.addEventListener('visibilitychange', fade);

// A short mechanical click. deep: the heavier sound of the shell locking.
export function click(deep = false, volume = 1) {
  if (!ctx || ctx.state !== 'running') return;
  const t = ctx.currentTime, g = ctx.createGain(), f = ctx.createBiquadFilter(), s = ctx.createBufferSource();
  s.buffer = build.noise; f.type = 'bandpass'; f.frequency.value = deep ? 1100 : 2600 + Math.random() * 700; f.Q.value = 2.5;
  g.gain.setValueAtTime(0.35 * volume, t); g.gain.exponentialRampToValueAtTime(0.001, t + (deep ? 0.07 : 0.035));
  s.connect(f).connect(g).connect(master); s.start(t, Math.random(), 0.1);
  if (!deep) return;
  const o = ctx.createOscillator(), b = ctx.createGain();
  o.frequency.setValueAtTime(170, t); o.frequency.exponentialRampToValueAtTime(70, t + 0.09);
  b.gain.setValueAtTime(0.3 * volume, t); b.gain.exponentialRampToValueAtTime(0.001, t + 0.13);
  o.connect(b).connect(master); o.start(t); o.stop(t + 0.15);
}

// Called every frame: the hum follows the movement, clicks follow the parts.
export function soundFrame(open, moving) {
  if (!ctx || ctx.state !== 'running') { lastOpen = open; return; }
  const k = 1 + 0.10 * Math.min(1, moving) - 0.07 * open;
  for (const m of motors) m.o.frequency.setTargetAtTime(m.f * k, ctx.currentTime, 0.15);
  air.gain.setTargetAtTime(0.03 + 0.04 * Math.min(1, moving), ctx.currentTime, 0.2);
  for (const at of [0.04, 0.16, 0.3, 0.46, 0.64, 0.84]) {
    if ((lastOpen < at) !== (open < at)) click(at === 0.04, at === 0.04 ? 1 : 0.6);
  }
  lastOpen = open;
}
