// Turns upper-body tracking into calm, steady control values.
// Every distance is measured in the person's own body size, so it works the
// same near the camera and far from it. x is mirrored: right is their right.

export const TUNING = {
  raiseAt: 0.70,      // hand height that takes control: 0 = shoulders, 1 = hips
  dropAt: 0.84,       // below this the hand is lowered and ignored
  raiseMs: 120,       // stay raised this long before acting
  seeAt: 1.06,       // proof needed that a hand is really visible (see proof below)
  loseAt: 1.0,        // less proof than this and the hand counts as hidden
  lostMs: 300,        // ride over gaps this short
  touchGap: 0.42,     // hands this close = touching
  openGap: 1.7,       // hands this far apart = fully open
  minCutoff: 1.3,     // lower = smoother when the hand is still
  beta: 1.2,          // higher = less lag when the hand moves
  turnBand: 0.045,    // calm zone: smaller sideways shake never turns the drone
  tiltBand: 0.07,     // the same for up and down
  turnPerUnit: 2.1,   // radians per body unit of sideways travel
  tiltPerUnit: 1.5,   // radians per body unit of up or down travel
  settleMs: 300,      // one hand must be alone this long before it closes and turns
  lockMs: 1100,       // hold both hands apart and still this long to lock it open
  lockFrom: 0.5,      // only when at least this far open
  lockShake: 0.12,    // how much the hands may drift while holding still
  pushFrom: 0.09,     // metres the hand must come forward before zoom starts
  pushFull: 0.22,     // further metres for full zoom
  restMs: 2000,       // no raised hands for this long: close and just fly
};

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const clamp01 = v => Math.min(1, Math.max(0, v));

// One Euro filter: strong smoothing at rest, light smoothing in motion.
class OneEuro {
  constructor(min, beta) { this.min = min; this.beta = beta; this.x = null; this.dx = 0; }
  next(x, dt) {
    if (this.x === null) return (this.x = x);
    const a = c => { const r = 2 * Math.PI * c * dt; return r / (r + 1); };
    this.dx += a(1) * ((x - this.x) / dt - this.dx);
    return (this.x += a(this.min + this.beta * Math.abs(this.dx)) * (x - this.x));
  }
}

class Hand {
  constructor() { this.raised = false; this.clear(); }
  clear() {
    this.fx = new OneEuro(TUNING.minCutoff, TUNING.beta);
    this.fy = new OneEuro(TUNING.minCutoff, TUNING.beta);
    this.fz = new OneEuro(0.9, 1.5);
    this.upSince = null; this.upFrames = 0; this.seen = -1e9; this.points = null;
  }
  // m: { x, y, level, sure, points } in body units, or null when there is no body.
  update(m, dt, t, other) {
    // A hidden hand's guess can leap onto the visible hand. A real hand cannot
    // leap, so a hand that does must prove itself again, away from the other one.
    if (m && this.fresh && this.raised && dist(m, this) > 0.7 + 3 * dt) { this.raised = false; this.clear(); }
    const copy = m && !this.raised && other.raised && other.fresh && dist(m, other) < 0.3;
    if (!m || copy || m.sure < (this.raised ? TUNING.loseAt : TUNING.seeAt)) {
      // Not seen: a raised hand stays where it was for a moment.
      if (t - this.seen > TUNING.lostMs) { this.raised = false; this.clear(); }
      this.fresh = false; this.upSince = null;
      return;
    }
    this.fresh = true; this.seen = t;
    this.x = this.fx.next(m.x, dt); this.y = this.fy.next(m.y, dt); this.points = m.points;
    this.reach = this.fz.next(m.reach, dt);
    if (this.raised) {
      if (m.level > TUNING.dropAt) { this.raised = false; this.upSince = null; }
    } else if (m.level > TUNING.raiseAt) this.upSince = null;
    else {
      if (this.upSince === null) { this.upSince = t; this.upFrames = 0; }
      if (++this.upFrames >= 2 && t - this.upSince >= TUNING.raiseMs) this.raised = true;
    }
  }
}

// Tracker certainty plus skin seen at the spot. A hidden hand is only a guess:
// it scores lower on both. Near-perfect certainty is enough alone (gloves).
function proof(body, i, skin) {
  const v = k => body[k + i].visibility ?? 1;
  const sure = Math.min(v(15), (v(17) + v(19) + v(21)) / 3);
  if (sure >= 0.975) return 1.3;
  return skin < 0.1 ? 0 : sure + 0.3 * Math.min(1, skin / 0.6);
}

export class GestureReader {
  constructor() { this.reset(); }
  reset() {
    this.hands = [new Hand(), new Hand()];
    this.unit = null; this.t = null; this.gapFilter = null; this.gap = null;
    this.touching = false; this.twoAt = -1e9; this.alone = 0; this.turner = null; this.busyAt = -1e9; this.recent = [];
    this.locked = false; this.steady = null; this.base = null;
  }

  // Somebody else is being looked at: start afresh with them.
  swap() {
    const { busyAt } = this;
    this.reset(); this.busyAt = busyAt;
  }

  get busy() { return this.hands.some(h => h.raised || (h.fresh && h.upSince !== null)); }

  // body: 33 pose points, or null. Returns { mode, open, turn, tilt, active }.
  // zoom 0 to 1, or null to stay; pointer is where one hand points, -1 to 1.
  // world: the same points in metres. One hand closes the drone unless it was locked
  // open by holding both hands apart. open is null when it should stay as it is;
  // skin: share of skin seen at each hand. turn and tilt are radians to add; seen
  // says which arms are really visible; active says which arms [left, right] control it.
  read(body, aspect, t, skin = [1, 1], world = null) {
    const dt = this.t === null ? 1 / 30 : Math.min(0.3, Math.max(0.005, (t - this.t) / 1000));
    this.t = t;
    const m = body ? this.measure(body, aspect, dt, skin, world) : [null, null];
    this.hands.forEach((h, i) => h.update(m[i], dt, t, this.hands[1 - i]));
    const out = { open: null, turn: 0, tilt: 0, zoom: null, pointer: null, ...this.decide(t, dt) };
    if (out.mode !== 'idle') this.busyAt = t;
    else {
      out.zoom = 0;
      if (t - this.busyAt > TUNING.restMs) { out.open = 0; this.locked = false; }
    }
    out.locked = this.locked;
    out.active = this.hands.map(h => h.raised);
    out.seen = this.hands.map(h => h.fresh);
    return out;
  }

  measure(body, aspect, dt, skin, world) {
    const p = body.map(q => ({ x: (1 - q.x) * aspect, y: q.y }));
    const chest = mid(p[11], p[12]), hips = mid(p[23], p[24]);
    // Shoulders look narrow when someone stands sideways, so the torso helps out.
    const unit = Math.max(dist(p[11], p[12]), 0.72 * dist(chest, hips), 0.02);
    this.unit = this.unit === null ? unit : this.unit + (1 - Math.exp(-dt * 2.5)) * (unit - this.unit);
    const u = this.unit, torso = Math.max(dist(chest, hips), 1.15 * u);
    return [0, 1].map(i => {
      const points = [15, 17, 19, 21].map(k => p[k + i]);
      const c = mid(mid(points[0], points[1]), mid(points[2], points[3]));
      return {
        // Relative to the chest, so stepping sideways does not turn the drone.
        x: (c.x - chest.x) / u, y: (c.y - chest.y) / u, level: (c.y - chest.y) / torso,
        sure: proof(body, i, skin[i]),
        reach: world ? world[11 + i].z - world[15 + i].z : 0, // metres in front of the shoulder
        points: points.map(q => ({ x: (q.x - chest.x) / u, y: (q.y - chest.y) / u })),
      };
    });
  }

  decide(t, dt) {
    const [a, b] = this.hands;
    if (a.raised && b.raised) return this.two(a, b, t, dt);
    this.gapFilter = null; this.touching = false;
    const hand = a.raised ? a : b.raised ? b : null;
    if (!hand) {
      // Dropping the arm at the end is not a "down" command: take that tilt back.
      const undo = this.recent.reduce((s, r) => t - r.t < 700 && r.tilt > 0 ? s + r.tilt : s, 0);
      this.turner = null; this.recent = [];
      return { mode: 'idle', tilt: -undo };
    }
    // The other hand is on its way up: wait for it.
    const other = hand === a ? b : a;
    if (other.fresh && other.upSince !== null) { this.turner = null; return { mode: 'wait' }; }
    return this.one(hand, t);
  }

  two(a, b, t, dt) {
    this.twoAt = t; this.alone = 0; this.turner = null;
    if (a.fresh && b.fresh) {
      let g = Infinity;
      for (const p of a.points) for (const q of b.points) g = Math.min(g, dist(p, q));
      this.gap = (this.gapFilter ??= new OneEuro(1.3, 1)).next(g, dt);
    }
    if (this.gap === null) return { mode: 'wait' };
    this.touching = this.gap < TUNING.touchGap * (this.touching ? 1.2 : 1);
    if (this.touching) { this.locked = false; this.steady = null; return { mode: 'close', open: 0, zoom: 0 }; }
    const open = clamp01((this.gap - TUNING.touchGap) / (TUNING.openGap - TUNING.touchGap));
    if (this.locked) {
      if (open > TUNING.lockFrom - 0.12) return { mode: 'locked', open: 1, zoom: 0 };
      this.locked = false; this.steady = null;
    }
    if (open < TUNING.lockFrom) this.steady = null;
    else if (!this.steady || Math.abs(open - this.steady.open) > TUNING.lockShake) this.steady = { open, t };
    else if (t - this.steady.t > TUNING.lockMs) { this.locked = true; return { mode: 'locked', open: 1, zoom: 0 }; }
    return { mode: 'open', open, zoom: 0 };
  }

  one(h, t) {
    this.steady = null;
    if (!h.fresh) return { mode: 'hold' };
    this.alone++;
    if (this.locked) {
      if (this.alone < 3) return { mode: 'wait' };
      // Each hand rests on its own side, so centre the pointer on that.
      const side = h === this.hands[0] ? -0.35 : 0.35;
      const at = v => Math.min(1, Math.max(-1, v));
      return { mode: 'point', open: 1, zoom: 0, pointer: { x: at((h.x - side) * 1.15), y: at((h.y - 0.15) * 1.5) } };
    }
    if (t - this.twoAt < TUNING.settleMs || this.alone < 3 || this.turner !== h) {
      this.turner = h; this.ax = h.x; this.ay = h.y; this.base = h.reach;
      return { mode: 'wait' };
    }
    // Hands move in arcs, so only the main direction counts: a sideways sweep
    // does not tilt the drone, and lifting the hand does not turn it.
    const vx = Math.abs(h.fx.dx), vy = Math.abs(h.fy.dx);
    if (vy < 0.7 * vx) this.ay = h.y;
    if (vx < 0.7 * vy) this.ax = h.x;
    // Pushing the hand forward zooms. It also shifts the hand a little in the
    // picture, so that shift must not turn the drone.
    this.base = Math.min(this.base, h.reach);
    const zoom = clamp01((h.reach - this.base - TUNING.pushFrom) / TUNING.pushFull);
    if (Math.abs(h.fz.dx) / 0.36 > 0.8 * Math.max(vx, vy)) { this.ax = h.x; this.ay = h.y; }
    // Only travel beyond the calm zone moves the drone.
    const beyond = (d, band) => Math.sign(d) * Math.max(0, Math.abs(d) - band);
    const dx = beyond(h.x - this.ax, TUNING.turnBand), dy = beyond(h.y - this.ay, TUNING.tiltBand);
    this.ax += dx; this.ay += dy;
    this.recent = this.recent.filter(r => t - r.t < 700);
    this.recent.push({ t, tilt: dy * TUNING.tiltPerUnit });
    const mode = !dx && !dy ? 'hold' : Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up');
    return { mode, open: 0, zoom, turn: dx * TUNING.turnPerUnit, tilt: dy * TUNING.tiltPerUnit };
  }
}
