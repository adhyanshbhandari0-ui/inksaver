// Compare small, consistently oriented page samples. Only lift a faint mark
// that can be separated from the paper, never paint an entire bounding box.
export const sampleSize = 800;
export function fingerprint(c, turn = 0) {
  const out = document.createElement("canvas");
  const w = turn % 2 ? c.height : c.width,
    h = turn % 2 ? c.width : c.height;
  const scale = sampleSize / Math.max(w, h);
  out.width = Math.max(1, Math.round(w * scale));
  out.height = Math.max(1, Math.round(h * scale));
  const ctx = out.getContext("2d", { willReadFrequently: true });
  ctx.translate(
    turn >= 2 ? out.width : 0,
    turn === 1 || turn === 2 ? out.height : 0,
  );
  ctx.rotate((-turn * Math.PI) / 2);
  ctx.drawImage(
    c,
    0,
    0,
    turn % 2 ? out.height : out.width,
    turn % 2 ? out.width : out.height,
  );
  const image = ctx.getImageData(0, 0, out.width, out.height);
  out.width = 1;
  return image;
}

function background({ data: d }) {
  let white = 0,
    black = 0;
  for (let i = 0; i < d.length; i += 16) {
    if (Math.min(d[i], d[i + 1], d[i + 2]) >= 246) white++;
    if (Math.max(d[i], d[i + 1], d[i + 2]) <= 9) black++;
  }
  return white > (d.length * 0.54) / 16
    ? 255
    : black > (d.length * 0.54) / 16
      ? 0
      : null;
}
function distance(d, i, bg) {
  return bg
    ? 255 - Math.min(d[i], d[i + 1], d[i + 2])
    : Math.max(d[i], d[i + 1], d[i + 2]);
}
function similar(d, i, r, g, b, tolerance) {
  return (
    Math.abs(d[i] - r) <= tolerance &&
    Math.abs(d[i + 1] - g) <= tolerance &&
    Math.abs(d[i + 2] - b) <= tolerance
  );
}
export function scanMask(probe, refs = []) {
  const bg = background(probe);
  if (bg === null) return {};
  const { data: d, width: w, height: h } = probe;
  const peers = refs.filter(
    (p) => p.width === w && p.height === h && background(p) === bg,
  );
  const step = Math.max(4, Math.round(Math.min(w, h) / 58));
  const cols = Math.ceil(w / step),
    rows = Math.ceil(h / step);
  const grid = new Uint16Array(cols * rows);
  const pixels = new Uint8Array(w * h);
  // Avoid JPEG noise, full-strength ink, highly saturated art, and the
  // anti-aliased edges of fine black writing.
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x,
        k = i * 4,
        v = distance(d, k, bg);
      if (v < 15 || v > 105) continue;
      if (
        distance(d, k - 4, bg) > 123 ||
        distance(d, k + 4, bg) > 123 ||
        distance(d, k - w * 4, bg) > 123 ||
        distance(d, k + w * 4, bg) > 123
      )
        continue;
      pixels[i] = v;
      grid[Math.floor(y / step) * cols + Math.floor(x / step)]++;
    }
  const mask = new Uint32Array(w * h);
  let found = false,
    uncertain = false;
  const minCount = Math.max(3, Math.floor(step * step * 0.055));
  for (let seed = 0; seed < grid.length; seed++) {
    if (grid[seed] < minCount) continue;
    const queue = [seed],
      points = [];
    grid[seed] = 0;
    for (let q = 0; q < queue.length; q++) {
      const cell = queue[q],
        a = cell % cols,
        b = Math.floor(cell / cols);
      for (let y = b * step; y < Math.min(h, (b + 1) * step); y++)
        for (let x = a * step; x < Math.min(w, (a + 1) * step); x++)
          if (pixels[y * w + x]) points.push(y * w + x);
      // Bridge gaps between letters and narrow strokes over a watermark.
      for (let y = Math.max(0, b - 2); y <= Math.min(rows - 1, b + 2); y++)
        for (let x = Math.max(0, a - 2); x <= Math.min(cols - 1, a + 2); x++) {
          const j = y * cols + x;
          if (grid[j] >= minCount) {
            queue.push(j);
            grid[j] = 0;
          }
        }
    }
    if (points.length < w * h * 0.001 || points.length > w * h * 0.16) continue;
    const hist = new Uint32Array(4096);
    const bins = [];
    for (const i of points) {
      const k = i * 4,
        bin = (d[k] >> 4) * 256 + (d[k + 1] >> 4) * 16 + (d[k + 2] >> 4);
      if (++hist[bin] === 1) bins.push(bin);
    }
    // Nearby diagrams may occupy more pixels than the lettering. Inspect
    // the few dominant colors independently instead of erasing whole regions.
    for (const peak of bins.sort((a, b) => hist[b] - hist[a]).slice(0, 4)) {
      if (hist[peak] < points.length * 0.09) continue;
      let r = 0,
        g = 0,
        b = 0;
      for (const i of points) {
        const k = i * 4;
        if (
          (d[k] >> 4) * 256 + (d[k + 1] >> 4) * 16 + (d[k + 2] >> 4) ===
          peak
        ) {
          r += d[k];
          g += d[k + 1];
          b += d[k + 2];
        }
      }
      r /= hist[peak];
      g /= hist[peak];
      b /= hist[peak];
      const contrast = bg ? 255 - Math.min(r, g, b) : Math.max(r, g, b);
      if (contrast < 20) continue;
      const tolerance = Math.min(13, contrast * 0.32);
      let sx = 0,
        sy = 0,
        xx = 0,
        xy = 0,
        yy = 0,
        l = w,
        t = h,
        right = 0,
        bottom = 0,
        n = 0,
        repeat = 0;
      for (const i of points) {
        if (!similar(d, i * 4, r, g, b, 13)) continue;
        const x = i % w,
          y = Math.floor(i / w);
        n++;
        sx += x;
        sy += y;
        xx += x * x;
        xy += x * y;
        yy += y * y;
        l = Math.min(l, x);
        t = Math.min(t, y);
        right = Math.max(right, x);
        bottom = Math.max(bottom, y);
        let count = 0;
        for (const ref of peers)
          if (
            similar(ref.data, i * 4, r, g, b, tolerance) &&
            distance(ref.data, i * 4, bg) >= contrast * 0.7
          )
            count++;
        if (count && count >= Math.ceil(peers.length * 0.55)) repeat++;
      }
      if (n < points.length * 0.2 || n < 0.001 * w * h) continue;
      const rw = right - l + 1,
        rh = bottom - t + 1,
        coverage = n / (rw * rh);
      xx = xx / n - (sx / n) ** 2;
      yy = yy / n - (sy / n) ** 2;
      xy = xy / n - (sx * sy) / (n * n);
      const diagonal =
        Math.abs(xy) > 0.76 * Math.sqrt(xx * yy) &&
        rw > w * 0.23 &&
        rh > h * 0.14 &&
        coverage > 0.055 &&
        coverage < 0.46;
      const repeated =
        repeat > n * 0.65 &&
        rw > w * 0.07 &&
        rh > h * 0.045 &&
        coverage > 0.055 &&
        coverage < 0.58;
      if (!repeated && !diagonal) {
        if (rw > w * 0.25 && rh > h * 0.055 && coverage < 0.5) uncertain = true;
        continue;
      }
      // Require multiple distinct strokes. A thin rule, a rectangular fill
      // or a uniform line in a plot is not a watermark.
      let multi = 0;
      for (let y = t; y <= bottom; y++) {
        let runs = 0,
          prev = false;
        for (let x = l; x <= right; x++) {
          const hit =
            !!pixels[y * w + x] && similar(d, (y * w + x) * 4, r, g, b, 14);
          if (hit && !prev) runs++;
          prev = hit;
        }
        if (runs >= 3) multi++;
      }
      if (
        multi < rh * 0.12 ||
        (!repeated && (bg === 0 || Math.max(r, g, b) - Math.min(r, g, b) > 40))
      ) {
        uncertain = true;
        continue;
      }
      const color =
        0x1000000 +
        (Math.round(r) << 16) +
        (Math.round(g) << 8) +
        Math.round(b);
      let painted = 0,
        protectedCount = 0;
      for (const i of points)
        if (similar(d, i * 4, r, g, b, 15)) {
          const x = i % w,
            y = Math.floor(i / w);
          // Require paper near each stroke. Do not make white cutouts in
          // colored figures, even when a logo crosses a diagram.
          let paper = false;
          for (const delta of [step, step * 2]) {
            for (const j of [
              i - delta,
              i + delta,
              i - delta * w,
              i + delta * w,
            ]) {
              if (
                j >= 0 &&
                j < pixels.length &&
                Math.abs((j % w) - x) <= delta &&
                distance(d, j * 4, bg) < 10
              )
                paper = true;
            }
          }
          if (!paper) {
            protectedCount++;
            continue;
          }
          painted++;
          for (let a = Math.max(0, y - 2); a <= Math.min(h - 1, y + 2); a++)
            for (let z = Math.max(0, x - 2); z <= Math.min(w - 1, x + 2); z++)
              mask[a * w + z] = color;
        }
      if (painted) found = true;
      if (protectedCount > n * 0.015) uncertain = true;
    }
  }
  return { found, uncertain, mask, bg };
}

export function liftMarks(c, probe, plan, turn = 0) {
  const { bg, mask } = plan;
  const ctx = c.getContext("2d"),
    w = c.width,
    h = c.height;
  const { width: pw, height: ph } = probe;
  // Bound scratch space on large scans. Keep foreground strokes and
  // illustration colors even inside a confirmed region.
  for (let top = 0; top < h; top += 128) {
    const image = ctx.getImageData(0, top, w, Math.min(128, h - top)),
      d = image.data;
    for (let j = 0; j < image.height; j++)
      for (let x = 0; x < w; x++) {
        const a = (x + 0.5) / w,
          y = (top + j + 0.5) / h;
        const u = turn === 0 ? a : turn === 1 ? y : turn === 2 ? 1 - a : 1 - y;
        const v = turn === 0 ? y : turn === 1 ? 1 - a : turn === 2 ? 1 - y : a;
        const idx = mask[Math.floor(v * ph) * pw + Math.floor(u * pw)];
        if (!idx) continue;
        const k = (j * w + x) * 4,
          r = (idx >> 16) & 255,
          g = (idx >> 8) & 255,
          b = idx & 255;
        const strength = distance(d, k, bg),
          target = bg ? 255 - Math.min(r, g, b) : Math.max(r, g, b);
        if (strength < 3 || strength > target + 10) continue;
        const factor = strength / target;
        if (
          Math.abs(d[k] - bg - (r - bg) * factor) > 12 ||
          Math.abs(d[k + 1] - bg - (g - bg) * factor) > 12 ||
          Math.abs(d[k + 2] - bg - (b - bg) * factor) > 12
        )
          continue;
        d[k] = d[k + 1] = d[k + 2] = bg;
      }
    ctx.putImageData(image, 0, top);
  }
}
