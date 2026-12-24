// Analyze at preview scale so exporting a higher resolution doesn't change
// which strokes belong to a diagram. The original pixels supply the colors.
export const PAPER = 1,
  LINE = 2,
  BANNER = 3,
  TITLE = 4,
  PEN = 5;
export function classify(pixels, w, h, board, navy) {
  const size = w * h,
    mask = new Uint8Array(size);
  const sum = new Uint32Array((w + 1) * (h + 1)),
    stride = w + 1;
  const light = new Uint8Array(size),
    colors = new Uint8Array(size);
  const unit = Math.max(0.25, Math.min(w, h) / 450);
  for (let y = 0, i = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++, i++) {
      const k = i * 4,
        r = pixels[k],
        g = pixels[k + 1],
        b = pixels[k + 2];
      const low = Math.min(r, g, b),
        high = Math.max(r, g, b);
      if (low > 209) row++;
      sum[(y + 1) * stride + x + 1] = sum[y * stride + x + 1] + row;
      light[i] = high;
      if (high - low > 38) colors[i] = r >= g && r >= b ? 1 : g >= b ? 2 : 3;
    }
  }
  function density(i, r) {
    const y = Math.floor(i / w),
      x = i - y * w;
    const l = Math.max(0, x - r),
      a = Math.max(0, y - r),
      b = Math.min(h, y + r + 1),
      u = Math.min(w, x + r + 1);
    return (
      (sum[b * stride + u] -
        sum[b * stride + l] -
        sum[a * stride + u] +
        sum[a * stride + l]) /
      ((u - l) * (b - a))
    );
  }
  const radius = Math.max(3, Math.round(10 * unit));
  const kind = new Uint8Array(size);
  for (let i = 0; i < size; i++) {
    const white = density(i, radius);
    if (!board || white > 0.46) {
      if (colors[i]) kind[i] = 1;
      if (white > 0.58) mask[i] = PAPER;
    } else if (light[i] > 92) kind[i] = 2;
  }
  // Connected line drawings span much more of the page than individual
  // letters. Measure their extent, thickness and color distribution.
  const queue = new Int32Array(size);
  for (let seed = 0; seed < size; seed++) {
    const type = kind[seed];
    if (!type) continue;
    let left = w,
      right = 0,
      top = h,
      bottom = 0,
      thick = 0,
      white = 0,
      red = 0,
      green = 0,
      blue = 0;
    let n = 1;
    queue[0] = seed;
    kind[seed] = 0;
    for (let j = 0; j < n; j++) {
      const i = queue[j],
        y = Math.floor(i / w),
        x = i - y * w;
      left = Math.min(x, left);
      right = Math.max(x, right);
      top = Math.min(y, top);
      bottom = Math.max(y, bottom);
      if (colors[i] === 1) red++;
      else if (colors[i] === 2) green++;
      else if (colors[i] === 3) blue++;
      else if (light[i] > 205) white++;
      if (
        x > 2 &&
        y > 2 &&
        x < w - 3 &&
        y < h - 3 &&
        colors[i] &&
        colors[i - 3] &&
        colors[i + 3] &&
        colors[i - 3 * w] &&
        colors[i + 3 * w]
      )
        thick++;
      for (let a = Math.max(0, y - 1); a <= Math.min(h - 1, y + 1); a++)
        for (let b = Math.max(0, x - 1); b <= Math.min(w - 1, x + 1); b++) {
          const next = a * w + b;
          if (kind[next] === type) {
            kind[next] = 0;
            queue[n++] = next;
          }
        }
    }
    const width = right - left + 1,
      height = bottom - top + 1;
    const area = width * height,
      fill = n / area;
    let flag = 0;
    if (type === 1) {
      if (thick > n * 0.12 || (height > h * 0.18 && width > w * 0.04))
        flag = LINE;
      else flag = PAPER;
    } else if (
      width > height * 2.1 &&
      height > h * 0.044 &&
      fill > 0.84 &&
      Math.max(red, green, blue) > n * 0.66 &&
      white > n * 0.02
    )
      flag = BANNER;
    else if (
      navy &&
      red > 0.85 * n &&
      height < h * 0.2 &&
      width < w * 0.12 &&
      top < h * 0.35
    )
      flag = TITLE;
    else if (
      height > h * 0.14 &&
      width > w * 0.046 &&
      fill < 0.44 &&
      red + green + blue > n * 0.54
    )
      flag = LINE;
    if (
      type === 2 &&
      !flag &&
      !navy &&
      height > h * 0.14 &&
      width > w * 0.06 &&
      thick > n * 0.18 &&
      fill > 0.3 &&
      white < n * 0.15
    )
      flag = LINE;
    if (
      type === 2 &&
      !flag &&
      left < w * 0.16 &&
      width > h * 0.048 &&
      width < h * 0.13 &&
      height > width * 0.8 &&
      height < width * 1.25 &&
      fill > 0.65 &&
      white > n * 0.01 &&
      Math.max(red, blue) > n * 0.72
    )
      flag = BANNER;
    if (flag) for (let j = 0; j < n; j++) mask[queue[j]] = flag;
  }
  // Find the printed option badges even if a tick protrudes from one.
  if (board && !navy && sum[sum.length - 1] < size * 0.04) {
    const bound = Math.floor(w * 0.125);
    for (let y = 0; y < h; y++) {
      let start = -1,
        last = -1,
        blue = 0;
      for (let x = 0; x < bound; x++) {
        const i = y * w + x;
        if (colors[i] === 3 && pixels[i * 4 + 2] > 145 && pixels[i * 4] < 92) {
          if (start < 0) start = x;
          last = x;
          blue++;
        }
      }
      if (
        start >= 0 &&
        blue > h * 0.014 &&
        last - start < h * 0.12 &&
        last < bound - 1
      )
        for (let x = start; x <= last; x++) mask[y * w + x] = BANNER;
    }
  }
  // A saturated pen may cross a printed drawing. Compare its color
  // to its immediate neighbors instead of darkening the whole drawing.
  const redPen = new Uint8Array(size);
  let penOnWhite = 0;
  for (let i = 0; i < size; i++) {
    const k = i * 4;
    if (
      pixels[k] > 185 &&
      pixels[k + 1] < 112 &&
      (pixels[k + 2] < 55 || pixels[k + 2] > 170)
    ) {
      redPen[i] = 1;
      if (density(i, radius) > 0.58) penOnWhite++;
    }
  }
  if (penOnWhite < Math.max(10, size * 0.00018)) return mask;
  const range = Math.max(3, Math.round(5 * unit));
  for (let y = range; y < h - range; y++)
    for (let x = range; x < w - range; x++) {
      const i = y * w + x;
      if (!redPen[i] || sum[sum.length - 1] < size * 0.07 || mask[i] === BANNER)
        continue;
      let count = 0;
      for (let b = y - range; b <= y + range; b++)
        for (let a = x - range; a <= x + range; a++) count += redPen[b * w + a];
      if (count < 0.5 * (2 * range + 1) ** 2) {
        for (let b = y - 1; b <= y + 1; b++)
          for (let a = x - 1; a <= x + 1; a++) mask[b * w + a] = PEN;
      }
    }
  return mask;
}
