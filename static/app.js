"use strict";
const $ = (id) => document.getElementById(id);
const icon = (name) =>
  '<svg aria-hidden="true" class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">' +
  icons[name] +
  "</svg>";
document
  .querySelectorAll("[data-i]")
  .forEach((el) => (el.outerHTML = icon(el.dataset.i)));
const button = (name, action) => ($(name).onclick = action);
const useNotes = new URLSearchParams(location.search).get("notes") === "1";
if (useNotes)
  document.querySelector("#home .intro").textContent =
    "Class notes · Three slides per portrait sheet, with white backgrounds and colored diagrams.";
const notesLayout = () => ({
  paper: "original",
  count: "3",
  orientation: "portrait",
  margin: "0",
});
const defaults = () => ({ mode: "max", bg: "#FFFFFF", fg: "#000000" });
const fields = ["paper", "count", "orientation", "margin"];
let job,
  state,
  past = [],
  future = [],
  selection = new Set(),
  zoom = 100,
  serial = 0,
  timer,
  errorTimer,
  dragged,
  custom = defaults();
const page = () => state.pages.find((p) => p.id === state.active);
const url = (part) => "/api/" + job.id + "/" + part;
function error(msg) {
  $("error").textContent = msg;
  $("error").hidden = false;
  clearTimeout(errorTimer);
  errorTimer = setTimeout(() => ($("error").hidden = true), 6500);
}
async function post(path, body) {
  return (await import("../engine.js?v=wide1")).request(path, body);
}
async function working(text, fn) {
  $("error").hidden = true;
  $("task").textContent = text;
  $("busy").showModal();
  try {
    await fn();
  } catch (e) {
    error(e.message);
  } finally {
    $("busy").close();
  }
}
$("busy").oncancel = (e) => e.preventDefault();
function closeJob() {
  sheetCache.clear();
  serial++;
  clearTimeout(timer);
  if (job) import("../engine.js?v=wide1").then((m) => m.close());
  job = null;
}
window.addEventListener("pagehide", closeJob);
window.addEventListener("pageshow", (e) => {
  if (e.persisted) location.reload();
});
function initial(notes = useNotes) {
  return {
    pages: Array.from({ length: job.n }, (_, id) => ({
      id,
      style: notes ? { ...defaults(), mode: "notes" } : defaults(),
      checked: true,
    })),
    excluded: [],
    scope: "all",
    deleted: [],
    active: 0,
    layout: notes
      ? notesLayout()
      : { paper: "original", count: "1", orientation: "auto", margin: "0" },
  };
}
function sourceIndex(id) {
  return job.files.findIndex(
    (file) => id >= file.start && id < file.start + file.n,
  );
}
function pageLabel(id) {
  const index = sourceIndex(id),
    file = job.files[index];
  return (
    (fileNumbers.has(index) ? fileNumbers.get(index) + ". " : "") +
    file.name +
    " · p. " +
    (id - file.start + 1)
  );
}
let fileNumbers = new Map();
function fileOrder() {
  return [...new Set(state.pages.map((p) => sourceIndex(p.id)))];
}
function updateFiles() {
  const multi = job.files.length > 1;
  $("filename").textContent = multi
    ? job.files.length + " files"
    : job.files[0].name;
  $("source").hidden =
    $("organize").hidden =
    $("exportFiles").hidden =
    $("fileScope").hidden =
      !multi;
  $("singleOutput").hidden = $("download").hidden = multi;
  const order = fileOrder();
  fileNumbers = new Map(order.map((idx, pos) => [idx, pos + 1]));
  $("source").replaceChildren(
    ...order.map((i, pos) => {
      const opt = new Option(pos + 1 + ". " + job.files[i].name, String(i));
      return opt;
    }),
  );
  $("source").value = String(sourceIndex(state.active));
}
$("source").onchange = () => {
  const target = state.pages.find(
    (p) => sourceIndex(p.id) === Number($("source").value),
  );
  if (target) navigate(target.id);
};
function load(files = [null]) {
  const adding = !!job;
  const offset = job?.n || 0;
  working("Reading files…", async () => {
    const failures = [];
    for (const [index, file] of files.entries()) {
      const ext = file ? file.name.split(".").pop().toLowerCase() : "sample";
      $("task").textContent =
        "Reading " +
        (index + 1) +
        " of " +
        files.length +
        " · " +
        (file?.name || "Sample");
      try {
        if (
          file &&
          ![
            "ppt",
            "pptx",
            "pdf",
            "jpg",
            "jpeg",
            "jfif",
            "png",
            "heic",
            "heif",
            "avif",
            "webp",
            "tiff",
            "tif",
            "bmp",
            "gif",
          ].includes(ext)
        )
          throw Error(
            "Choose a presentation, PDF or supported image such as JPG, PNG or HEIC.",
          );
        if (file && (!file.size || file.size > 100 * 1024 ** 2))
          throw Error("Choose a nonempty file up to 100 MB.");
        job = await (
          await post(job ? url("append/" + ext) : "/api/" + ext, file)
        ).json();
      } catch (e) {
        failures.push((file?.name || "Sample") + " — " + e.message);
      }
    }
    if (failures.length) error(failures.join(" · "));
    if (!job || job.n === offset) return;
    if (adding) {
      const extra = initial(
        state.pages.every((p) => !p.checked || p.style.mode === "notes") &&
          state.pages.some((p) => p.checked),
      ).pages.slice(offset);
      for (const snapshot of [state, ...past, ...future]) {
        snapshot.pages.push(...structuredClone(extra));
      }
      state.active = offset;
    } else {
      state = initial();
      $("rotateScope").value = "page";
      resetFilename();
      $("format").value = $("outputMode").value = "combined";
      past = [];
      future = [];
      selection.clear();
      custom = defaults();
      setZoom(100);
    }
    if (!adding) {
      document.body.classList.add("editing");
      history.pushState({ inkEditor: true }, "", location.href);
      window.addEventListener("beforeunload", warnBeforeLeave);
    }
    $("home").hidden = true;
    $("editor").hidden = false;
    if (!adding) sheetMode = useNotes;
    render();
    if (adding)
      document
        .querySelector(".tile.active")
        ?.scrollIntoView({ block: "nearest", inline: "nearest" });
    window.scrollTo(0, 0);
  });
}
button("addFiles", () => $("file").click());
button("help", () => $("guide").showModal());
button("sample", () => load());
button("choose", (e) => {
  e.stopPropagation();
  $("file").click();
});
button("drop", (e) => {
  if (e.target !== $("file")) $("file").click();
});
$("file").onchange = (e) => {
  if (e.target.files.length) load(Array.from(e.target.files));
  e.target.value = "";
};
for (const event of ["dragover", "dragleave", "drop"])
  $("drop").addEventListener(event, (e) => {
    e.preventDefault();
    $("drop").classList.toggle("over", event === "dragover");
    if (event === "drop") {
      if (e.dataTransfer.files.length) load(Array.from(e.dataTransfer.files));
    }
  });
function warnBeforeLeave(event) {
  if (!job) return;
  event.preventDefault();
  event.returnValue = "";
}
function askExit() {
  if (job && !$("exitDialog").open) $("exitDialog").showModal();
}
button("replace", askExit);
document.querySelector(".logo").onclick = (e) => {
  if (job) {
    e.preventDefault();
    askExit();
  }
};
window.addEventListener("popstate", () => {
  if (!job || history.state?.inkEditor) return;
  // Keep the editor entry available if the user cancels a swipe or Back.
  history.forward();
  const open = document.querySelector("dialog[open]");
  if (open) {
    if (open !== $("busy")) open.close();
    return;
  }
  askExit();
});
button("stay", () => $("exitDialog").close());
button("leave", () => {
  $("exitDialog").close();
  window.removeEventListener("beforeunload", warnBeforeLeave);
  if (history.state?.inkEditor) history.back();
  serial++;
  clearTimeout(timer);
  closeJob();
  document.body.classList.remove("editing");
  $("editor").hidden = true;
  $("home").hidden = false;
  $("pages").replaceChildren();
  if (sheetURL) URL.revokeObjectURL(sheetURL);
  $("sheetImage").removeAttribute("src");
  $("before").removeAttribute("src");
  $("after").removeAttribute("src");
  $("source").replaceChildren();
  $("filename").textContent = "";
  $("fileList").replaceChildren();
  $("deleted").replaceChildren();
  past = [];
  future = [];
  state = null;
  selection.clear();
  window.scrollTo(0, 0);
});

function change(fn) {
  const old = structuredClone(state);
  fn();
  if (JSON.stringify(old) !== JSON.stringify(state)) {
    past.push(old);
    if (past.length > 80) past.shift();
    future = [];
    render();
  } else syncControls();
}
function historyMove(from, to) {
  if (!from.length) return;
  to.push(state);
  state = from.pop();
  render();
}
button("undo", () => historyMove(past, future));
button("redo", () => historyMove(future, past));
button("reset", () =>
  change(() => {
    selection.clear();
    sheetMode = false;
    state = initial();
    $("rotateScope").value = "page";
    $("scope").value = "all";
    custom = defaults();
    setZoom(100);
  }),
);
function navigate(id) {
  state.active = id;
  $("source").value = String(sourceIndex(id));
  document
    .querySelectorAll(".tile")
    .forEach((t) => t.classList.toggle("active", +t.dataset.id === id));
  revealTile(document.querySelector(".tile.active"));
  syncControls();
  preview();
}
function revealTile(tile) {
  if (!tile) return;
  const list = $("pages");
  const box = tile.getBoundingClientRect(),
    view = list.getBoundingClientRect();
  if (box.left < view.left) list.scrollLeft += box.left - view.left;
  if (box.right > view.right) list.scrollLeft += box.right - view.right;
  if (box.top < view.top) list.scrollTop += box.top - view.top;
  if (box.bottom > view.bottom) list.scrollTop += box.bottom - view.bottom;
}
function move(from, to) {
  if (to < 0 || to >= state.pages.length) return;
  change(() => state.pages.splice(to, 0, state.pages.splice(from, 1)[0]));
  revealTile($("pages").children[to]);
}
function selected() {
  $("all").checked = selection.size === state.pages.length;
  $("all").indeterminate = selection.size > 0 && !$("all").checked;
  $("scope").options[1].textContent = "Selected pages (" + selection.size + ")";
  $("manage").textContent =
    "Manage" + (selection.size ? " (" + selection.size + ")" : "");
  document
    .querySelectorAll(".tile input")
    .forEach((c) => (c.checked = selection.has(+c.value)));
}
function togglePages(checked, id = null) {
  change(() => {
    for (const p of state.pages) {
      if ((id !== null && p.id !== id) || p.checked === checked) continue;
      p.checked = checked;
      if (checked) {
        p.style = p.savedStyle || defaults();
        delete p.savedStyle;
      } else {
        p.savedStyle = p.style;
        p.style = { mode: "original" };
      }
    }
    if (id !== null) state.active = id;
    state.scope = state.pages.every((p) => p.checked) ? "all" : "selected";
  });
}
$("all").onchange = (e) => togglePages(e.target.checked);
$("scope").onchange = (e) => {
  state.scope = e.target.value;
  syncMark();
};
let queue = Promise.resolve();
const observeThumb = new IntersectionObserver(
  (entries) => {
    for (const entry of entries)
      if (entry.isIntersecting) {
        const target = entry.target;
        observeThumb.unobserve(target);
        queue = queue.then(() => target.isConnected && target.job());
      }
  },
  { rootMargin: "240px" },
);
function thumbnails() {
  const container = $("pages");
  const existing = new Map(
    [...container.children].map((t) => [+t.dataset.id, t]),
  );
  const list = state.pages.map(({ id, edit }, i) => {
    const tile = existing.get(id) || document.createElement("div");
    tile.dataset.id = id;
    tile.draggable = true;
    tile.className = "tile" + (id === state.active ? " active" : "");
    tile.title = pageLabel(id) + " · Drag to reorder";
    if (!tile.children.length)
      tile.innerHTML =
        '<img loading="lazy" draggable="false" alt="Original page ' +
        (id + 1) +
        '"><div class="row"><input type="checkbox" value="' +
        id +
        '"><strong></strong><button title="Move earlier">' +
        icon("ArrowUp") +
        '</button><button title="Move later">' +
        icon("ArrowDown") +
        '</button><button title="Delete page">' +
        icon("Trash2") +
        "</button></div>";
    const thumb = tile.querySelector("img");
    const source =
      url("thumb/" + id) +
      (edit ? "?edit=" + encodeURIComponent(JSON.stringify(edit)) : "");
    if (thumb.dataset.source !== source) {
      thumb.dataset.source = source;
      thumb.job = () =>
        import("../engine.js?v=wide1")
          .then((m) => m.thumb(id, edit))
          .then((src) => {
            if (thumb.dataset.source === source) thumb.src = src;
          })
          .catch((e) => console.warn(e));
      observeThumb.observe(thumb);
    }
    if (job.files.length > 1) {
      const label =
        tile.querySelector("small") || document.createElement("small");
      label.textContent = pageLabel(id);
      tile.prepend(label);
    }
    if (!tile.querySelector(".touchGrip")) {
      const grip = document.createElement("span");
      grip.className = "touchGrip";
      grip.innerHTML = icon("GripVertical");
      grip.title = "Drag to move page";
      tile.prepend(grip);
    }
    tile.querySelector("strong").textContent = i + 1;
    const box = tile.querySelector("input");
    box.setAttribute("aria-label", "Select page " + (i + 1));
    box.onchange = () => togglePages(box.checked, id);
    const [up, down, del] = tile.querySelectorAll("button");
    up.disabled = i === 0;
    down.disabled = i === state.pages.length - 1;
    up.onclick = () => move(i, i - 1);
    down.onclick = () => move(i, i + 1);
    del.onclick = () => remove(new Set([id]));
    tile.tabIndex = 0;
    tile.onclick = (e) => {
      if (!e.target.closest("button,input")) navigate(id);
    };
    tile.onkeydown = (e) => {
      if (e.key === "Enter" && e.target === tile) navigate(id);
    };
    tile.ondragstart = (e) => {
      dragged = i;
      e.dataTransfer.setData("text/plain", String(i));
    };
    tile.ondragover = (e) => {
      e.preventDefault();
      tile.classList.add("over");
    };
    tile.ondragleave = () => tile.classList.remove("over");
    tile.ondragend = () => {
      dragged = null;
      tile.classList.remove("over");
    };
    tile.ondrop = (e) => {
      e.preventDefault();
      tile.classList.remove("over");
      if (dragged != null) move(dragged, i);
      dragged = null;
    };
    return tile;
  });
  const top = container.scrollTop,
    left = container.scrollLeft;
  container.replaceChildren(...list);
  container.scrollTop = top;
  container.scrollLeft = left;
  selection = new Set(state.pages.filter((p) => p.checked).map((p) => p.id));
  selected();
}
function remove(ids) {
  $("manager").close();
  if (ids.size >= state.pages.length)
    return error("Keep at least one page for export.");
  change(() => {
    const i = state.pages.indexOf(page());
    for (let j = state.pages.length - 1; j >= 0; j--) {
      if (ids.has(state.pages[j].id))
        state.deleted.push({ at: j, item: state.pages.splice(j, 1)[0] });
    }
    if (!page())
      state.active = state.pages[Math.min(i, state.pages.length - 1)].id;
  });
}
function restore(id) {
  $("manager").close();
  change(() => {
    for (let i = state.deleted.length - 1; i >= 0; i--) {
      const { at, item } = state.deleted[i];
      if (id == null || item.id === id) {
        state.pages.splice(at, 0, item);
        state.deleted.splice(i, 1);
      }
    }
  });
}
button("manage", () => {
  $("selected").textContent =
    selection.size +
    " selected · " +
    state.pages.length +
    " remaining of " +
    job.n;
  $("remove").disabled = $("keep").disabled =
    !selection.size || selection.size === state.pages.length;
  $("range").value = "";
  $("deleted").replaceChildren(
    ...state.deleted.map(({ item }) => {
      const b = document.createElement("button");
      b.textContent = "Restore " + pageLabel(item.id);
      b.onclick = () => restore(item.id);
      return b;
    }),
  );
  $("restore").disabled = !state.deleted.length;
  $("manager").showModal();
});
button("restore", () => restore());
button("remove", () => remove(selection));
button("keep", () =>
  remove(
    new Set(state.pages.map((p) => p.id).filter((id) => !selection.has(id))),
  ),
);
button("deleteRange", () => {
  const ids = new Set();
  for (const token of $("range").value.split(",")) {
    const match = token.trim().match(/^(\d+)(?:\s*[-–—]\s*(\d+))?$/);
    const a = Number(match?.[1]),
      b = Number(match?.[2] || a);
    if (!match || !a || a > b || b > state.pages.length) {
      $("range").setCustomValidity(
        "Enter positions between 1 and " +
          state.pages.length +
          ", such as 1–3.",
      );
      $("range").reportValidity();
      return;
    }
    for (let i = a; i <= b; i++) ids.add(state.pages[i - 1].id);
  }
  remove(ids);
});
$("range").oninput = () => $("range").setCustomValidity("");
function setZoom(v) {
  const previous = zoom;
  zoom = Math.min(400, Math.max(50, v));
  if (job && previous <= 125 && zoom > 125) preview();
  $("zoom").textContent = zoom + "%";
  document.documentElement.style.setProperty("--zoom", zoom + "%");
  $("minus").disabled = zoom <= 50;
  $("plus").disabled = zoom >= 400;
}
button("minus", () => setZoom(zoom - 25));
button("plus", () => setZoom(zoom + 25));
button("zoom", () => setZoom(100));
function step(dir) {
  const count = sheetMode ? Number(state.layout.count) : 1;
  navigate(
    state.pages[(Math.floor(state.pages.indexOf(page()) / count) + dir) * count]
      .id,
  );
}
button("prev", () => step(-1));
button("next", () => step(1));
let sheetMode = false,
  sheetURL;
button("sheetToggle", () => {
  sheetMode = !sheetMode;
  preview();
});
const sheetCache = new Map();
async function printPreview(pages, id) {
  const body = { pages, layout: state.layout, zoom };
  const key = JSON.stringify([job.id, pages, state.layout, zoom > 125]);
  if (sheetCache.has(key)) return sheetCache.get(key);
  body.cancelled = () => id !== serial;
  const image = await (await post(url("sheet"), body)).blob();
  if (id === serial) {
    sheetCache.set(key, image);
    let bytes = 0;
    for (const file of sheetCache.values()) bytes += file.size;
    while (bytes > 12 * 1024 * 1024 || sheetCache.size > 8) {
      const first = sheetCache.keys().next().value;
      bytes -= sheetCache.get(first).size;
      sheetCache.delete(first);
    }
  }
  return image;
}
function preview() {
  const id = ++serial,
    i = state.pages.indexOf(page()),
    p = page();
  $("markStatus").textContent = $("previewMarkStatus").textContent = p.style
    .removeMark
    ? sheetMode
      ? "Check individual pages for results."
      : "Checking this page…"
    : "";
  const size = imageSize(p);
  const rotate = $("rotateScope");
  rotate.options[0].textContent = "Page " + (i + 1);
  rotate.options[1].textContent = size ? "Whole file" : "Whole PDF";
  rotate.options[1].hidden = !!size && job.files[sourceIndex(p.id)].n === 1;
  rotate.options[2].hidden = job.files.length === 1;
  if (rotate.options[rotate.selectedIndex].hidden) rotate.value = "page";
  $("imageTools").hidden = !size;
  if (size) {
    const [x, y, r, b] = p.edit?.box || [0, 0, ...size];
    $("pixelSize").textContent =
      r - x + " × " + (b - y) + " px · Page " + (i + 1);
  }
  $("pair").hidden = sheetMode;
  $("sheet").hidden = !sheetMode;
  $("sheetToggle").textContent = sheetMode ? "Compare pages" : "View sheet";
  if (sheetMode) {
    const count = Number(state.layout.count),
      num = Math.floor(i / count),
      start = num * count;
    const pages = state.pages.slice(start, start + count);
    $("prev").disabled = num === 0;
    $("next").disabled = start + count >= state.pages.length;
    $("position").textContent =
      "Sheet " + (num + 1) + " of " + Math.ceil(state.pages.length / count);
    $("saving").textContent = "Rendering print sheet…";
    $("sheetImage").style.opacity = 0.3;
    $("warning").textContent = pages.some((p) => job.warn.includes(p.id + 1))
      ? "Scanned pages may include handwriting or artwork affected by color changes. Check each sheet before printing."
      : "";
    clearTimeout(timer);
    timer = setTimeout(async () => {
      try {
        const blob = await printPreview(pages, id);
        if (id !== serial) return;
        if (sheetURL) URL.revokeObjectURL(sheetURL);
        sheetURL = URL.createObjectURL(blob);
        $("sheetImage").src = sheetURL;
        $("sheetImage").style.opacity = 1;
        $("saving").textContent =
          "Pages " +
          (start + 1) +
          (pages.length > 1 ? "–" + (start + pages.length) : "") +
          " · " +
          state.layout.margin +
          " mm margins";
      } catch (e) {
        if (id === serial) {
          $("saving").textContent = "Sheet preview unavailable";
          error(e.message);
        }
      }
    }, 35);
    return;
  }
  $("prev").disabled = !i;
  $("next").disabled = i === state.pages.length - 1;
  $("position").textContent = "Page " + (i + 1) + " of " + state.pages.length;
  $("saving").textContent = "Rendering comparison…";
  $("warning").textContent = job.warn.includes(p.id + 1)
    ? "Check fine details where writing overlaps pictures."
    : state.pages.some((p) => job.warn.includes(p.id + 1))
      ? "Other pages may contain flattened artwork. Text inside images cannot be recolored independently."
      : "";
  $("before").style.opacity = $("after").style.opacity = 0.3;
  clearTimeout(timer);
  timer = setTimeout(async () => {
    try {
      const result = await (
        await post(url("preview"), {
          page: p.id,
          style: p.style,
          edit: p.edit,
          zoom,
        })
      ).json();
      if (id !== serial) return;
      ["before", "after"].forEach((name, k) => {
        $(name).src = "data:image/png;base64," + result.images[k];
        $(name).style.opacity = 1;
      });
      if (p.style.removeMark) {
        let status = "No clear watermark found on this page.";
        if (result.scanMark)
          status = "Faded mark reduced. Check for traces over text and diagrams.";
        else if (result.removed) status = "Watermark removed on this page.";
        if (result.uncertain)
          status = (result.removed ? status + " " : "") +
            "Uncertain marks left in place to protect the page.";
        $("markStatus").textContent = $("previewMarkStatus").textContent = status;
      }
      if (result.scan)
        $("warning").textContent =
          "Scan cleanup applied. Check faint writing and diagrams before printing. Uncheck this page to keep its original colors.";
      else if (result.flat)
        $("warning").textContent =
          "This page is a single image. Check fine details and text over photos. Uncheck the page to keep all original colors.";
      const n = result.saving;
      $("saving").textContent =
        n == null
          ? "Ink estimate unavailable for a blank original"
          : "≈ " +
            Math.abs(n) +
            "% " +
            (n < 0 ? "more ink" : "ink saved") +
            " on this page · Estimated from color coverage";
    } catch (e) {
      if (id === serial) {
        $("saving").textContent = "Preview unavailable";
        $("markStatus").textContent = $("previewMarkStatus").textContent = "";
        error(e.message);
      }
    }
  }, 35);
}
for (const [k, name] of [
  ["bg", "Background"],
  ["fg", "Text"],
]) {
  $("colors").insertAdjacentHTML(
    "beforeend",
    '<div class="row"><label><input type="checkbox" id="' +
      k +
      'On">' +
      name +
      '</label><input type="color" aria-label="' +
      name +
      ' picker" id="' +
      k +
      'Pick"><input type="text" aria-label="' +
      name +
      ' HEX" maxlength="7" id="' +
      k +
      'Hex"></div>',
  );
  const palette = document.createElement("div");
  palette.className = "palette";
  const shades =
    k === "bg"
      ? [
          "#FFFFFF",
          "#FFF4D6",
          "#E0F5ED",
          "#E1EFFF",
          "#F2E8FF",
          "#FFE5E8",
          "#192D50",
          "#000000",
        ]
      : [
          "#000000",
          "#193A75",
          "#00685C",
          "#7038A8",
          "#A62543",
          "#974A00",
          "#1169D8",
          "#FFFFFF",
        ];
  for (const value of shades) {
    const swatch = document.createElement("button");
    swatch.type = "button";
    swatch.style.backgroundColor = value;
    swatch.title = name + " " + value;
    swatch.setAttribute("aria-label", swatch.title);
    swatch.onclick = () => {
      $(k + "Pick").value = value;
      $(k + "Pick").dispatchEvent(new Event("input"));
    };
    palette.append(swatch);
  }
  $("colors").append(palette);
  $(k + "Pick").oninput = (e) => {
    $(k + "Hex").value = e.target.value.toUpperCase();
    $(k + "On").checked = true;
    $("mode").value = "custom";
    apply();
  };
  $(k + "Hex").onkeydown = (e) => {
    if (e.key === "Enter") e.target.blur();
  };
  $(k + "Hex").onchange = (e) => {
    const s = e.target.value.replace(/^#/, "").toUpperCase();
    if (!/^[A-F0-9]{6}$/.test(s)) {
      error("Use a six-digit HEX value such as #123ABC.");
      syncControls();
      return;
    }
    $(k + "Pick").value = "#" + s;
    $(k + "On").checked = true;
    $("mode").value = "custom";
    apply();
  };
  $(k + "On").onchange = () => {
    $("mode").value = "custom";
    apply();
  };
}
function inScope(p, scope) {
  if (scope === "current") return p === page();
  if (scope === "file")
    return p.checked && sourceIndex(p.id) === sourceIndex(state.active);
  if (scope === "selected") return selection.has(p.id);
  return true;
}
function syncMark() {
  const targets = state.pages.filter((p) => inScope(p, state.scope));
  const count = targets.filter((p) => p.style.removeMark).length;
  for (const control of [$("removeMark"), $("previewRemove")]) {
    control.checked = count > 0 && count === targets.length;
    control.indeterminate = count > 0 && count < targets.length;
  }
  $("previewRemove").nextSibling.textContent =
    " Remove watermarks · " + $("scope").selectedOptions[0].textContent;
}
$("previewRemove").onchange = $("removeMark").onchange = (event) => {
  const enabled = event.target.checked,
    scope = $("scope").value;
  const targets = state.pages.filter((p) => inScope(p, scope));
  if (!targets.length) {
    error("Select a page first.");
    syncControls();
    return;
  }
  change(() => {
    for (const p of targets) {
      if (enabled) p.style.removeMark = true;
      else delete p.style.removeMark;
      if (p.savedStyle) {
        if (enabled) p.savedStyle.removeMark = true;
        else delete p.savedStyle.removeMark;
      }
    }
    if (!targets.includes(page())) state.active = targets[0].id;
  });
};
function apply() {
  const mode = $("mode").value,
    scope = $("scope").value;
  if (scope === "selected" && !selection.size) {
    error("Select pages using the thumbnail checkboxes first.");
    syncControls();
    return;
  }
  const style = { ...defaults(), mode };
  if (mode === "max") style.ink = $("inkChoice").value;
  if (mode === "custom") {
    for (const k of ["bg", "fg"])
      style[k] = $(k + "On").checked ? $(k + "Pick").value.toUpperCase() : null;
    custom = { ...style };
  }
  if (mode === "notes") sheetMode = true;
  change(() => {
    if (mode === "notes")
      state.layout = { ...notesLayout(), quality: state.layout.quality };
    for (const p of state.pages)
      if (inScope(p, scope)) {
        const keepRemoval = p.style.removeMark || p.savedStyle?.removeMark;
        p.style = { ...style };
        if (keepRemoval) p.style.removeMark = true;
        p.checked = true;
        delete p.savedStyle;
      }
    if (scope === "file" && !page().checked)
      state.active =
        state.pages.find(
          (p) => p.checked && sourceIndex(p.id) === sourceIndex(state.active),
        )?.id ?? state.active;
    if (scope === "selected" && !selection.has(state.active))
      state.active = selection.values().next().value;
  });
}
$("mode").onchange = () => {
  if ($("mode").value === "custom") setColors(custom);
  apply();
};
$("inkChoice").onchange = apply;
$("quality").onchange = () =>
  change(() => (state.layout.quality = $("quality").value));
button("apply", apply);
function setColors(style) {
  for (const k of ["bg", "fg"]) {
    $(k + "On").checked = !!style[k];
    $(k + "Hex").value = $(k + "Pick").value =
      style[k] || $(k + "Pick").value || defaults()[k];
  }
}
function syncControls() {
  const s = page().style;
  $("scope").value = state.scope;
  $("mode").value = s.mode;
  syncMark();
  $("inkOptions").hidden = s.mode !== "max";
  $("inkChoice").value = s.ink || "art";
  $("quality").value = state.layout.quality || "compact";
  $("colors").hidden = ["gray", "original", "eco", "notes", "scan"].includes(
    s.mode,
  );
  setColors(s);
  $("note").textContent = {
    notes:
      "White paper, dark writing and colored diagrams. Starts with three slides on a portrait sheet. Adjust the layout below.",
    scan: "Removes shadows from photographed notes. Writing prints in black and detected diagrams in grayscale. Check faint lines in the preview.",
    max: "Auto keeps detected diagrams and photos in color and turns writing black on white. It also cleans up shadows on gray notebook scans.",
    gray: "Converts the entire page, including images.",
    eco: "Lightens vector colors and darkens editable text.",
    original: "Keeps original page colors.",
    custom:
      "Choose colors for the background and writing. InkSaver tries to preserve photos and diagrams.",
  }[s.mode];
  if (s.mode === "max" && s.ink === "mono")
    $("note").textContent =
      "Removes color from the entire page. Text becomes a printed image.";
  if (s.mode === "max" && s.ink === "color")
    $("note").textContent =
      "Keeps colored marks on scanned slides and darkens them for white paper.";
  if (s.mode === "custom" && s.bg && s.fg) {
    const luminance = (hex) =>
      hex
        .slice(1)
        .match(/../g)
        .reduce((total, v, i) => {
          const x = parseInt(v, 16) / 255;
          return (
            total +
            [0.2126, 0.7152, 0.0722][i] *
              (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
          );
        }, 0);
    const a = luminance(s.bg),
      b = luminance(s.fg);
    if ((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) < 4.5)
      $("note").textContent =
        "Low contrast. Try a darker text color or a lighter background for easier reading.";
  }
  fields.forEach((k) => ($(k).value = state.layout[k]));
  const n = Math.ceil(state.pages.length / +state.layout.count);
  const fmt = $("format").value;
  $("singleLabel").textContent =
    fmt === "combined"
      ? "Download PDF"
      : "Download " + fmt.toUpperCase() + (n > 1 ? " images (.zip)" : "");
  $("sheets").textContent =
    n +
    " sheet" +
    (n === 1 ? "" : "s") +
    " · " +
    state.pages.length +
    (job.files.length > 1 ? " pages if combined" : " pages retained");
}
fields.forEach(
  (k) =>
    ($(k).onchange = () => {
      if (!$(k).value || !$(k).checkValidity()) {
        error("Margin must be between 0 and 50 mm.");
        syncControls();
        return;
      }
      sheetMode = true;
      change(() => (state.layout[k] = $(k).value));
    }),
);
function render() {
  updateFiles();
  $("undo").disabled = !past.length;
  $("redo").disabled = !future.length;
  $("counts").textContent = state.pages.length + " of " + job.n + " kept";
  thumbnails();
  syncControls();
  preview();
}
let draftOrder, included, fileDrag;
function openFiles() {
  $("batchName").value = $("exportName").value;
  $("batchName").placeholder = $("exportName").placeholder;
  draftOrder = fileOrder();
  included = new Set(draftOrder.filter((i) => !state.excluded.includes(i)));
  if (!included.size) included = new Set(draftOrder);
  drawFiles();
  $("fileManager").showModal();
}
button("organize", openFiles);
button("exportFiles", openFiles);
function moveFile(from, to) {
  if (from === to || to < 0 || to >= draftOrder.length) return;
  const [idx] = draftOrder.splice(from, 1);
  draftOrder.splice(to, 0, idx);
  drawFiles();
  $("fileList").children[to].scrollIntoView({ block: "nearest" });
}
function drawFiles() {
  const counts = new Map();
  for (const p of state.pages) {
    const idx = sourceIndex(p.id);
    counts.set(idx, (counts.get(idx) || 0) + 1);
  }
  $("fileList").replaceChildren(
    ...draftOrder.map((idx, pos) => {
      const row = document.createElement("div");
      row.className = "fileRow";
      row.draggable = true;
      row.innerHTML =
        icon("GripVertical") +
        '<label><input type="checkbox"><span><strong></strong><small></small></span></label><button title="Move file up">' +
        icon("ArrowUp") +
        '</button><button title="Move file down">' +
        icon("ArrowDown") +
        "</button>";
      const file = job.files[idx],
        count = counts.get(idx),
        box = row.querySelector("input");
      row.querySelector("strong").textContent = pos + 1 + ". " + file.name;
      row.querySelector("small").textContent =
        count + " of " + file.n + " pages retained";
      box.checked = included.has(idx);
      box.onchange = () => {
        if (box.checked) included.add(idx);
        else included.delete(idx);
        summarizeFiles();
      };
      const [up, down] = row.querySelectorAll("button");
      up.disabled = !pos;
      down.disabled = pos === draftOrder.length - 1;
      up.onclick = () => moveFile(pos, pos - 1);
      down.onclick = () => moveFile(pos, pos + 1);
      row.ondragstart = (e) => {
        fileDrag = pos;
        e.dataTransfer.setData("text/plain", String(pos));
      };
      row.ondragover = (e) => {
        e.preventDefault();
        row.classList.add("over");
      };
      row.ondragleave = () => row.classList.remove("over");
      row.ondragend = () => {
        fileDrag = null;
        row.classList.remove("over");
      };
      row.ondrop = (e) => {
        e.preventDefault();
        row.classList.remove("over");
        if (fileDrag != null) moveFile(fileDrag, pos);
        fileDrag = null;
      };
      return row;
    }),
  );
  summarizeFiles();
}
$("everyFile").onchange = (e) => {
  included = new Set(e.target.checked ? draftOrder : []);
  drawFiles();
};
$("outputMode").onchange = summarizeFiles;
function summarizeFiles() {
  const n = included.size,
    total = draftOrder.length,
    mode = $("outputMode").value;
  $("everyFile").checked = n === total;
  $("everyFile").indeterminate = n > 0 && n < total;
  $("fileTotal").textContent = n + " of " + total + " selected";
  const pages = state.pages.filter((p) =>
    included.has(sourceIndex(p.id)),
  ).length;
  const mixed = mode === "mixed";
  const invalid = !n || (mixed && (n < 2 || n === total));
  $("exportNow").disabled = invalid;
  $("exportLabel").textContent =
    mode === "combined" ? "Download PDF" : "Download ZIP";
  const units = (value, label) =>
    value + " " + label + (value === 1 ? "" : "s");
  const sheets = Math.ceil(pages / Number(state.layout.count));
  if (mode === "png" || mode === "jpg") {
    $("exportLabel").textContent =
      sheets > 1 ? "Download ZIP" : "Download " + mode.toUpperCase();
    $("fileSummary").textContent = !n
      ? "Choose at least one file."
      : units(sheets, mode.toUpperCase() + " image") +
        (sheets > 1 ? " in a ZIP." : ".") +
        " One image per print sheet.";
    return;
  }
  const suffix = n < total ? " Unchecked files stay in the editor." : "";
  $("fileSummary").textContent = !n
    ? "Choose at least one file."
    : invalid
      ? "Check at least two files to combine and leave at least one unchecked to export separately."
      : mixed
        ? "One combined PDF and " +
          units(total - n, "separate PDF") +
          " in a ZIP."
        : mode === "separate"
          ? units(n, "individual PDF") + " in a ZIP." + suffix
          : units(pages, "page") +
            " on " +
            units(sheets, "sheet") +
            "." +
            suffix;
}
function commitFiles() {
  $("exportName").value = $("batchName").value;
  $("fileManager").close();
  const previous = fileOrder();
  const reordered = draftOrder.some((idx, i) => idx !== previous[i]);
  change(() => {
    state.excluded = draftOrder.filter((i) => !included.has(i));
    if (reordered) {
      const rank = new Map(draftOrder.map((idx, i) => [idx, i]));
      // Stable sort keeps every document's edited page order intact.
      state.pages.sort(
        (a, b) => rank.get(sourceIndex(a.id)) - rank.get(sourceIndex(b.id)),
      );
      state.active = state.pages[0].id;
    }
  });
  if (reordered) $("pages").scrollTo(0, 0);
}
button("saveOrder", commitFiles);
button("exportNow", () => {
  const mode = $("outputMode").value;
  commitFiles();
  const pages = state.pages.filter(
    (p) => mode === "mixed" || included.has(sourceIndex(p.id)),
  );
  download(mode, pages);
});
let sequence = 1;
function nextSequence() {
  try {
    const n = Number(localStorage.getItem("inkNextDownload"));
    if (Number.isSafeInteger(n) && n > sequence) sequence = n;
  } catch {}
  return sequence;
}
function resetFilename(name = "") {
  $("exportName").value = name;
  $("exportName").placeholder = "Ink Saver " + nextSequence();
}
function exportStem() {
  return $("exportName")
    .value.trim()
    .replace(/\.(pdf|zip|png|jpe?g)$/i, "")
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, "_")
    .replace(/^\.+|[. ]+$/g, "")
    .trim();
}
function exportLayout() {
  return { ...state.layout, quality: state.layout.quality || "compact" };
}
function download(mode, pages) {
  const image = mode === "png" || mode === "jpg";
  const zip = mode !== "combined" && !image;
  working(
    image
      ? "Preparing images…"
      : zip
        ? "Preparing PDFs…"
        : "Preparing print-ready PDF…",
    async () => {
      const stem = exportStem(),
        start = nextSequence();
      const count = zip
        ? new Set(
            pages.map((p) => {
              const i = sourceIndex(p.id);
              return mode === "mixed" && included.has(i) ? -1 : i;
            }),
          ).size
        : 1;
      const names = Array.from({ length: count }, (_, i) =>
        stem
          ? stem + (count > 1 ? " " + (i + 1) : "")
          : "Ink Saver " + (start + i),
      );
      const res = await post(url(zip ? "separate" : "export"), {
        names,
        pages,
        layout: exportLayout(),
        format: image ? mode : "pdf",
        autosave: !image && Boolean(accountState.user?.autosave),
        combine: mode === "mixed" ? [...included] : [],
      });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(await res.blob());
      if (res.headers.has("X-Ink-Saved")) {
        notifySaved("Saved to your library");
        refreshAccount();
      }
      if (
        res.headers.has("X-Ink-Failed") ||
        (!image &&
          accountState.user?.autosave &&
          !res.headers.has("X-Ink-Saved"))
      )
        error(
          "Downloaded, but automatic saving failed. Check your account and storage.",
        );
      const archive =
        zip || (image && res.headers.get("Content-Type")?.includes("zip"));
      a.download =
        (stem || names[0]) + (archive ? ".zip" : image ? "." + mode : ".pdf");
      document.body.append(a);
      a.click();
      a.remove();
      if (!stem) {
        sequence = start + count;
        try {
          localStorage.setItem("inkNextDownload", String(sequence));
        } catch {}
        resetFilename();
      }
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    },
  );
}
$("format").onchange = syncControls;
button("download", () => download($("format").value, state.pages));

for (const btn of document.querySelectorAll("#quick [data-panel]")) {
  btn.onclick = () => $(btn.dataset.panel).scrollIntoView({ block: "start" });
}
button("quickExport", () =>
  job.files.length > 1 ? openFiles() : $("download").click(),
);

// Capture only the grip, leaving thumbnails and lists free to scroll.
function touchSort(list, handle, moveItem) {
  list.addEventListener("pointerdown", (event) => {
    if (event.pointerType === "mouse" || !event.isPrimary) return;
    const grip = event.target.closest(handle);
    if (!grip) return;
    event.preventDefault();
    const row = grip.parentElement;
    const items = [...list.children],
      from = items.indexOf(row);
    const horizontal = getComputedStyle(list).display === "flex";
    let target = from,
      frame,
      x = event.clientX,
      y = event.clientY;
    const pointer = event.pointerId;
    list.setPointerCapture(pointer);
    row.classList.add("moving");
    function update() {
      const view = list.getBoundingClientRect();
      const delta = horizontal
        ? x < view.left + 30
          ? -7
          : x > view.right - 30
            ? 7
            : 0
        : y < view.top + 30
          ? -7
          : y > view.bottom - 30
            ? 7
            : 0;
      if (horizontal) list.scrollLeft += delta;
      else list.scrollTop += delta;
      const hit = document
        .elementFromPoint(
          Math.max(view.left + 5, Math.min(view.right - 5, x)),
          Math.max(view.top + 5, Math.min(view.bottom - 5, y)),
        )
        ?.closest(".tile,.fileRow");
      const index = items.indexOf(hit);
      if (index >= 0 && index !== target) {
        items[target].classList.remove("over");
        target = index;
        items[target].classList.add("over");
      }
      frame = requestAnimationFrame(update);
    }
    function track(e) {
      if (e.pointerId !== pointer) return;
      x = e.clientX;
      y = e.clientY;
    }
    function finish(e) {
      if (e.pointerId !== pointer) return;
      cancelAnimationFrame(frame);
      row.classList.remove("moving");
      items[target].classList.remove("over");
      list.removeEventListener("pointermove", track);
      for (const type of ["pointerup", "pointercancel", "lostpointercapture"])
        list.removeEventListener(type, finish);
      if (e.type === "pointerup" && target !== from) moveItem(from, target);
    }
    list.addEventListener("pointermove", track);
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"])
      list.addEventListener(type, finish);
    update();
  });
}
touchSort($("pages"), ".touchGrip", move);
touchSort($("fileList"), ".fileRow > svg", moveFile);
// The canvas is only a view. Store integer coordinates on the original image.
function imageSize(p) {
  const file = job.files[sourceIndex(p.id)];
  return file.sizes?.[p.id - file.start];
}
let photo, dragCrop;
const clamp = (v, min, max) => Math.max(min, Math.min(max, Math.round(v)));
function dimensions() {
  return photo.turn % 2 ? [photo.h, photo.w] : [photo.w, photo.h];
}
function refreshCrop() {
  const [w, h] = dimensions(),
    [l, t, r, b] = photo.box;
  const frame = $("cropFrame");
  frame.style.setProperty(
    "--shade",
    [-t, -(w - r), -(h - b), -l]
      .map((v, i) => (v * 100) / (i % 2 ? r - l : b - t) + "%")
      .join(" "),
  );
  Object.assign(frame.style, {
    left: (100 * l) / w + "%",
    top: (100 * t) / h + "%",
    width: (100 * (r - l)) / w + "%",
    height: (100 * (b - t)) / h + "%",
  });
  ["cropX", "cropY", "cropW", "cropH"].forEach((id, i) => {
    $(id).value = [l, t, r - l, b - t][i];
    $(id).max = [w - 1, h - 1, w - l, h - t][i];
  });
  $("cropStatus").textContent =
    r - l + " × " + (b - t) + " px · " + photo.turn * 90 + "°";
}
function drawPhoto() {
  if (!photo?.image.naturalWidth) return;
  const [w, h] = dimensions(),
    canvas = $("photoCanvas"),
    img = photo.image;
  const scale = Math.min(1, 2200 / Math.max(w, h));
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext("2d");
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((photo.turn * Math.PI) / 2);
  const dw = photo.turn % 2 ? canvas.height : canvas.width,
    dh = photo.turn % 2 ? canvas.width : canvas.height;
  ctx.drawImage(img, -dw / 2, -dh / 2, dw, dh);
  const width = Math.min(
    $("photoEditor").clientWidth - 60,
    (window.innerHeight * 0.43 * w) / h,
  );
  $("photoStage").style.width = width + "px";
  refreshCrop();
}
button("editPhoto", () => {
  const p = page(),
    [w, h] = imageSize(p);
  const image = new Image();
  photo = {
    id: p.id,
    w,
    h,
    image,
    turn: p.edit?.turn || 0,
    box: p.edit ? [...p.edit.box] : [0, 0, w, h],
  };
  $("photoName").textContent = pageLabel(p.id);
  $("photoEditor").showModal();
  $("photoStage").hidden = true;
  $("savePhoto").disabled = true;
  $("cropStatus").textContent = "Loading image…";
  image.onload = () => {
    if (photo?.image !== image) return;
    $("photoStage").hidden = false;
    $("savePhoto").disabled = false;
    drawPhoto();
  };
  image.onerror = () => {
    if (photo?.image === image) {
      $("photoEditor").close();
      error("Could not open this image. Please try again.");
    }
  };
  import("../engine.js?v=wide1")
    .then((m) => m.thumb(p.id, null, true))
    .then((src) => (image.src = src))
    .catch(image.onerror);
});
$("photoEditor").onclose = () => {
  dragCrop = null;
  photo = null;
  $("photoCanvas").width = 1;
};
window.addEventListener("resize", () => {
  if (photo && !$("cropValues").contains(document.activeElement)) drawPhoto();
});
function turned(edit, size, clockwise) {
  const turn = edit?.turn || 0;
  const result = { turn: (turn + (clockwise ? 1 : 3)) % 4 };
  if (size) {
    const [w, h] = turn % 2 ? [size[1], size[0]] : size;
    const [l, t, r, b] = edit?.box || [0, 0, w, h];
    result.box = clockwise ? [h - b, l, h - t, r] : [t, w - r, b, w - l];
  }
  return result;
}
function rotatePages(clockwise) {
  const scope = $("rotateScope").value;
  const file = sourceIndex(state.active);
  change(() => {
    for (const p of state.pages) {
      if (scope === "page" && p.id !== state.active) continue;
      if (scope === "file" && sourceIndex(p.id) !== file) continue;
      const size = imageSize(p);
      const edit = turned(p.edit, size, clockwise);
      if (!edit.turn && (!size || edit.box.join() === [0, 0, ...size].join()))
        delete p.edit;
      else p.edit = edit;
    }
  });
}
button("rotateLeft", () => rotatePages(false));
button("rotateRight", () => rotatePages(true));
function rotatePhoto(clockwise) {
  Object.assign(photo, turned(photo, [photo.w, photo.h], clockwise));
  drawPhoto();
}
button("turnLeft", () => rotatePhoto(false));
button("turnRight", () => rotatePhoto(true));
button("uncrop", () => {
  photo.box = [0, 0, ...dimensions()];
  refreshCrop();
});
button("photoReset", () => {
  photo.turn = 0;
  photo.box = [0, 0, photo.w, photo.h];
  drawPhoto();
});
for (const id of ["cropX", "cropY", "cropW", "cropH"]) {
  $(id).onchange = () => {
    const [w, h] = dimensions();
    let [l, t, r, b] = photo.box;
    const val = Number($(id).value);
    if ($(id).value !== "" && Number.isFinite(val)) {
      if (id === "cropX") {
        const width = r - l;
        l = clamp(val, 0, w - 1);
        r = Math.min(w, l + width);
      }
      if (id === "cropY") {
        const height = b - t;
        t = clamp(val, 0, h - 1);
        b = Math.min(h, t + height);
      }
      if (id === "cropW") r = clamp(l + val, l + 1, w);
      if (id === "cropH") b = clamp(t + val, t + 1, h);
    }
    photo.box = [l, t, r, b];
    refreshCrop();
  };
  $(id).onkeydown = (e) => {
    if (e.key === "Enter") e.target.blur();
  };
}
const stage = $("photoStage");
stage.onpointerdown = (e) => {
  if (!e.isPrimary || e.button !== 0) return;
  e.preventDefault();
  stage.setPointerCapture(e.pointerId);
  const view = stage.getBoundingClientRect();
  const [w, h] = dimensions();
  const mode =
    e.target.dataset.corner ||
    (e.target === stage || e.target === $("photoCanvas") ? "new" : "move");
  dragCrop = {
    x: e.clientX,
    y: e.clientY,
    mode,
    view,
    box: [...photo.box],
    pointer: e.pointerId,
    startX: clamp(((e.clientX - view.left) * w) / view.width, 0, w - 1),
    startY: clamp(((e.clientY - view.top) * h) / view.height, 0, h - 1),
  };
};
stage.onpointermove = (e) => {
  if (!dragCrop || dragCrop.pointer !== e.pointerId) return;
  const { mode, x, y, view, box, startX, startY } = dragCrop;
  const [w, h] = dimensions(),
    [l, t, r, b] = box;
  const dx = Math.round(((e.clientX - x) * w) / view.width),
    dy = Math.round(((e.clientY - y) * h) / view.height);
  if (mode === "move") {
    const mx = clamp(dx, -l, w - r),
      my = clamp(dy, -t, h - b);
    photo.box = [l + mx, t + my, r + mx, b + my];
  } else if (mode === "new") {
    const ex = clamp(startX + dx, 0, w),
      ey = clamp(startY + dy, 0, h);
    photo.box = [
      Math.min(startX, ex),
      Math.min(startY, ey),
      Math.max(startX + 1, ex),
      Math.max(startY + 1, ey),
    ];
  } else {
    photo.box = [
      mode.includes("w") ? clamp(l + dx, 0, r - 1) : l,
      mode.includes("n") ? clamp(t + dy, 0, b - 1) : t,
      mode.includes("e") ? clamp(r + dx, l + 1, w) : r,
      mode.includes("s") ? clamp(b + dy, t + 1, h) : b,
    ];
  }
  refreshCrop();
};
stage.onlostpointercapture = () => (dragCrop = null);
button("savePhoto", () => {
  const { turn, box, w, h } = photo;
  $("photoEditor").close();
  sheetMode = false;
  change(() => {
    if (turn === 0 && box.join() === [0, 0, w, h].join()) delete page().edit;
    else page().edit = { turn, box: [...box] };
  });
  preview();
});
