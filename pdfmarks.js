// Inspect PDF painting instructions, never search/replace in a document's
// raw bytes. A plan belongs to the source page and is applied only to copies.
import { PDFName, PDFArray, decodePDFRawStream } from "./pdf/lib.js";
const key = (s) => PDFName.of(s);
const lookup = (dict, k) => dict?.lookup?.(key(k));
const name = (obj) => obj?.decodeText?.() || "";
const marked = (s) =>
  /^(?:water[ _-]?mark(?:s|[ _-]?\d+)?|wm[ _-]?layer)$/i.test(s);
function isMark(obj) {
  const dict = obj?.lookup ? obj : obj?.dict;
  return (
    ["Subtype", "Name", "Title"].some((k) => marked(name(lookup(dict, k)))) ||
    marked(name(lookup(lookup(dict, "OC"), "Name")))
  );
}
function contents(pg) {
  const c = pg.node.Contents();
  if (!c) return "";
  const items =
    c instanceof PDFArray
      ? c.asArray().map((ref) => pg.doc.context.lookup(ref))
      : [c];
  let s = "";
  for (const stream of items) {
    const bytes = decodePDFRawStream(stream).decode();
    if (s.length + bytes.length > 8000000) throw Error("Complex page");
    for (let i = 0; i < bytes.length; i += 16384)
      s += String.fromCharCode(...bytes.subarray(i, i + 16384));
    s += "\n";
  }
  return s;
}
// Yield whole operands. Nested strings, arrays and property dictionaries
// may themselves contain operator-looking text. Skip unsupported inline data.
function* operations(s) {
  const token =
    /%[^\r\n]*|\(|<<|>>|<[^>]*>|\[|\]|\/[^\s()<>[\]{}\/%]*|[^\s()<>[\]{}\/%]+/g;
  let depth = 0,
    start = 0,
    m,
    args = [];
  while ((m = token.exec(s))) {
    let word = m[0];
    if (word[0] === "%") continue;
    if (!depth) start = m.index;
    if (word === "(") {
      let level = 1,
        i = token.lastIndex;
      while (level && i < s.length) {
        const ch = s[i++];
        if (ch === "\\") i++;
        else if (ch === "(") level++;
        else if (ch === ")") level--;
      }
      if (level) throw Error("Incomplete literal");
      token.lastIndex = i;
      word = s.slice(start, i);
    }
    if (word === "[" || word === "<<") depth++;
    if (word === "]" || word === ">>") {
      if (--depth < 0) throw Error("Invalid operand");
      if (!depth) word = s.slice(start, token.lastIndex);
    }
    if (depth) continue;
    if (word === "BI") throw Error("Inline image");
    if (
      "/([<".includes(word[0]) ||
      Number.isFinite(+word) ||
      ["true", "false", "null"].includes(word)
    ) {
      args.push({ word, start });
      continue;
    }
    yield {
      op: word,
      a: args.map((v) => v.word),
      start: args[0]?.start ?? m.index,
      end: token.lastIndex,
    };
    args = [];
  }
  if (depth) throw Error("Unbalanced content");
}
const identity = [1, 0, 0, 1, 0, 0];
function product([a, b, c, d, e, f], [u, v, x, y, tx, ty]) {
  return [
    a * u + c * v,
    b * u + d * v,
    a * x + c * y,
    b * x + d * y,
    a * tx + c * ty + e,
    b * tx + d * ty + f,
  ];
}
function label(raw) {
  return raw
    .replace(/<([0-9a-f\s]+)>/gi, (_, hex) =>
      hex
        .replace(/\s/g, "")
        .replace(/../g, (b) => String.fromCharCode(parseInt(b, 16))),
    )
    .replace(/[^a-z]/gi, "")
    .toLowerCase();
}
const stamps =
  /^(draft|confidential|strictlyconfidential|sample|preview|specimen|watermark|donotcopy|notfor(?:distribution|sale)|forinternaluseonly|unofficialcopy|copy|internaluseonly|trialversion)$/;
// Resource dictionaries are often shared across an entire PDF. Confirm the
// same image is actually painted with the same faint opacity and transform
// on another page. Never match a regular opaque use of the same resource.
const imageUses = new WeakMap();
function repeats(pg, candidate) {
  const pages = pg.doc.getPages(),
    i = pages.indexOf(pg);
  for (const j of [i - 1, i + 1, i - 2, i + 2]) {
    const peer = pages[j];
    if (
      !peer ||
      peer.getWidth() !== pg.getWidth() ||
      peer.getHeight() !== pg.getHeight()
    )
      continue;
    if (!imageUses.has(peer)) {
      try {
        inspect(peer, {}, true);
      } catch {
        imageUses.set(peer, []);
      }
    }
    if (
      imageUses
        .get(peer)
        .some((x) => x.obj === candidate.obj && x.key === candidate.key)
    )
      return true;
  }
  return false;
}

function inspect(pg, plan, collectOnly = false) {
  const images = [];
  const src = contents(pg),
    res = pg.node.Resources();
  const property = (type, n) =>
    n?.startsWith("/") ? lookup(lookup(res, type), n.slice(1)) : null;
  const short = Math.min(pg.getWidth(), pg.getHeight());
  const stack = [],
    groups = [],
    cuts = [];
  let state = { ctm: identity, alpha: 1, gray: 0, size: 0, render: 0 },
    block = null,
    tm = identity;
  for (const cmd of operations(src)) {
    const { op, a, start, end } = cmd;
    if (op === "BMC" || op === "BDC") {
      const prop = a[1] || "";
      const explicit =
        marked(a[0]?.slice(1) || "") ||
        isMark(property("Properties", prop)) ||
        (a[0] === "/Artifact" &&
          /\/(?:Subtype|Type)\s*\/Watermark\b/i.test(
            prop.replace(/\((?:\\.|[^()])*\)/g, ""),
          ));
      groups.push({ start, explicit, level: stack.length });
    } else if (op === "EMC") {
      const g = groups.pop();
      if (g?.explicit && g.level === stack.length) cuts.push([g.start, end]);
    } else if (op === "q") stack.push({ ...state });
    else if (op === "Q") state = stack.pop() || state;
    else if (op === "cm") state.ctm = product(state.ctm, a.map(Number));
    else if (op === "gs") {
      const gs = property("ExtGState", a[0]);
      state.alpha = lookup(gs, "ca")?.asNumber?.() ?? state.alpha;
    } else if (op === "g") state.gray = +a[0];
    else if (op === "rg") state.gray = Math.min(...a.map(Number));
    else if (op === "k")
      state.gray =
        1 - Math.min(1, Math.max(...a.slice(0, 3).map(Number)) + +a[3]);
    else if (["sc", "scn", "cs"].includes(op)) state.gray = 0;
    else if (op === "Tf") state.size = +a[1];
    else if (op === "Tr") state.render = +a[0];
    else if (op === "BT") {
      block = [];
      tm = identity;
    } else if (op === "Tm") tm = a.map(Number);
    else if (block && ["Tj", "TJ", "'", '"'].includes(op)) {
      const [u, v] = product(state.ctm, tm);
      const scale = Math.hypot(u, v),
        size = (Math.abs(state.size) * scale) / short;
      const diagonal = Math.min(Math.abs(u), Math.abs(v)) > scale * 0.16;
      const faint =
        (state.alpha > 0 && state.alpha <= 0.36) ||
        (state.gray >= 0.69 && state.gray < 0.985);
      const stamp = stamps.test(label(a.at(-1) || ""));
      const visible = state.render === 0 && state.alpha > 0;
      const likely = visible && size >= 0.048 && (diagonal || faint || stamp);
      const remove =
        likely &&
        ((diagonal && faint && size >= 0.068) ||
          (stamp && (diagonal || faint)) ||
          (state.alpha <= 0.22 && size >= 0.105));
      block.push({ start, end, remove, likely });
    } else if (op === "ET" && block) {
      // Suppress only an isolated overlay. Do not move subsequent glyphs
      // when the same text object also contains ordinary writing.
      if (block.length && block.every((v) => v.remove)) {
        for (const part of block) cuts.push([part.start, part.end]);
      } else if (block.some((v) => v.likely)) plan.uncertain = true;
      block = null;
    } else if (op === "Do") {
      const obj = property("XObject", a[0]);
      if (isMark(obj) || marked(a[0]?.slice(1) || "")) cuts.push([start, end]);
      else if (state.alpha > 0 && state.alpha < 0.4) {
        const [a, b, c, d] = state.ctm;
        const area = Math.abs(a * d - b * c) / (pg.getWidth() * pg.getHeight());
        if (
          state.alpha <= 0.23 &&
          area >= 0.015 &&
          area <= 0.6 &&
          name(lookup(obj?.dict, "Subtype")) === "Image"
        ) {
          images.push({
            obj,
            key: [state.alpha, ...state.ctm].join(","),
            start,
            end,
          });
        } else plan.uncertain = true;
      }
    }
  }
  imageUses.set(pg, images);
  if (collectOnly) return;
  for (const image of images) {
    if (repeats(pg, image)) cuts.push([image.start, image.end]);
    else plan.uncertain = true;
  }
  if (!cuts.length) return;
  cuts.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  let out = "",
    last = 0;
  for (const [start, end] of cuts) {
    if (start < last) continue;
    out += src.slice(last, start) + "\n";
    last = end;
  }
  plan.content = out + src.slice(last);
}

export function analyzeMarks(pg) {
  const plan = { annotations: [], uncertain: false };
  if (!pg) return plan;
  try {
    const annots = pg.node.Annots();
    for (let i = 0; i < (annots?.size() || 0); i++) {
      const annot = annots.lookup(i);
      const type = name(lookup(annot, "Subtype"));
      if (
        type === "Watermark" ||
        (type === "Stamp" && marked(name(lookup(annot, "Name"))))
      )
        plan.annotations.push(i);
    }
    inspect(pg, plan);
  } catch {
    plan.uncertain = true;
  }
  plan.found = plan.content !== undefined || plan.annotations.length > 0;
  return plan;
}
export function applyMarks(pg, plan) {
  if (plan.annotations.length) {
    const annots = pg.node.Annots();
    for (let i = plan.annotations.length - 1; i >= 0; i--)
      annots.remove(plan.annotations[i]);
  }
  if (plan.content !== undefined) {
    const ctx = pg.doc.context;
    pg.node.set(
      key("Contents"),
      ctx.register(
        ctx.flateStream(Uint8Array.from(plan.content, (c) => c.charCodeAt(0))),
      ),
    );
  }
}
