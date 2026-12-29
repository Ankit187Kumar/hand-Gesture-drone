// Finds the person who raises a hand, anywhere in the picture, and keeps them
// large in view, so people 2 to 5 metres away work as well as people close by.
// The body tracker follows one person at a time. While nobody has a hand up,
// this looks at each person in turn by covering those already seen.
// A view is a rectangle of the video: x, y, w, h from 0 to 1.

const FULL = { x: 0, y: 0, w: 1, h: 1 };
const SHAPE = 4 / 3;        // width / height of the picture given to the tracker
const LOOK_MS = 700;        // look at each person this long when there are several
const ALONE_MS = 4000;      // look around this seldom when there is only one
const OWN_MS = 5000;        // the drone stays theirs this long after they lower their hands
const AWAY_MS = 2500;       // or until they have been out of the picture this long
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export class Finder {
  constructor(aspect) {
    this.aspect = aspect;
    // Look at the whole picture first, then at zoomed parts, middle first.
    const h = 0.55, w = Math.min(1, h * SHAPE / aspect), y = 0.25;
    this.search = [FULL, { x: (1 - w) / 2, y, w, h }, { x: 0, y, w, h }, { x: 1 - w, y, w, h }];
    this.view = FULL; this.turn = 0; this.misses = 0; this.locked = false;
    this.torso = null; this.hold = 0;
    this.covered = [];      // people already looked at
    this.fresh = true;      // the tracker is about to search, not follow
    this.keep = null;       // where the person in control was last seen
    this.alone = false; this.busyAt = -1e9; this.since = 0;
    this.owner = false;     // someone has control; everybody else is ignored this.looks = 0;
    this.changed = false;   // set when control is free for a new person
  }

  // Move points found inside the current view back to the whole picture.
  toPicture(points) {
    const v = this.view;
    return points.map(p => ({ x: v.x + p.x * v.w, y: v.y + p.y * v.h, visibility: p.visibility }));
  }

  place(b) {
    const A = this.aspect, mean = (i, j, k) => (b[i][k] + b[j][k]) / 2;
    const x = mean(11, 12, 'x'), y = mean(11, 12, 'y'), hx = mean(23, 24, 'x'), hy = mean(23, 24, 'y');
    const torso = Math.max(Math.hypot((x - hx) * A, y - hy), 1.4 * Math.hypot((b[11].x - b[12].x) * A, b[11].y - b[12].y));
    return { x, y, torso, left: Math.min(b[11].x, b[12].x), right: Math.max(b[11].x, b[12].x) };
  }

  // Is this still the person in control? If the tracker jumped to someone else,
  // that person is covered and the search goes on. Returns the body or null.
  accept(body, t) {
    this.fresh = false; this.wrong = false; this.changed = false;
    // Part of somebody already looked at is not a new person.
    if (body && !this.locked && this.covered.length) {
      const p = this.place(body);
      if (this.covered.some(c => Math.hypot((p.x - c.x) * this.aspect, p.y - c.y) < 0.6 * c.torso)) return null;
    }
    if (!body || !this.keep) return body;
    const gone = t - this.keep.t;
    if (gone > (this.owner ? AWAY_MS : 1500)) { this.keep = null; this.owner = false; this.changed = true; return body; }
    const p = this.place(body), k = this.keep;
    // Someone at their shoulder is only about one torso away, so be strict
    // from one frame to the next and looser after a gap.
    const near = Math.hypot((p.x - k.x) * this.aspect, p.y - k.y) < Math.min(0.75, 0.35 + gone / 1000) * k.torso;
    if (near && p.torso > 0.5 * k.torso && p.torso < 2 * k.torso) return body;
    this.cover(p, t); this.wrong = true;
    return null;
  }

  cover(p, t) { this.covered = this.covered.filter(c => t - c.t < 5000); this.covered.push({ ...p, t }); }

  // body: points in the whole picture, or null. raised: a hand is up,
  // busy: up or rising, unsure: maybe up.
  // Returns { move, other }: move = the tracker must search again,
  // other = we stopped looking at this person.
  next(body, t, raised, busy, unsure = false) {
    const search = other => { this.fresh = true; return { move: true, other }; };
    const stay = { move: false, other: false };
    if (this.wrong) return search(false);

    if (!body) {
      if (++this.misses < (this.locked ? 6 : 1)) return stay;
      this.misses = 0;
      const lost = this.locked;
      // Behind somebody very near, zoomed views would only show parts of them.
      const near = this.covered.some(c => c.torso > 0.4);
      this.turn = lost || near ? 0 : (this.turn + 1) % this.search.length;
      this.locked = false; this.torso = null; this.hold = 0;
      if (!lost && this.turn === 0) {
        // Looked everywhere: nobody else is here. Uncover everyone.
        this.alone = this.covered.length === 1; this.covered = [];
      }
      this.go(this.search[this.turn]);
      return search(false);
    }

    const p = this.place(body);
    this.misses = 0;
    if (!this.locked) {
      this.locked = true; this.since = t; this.looks = 0;
      if (this.covered.length) this.alone = false;
    }
    this.looks++;
    if (raised) { this.busyAt = t; this.owner = true; this.covered = []; }
    if (this.owner && t - this.busyAt > OWN_MS) { this.owner = false; this.keep = null; }
    if (this.owner) this.keep = { ...p, t };
    else if (!busy && this.looks > 5 && t - this.since > (this.alone ? ALONE_MS : LOOK_MS) * (unsure ? 2 : 1)) {
      // No hand up here: see whether somebody else has one up.
      this.cover(p, t); this.keep = null;
      this.locked = false; this.turn = 0; this.torso = null; this.hold = 0;
      this.go(FULL);
      return search(true);
    }

    // Settle on an average size, and give every new view time to prove itself.
    // Without this the zoom can flip back and forth and lose the hands.
    const torso = this.torso = this.torso === null ? p.torso : this.torso + 0.2 * (p.torso - this.torso);
    if (this.hold > 0) { this.hold--; return stay; }
    const A = this.aspect, v = this.view, want = clamp(torso * 4.2, 0.38, 1);
    // Room for both arms stretched out, unless the picture itself ends there.
    const room = 1.7 * torso, left = (p.x - v.x) * A, right = (v.x + v.w - p.x) * A;
    const tight = (left < room && v.x > 0.001) || (right < room && v.x + v.w < 0.999)
      || (p.y - v.y < 0.8 * torso && v.y > 0.001) || (v.y + v.h - p.y < 1.5 * torso && v.y + v.h < 0.999);
    if (!tight && v.h < want * 1.6 && v.h > want * 0.65) return stay;
    const h = want > 0.8 ? 1 : want, w = Math.min(1, h * SHAPE / A);
    const moved = this.go(h === 1 ? FULL : { x: clamp(p.x - w / 2, 0, 1 - w), y: clamp(p.y - 0.36 * h, 0, 1 - h), w, h });
    if (!moved) return stay;
    this.hold = 12; this.keep = { ...p, t };
    return search(false);
  }

  go(view) {
    const v = this.view;
    if (Math.abs(v.x - view.x) + Math.abs(v.y - view.y) + Math.abs(v.w - view.w) + Math.abs(v.h - view.h) < 0.02) return false;
    this.view = view;
    return true;
  }

  // Draw the current view, enlarged, on the canvas the tracker reads.
  draw(source, sw, sh, canvas) {
    const v = this.view, ratio = v.w * sw / (v.h * sh), h = 576, w = Math.round(h * ratio);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    const x = canvas.getContext('2d');
    x.drawImage(source, v.x * sw, v.y * sh, v.w * sw, v.h * sh, 0, 0, w, h);
    if (!this.fresh) return;
    // Covers are only needed for the search; after that the tracker follows.
    x.fillStyle = '#80868a';
    for (const c of this.covered) {
      const side = 0.22 * c.torso / this.aspect, top = c.y - 0.85 * c.torso;
      x.fillRect((c.left - side - v.x) / v.w * w, (top - v.y) / v.h * h,
        (c.right - c.left + 2 * side) / v.w * w, 2.1 * c.torso / v.h * h);
    }
  }
}
