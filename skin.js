// Body tracking guesses where a hidden hand might be. This checks that there is
// really skin at that spot, compared with the same person's own face, so it does
// not depend on skin tone. Returns the matching share (0 to 1) for each hand.

const N = 16;
const small = document.createElement('canvas');
small.width = N; small.height = N * 5;
const ctx = small.getContext('2d', { willReadFrequently: true });
ctx.imageSmoothingQuality = 'high';

// picture: the canvas the tracker saw. body: its 33 points in that canvas.
export function skinAtHands(picture, body) {
  const W = picture.width, H = picture.height, P = body.map(p => [p.x * W, p.y * H]);
  const mean = ids => [0, 1].map(k => ids.reduce((s, i) => s + P[i][k], 0) / ids.length);
  const len = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const unit = Math.max(len(P[11], P[12]), 0.72 * len(mean([11, 12]), mean([23, 24])));
  const spots = [[mean([0, 9, 10]), 0.05], [mean([0, 2]), 0.04], [mean([0, 5]), 0.04],
    [mean([15, 17, 19, 21]), 0.17], [mean([16, 18, 20, 22]), 0.17]];
  ctx.clearRect(0, 0, N, N * 5);
  spots.forEach(([c, size], i) => {
    const r = Math.max(2, unit * size);
    ctx.drawImage(picture, c[0] - r, c[1] - r, 2 * r, 2 * r, 0, i * N, N, N);
  });
  const d = ctx.getImageData(0, 0, N, N * 5).data, px = [];
  for (let i = 0; i < d.length; i += 4) {
    const s = d[i] + d[i + 1] + d[i + 2] + 0.001;
    px.push(d[i + 3] < 128 ? null : [d[i] / s, d[i + 1] / s, s / 3]);
  }
  const face = px.slice(0, 3 * N * N).filter(Boolean);
  if (face.length < N * N) return [0, 0];
  const middle = k => face.map(p => p[k]).sort((a, b) => a - b)[face.length >> 1];
  const r = middle(0), g = middle(1), light = middle(2);
  return [3, 4].map(k => px.slice(k * N * N, (k + 1) * N * N).filter(p => p
    && Math.hypot(p[0] - r, p[1] - g) < 0.045 && p[2] > 0.3 * light && p[2] < 2.2 * light).length / (N * N));
}
