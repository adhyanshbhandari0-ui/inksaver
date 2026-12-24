import { classify, LINE } from "./diagrams.js?v=scan1";

// Photographed paper has a slowly varying midtone field with sparse dark strokes.
// Sample at a fixed fraction of page size so previews and exports agree.
function paperStats({ data: d, width: w, height: h }) {
  const stride = Math.max(1, Math.round(Math.min(w, h) / 200));
  let mid = 0,
    smooth = 0,
    strokes = 0,
    vivid = 0,
    dark = 0,
    total = 0;
  for (let y = stride; y < h - stride; y += stride) {
    for (let x = stride; x < w - stride; x += stride) {
      const i = (y * w + x) * 4,
        r = d[i],
        g = d[i + 1],
        b = d[i + 2];
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      total++;
      if (chroma > 53) vivid++;
      if (g < 65) dark++;
      if (chroma < 46 && g >= 78 && g <= 218) {
        mid++;
        if (
          Math.abs(g - d[i + stride * 4 + 1]) < 13 &&
          Math.abs(g - d[i + stride * w * 4 + 1]) < 13
        )
          smooth++;
      }
      if (
        g < 120 &&
        Math.max(
          Math.min(d[i - stride * 4 + 1], d[i + stride * 4 + 1]),
          Math.min(d[i - stride * w * 4 + 1], d[i + stride * w * 4 + 1]),
        ) -
          g >
          34
      )
        strokes++;
    }
  }
  const paper =
    mid > total * 0.31 &&
    smooth > mid * 0.58 &&
    dark < total * 0.16 &&
    vivid < total * 0.12 &&
    strokes > total * 0.002;
  return { paper, mayHaveDiagram: vivid > total * 0.002 };
}

export function cleanScan(frame, force, monochrome, colorProbe) {
  const { paper, mayHaveDiagram } = paperStats(frame);
  if (!force && !paper) return false;
  // Reuse the diagram detector for colored figures on otherwise muted paper.
  const probe = mayHaveDiagram ? colorProbe() : null;
  const regions =
    probe && classify(probe.pixels, probe.w, probe.h, false, false);
  let colored = false;
  const { data: d, width: w, height: h } = frame;
  const gray = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < gray.length; i++, j += 4)
    gray[i] = (3 * d[j] + 4 * d[j + 1] + d[j + 2]) >> 3;
  const radius = Math.max(5, Math.round(Math.min(w, h) * 0.009));
  const step = Math.max(2, Math.round(radius * 0.38));
  // A rolling two-dimensional mean uses only one row of extra sums.
  // Ignore bright scanner padding when estimating the paper inside the photo.
  const sums = new Int32Array(w),
    counts = new Int32Array(w);
  function row(y, sign) {
    if (y < 0 || y >= h) return;
    for (let x = 0, i = y * w; x < w; x++, i++) {
      if (paper && gray[i] > 230) continue;
      sums[x] += sign * gray[i];
      counts[x] += sign;
    }
  }
  for (let y = 0; y < radius; y++) row(y, 1);
  for (let y = 0; y < h; y++) {
    row(y + radius, 1);
    row(y - radius - 1, -1);
    let sum = 0,
      count = 0;
    for (let x = 0; x < Math.min(radius, w); x++) {
      sum += sums[x];
      count += counts[x];
    }
    for (let x = 0, i = y * w; x < w; x++, i++) {
      if (x + radius < w) {
        sum += sums[x + radius];
        count += counts[x + radius];
      }
      if (x > radius) {
        sum -= sums[x - radius - 1];
        count -= counts[x - radius - 1];
      }
      if (
        regions &&
        regions[
          Math.floor(((y + 0.5) * probe.h) / h) * probe.w +
            Math.floor(((x + 0.5) * probe.w) / w)
        ] === LINE
      ) {
        const k = i * 4;
        if (
          Math.max(d[k], d[k + 1], d[k + 2]) -
            Math.min(d[k], d[k + 1], d[k + 2]) >
          35
        ) {
          if (monochrome) d[k] = d[k + 1] = d[k + 2] = gray[i];
          else colored = true;
          continue;
        }
      }
      const v = gray[i],
        paper = sum / (count || 1);
      let out = 255;
      if (v < 36) out = 0;
      else if (v < paper * 0.885) {
        let depth = paper - v;
        // A shadow boundary is brighter on just one side. Pen strokes
        // usually have paper on both sides, in at least one direction.
        if (x >= step && x + step < w && y >= step && y + step < h) {
          const a = i - step * w,
            b = i + step * w;
          const ridge =
            Math.max(
              Math.min(gray[i - step], gray[i + step]),
              Math.min(gray[a], gray[b]),
              Math.min(gray[a - step], gray[b + step]),
              Math.min(gray[a + step], gray[b - step]),
            ) - v;
          depth = Math.min(depth, Math.max(ridge * 1.35, depth - paper * 0.16));
        }
        const strength = (depth / Math.max(40, paper) - 0.115) / 0.34;
        out = 255 - 17 * Math.max(0, Math.min(15, Math.round(15 * strength)));
      }
      d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = out;
    }
  }
  frame.scanGray = !colored;
  return true;
}
