// Finds one person anywhere in the picture and keeps them large in view, so
// people 2 to 5 metres away are tracked as well as people close by.
// A view is a rectangle of the video: x, y, w, h from 0 to 1.

const FULL = { x: 0, y: 0, w: 1, h: 1 };
const SHAPE = 4 / 3; // width / height of the picture given to the tracker
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

export class Finder {
  constructor(aspect) {
    this.aspect = aspect;
    // Look at the whole picture first, then at zoomed parts, middle first.
    const h = 0.55, w = Math.min(1, h * SHAPE / aspect), y = 0.25;
    this.search = [FULL, { x: (1 - w) / 2, y, w, h }, { x: 0, y, w, h }, { x: 1 - w, y, w, h }];
    this.turn = 0; this.misses = 0; this.view = FULL; this.locked = false;
    this.torso = null; this.hold = 0;
  }

  // Move points found inside the current view back to the whole picture.
  toPicture(points) {
    const v = this.view;
    return points.map(p => ({ x: v.x + p.x * v.w, y: v.y + p.y * v.h, visibility: p.visibility }));
  }

  // body: points in the whole picture, or null. Returns true if the view changed.
  next(body) {
    if (!body) {
      if (++this.misses < (this.locked ? 6 : 2)) return false;
      this.misses = 0; this.turn = this.locked ? 0 : (this.turn + 1) % this.search.length; this.locked = false; this.torso = null; this.hold = 0;
      return this.go(this.search[this.turn]);
    }
    this.misses = 0; this.locked = true;
    const A = this.aspect, cx = (body[11].x + body[12].x) / 2, top = (body[11].y + body[12].y) / 2;
    const hx = (body[23].x + body[24].x) / 2, hy = (body[23].y + body[24].y) / 2;
    const size = Math.max(Math.hypot((cx - hx) * A, top - hy), 1.4 * Math.hypot((body[11].x - body[12].x) * A, body[11].y - body[12].y));
    // Settle on an average size, and give every new view time to prove itself.
    // Without this the zoom can flip back and forth and lose the hands.
    const torso = this.torso = this.torso === null ? size : this.torso + 0.2 * (size - this.torso);
    if (this.hold > 0) { this.hold--; return false; }
    const v = this.view, want = clamp(torso * 4.2, 0.38, 1);
    // Room for both arms stretched out, unless the picture itself ends there.
    const room = 1.7 * torso, left = (cx - v.x) * A, right = (v.x + v.w - cx) * A;
    const tight = (left < room && v.x > 0.001) || (right < room && v.x + v.w < 0.999)
      || (top - v.y < 0.8 * torso && v.y > 0.001) || (v.y + v.h - top < 1.5 * torso && v.y + v.h < 0.999);
    if (!tight && v.h < want * 1.6 && v.h > want * 0.65) return false;
    const h = want > 0.8 ? 1 : want;
    if (h === 1) return this.go(FULL);
    const w = Math.min(1, h * SHAPE / A);
    return this.go({ x: clamp(cx - w / 2, 0, 1 - w), y: clamp(top - 0.36 * h, 0, 1 - h), w, h });
  }

  go(view) {
    const v = this.view;
    if (Math.abs(v.x - view.x) + Math.abs(v.y - view.y) + Math.abs(v.w - view.w) + Math.abs(v.h - view.h) < 0.02) return false;
    this.view = view; this.hold = this.locked ? 12 : 0;
    return true;
  }

  // Draw the current view, enlarged, on the canvas the tracker reads.
  draw(source, sw, sh, canvas) {
    const v = this.view, ratio = v.w * sw / (v.h * sh), h = 576, w = Math.round(h * ratio);
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    canvas.getContext('2d').drawImage(source, v.x * sw, v.y * sh, v.w * sw, v.h * sh, 0, 0, w, h);
  }
}
