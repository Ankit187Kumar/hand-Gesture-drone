import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GestureReader } from './gestures.js';
import { skinAtHands } from './skin.js';
import { Finder } from './finder.js';
import { findParts, showPart } from './parts.js';
import { showFrame, hideShow } from './show.js';
import { wakeSound, toggleSound, soundFrame, click } from './sound.js';

const $ = id => document.getElementById(id);
const say = text => { if ($('state').textContent !== text) $('state').textContent = text; };

/* ---------- Scene ---------- */
const renderer = new THREE.WebGLRenderer({ canvas: $('view'), antialias: true, alpha: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(32, 1, 0.1, 50);
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
const sun = new THREE.DirectionalLight(0xffffff, 2.2);
sun.position.set(3, 6, 4);
scene.add(sun);
const below = new THREE.DirectionalLight(0xd5ecf7, 2.4); // lights the underside when tilted up
below.position.set(-1, -5, 3);
scene.add(below);

const shade = document.createElement('canvas');
shade.width = shade.height = 128;
{ const g = shade.getContext('2d'), r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  r.addColorStop(0, 'rgba(45,45,45,.30)'); r.addColorStop(1, 'rgba(45,45,45,0)');
  g.fillStyle = r; g.fillRect(0, 0, 128, 128); }
const shadow = new THREE.Mesh(new THREE.PlaneGeometry(4, 4),
  new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(shade), transparent: true, depthWrite: false }));
shadow.rotation.x = -Math.PI / 2; shadow.position.y = -1.5;
scene.add(shadow);

const pivot = new THREE.Group();
scene.add(pivot);

/* ---------- Drone ---------- */
// The model's own clips drive everything: "hover" loops all the time and the
// opening half of "exploded_view" is scrubbed by the open amount.
let mixer = null, parts = [];
const OPEN_FROM = 0.35, OPEN_TO = 2.1;

// The file stores every part as an animated skin, though each hangs on a single
// bone. Solid parts look the same and are far lighter to draw.
function makeSolid(root) {
  const skins = [];
  root.updateMatrixWorld(true);
  root.traverse(o => { if (o.isSkinnedMesh) skins.push(o); });
  for (const s of skins) {
    const bones = s.geometry.attributes.skinIndex, weights = s.geometry.attributes.skinWeight, b = bones.getX(0);
    let single = true;
    for (let i = 0; i < bones.count && single; i++) single = bones.getX(i) === b && weights.getX(i) > 0.99;
    if (!single) continue;
    const part = new THREE.Mesh(s.geometry, s.material);
    part.name = s.name; part.userData = s.userData; part.frustumCulled = false;
    part.geometry.deleteAttribute('skinIndex'); part.geometry.deleteAttribute('skinWeight');
    part.matrixAutoUpdate = false;
    part.matrix.multiplyMatrices(s.skeleton.boneInverses[b], s.bindMatrix);
    s.skeleton.bones[b].add(part);
    s.parent.remove(s);
  }
}

async function loadDrone() {
  const res = await fetch('drone.glb');
  if (!res.ok) throw new Error('drone.glb ' + res.status);
  const reader = res.body.getReader(), chunks = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value); got += value.length;
    say(`Loading the drone: ${(got / 1e6).toFixed(1)} MB`);
  }
  const bytes = new Uint8Array(got);
  let at = 0;
  for (const c of chunks) { bytes.set(c, at); at += c.length; }

  const tl = new THREE.TextureLoader();
  const tex = async (file, color) => {
    const t = await tl.loadAsync(file);
    t.flipY = false; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4;
    if (color) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  const [gltf, base, normal, mr, ao] = await Promise.all([
    new GLTFLoader().parseAsync(bytes.buffer, ''), tex('base.jpg', true), tex('normal.jpg'), tex('mr.jpg'), tex('ao.jpg')]);

  const material = new THREE.MeshStandardMaterial({
    map: base, normalMap: normal, roughnessMap: mr, metalnessMap: mr, roughness: 1, metalness: 1,
    aoMap: ao, side: THREE.DoubleSide });
  gltf.scene.traverse(o => { if (o.isMesh) { o.material = material; o.frustumCulled = false; } });
  gltf.scene.scale.setScalar(10);
  gltf.scene.position.y = -1.6;
  pivot.add(gltf.scene);
  makeSolid(gltf.scene);
  findParts(gltf.scene, material);

  const moves = track => {
    const n = track.getValueSize(), v = track.values;
    for (let i = n; i < v.length; i++) if (Math.abs(v[i] - v[i % n]) > 1e-3) return true;
    return false;
  };
  const clip = name => gltf.animations.find(a => a.name === name);
  const hover = clip('hover'), burst = clip('exploded_view');
  // Keep the constant height track of the body too: it sets the hover position.
  hover.tracks = hover.tracks.filter(t => moves(t));
  const busy = new Set(hover.tracks.map(t => t.name));
  parts = burst.tracks.filter(t => moves(t) && !busy.has(t.name) && !t.name.endsWith('.scale')).map(t => {
    const [node, prop] = t.name.split('.');
    return { target: gltf.scene.getObjectByName(node)[prop], curve: t.createInterpolant() };
  });
  mixer = new THREE.AnimationMixer(gltf.scene);
  mixer.clipAction(hover).play();
}

/* ---------- Motion ---------- */
const HOME = { yaw: 0.6, open: 0, tilt: 0.3 };
const goal = { ...HOME };
const now = { ...goal }, speed = { yaw: 0, open: 0, tilt: 0 };
let aim = null;              // where one hand points, when locked open
let dot = null, dotSpeed = { x: 0, y: 0 }; // the pointer on screen, gliding after it
function glide(dt) {
  if (!aim) { dot = null; return; }
  if (!dot) { dot = { ...aim }; dotSpeed = { x: 0, y: 0 }; return; }
  for (const k of ['x', 'y']) {
    // Small shakes pull weakly, real movements pull fully: steady, not sluggish.
    const d = dot[k] - aim[k], w = 3 + 5 * Math.min(1, Math.abs(d) / 0.12), e = Math.exp(-w * dt), c = (dotSpeed[k] + w * d) * dt;
    dot[k] = aim[k] + (d + c) * e; dotSpeed[k] = (dotSpeed[k] - w * c) * e;
  }
}

// The show: after a while without hands the drone performs by itself.
const RESET_AFTER = 5;       // seconds without a raised hand: back to the start position
const SHOW_AFTER = 10;       // seconds without anyone using it
let quiet = SHOW_AFTER - 1.5, showTime = 0, showYaw = 0, showing = false, showPartId = null;
function used() {
  quiet = 0;
  if (!showing) return;
  showing = false; hideShow(); showPartId = null;
  goal.open = 0;
}
function perform(dt) {
  if (!mixer) return;
  if (!showing) {
    const before = quiet;
    quiet += dt;
    if (before < RESET_AFTER && quiet >= RESET_AFTER) {
      // The shortest way round, however often it was turned.
      const turns = Math.round((goal.yaw - HOME.yaw) / (2 * Math.PI));
      Object.assign(goal, HOME, { yaw: HOME.yaw + turns * 2 * Math.PI });
      aim = null;
    }
    if (quiet < SHOW_AFTER) return;
    showing = true; showTime = 0; showYaw = goal.yaw; aim = null;
  }
  const s = showFrame(showTime += dt);
  if (!s.part) showYaw += 0.12 * dt;
  goal.open = s.open; goal.yaw = showYaw + s.turn;
  goal.tilt += (0.3 - goal.tilt) * Math.min(1, dt);
  showPartId = s.part;
}

// Critically damped spring: smooth start, smooth stop, no overshoot.
function ease(key, w, dt) {
  const d = now[key] - goal[key], k = Math.exp(-w * dt), c = (speed[key] + w * d) * dt;
  now[key] = goal[key] + (d + c) * k;
  speed[key] = (speed[key] - w * c) * k;
}
function size() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h; camera.updateProjectionMatrix();
}
addEventListener('resize', size); size();

let last = performance.now(), slow = 0, pictures = 0;
let light = false; // set when hand tracking finds this computer slow
function frame(t) {
  requestAnimationFrame(frame);
  if (light && t - last < 30) return; // slow computer: 30 pictures a second, evenly
  pictures++;
  // If frames stay slow, draw fewer pixels instead of stuttering.
  slow = Math.max(0, slow + (t - last > (light ? 45 : 28) ? 1 : -1));
  if (slow > 45 && renderer.getPixelRatio() > 0.8 && !document.hidden) {
    renderer.setPixelRatio(Math.max(0.75, renderer.getPixelRatio() * 0.75)); size(); slow = 0;
  }
  step(Math.min(0.05, (t - last) / 1000)); last = t;
}
function step(dt) {
  const calm = quiet >= RESET_AFTER && !showing ? 3 : 6; // glide back gently
  ease('yaw', calm, dt); ease('open', 5, dt); ease('tilt', calm, dt);
  perform(dt);
  // Pointing at the left or right edge turns the drone, to reach the far side.
  glide(dt);
  if (dot && Math.abs(dot.x) > 0.85) goal.yaw += Math.sign(dot.x) * 3 * (Math.abs(dot.x) - 0.85) * dt;
  const o = Math.min(1, Math.max(0, now.open));
  if (mixer) {
    mixer.update(dt);
    for (const p of parts) p.target.fromArray(p.curve.evaluate(OPEN_FROM + o ** 1.4 * (OPEN_TO - OPEN_FROM)));
  }
  pivot.rotation.y = now.yaw;
  shadow.material.opacity = (1 - 0.35 * o) * Math.min(1, Math.max(0, now.tilt * 8 + 0.4)); // no ground from below
  const narrow = Math.max(1, (1.34 - 0.26 * o) / camera.aspect); // fill the width of a tall screen
  const far = (4.3 + 2.0 * o + 1.7 * Math.sin(now.tilt) ** 2) * narrow, y = -0.22 + 0.36 * o;
  camera.position.set(0, y + far * Math.sin(now.tilt), far * Math.cos(now.tilt));
  camera.lookAt(0, y, 0);
  camera.updateMatrixWorld(); pivot.updateMatrixWorld(true);
  const at = showPartId ? { id: showPartId } : dot;
  showPart(mixer && o > 0.55 ? at : null, camera, () => click(false, 0.8));
  soundFrame(o, (Math.abs(speed.yaw) + Math.abs(speed.tilt)) / 2);
  renderer.render(scene, camera);
}

// From almost straight below to almost straight above.
const limitTilt = v => Math.min(1.4, Math.max(-1.2, v));

/* ---------- Mouse and touch ---------- */
let travel = 0;
$('view').addEventListener('pointerdown', e => { travel = 0; $('view').setPointerCapture(e.pointerId); });
$('view').addEventListener('pointermove', e => {
  if (!e.buttons) return;
  used();
  travel += Math.abs(e.movementX) + Math.abs(e.movementY);
  goal.yaw += e.movementX * 0.009;
  goal.tilt = limitTilt(goal.tilt + e.movementY * 0.006);
});
// Double tap: full screen, and double tap again: normal. Taps are timed here
// because some touch screens do not report a double click.
// The camera starts by itself; if it was refused or stopped, one tap tries again.
let tap = { t: -1e9, x: 0, y: 0 };
$('view').addEventListener('click', e => {
  if (travel > 12) return;
  start();
  const t = performance.now(), twice = t - tap.t < 450 && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < 80;
  tap = twice ? { t: -1e9, x: 0, y: 0 } : { t, x: e.clientX, y: e.clientY };
  if (twice) fullscreen();
});
addEventListener('pointerup', wakeSound);
// The camera feed: hidden or shown, and remembered on this computer.
function toggleFeed() {
  const hidden = document.body.classList.toggle('clean');
  try { localStorage.setItem('feed', hidden ? 'hidden' : 'shown'); } catch { /* not remembered */ }
}
try { if (localStorage.getItem('feed') === 'hidden') document.body.classList.add('clean'); } catch { /* shown */ }
$('corner').addEventListener('click', toggleFeed);
addEventListener('keydown', e => {
  wakeSound();
  if (e.key.toLowerCase() === 'm' && !e.ctrlKey && !e.metaKey) toggleSound();
  if (e.key === 'Escape' && running) stop();
  if (e.key.toLowerCase() === 'c' && !e.ctrlKey && !e.metaKey) toggleFeed();
});

/* ---------- Hand tracking ---------- */
const reader = new GestureReader();
const zoomed = document.createElement('canvas');
const blank = document.createElement('canvas');
let finder = null, viewMoved = false, ignore = false, wasLocked = false;
const TEXT = { open: 'Opening', close: 'Closed', left: 'Turning left', right: 'Turning right', up: 'Tilting up', down: 'Tilting down',
  hold: 'One hand seen. Move it left, right, up or down', wait: 'Hand seen, hold on', locked: 'Held open. Lower one hand and point with the other', point: 'Point at a part', idle: 'Raise your hands to your chest' };
let tracker = null, stream = null, running = false, lastBody = null;

const script = src => new Promise((ok, no) => {
  const s = document.createElement('script');
  s.src = src; s.onload = ok; s.onerror = () => no(new Error(src)); document.head.append(s);
});
async function loadTracker() {
  if (tracker) return;
  if (!window.Pose) await script('pose/pose.js');
  const h = new window.Pose({ locateFile: f => new URL('pose/' + f, document.baseURI).href });
  h.setOptions({ modelComplexity: 1, smoothLandmarks: false, enableSegmentation: false,
    minDetectionConfidence: 0.5, minTrackingConfidence: 0.5 });
  h.onResults(onBody);
  await h.initialize();
  // The first frame compiles shaders and is slow, so do it before we say "ready".
  const v = $('video');
  new Finder(v.videoWidth / v.videoHeight).draw(v, v.videoWidth, v.videoHeight, zoomed);
  await h.send({ image: zoomed });
  tracker = h;
}

// Raised hands are red with white arms and control the drone.
// Lowered arms are grey and ignored. Hidden arms are not drawn.
function drawBody(body, active, seen) {
  const v = $('video'), c = $('marks'), x = c.getContext('2d');
  if (c.width !== v.videoWidth || c.height !== v.videoHeight) { c.width = v.videoWidth; c.height = v.videoHeight; }
  x.clearRect(0, 0, c.width, c.height);
  if (!body) return;
  const at = i => [body[i].x * c.width, body[i].y * c.height];
  const line = (ids, color) => { x.strokeStyle = color; x.beginPath(); ids.forEach(i => x.lineTo(...at(i))); x.stroke(); };
  const s = c.width / 640; x.lineWidth = 6 * s; x.lineJoin = x.lineCap = 'round';
  line([11, 12], '#fff');
  [0, 1].forEach(i => {
    if (!seen[i]) return;
    line([11 + i, 13 + i, 15 + i], active[i] ? '#fff' : '#8a969c');
    const p = [15, 17, 19, 21].map(k => at(k + i));
    x.fillStyle = active[i] ? '#e0343a' : '#8a969c';
    x.beginPath(); x.arc(p.reduce((s, q) => s + q[0], 0) / 4, p.reduce((s, q) => s + q[1], 0) / 4, (active[i] ? 16 : 10) * s, 0, 7); x.fill();
  });
}

function onBody(res) {
  if (!running || ignore) return;
  const v = $('video'), t = performance.now();
  const body = finder.accept(res.poseLandmarks ? finder.toPicture(res.poseLandmarks) : null, t);
  if (finder.changed) reader.swap();
  let skin = null;
  const g = reader.read(body, v.videoWidth / v.videoHeight, t,
    body ? () => (skin ??= skinAtHands(zoomed, res.poseLandmarks)) : undefined);
  lastBody = body;
  if (g.mode !== 'idle') used();
  if (!showing) {
    if (g.open !== null) goal.open = g.open;
    if (g.pointer) aim = g.pointer;
    else if (g.mode !== 'wait' && g.mode !== 'point') aim = null;
  }
  if (g.locked && !wasLocked) click(true);
  wasLocked = g.locked;
  goal.yaw += g.turn;
  goal.tilt = limitTilt(goal.tilt + g.tilt);
  say(!body ? 'Step into the camera view' : g.mode === 'open' ? `Open ${Math.round(g.open * 100)}%` : TEXT[g.mode]);
  drawBody(body, g.active, g.seen);
  const next = finder.next(body, t, reader.raised, reader.busy, reader.unsure);
  reader.owned = finder.owner;
  viewMoved = next.move;
  if (next.other) reader.swap();
}

// A second detector, in its own frame, that looks closely at one raised hand.
// It confirms hands that the body tracker doubts.
let look = null;
async function loadHand() {
  if (look) return;
  const frame = document.createElement('iframe');
  frame.src = 'hands/index.html'; frame.hidden = true; frame.title = 'Hand detector'; frame.tabIndex = -1;
  await new Promise((ok, no) => { frame.onload = ok; frame.onerror = no; document.body.append(frame); });
  await frame.contentWindow.ready;
  look = frame.contentWindow.look;
}
let lookAt = 0;
async function lookAtHand(v) {
  // Not on every picture: it would slow everything else down.
  const began = performance.now();
  if (!look || !lastBody || began < lookAt) return;
  const i = reader.wants();
  if (i === null) return;
  const W = v.videoWidth, H = v.videoHeight, b = lastBody, at = k => [b[k].x * W, b[k].y * H];
  const mean = ids => [0, 1].map(k => ids.reduce((s, n) => s + at(n)[k], 0) / ids.length);
  const gap = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  const unit = Math.max(gap(at(11), at(12)), 0.72 * gap(mean([11, 12]), mean([23, 24])));
  const c = mean([15, 17, 19, 21].map(k => k + i)), size = Math.min(unit * 1.8, H);
  const p = await look(v, c[0] - size / 2, c[1] - size / 2, size);
  lookAt = performance.now() + Math.min(200, Math.max(50, 2 * (performance.now() - began)));
  if (!p) return;
  // It must be the hand we meant, not another one near by.
  const palm = [0, 5, 9, 13, 17], px = palm.reduce((s, n) => s + p[n].x, 0) / 5 - 0.5, py = palm.reduce((s, n) => s + p[n].y, 0) / 5 - 0.5;
  if (Math.hypot(px, py) * size > 0.55 * unit) return;
  reader.sight(i, performance.now());
}

function slowDown() {
  light = true; times = [];
  tracker.setOptions({ modelComplexity: 0 });
  renderer.setPixelRatio(Math.min(renderer.getPixelRatio(), 0.75)); size();
}
// Watch how long tracking takes. On a slow computer use the lighter body model.
let times = [], checks = 0;
function pace(ms) {
  checks++; times.push(ms); if (times.length > 25) times.shift();
  if (light || times.length < 25) return;
  const middle = [...times].sort((a, b) => a - b)[12];
  if (middle > 38) { slowDown(); }
}
// Speed, shown under the camera feed while testing.
let mark = performance.now();
setInterval(() => {
  const s = (performance.now() - mark) / 1000; mark = performance.now();
  const ms = times.length ? Math.round([...times].sort((a, b) => a - b)[times.length >> 1]) : 0;
  $('speed').textContent = running ? `${Math.round(pictures / s)} fps, hands ${Math.round(checks / s)}/s (${ms} ms)${light ? ', light' : ''}` : '';
  pictures = checks = 0;
}, 2000);

async function watch() {
  let seen = -1;
  while (running) {
    const v = $('video');
    if (!document.hidden && v.readyState >= 2 && v.currentTime !== seen) {
      seen = v.currentTime;
      const began = performance.now();
      try {
        finder.draw(v, v.videoWidth, v.videoHeight, zoomed);
        await tracker.send({ image: zoomed });
        pace(performance.now() - began);
        // To search again, show the tracker an empty picture: it then lets go of
        // the person it was following. (Its own reset would stall the page.)
        if (viewMoved) {
          viewMoved = false; ignore = true;
          if (blank.width !== zoomed.width || blank.height !== zoomed.height) {
            blank.width = zoomed.width; blank.height = zoomed.height;
            const x = blank.getContext('2d'); x.fillStyle = '#80868a'; x.fillRect(0, 0, blank.width, blank.height);
          }
          try { await tracker.send({ image: blank }); } finally { ignore = false; }
        } else await lookAtHand(v);
      }
      catch (err) { console.error(err); failed('Hand tracking stopped. Click to try again.'); return; }
      // Rest a little after each picture, so the 3D view always gets its share.
      const rest = Math.min(60, 0.4 * (performance.now() - began));
      if (rest > 12) await new Promise(ok => setTimeout(ok, rest));
    }
    await new Promise(requestAnimationFrame);
  }
}

function stop() {
  running = false;
  stream?.getTracks().forEach(t => t.stop());
  stream = null; $('video').srcObject = null;
  $('view').classList.remove('live');
  $('cam').hidden = true; $('speed').textContent = '';
}

function failed(text) {
  stop(); say(text);
  $('fail').classList.add('on'); setTimeout(() => $('fail').classList.remove('on'), 4000);
}
const fullscreen = () => {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  else document.documentElement.requestFullscreen?.().catch(() => {});
};

let starting = false;
async function start() {
  if (running || starting) return;
  starting = true;
  try { await begin(); } finally { starting = false; }
}
async function begin() {
  say('Waiting for camera permission');
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new DOMException('', 'NotAllowedError');
    stream = await navigator.mediaDevices.getUserMedia({ audio: false,
      video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 }, facingMode: 'user' } });
  } catch (err) {
    failed(err.name === 'NotFoundError' ? 'No camera found. You can still drag the drone.'
      : err.name === 'NotReadableError' ? 'Another app is using the camera. Close it and try again.'
      : 'The camera is blocked here. Allow it, or open this page in Chrome on a computer. You can still drag the drone.');
    return;
  }
  try {
    say('Loading hand tracking, about 32 MB the first time');
    $('video').srcObject = stream; $('cam').hidden = false; await $('video').play(); 
    await loadTracker();
    // Everything works without it, only less surely for hands that are hard to see.
    await loadHand().catch(err => console.warn('Close-up hand check is off', err));
  } catch (err) {
    console.error(err); failed('Hand tracking could not load. Check the connection and try again.'); return;
  }
  reader.reset(); finder = new Finder($('video').videoWidth / $('video').videoHeight); running = true;
  stream.getVideoTracks()[0].onended = () => { failed('The camera was disconnected.'); setTimeout(start, 3000); };
  $('view').classList.add('live');
  watch();
}

window.drone = { goal, now, step, point: at => { aim = at; } };
loadDrone().then(() => { start(); })
  .catch(err => { console.error(err); say('The drone could not load. Reload the page to try again.'); });
if (!location.search.includes('still')) requestAnimationFrame(frame);
