// Class notes: preserve solid graphics and invert thin marks per channel.
// Work at a fixed scale so detection is consistent across preview and export.
function protection(canvas) {
  const scale = Math.min(1, 480 / Math.max(canvas.width, canvas.height));
  const probe = document.createElement("canvas");
  const w = (probe.width = Math.max(1, Math.round(canvas.width * scale))),
    h = (probe.height = Math.max(1, Math.round(canvas.height * scale)));
  const ctx = probe.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(canvas, 0, 0, w, h);
  const mask = ctx.getImageData(0, 0, w, h),
    d = mask.data;
  const stride = w + 1,
    sum = new Uint32Array(stride * (h + 1));
  let dark = 0,
    edges = 0,
    edgeDark = 0;
  for (let y = 0; y < h; y++) {
    let count = 0;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4,
        v = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      if (v < 32) dark++;
      if (x < 4 || y < 4 || x >= w - 4 || y >= h - 4) {
        edges++;
        if (v < 42) edgeDark++;
      }
      if (v > 36) count++;
      sum[(y + 1) * stride + x + 1] = sum[y * stride + x + 1] + count;
    }
  }
  if (dark < w * h * 0.34 || edgeDark < edges * 0.35) return null;
  const density = new Uint8ClampedArray(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const a = Math.max(0, x - 8),
        b = Math.min(w, x + 9),
        u = Math.max(0, y - 8),
        v = Math.min(h, y + 9);
      const n =
        sum[v * stride + b] -
        sum[u * stride + b] -
        sum[v * stride + a] +
        sum[u * stride + a];
      density[y * w + x] = ((255 * n) / ((b - a) * (v - u)) - 155) * 5;
    }
  // A 9x9 maximum is exactly two one-dimensional passes.
  const horizontal = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let max = 0;
      for (let i = Math.max(0, x - 4); i <= Math.min(w - 1, x + 4); i++)
        max = Math.max(max, density[y * w + i]);
      horizontal[y * w + x] = max;
    }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let max = 0;
      for (let j = Math.max(0, y - 4); j <= Math.min(h - 1, y + 4); j++)
        max = Math.max(max, horizontal[j * w + x]);
      d[4 * (y * w + x)] = max;
    }
  ctx.putImageData(mask, 0, 0);
  const full = document.createElement("canvas");
  full.width = canvas.width;
  full.height = canvas.height;
  const dst = full.getContext("2d");
  dst.drawImage(probe, 0, 0, full.width, full.height);
  const result = dst.getImageData(0, 0, full.width, full.height).data;
  full.width = 1;
  return result;
}
const curve = Uint8Array.from({ length: 256 }, (_, i) =>
  Math.round(255 * (1 - (Math.max(0, i - 8) / 247) ** 0.76)),
);
export function classNotes(canvas) {
  const keep = protection(canvas);
  if (!keep) return;
  const ctx = canvas.getContext("2d"),
    image = ctx.getImageData(0, 0, canvas.width, canvas.height),
    d = image.data;
  for (let i = 0; i < d.length; i += 4) {
    const a = keep[i] / 255;
    if (a === 1) continue;
    for (let k = i; k < i + 3; k++) d[k] = a * d[k] + (1 - a) * curve[d[k]];
  }
  ctx.putImageData(image, 0, 0);
  return image;
}
