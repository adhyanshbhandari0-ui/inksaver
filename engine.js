import { analyzeMarks, applyMarks } from "./pdfmarks.js?v=wide1";
import {
  fingerprint,
  scanMask,
  liftMarks,
  sampleSize,
} from "./scanmarks.js?v=wide1";
import { removeCorner } from "./watermark.js?v=wide1";
import {
  classify,
  PAPER,
  LINE,
  BANNER,
  TITLE,
  PEN,
} from "./diagrams.js?v=wide1";
import { cleanScan } from "./scans.js?v=wide1";
import { classNotes } from "./notes.js?v=wide1";
import {
  PDFDocument,
  degrees,
  PDFName,
  PDFArray,
  decodePDFRawStream,
} from "./pdf/lib.js";
import * as js from "./pdf/pdf.min.mjs";
import { zipSync } from "./zip.js";
const base = new URL("./pdf/", import.meta.url).href;
js.GlobalWorkerOptions.workerSrc = base + "pdf.worker.min.mjs";
const pdf = (data) =>
  js.getDocument({
    data: data.slice(),
    isEvalSupported: false,
    standardFontDataUrl: base + "standard_fonts/",
    cMapUrl: base + "cmaps/",
    cMapPacked: true,
    wasmUrl: base + "wasm/",
    useSystemFonts: true,
  }).promise;
const canvas = (w, h) =>
  Object.assign(document.createElement("canvas"), {
    width: Math.max(1, Math.round(w)),
    height: Math.max(1, Math.round(h)),
  });
const blob = (c, t = "image/png", quality = 0.98) =>
  new Promise((resolve, reject) =>
    c.toBlob(
      (b) =>
        b ? resolve(b) : reject(Error("Image too large for this device.")),
      t,
      quality,
    ),
  );
const rgb = (h) =>
  h
    ?.slice(1)
    .match(/../g)
    .map((x) => parseInt(x, 16));
const paint = (h) =>
  rgb(h)
    .map((v) => (v / 255).toFixed(5))
    .join(" ");
const original = { mode: "original" };
const sources = [],
  pages = [];
let meta;
export function close() {
  for (const f of sources) f.doc?.loadingTask.destroy();
  pages.length = sources.length = 0;
  rasters.clear();
  used = 0;
  meta = null;
}
async function images(file, ext) {
  if (["tif", "tiff"].includes(ext)) {
    const { default: t } = await import("./tiff.js"),
      raw = await file.arrayBuffer(),
      ifds = t.decode(raw),
      out = [];
    for (const i of ifds) {
      t.decodeImage(raw, i);
      const c = canvas(i.width, i.height);
      c.getContext("2d").putImageData(
        new ImageData(new Uint8ClampedArray(t.toRGBA8(i)), i.width, i.height),
        0,
        0,
      );
      out.push(await createImageBitmap(c));
    }
    return out;
  }
  try {
    return [await createImageBitmap(file)];
  } catch (e) {
    if (!["heic", "heif"].includes(ext))
      throw Error("Cannot decode this image. Try a PNG or JPEG.");
    const { heicTo } = await import("./heic.js");
    return [
      await createImageBitmap(await heicTo({ blob: file, type: "image/png" })),
    ];
  }
}
export async function add(file) {
  if (!file)
    file = new File(
      [await (await fetch("./sample.pdf")).blob()],
      "Ocean currents.pdf",
    );
  const ext = file.name.split(".").pop().toLowerCase();
  let f = { file, index: sources.length },
    list = [];
  if (["pdf", "ppt", "pptx"].includes(ext)) {
    const data =
      ext === "pdf"
        ? new Uint8Array(await file.arrayBuffer())
        : await (await import("./office/convert.js")).convert(file);
    f.doc = await pdf(data);
    f.editable = await PDFDocument.load(data, { updateMetadata: false }).catch(
      () => null,
    );
    for (let n = 0; n < f.doc.numPages; n++) {
      const pg = await f.doc.getPage(n + 1),
        v = pg.getViewport({ scale: 1 });
      list.push({ f, n, w: v.width, h: v.height });
    }
  } else {
    const pics = await images(file, ext);
    list = pics.map((im, n) => ({
      f,
      n,
      im,
      w: im.width * 0.75,
      h: im.height * 0.75,
    }));
  }
  if (!list.length) throw Error("No readable pages found.");
  if (!meta) meta = { id: crypto.randomUUID(), files: [], n: 0, warn: [] };
  meta.files.push({
    name: file.name,
    start: pages.length,
    n: list.length,
    sizes: f.doc ? null : list.map((p) => [p.im.width, p.im.height]),
  });
  sources.push(f);
  for (const p of list) {
    pages.push(p);
    meta.n++;
    if (p.im) meta.warn.push(meta.n);
  }
  return structuredClone(meta);
}
function dimensions(p, edit) {
  const b = edit?.box;
  if (!b && edit?.turn % 2) return [p.h, p.w];
  return b ? [(b[2] - b[0]) * 0.75, (b[3] - b[1]) * 0.75] : [p.w, p.h];
}
async function draw(p, edit, max) {
  const [w, h] = dimensions(p, edit),
    s = max ? max / Math.max(w, h) : 1 / 0.75;
  const c = canvas(w * s, h * s),
    ctx = c.getContext("2d", { willReadFrequently: true });
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, c.width, c.height);
  if (p.im) {
    const turn = edit?.turn || 0,
      [x, y] = edit?.box || [0, 0],
      { width: a, height: b } = p.im;
    ctx.scale(s * 0.75, s * 0.75);
    ctx.translate(
      (turn === 1 || turn === 2 ? (turn === 1 ? b : a) : 0) - x,
      (turn === 2 || turn === 3 ? (turn === 2 ? b : a) : 0) - y,
    );
    ctx.rotate((turn * Math.PI) / 2);
    ctx.drawImage(p.im, 0, 0);
  } else {
    const page = await p.f.doc.getPage(p.n + 1);
    await page.render({
      canvasContext: ctx,
      viewport: page.getViewport({
        scale: s,
        rotation: (page.rotate + 90 * (edit?.turn || 0)) % 360,
      }),
    }).promise;
    page.cleanup();
  }
  return c;
}
export async function thumb(id, edit, large) {
  return (await draw(pages[id], edit, large ? 1800 : 240)).toDataURL();
}
function ink(c) {
  const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
  let n = 0;
  for (let i = 0; i < d.length; i += 4)
    n += 255 - (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114);
  return n / (d.length / 4);
}
// Build a small coverage map. Writing has paper between strokes, whereas
// pictures and filled shapes cover most of a neighbourhood. Grow only from
// dense interiors so fine lines next to a photograph retain their color.
// A navy gradient can be brighter than the hair and clothes in an
// illustration. Separate its hue before measuring artwork density.
function navyBackground(r, g, b) {
  return r < 19 && g < 19 && b < 82 && b > Math.max(r, g) + 10;
}
function samplePage(c) {
  const scale = Math.min(1, 800 / Math.max(c.width, c.height));
  const probe = canvas(c.width * scale, c.height * scale);
  const { width: w, height: h } = probe;
  const ctx = probe.getContext("2d");
  ctx.drawImage(c, 0, 0, w, h);
  const pixels = ctx.getImageData(0, 0, w, h).data;
  return { probe, ctx, w, h, pixels };
}
function artworkMask(c, base, framed, clean, navy, highlighted, auto, board) {
  const { probe, ctx, w, h, pixels } = samplePage(c);
  const regions = auto ? classify(pixels, w, h, board, navy) : null;
  const stride = w + 1,
    area = new Uint32Array(stride * (h + 1));
  function integral(test) {
    for (let y = 0; y < h; y++) {
      let sum = 0;
      for (let x = 0; x < w; x++) {
        sum += test(y * w + x);
        area[(y + 1) * stride + x + 1] = area[y * stride + x + 1] + sum;
      }
    }
  }
  function coverage(x, y, r) {
    const a = Math.max(0, x - r),
      b = Math.min(w, x + r + 1),
      u = Math.max(0, y - r),
      v = Math.min(h, y + r + 1);
    return (
      (area[v * stride + b] -
        area[v * stride + a] -
        area[u * stride + b] +
        area[u * stride + a]) /
      ((b - a) * (v - u))
    );
  }
  integral((i) => {
    const k = i * 4;
    // Themed boards have gradients, watermarks and tinted highlights.
    // Count only substantial bright regions as printed illustrations.
    if (navy)
      return navyBackground(pixels[k], pixels[k + 1], pixels[k + 2]) ? 0 : 1;
    if (clean)
      return Math.max(pixels[k], pixels[k + 1], pixels[k + 2]) >
        (highlighted ? 155 : 85)
        ? 1
        : 0;
    return Math.max(
      Math.abs(pixels[k] - base[0]),
      Math.abs(pixels[k + 1] - base[1]),
      Math.abs(pixels[k + 2] - base[2]),
    ) > 36
      ? 1
      : 0;
  });
  const radius = Math.max(3, Math.round(Math.min(w, h) / 65));
  // Dense bold type inside a white inset leaves less paper visible.
  const minCoverage = framed ? 0.58 : navy ? 0.66 : 0.81;
  const core = new Uint8Array(w * h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      core[y * w + x] =
        coverage(x, y, radius) > minCoverage &&
        coverage(x, y, 2 * radius) > 0.56
          ? 1
          : 0;
  integral((i) => core[i]);
  // Reject isolated dense strokes such as the middle of a bold W. Bridge
  // small dark gaps (e.g. black lettering inside a colored heading).
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      core[y * w + x] = coverage(x, y, radius) > 0.22 ? 1 : 0;
  integral((i) => core[i]);
  const mask = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = 4 * (y * w + x);
      const fraction = coverage(x, y, radius + 2);
      mask.data[i] = 255 * Math.min(1, fraction * 9);
      mask.data[i + 1] =
        255 * Math.max(0, Math.min(1, (fraction - 0.57) * 3.5));
      mask.data[i + 3] = 255;
    }
  ctx.putImageData(mask, 0, 0);
  const full = canvas(c.width, c.height),
    dst = full.getContext("2d");
  dst.drawImage(probe, 0, 0, c.width, c.height);
  const result = dst.getImageData(0, 0, c.width, c.height).data;
  full.width = 1;
  return { result, regions, w, h };
}
function markPlan(p) {
  return (p.markPlan ??= analyzeMarks(p.f.editable?.getPage(p.n)));
}
function nativeMarks(p, item) {
  return item.style.removeMark && markPlan(p).found;
}
async function copyPage(out, p, item) {
  const [copy] = await out.copyPages(p.f.editable, [p.n]);
  if (nativeMarks(p, item)) applyMarks(copy, markPlan(p));
  return copy;
}
async function renderedSource(p, item, size) {
  if (!nativeMarks(p, item)) return draw(p, item.edit, size);
  // For pixel-based presets, render a temporary copy with the watermark
  // layer removed. Never mutate the input document or its PDF.js worker.
  const temp = await PDFDocument.create();
  temp.addPage(await copyPage(temp, p, item));
  const doc = await pdf(await temp.save());
  try {
    return await draw({ ...p, n: 0, f: { doc } }, item.edit, size);
  } finally {
    await doc.loadingTask.destroy();
  }
}

async function references(p) {
  const { f } = p;
  if (!f.doc || f.doc.numPages < 2) return [];
  if (!f.samples) {
    const last = f.doc.numPages - 1;
    const ids = new Set([
      0,
      Math.round(last / 3),
      Math.round((2 * last) / 3),
      last,
    ]);
    const subset = pages.filter((q) => q.f === f && ids.has(q.n));
    f.samples = (async () => {
      const samples = [];
      for (const q of subset) {
        try {
          const small = await draw(q, null, sampleSize);
          samples.push({ n: q.n, image: fingerprint(small) });
          small.width = 1;
        } catch {
          /* A failed reference cannot authorize a match. */
        }
      }
      return samples;
    })();
  }
  return (await f.samples).filter((x) => x.n !== p.n).map((x) => x.image);
}

async function cleanWatermark(c, item, report = {}) {
  const p = pages[item.id];
  if (!item.style.removeMark || !(await flatPage(p))) return false;
  const turn = item.edit?.turn || 0;
  const corner = removeCorner(c, turn);
  const probe = fingerprint(c, turn);
  const plan = scanMask(probe, await references(p));
  if (plan.found) liftMarks(c, probe, plan, turn);
  report.scanMark = !!plan.found;
  report.uncertain = plan.uncertain;
  return corner || !!plan.found;
}
function tint(c, style) {
  const frame = recolor(c, style);
  if (style.mode !== "max" || style.ink !== "mono") return frame;
  const ctx = c.getContext("2d");
  const output = frame || ctx.getImageData(0, 0, c.width, c.height);
  const d = output.data;
  for (let i = 0; i < d.length; i += 4)
    d[i] =
      d[i + 1] =
      d[i + 2] =
        0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  ctx.putImageData(output, 0, 0);
  return output;
}
function recolor(c, { mode, bg, fg, ink }) {
  if (mode === "original") return;
  const ctx = c.getContext("2d"),
    frame = ctx.getImageData(0, 0, c.width, c.height),
    d = frame.data;
  if (
    (mode === "scan" ||
      mode === "notes" ||
      (mode === "max" && ink !== "color")) &&
    cleanScan(frame, mode === "scan", mode === "scan" || ink === "mono", () =>
      samplePage(c),
    )
  ) {
    ctx.putImageData(frame, 0, 0);
    return frame;
  }
  let dark = 0,
    light = 0;
  const hist = new Uint32Array(4096);
  for (let i = 0; i < d.length; i += 16) {
    let v = (d[i] + d[i + 1] + d[i + 2]) / 3;
    if (v < 72) dark++;
    if (v > 220) light++;
    hist[(d[i] >> 4) * 256 + (d[i + 1] >> 4) * 16 + (d[i + 2] >> 4)]++;
  }
  // A white inset can outnumber the surrounding blackboard. In that
  // case use the frame color, so the artwork mask protects the inset.
  let peak = hist.indexOf(Math.max(...hist));
  const samples = d.length / 16;
  let framed = false;
  if (light > samples * 0.18 && dark > samples * 0.1) {
    const edge = new Uint32Array(4096);
    let n = 0;
    const { width: w, height: h } = c;
    function sample(x, y) {
      const i = (y * w + x) * 4;
      n++;
      if (Math.max(d[i], d[i + 1], d[i + 2]) < 80)
        edge[(d[i] >> 4) * 256 + (d[i + 1] >> 4) * 16 + (d[i + 2] >> 4)]++;
    }
    for (let x = 0; x < w; x++) {
      sample(x, 0);
      sample(x, h - 1);
    }
    for (let y = 0; y < h; y++) {
      sample(0, y);
      sample(w - 1, y);
    }
    const border = edge.indexOf(Math.max(...edge));
    if (edge[border] > n * 0.5 && hist[border] > samples * 0.09) {
      peak = border;
      framed = true;
    }
  }
  const common = hist[peak] > (d.length / 16) * 0.18;
  const board = framed || (common && dark > samples * 0.34),
    paper = common && light > (d.length / 16) * 0.5;
  const base = [(peak >> 8) * 16, ((peak >> 4) & 15) * 16, (peak & 15) * 16];
  if (!board && !paper && !["eco", "gray"].includes(mode)) return;
  // Class notes keeps its pen-color mapping on solid blackboards.
  // Patterned templates need the stronger paper cleanup instead.
  if (mode === "notes") {
    if (!board || (hist[0] > samples * 0.62 && light < samples * 0.016))
      return classNotes(c);
    mode = "max";
    ink = "color";
  }
  const clean = board && mode === "max";
  const navy = clean && base[2] >= 16 && base[2] > base[0] && base[2] > base[1];
  // Translucent marker strokes have broad midtone bands under bright text.
  let marker = 0;
  if (clean && !navy) {
    for (let i = 0; i < d.length; i += 16) {
      const hi = Math.max(d[i], d[i + 1], d[i + 2]);
      if (hi > 94 && hi < 146 && hi - Math.min(d[i], d[i + 1], d[i + 2]) > 45)
        marker++;
    }
  }
  const highlighted = marker > samples * 0.023 && light > samples * 0.016;
  const solid = hist[0] > samples * 0.62 && !highlighted;
  const auto = mode === "max" && (!ink || ink === "art");
  const protection =
    mode === "custom" || mode === "max"
      ? artworkMask(
          c,
          base,
          framed,
          clean && !solid,
          navy,
          highlighted,
          auto,
          board,
        )
      : null;
  const W = c.width,
    H = c.height;
  const back = rgb(bg),
    front = rgb(fg);
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i],
      g = d[i + 1],
      b = d[i + 2],
      v = 0.299 * r + 0.587 * g + 0.114 * b;
    if (mode === "gray") {
      d[i] = d[i + 1] = d[i + 2] = v;
      continue;
    }
    if (mode === "eco") {
      for (let j = 0; j < 3; j++)
        d[i + j] = v < 50 ? d[i + j] : 100 + d[i + j] * 0.608;
      continue;
    }
    let art = protection.result[i] / 255;
    let interior = protection.result[i + 1] / 255;
    if (auto) {
      const px = i / 4,
        y = Math.floor(px / W),
        x = px - y * W;
      const type =
        protection.regions[
          Math.floor(((y + 0.5) * protection.h) / H) * protection.w +
            Math.floor(((x + 0.5) * protection.w) / W)
        ];
      const hi = Math.max(r, g, b),
        lo = Math.min(r, g, b);
      if (type === PEN && r > g + 26 && (r > b + 24 || b > g + 75)) {
        d[i] = d[i + 1] = d[i + 2] = Math.max(0, 255 - (r - g) * 1.7);
        continue;
      }
      if (
        type !== BANNER &&
        (type === PAPER || !board || light > samples * 0.14) &&
        (interior > 0.9 || !board) &&
        lo > 191 &&
        hi - lo < 55 &&
        (r - g > 11 || hi - lo < 22)
      ) {
        d[i] = d[i + 1] = d[i + 2] = 255;
        continue;
      }
      if (type === LINE && hi - lo > 30 && (!board || hi > 80)) continue;
      if (type === BANNER) {
        // A white glyph on a colored title bar becomes black on paper.
        const pen = r > 155 && g > 120 && b < 100;
        d[i] =
          d[i + 1] =
          d[i + 2] =
            pen ? 0 : 255 - Math.min(255, Math.max(0, (lo - 48) * 1.42));
        continue;
      }
      if (
        type === TITLE ||
        (navy && y < H * 0.35 && r > 140 && g > 105 && b < 90)
      ) {
        art = interior = 0;
      }
      if (navy && y < H * 0.35 && navyBackground(r, g, b)) {
        d[i] = d[i + 1] = d[i + 2] = 255;
        continue;
      }
      if (type === PAPER && (!board || interior > 0.82 || hi - lo > 50)) {
        // Saturated thin strokes on white insets are annotations.
        const value = lo > 207 ? 255 : Math.max(0, (lo - 54) * 1.62);
        d[i] = d[i + 1] = d[i + 2] = value;
        continue;
      }
      if (!board && !art) {
        d[i] =
          d[i + 1] =
          d[i + 2] =
            lo > 207 ? 255 : Math.max(0, (lo - 65) * 1.7);
        continue;
      }
    }
    if (interior === 1) continue;
    if (
      navy &&
      (navyBackground(r, g, b) || (r < 26 && g < 26 && b > 22 && b < 85))
    ) {
      d[i] = d[i + 1] = d[i + 2] = 255;
      continue;
    }
    if (navy && (art > 0 || (!auto && r > 145 && g > 100 && b < 80))) continue;
    if (!board && Math.max(r, g, b) - Math.min(r, g, b) > 40) continue;
    let t = board
      ? Math.max(
          (r - base[0]) / (255 - base[0]),
          (g - base[1]) / (255 - base[1]),
          (b - base[2]) / (255 - base[2]),
        )
      : 1 - v / 255;
    if (clean) {
      const high = Math.max(r, g, b);
      // Ignore dark red/blue theme textures. Keep saturated thin pen
      // strokes, even if a channel has low luminance.
      const floor =
        highlighted && high - Math.min(r, g, b) > 24
          ? 145
          : solid
            ? 13
            : Math.min(82, 60 + (high - v) * 0.28);
      t = Math.max(0, Math.min(1, (high - floor) / (226 - floor)));
      if (
        ink === "color" &&
        high - Math.min(r, g, b) > 36 &&
        high > 85 &&
        !art
      ) {
        // Preserve the hue of colored handwriting on white paper.
        const factor = Math.min(1, 118 / Math.max(1, v));
        for (let j = 0; j < 3; j++)
          d[i + j] = 255 + (d[i + j] * factor - 255) * t;
        continue;
      }
    }
    if (t < 0.065) t = 0;
    // Feather the outer edge against the new paper color without inverting
    // anti-aliased pixels. Keep shadow detail inside the illustration.
    const opacity = Math.max(
      interior,
      Math.min(1, Math.max(0, (t - 0.04) / 0.27)),
    );
    for (let j = 0; j < 3; j++) {
      const a = back?.[j] ?? (board ? 0 : 255),
        b = front?.[j] ?? (board ? 255 : 0);
      const writing = a + (b - a) * t;
      const graphic = a + (d[i + j] - a) * opacity;
      d[i + j] = writing + (graphic - writing) * art;
    }
  }
  ctx.putImageData(frame, 0, 0);
  return frame;
}
// Tokenize content streams without interpreting literal strings as drawing commands.
function rewrite(pg, style) {
  const { bg, fg } = style,
    contents = pg.node.Contents(),
    ctx = pg.doc.context;
  if (!contents) return false;
  const streams =
    contents instanceof PDFArray
      ? contents.asArray().map((r) => ctx.lookup(r))
      : [contents];
  let text = "";
  for (const item of streams) {
    const bytes = decodePDFRawStream(item).decode();
    for (let i = 0; i < bytes.length; i += 16384)
      text += String.fromCharCode(...bytes.subarray(i, i + 16384));
    text += "\n";
  }
  const { x, y, width: w, height: h } = pg.getCropBox();
  let out = bg
      ? "q " + paint(bg) + " rg " + [x, y, w, h].join(" ") + " re f Q\n"
      : "",
    last = 0,
    first = true,
    rect = false,
    changed = false;
  const token =
    /%[^\r\n]*|\(|<<|<[^>]*>|\/[^\s()<>\[\]\/%]*|[^\s()<>\[\]\/%]+/g;
  let m,
    nums = [],
    corners = new Set(),
    inText = false;
  while ((m = token.exec(text))) {
    const op = m[0];
    if (op === "(") {
      let n = 1,
        i = token.lastIndex;
      for (; i < text.length && n; i++) {
        if (text[i] === "\\") i++;
        else if (text[i] === "(") n++;
        else if (text[i] === ")") n--;
      }
      token.lastIndex = i;
      continue;
    }
    if (op === "BI") return false;
    if (op.startsWith("%")) continue;
    if (Number.isFinite(+op)) {
      nums.push(+op);
      continue;
    }
    if (op === "re")
      rect =
        Math.abs(nums.at(-2)) >= w * 0.95 && Math.abs(nums.at(-1)) >= h * 0.95;
    if (["m", "c", "n"].includes(op)) {
      rect = false;
      corners.clear();
    }
    if (op === "m" || op === "l") {
      const a = nums.at(-2),
        b = nums.at(-1);
      const edge = (v, start, len) =>
        Math.abs(v - start) < 1 ? 0 : Math.abs(v - start - len) < 1 ? 1 : null;
      const ex = edge(a, x, w),
        ey = edge(b, y, h);
      if (ex === null || ey === null) corners.clear();
      else corners.add(ex + 2 * ey);
      rect = corners.size === 4;
    }
    if (op === "BT") inText = true;
    if (op === "ET") inText = false;
    if (inText && fg && ["rg", "g", "k", "sc", "scn"].includes(op)) {
      out += text.slice(last, token.lastIndex) + " " + paint(fg) + " rg ";
      last = token.lastIndex;
    }
    const background =
      first &&
      rect &&
      bg &&
      ["f", "F", "f*", "B", "B*", "b", "b*"].includes(op);
    if (background || (op === "BT" && fg) || (op === "ET" && fg)) {
      out +=
        text.slice(last, m.index) +
        (background
          ? "q " + paint(bg) + " rg " + op + " Q"
          : op === "BT"
            ? "q BT " + paint(fg) + " rg " + paint(fg) + " RG"
            : "ET Q");
      last = token.lastIndex;
      if (background) changed = true;
    }
    if (["Do", "sh", "S", "s", "f", "F", "f*", "B", "B*", "BT"].includes(op)) {
      if (!rect || !["f", "F", "f*", "B", "B*", "b", "b*"].includes(op))
        first = false;
      rect = false;
      corners.clear();
    }
    nums = [];
  }
  out += text.slice(last);
  pg.node.set(
    PDFName.of("Contents"),
    ctx.register(ctx.flateStream(Uint8Array.from(out, (x) => x.charCodeAt(0)))),
  );
  return changed;
}
// Cache compressed pixels only for this editing session. Page IDs are stable
// across reorders. Layout changes do not change individual slide pixels.
const cacheLimit = (navigator.deviceMemory <= 4 ? 24 : 64) * 1024 * 1024;
const rasters = new Map();
let used = 0;
function cacheKey(item, compact) {
  return JSON.stringify([item.id, item.style, item.edit, compact]);
}
function remember(key, image) {
  const size = image.bytes.length;
  if (size > cacheLimit || rasters.has(key)) return;
  while (used + size > cacheLimit) {
    const oldest = rasters.keys().next().value;
    used -= rasters.get(oldest).bytes.length;
    rasters.delete(oldest);
  }
  used += size;
  rasters.set(key, image);
}
async function encode(c, frame, compact) {
  const { width, height } = c;
  const gray = frame?.scanGray === true;
  if (compact && !gray) {
    const image = await blob(c, "image/jpeg", 0.93);
    if (image.type === "image/jpeg") {
      c.width = 1;
      return {
        width,
        height,
        bytes: new Uint8Array(await image.arrayBuffer()),
        jpeg: true,
      };
    }
  }
  // The canvas is painted on opaque white. Encode RGB directly in the PDF's
  // native Flate format, avoiding a PNG encode, decode and second compression.
  if (typeof CompressionStream === "function") {
    const data = (frame || c.getContext("2d").getImageData(0, 0, width, height))
      .data;
    for (let i = 0, j = 0; i < data.length; i += 4) {
      data[j++] = data[i];
      if (gray) continue;
      data[j++] = data[i + 1];
      data[j++] = data[i + 2];
    }
    c.width = 1;
    const input = new Blob([data.subarray(0, width * height * (gray ? 1 : 3))]);
    const stream = input.stream().pipeThrough(new CompressionStream("deflate"));
    return {
      width,
      height,
      gray,
      bytes: new Uint8Array(await new Response(stream).arrayBuffer()),
    };
  }
  const bytes = new Uint8Array(await (await blob(c)).arrayBuffer());
  c.width = 1;
  return { width, height, bytes, png: true };
}
async function rasterPage(out, w, h, image) {
  const pg = out.addPage([w, h]);
  out.removePage(out.getPageCount() - 1);
  if (image.png) {
    pg.drawImage(await out.embedPng(image.bytes), {
      x: 0,
      y: 0,
      width: w,
      height: h,
    });
  } else {
    const ctx = out.context;
    const ref = ctx.register(
      ctx.stream(image.bytes, {
        Type: "XObject",
        Subtype: "Image",
        Width: image.width,
        Height: image.height,
        ColorSpace: image.gray ? "DeviceGray" : "DeviceRGB",
        BitsPerComponent: 8,
        Filter: image.jpeg ? "DCTDecode" : "FlateDecode",
      }),
    );
    const name = pg.node.newXObject("Image", ref);
    pg.node.addContentStream(
      ctx.register(
        ctx.stream("q " + w + " 0 0 " + h + " 0 0 cm " + name + " Do Q\n"),
      ),
    );
  }
  return pg;
}

async function pageFor(out, item, compact) {
  const p = pages[item.id],
    style = item.style,
    [w, h] = dimensions(p, item.edit);
  const key = cacheKey(item, compact),
    cached = rasters.get(key);
  if (cached) return rasterPage(out, w, h, cached);
  // For native PDF pages rotate only the copy. Raster pages are
  // already turned by the PDF.js viewport when they are painted.
  function rotateCopy(copy) {
    if (item.edit?.turn)
      copy.setRotation(
        degrees((copy.getRotation().angle + 90 * item.edit.turn + 360) % 360),
      );
    return copy;
  }
  let sourceSize = 0;
  if (p.f.editable && !["gray", "eco"].includes(style.mode)) {
    try {
      if (
        style.mode === "original" &&
        (!style.removeMark || nativeMarks(p, item) || !(await flatPage(p)))
      )
        return rotateCopy(await copyPage(out, p, item));
      const hasText = !(await flatPage(p));
      const src = p.f.editable.getPage(p.n);
      if (!hasText) {
        // Avoid upsampling a single slide-sized scan before printing.
        const objects = src.node
          .Resources()
          ?.lookup(PDFName.of("XObject"))
          ?.entries();
        if (objects?.length === 1) {
          const obj = src.doc.context.lookup(objects[0][1]).dict;
          const iw = obj.lookup(PDFName.of("Width"))?.asNumber(),
            ih = obj.lookup(PDFName.of("Height"))?.asNumber();
          if (Math.abs(iw / ih - p.w / p.h) < 0.005 && iw >= p.w * 0.75)
            sourceSize = Math.max(iw, ih);
        }
      }
      if (hasText && style.ink !== "mono" && style.mode !== "scan") {
        const copy = await copyPage(out, p, item);
        const replaced = rewrite(copy, style);
        if (replaced || ink(await draw(p, null, 100)) < 145)
          return rotateCopy(copy);
      }
    } catch (e) {
      console.warn("Using rendered page", e);
    }
  }
  const c = await renderedSource(
    p,
    item,
    p.im ? 0 : Math.min(5400, sourceSize || Math.max(w, h) * 3),
  );
  const removed = await cleanWatermark(c, item);
  if (!removed && style.mode === "original" && p.f.editable) {
    try {
      const copy = await copyPage(out, p, item);
      c.width = 1;
      return rotateCopy(copy);
    } catch (e) {
      console.warn("Using rendered original", e);
    }
  }
  const pixels = tint(c, style);
  const image = await encode(c, pixels, compact && style.mode !== "original");
  if (pages[item.id] === p) remember(key, image);
  return rasterPage(out, w, h, image);
}
function sheetGrid(first, layout) {
  const count = +layout.count,
    m = (+layout.margin * 72) / 25.4;
  const [a, b] = dimensions(pages[first.id], first.edit);
  let [w, h] = layout.paper === "a4" ? [595.28, 841.89] : [a, b];
  if (
    layout.orientation !== "auto" &&
    (layout.orientation === "portrait") !== w <= h
  )
    [w, h] = [h, w];
  if (Math.min(w, h) <= 2 * m)
    throw Error("Margins are too large for this sheet.");
  let cols = 1,
    best = 0;
  for (let j = 1; j <= count; j++)
    if (count % j === 0) {
      const k = Math.min((w - 2 * m) / j / a, ((h - 2 * m) * j) / count / b);
      if (k > best) {
        cols = j;
        best = k;
      }
    }
  const cw = (w - 2 * m) / cols,
    ch = ((h - 2 * m) * cols) / count;
  const plain = count === 1 && !m && w === a && h === b;

  return { w, h, cw, ch, cols, plain, m };
}
async function flatPage(p) {
  if (p.im) return true;
  if (!p.flat)
    p.flat = p.f.doc
      .getPage(p.n + 1)
      .then((pg) => pg.getTextContent())
      .then((data) => !data.items.some((t) => t.str?.trim()));
  return p.flat;
}
async function canPreviewDirectly(item) {
  if (nativeMarks(pages[item.id], item)) return false;
  return (
    item.style.mode === "original" ||
    item.style.ink === "mono" ||
    ["eco", "gray", "scan"].includes(item.style.mode) ||
    flatPage(pages[item.id])
  );
}
// Render just the visible sheet. Use the same grid and tint as the PDF.
// Editable text still uses the PDF rewrite path to respect embedded fonts.
async function sheetPreview(items, layout, size, cancelled) {
  const { w, h, cw, ch, cols, m } = sheetGrid(items[0], layout);
  const scale = size / Math.max(w, h);
  const sheet = canvas(w * scale, h * scale),
    ctx = sheet.getContext("2d");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, sheet.width, sheet.height);
  ctx.imageSmoothingQuality = "high";
  const direct = await Promise.all(items.map(canPreviewDirectly));
  const editable = items.filter((_, i) => !direct[i]);
  if (cancelled?.()) throw new DOMException("Preview superseded", "AbortError");
  // Share one PDF.js worker for all editable pages on the sheet.
  const vectors = editable.length
    ? await pdf(
        await make(editable, { count: 1, margin: 0, orientation: "auto" }),
      )
    : null;
  let vectorIndex = 0;
  try {
    for (const [j, item] of items.entries()) {
      if (cancelled?.())
        throw new DOMException("Preview superseded", "AbortError");
      const p = pages[item.id],
        [u, v] = dimensions(p, item.edit);
      const fit = Math.min(cw / u, ch / v);
      const width = u * fit,
        height = v * fit;
      const target = Math.max(960, Math.ceil(Math.max(width, height) * scale));
      let c;
      if (direct[j]) {
        c = await draw(p, item.edit, target);
        if (cancelled?.()) {
          c.width = 1;
          throw new DOMException("Preview superseded", "AbortError");
        }
        await cleanWatermark(c, item);
        tint(c, item.style);
      } else {
        c = await draw(
          { f: { doc: vectors }, n: vectorIndex++, w: u, h: v },
          null,
          target,
        );
      }
      ctx.drawImage(
        c,
        (m + (j % cols) * cw + (cw - width) / 2) * scale,
        (m + Math.floor(j / cols) * ch + (ch - height) / 2) * scale,
        width * scale,
        height * scale,
      );
      c.width = 1;
    }
  } finally {
    if (vectors) await vectors.loadingTask.destroy();
  }
  const image = await blob(sheet);
  sheet.width = 1;
  return image;
}
async function make(items, layout, progress = false) {
  const compact = progress && layout.quality === "compact";
  const out = await PDFDocument.create(),
    count = +layout.count,
    m = (+layout.margin * 72) / 25.4;
  // Allow rendering the next slide while the browser compresses this one.
  // Await in document order and avoid starting parallel large image jobs.
  let ahead = null,
    lastYield = 0;
  for (let i = 0; i < items.length; i += count) {
    const group = items.slice(i, i + count);
    const { w, h, cw, ch, cols, plain } = sheetGrid(group[0], layout);
    const sheet = plain ? null : out.addPage([w, h]);
    for (const [j, item] of group.entries()) {
      if (progress) {
        document.getElementById("task").textContent =
          "Preparing page " + (i + j + 1) + " of " + items.length;
        if (performance.now() - lastYield > 60) {
          await new Promise((r) => setTimeout(r, 0));
          lastYield = performance.now();
        }
      }
      const pending = ahead || pageFor(out, item, compact);
      const next = items[i + j + 1];
      ahead = null;
      if (
        next &&
        progress &&
        !pages[next.id].im &&
        !pages[item.id].im &&
        (navigator.deviceMemory ?? 4) >= 4 &&
        Math.max(pages[next.id].w, pages[next.id].h) <= 1440
      ) {
        ahead = pageFor(out, next, compact);
        ahead.catch(() => {}); // handled on the next iteration, even if it finishes first
      }
      const pg = await pending;
      if (plain) {
        out.addPage(pg);
        continue;
      }
      if (!pg.node.Contents()) continue;
      const { x, y, width: u, height: v } = pg.getCropBox(),
        r = (pg.getRotation().angle + 360) % 360;
      const [pw, ph] = r % 180 ? [v, u] : [u, v],
        s = Math.min(cw / pw, ch / ph);
      const matrix = {
        0: [1, 0, 0, 1, -x, -y],
        90: [0, -1, 1, 0, -y, u + x],
        180: [-1, 0, 0, -1, u + x, v + y],
        270: [0, 1, -1, 0, v + y, -x],
      }[r];
      const embed = await out.embedPage(
        pg,
        { left: x, bottom: y, right: x + u, top: y + v },
        matrix,
      );
      sheet.drawPage(embed, {
        x: m + (j % cols) * cw + (cw - pw * s) / 2,
        y: h - m - (Math.floor(j / cols) + 1) * ch + (ch - ph * s) / 2,
        xScale: s,
        yScale: s,
      });
    }
  }
  return out.save();
}
async function render(data, index = 0, size = 1400) {
  const doc = await pdf(data);
  try {
    return await draw(
      { f: { doc }, n: index, ...(await sizeOf(doc, index)) },
      null,
      size,
    );
  } finally {
    await doc.loadingTask.destroy();
  }
}
async function sizeOf(doc, i) {
  const v = (await doc.getPage(i + 1)).getViewport({ scale: 1 });
  return { w: v.width, h: v.height };
}
export async function savedPage(data, i) {
  return (await render(data, i, 1750)).toDataURL();
}
const zip = (files) =>
  new Response(zipSync(files, { level: 0 }), {
    headers: { "Content-Type": "application/zip" },
  });
const safe = (name) => name.replace(/[\\/:*?"<>|]/g, "_").slice(0, 140);
export async function request(path, body) {
  const action = path.split("/").pop();
  if (!["preview", "sheet", "export", "separate"].includes(action))
    return Response.json(await add(body));
  const { layout, format, save, autosave } = body;
  if (action === "preview") {
    const item = { ...body, id: body.page },
      p = pages[item.id],
      size = body.zoom > 125 ? 2200 : 1200;
    const a = await draw(p, item.edit, size);
    let b,
      report = {},
      removed = !!nativeMarks(p, item),
      scan = false;
    if (await canPreviewDirectly(item)) {
      b = canvas(a.width, a.height);
      b.getContext("2d", { willReadFrequently: true }).drawImage(a, 0, 0);
      removed = await cleanWatermark(b, item, report);
      scan = tint(b, item.style)?.scanGray !== undefined;
    } else
      b = await render(
        await make([item], { count: 1, margin: 0, orientation: "auto" }),
        0,
        size,
      );
    const start = ink(a);
    return Response.json({
      images: [a, b].map((c) => c.toDataURL().split(",")[1]),
      saving: start > 0.001 ? Math.round(100 * (1 - ink(b) / start)) : null,
      flat: await flatPage(p),
      removed,
      scanMark: !!report.scanMark,
      uncertain: !!(
        item.style.removeMark &&
        (report.uncertain || markPlan(p).uncertain)
      ),
      scan,
    });
  }
  if (action === "sheet")
    return new Response(
      await sheetPreview(
        body.pages,
        layout,
        body.zoom > 125 ? 2500 : 1500,
        body.cancelled,
      ),
    );
  const files = {},
    groups = new Map();
  for (const p of body.pages) {
    const i = pages[p.id].f.index,
      k = action === "separate" && !body.combine.includes(i) ? i : -1;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(p);
  }
  let result,
    saved = false,
    failed = false;
  for (const [k, list] of groups) {
    const data = await make(
        list,
        format && format !== "pdf"
          ? { ...layout, quality: "lossless" }
          : layout,
        true,
      ),
      n = Math.ceil(list.length / +layout.count);
    const name =
      save?.name ||
      body.names?.[Object.keys(files).length] ||
      (list.every((x) => pages[x.id].f === pages[list[0].id].f)
        ? pages[list[0].id].f.file.name.replace(/\.[^.]+$/, "")
        : "Combined");
    if (["png", "jpg"].includes(format)) {
      for (let i = 0; i < n; i++) {
        const p = list[i],
          src = pages[p.id],
          size =
            +layout.count === 1 && layout.paper === "original" && src.im
              ? Math.max(...dimensions(src, p.edit)) / 0.75
              : 3200;
        const image = await blob(
          await render(data, i, size),
          format === "png" ? "image/png" : "image/jpeg",
        );
        if (n === 1) return new Response(image);
        files[i + 1 + "." + format] = new Uint8Array(await image.arrayBuffer());
      }
      return zip(files);
    }
    if (save || autosave) {
      try {
        const library = await import("./storage.js?v=wide1");
        const indices = [...new Set(list.map((i) => pages[i.id].f.index))];
        const originals = indices.map((i) => sources[i].file);
        const settings = {
          layout,
          pages: list.map((x) => ({
            ...x,
            id:
              indices
                .slice(0, indices.indexOf(pages[x.id].f.index))
                .reduce((s, i) => s + meta.files[i].n, 0) + pages[x.id].n,
          })),
        };
        const first = await render(data, 0, 300);
        let before = 0,
          after = 0;
        for (let i = 0; i < list.length; i += Math.ceil(list.length / 5)) {
          const item = list[i],
            a = await draw(pages[item.id], item.edit, 180);
          before += ink(a);
          after += ink(
            await render(
              await make([item], { count: 1, orientation: "auto", margin: 0 }),
              0,
              180,
            ),
          );
        }
        await library.storeDoc(
          {
            name,
            pages: n,
            folder: save?.folder || "",
            saving: before ? Math.round(100 * (1 - after / before)) : null,
            thumb: first.toDataURL(),
          },
          data,
          originals,
          settings,
          save?.retain,
        );
        saved = true;
      } catch (e) {
        if (save) throw e;
        failed = true;
      }
    }
    if (action === "separate") files[safe(name) + ".pdf"] = data;
    else
      result = new Response(data, {
        headers: { "Content-Type": "application/pdf" },
      });
  }
  result ??= zip(files);
  if (saved && !failed) result.headers.set("X-Ink-Saved", "1");
  if (failed) result.headers.set("X-Ink-Failed", "1");
  return result;
}
