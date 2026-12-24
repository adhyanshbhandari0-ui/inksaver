// Positions in 1280 x 720 slide coordinates. Test both polarities because
// previously printed notes can have the logo inverted against white.
const badges = [
  { x: 1223, y: 57, r: 25, tab: true },
  { x: 1233, y: 41, r: 30, tab: false },
  { x: 1228, y: 49, r: 37, tab: false, doubled: true },
];

function matches({ x, y, r, tab, doubled }, light) {
  // Check the disk, contrasting rim and (for tabs) the return to the
  // surrounding background. A blank or merely dark corner cannot match.
  let positive = 0,
    negative = 0;
  for (let i = 0; i < 19; i++) {
    const angle = ((i + 0.5) * Math.PI) / 19;
    const dx = r * Math.cos(angle),
      dy = r * Math.sin(angle);
    const at = (t) => light(x + t * dx, y + t * dy);
    const rim = at(1.2),
      contrast = at(0.72) - rim;
    if (contrast > 100 && (!tab || at(1.62) - rim > 90)) positive++;
    if (contrast < -100 && (!tab || at(1.62) - rim < -90)) negative++;
  }
  if (Math.max(positive, negative) < 12) return false;
  // Verify contrasting letter strokes on the lower half, where even
  // bleached copies retain the W. Reject solid circles and colored dots.
  // Some slide captures have two overlapping sizes of the round mark.
  // Only the two feet of the larger W remain visible in these copies.
  if (doubled) {
    if (positive < 12) return false;
    let pairs = 0;
    for (let row = 17; row <= 26; row++) {
      const darkAt = (offset) =>
        Math.min(...[-1, 0, 1].map((j) => light(x + offset + j, y + row))) <
        150;
      if (darkAt(0) && darkAt(13) && light(x + 6, y + row) > 185) pairs++;
    }
    return pairs >= 2;
  }
  const polarity = positive > negative ? 1 : -1;
  let rows = 0;
  for (let i = 0; i < 7; i++) {
    const ty = y + r * (0.15 + 0.064 * i);
    let changes = 0,
      inside = false;
    for (let j = -10; j <= 12; j++) {
      const value = light(x + j * r * 0.05, ty);
      const pen = polarity === 1 ? value < 135 : value > 120;
      if (pen && !inside) changes++;
      inside = pen;
    }
    if (changes >= 2) rows++;
  }
  return rows >= 4;
}

// Read and write only a small corner. Transform coordinates back to the
// original slide so rotating a page does not move the detection area.
export function removeCorner(canvas, turn = 0) {
  const ctx = canvas.getContext("2d");
  const { width: w, height: h } = canvas,
    width = turn % 2 ? h : w,
    height = turn % 2 ? w : h;
  if (width < 600 || Math.abs(width / height - 16 / 9) > 0.03) return false;
  const s = width / 1280,
    cols = Math.ceil(112 * s),
    rows = Math.ceil(106 * s);
  const [left, top, cw, ch, origin, dx, dy] = [
    [w - cols, 0, cols, rows, 0, 1, cols],
    [w - rows, h - cols, rows, cols, rows - 1, rows, -1],
    [0, h - rows, cols, rows, cols * rows - 1, -1, -cols],
    [0, 0, rows, cols, (cols - 1) * rows, -rows, 1],
  ][turn];
  const region = ctx.getImageData(left, top, cw, ch),
    d = region.data;
  const start = width - cols;
  const index = (x, y) => 4 * (origin + (x - start) * dx + y * dy);
  function light(x, y) {
    const k = index(Math.floor(x * s), Math.floor(y * s));
    return (d[k] + 2 * d[k + 1] + d[k + 2]) / 4;
  }
  const badge = badges.find((b) => matches(b, light));
  if (!badge) return false;
  const { x, y, r, tab } = badge;
  const radius = tab ? 39 : r + 3;
  const l = Math.floor((x - radius) * s),
    right = Math.ceil((x + radius) * s);
  const topY = tab ? 0 : Math.floor((y - radius) * s),
    bottom = Math.ceil((y + radius) * s);
  // Continue the local background across the badge, with the top edge
  // open for a hanging tab. Leave all pixels outside its outline alone.
  for (let py = topY; py < bottom; py++) {
    const ty = (py + 0.5) / s - y;
    const t = (py - topY) / (bottom - topY);
    for (let px = l; px < right; px++) {
      if (Math.hypot((px + 0.5) / s - x, tab ? Math.max(0, ty) : ty) > radius)
        continue;
      const u = (px - l) / (right - l),
        k = index(px, py);
      for (let channel = 0; channel < 3; channel++) {
        const at = (a, b) => d[index(a, b) + channel];
        const side = (b) => (1 - u) * at(l - 1, b) + u * at(right, b);
        const correction = (b) => at(px, b) - side(b);
        const v =
          side(py) +
          (tab ? t ** 3 : t) * correction(bottom) +
          (tab ? 0 : (1 - t) * correction(topY - 1));
        d[k + channel] = v < 8 ? 0 : v > 247 ? 255 : v;
      }
    }
  }
  ctx.putImageData(region, left, top);
  return true;
}
