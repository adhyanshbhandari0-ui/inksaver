"use strict";
let accountState = { user: null },
  records = [],
  folders = [],
  folderFilter = null;
let section = "Home",
  picked = new Set(),
  descending = true,
  signingUp = false,
  pendingLogin,
  pendingNav;
const tabs = [
  ["House", "Home"],
  ["FileUp", "Convert PDF / PPT"],
  ["Files", "My Documents"],
  ["Clock3", "Recent Files"],
  ["Star", "Favourites"],
  ["Folder", "Folders"],
  ["Trash2", "Trash"],
  ["Settings", "Settings"],
];
const el = (tag, cls = "", text = "") => {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = text;
  return node;
};
function actionBtn(symbol, title, handler, short = false) {
  const b = el("button");
  b.title = title;
  b.setAttribute("aria-label", title);
  b.innerHTML = icon(symbol);
  if (!short) b.append(title);
  b.onclick = handler;
  return b;
}
const bytes = (n) =>
  n >= 1048576
    ? (n / 1048576).toFixed(1) + " MB"
    : n >= 1024
      ? (n / 1024).toFixed(1) + " KB"
      : n + " B";
async function libraryRequest(path, data) {
  return (await import("../storage.js?v=mark1")).request(path, data);
}
function notifySaved(message) {
  const toast = el("div", "toast", message);
  toast.setAttribute("role", "status");
  document.body.append(toast);
  setTimeout(() => toast.remove(), 3500);
}
function displayAccount() {
  const user = accountState.user;
  $("accountName").textContent = user ? user.email : accountState.empty ? "Set up library" : "Sign in";
  $("account").title = $("accountName").textContent;
  $("autoNote").hidden = !user?.autosave;
  if (accountState.cloud)
    document.querySelector(".privacy").textContent =
      "Unsaved files are temporary. Saved files go to your cloud library.";
  if (!accountState.enabled) $("accountName").textContent = "Guest";
  $("space").hidden = !user;
  if (user) {
    $("storageLabel").textContent = accountState.cloud
      ? "Cloud storage"
      : "Local storage";
    $("spaceBar").value = user.used;
    $("spaceBar").max = user.limit;
    $("spaceText").textContent =
      bytes(user.used) + " used · " + bytes(user.limit - user.used) + " free";
  }
}
async function refreshAccount() {
  try {
    accountState = await libraryRequest("me");
    displayAccount();
  } catch (e) {
    accountState = { enabled: false, user: null };
    displayAccount();
    error(e.message);
  }
}
function drawer(open) {
  document.body.classList.toggle("drawerOpen", open);
  $("navShade").hidden = !open;
  $("menuToggle").setAttribute("aria-expanded", String(open));
}
button("menuToggle", () =>
  drawer(!document.body.classList.contains("drawerOpen")),
);
button("navShade", () => drawer(false));
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") drawer(false);
});
for (const [sym, title] of tabs) {
  const b = actionBtn(sym, title, () => navigateLibrary(title));
  b.dataset.section = title;
  $("navLinks").append(b);
}
function highlight() {
  for (const b of $("navLinks").children)
    b.classList.toggle(
      "chosen",
      b.dataset.section === (job ? "Convert PDF / PPT" : section),
    );
}
function authView(create) {
  signingUp = create;
  $("loginTitle").textContent = create
    ? "Create a local library"
    : "Unlock your local library";
  $("loginSubmit").textContent = create ? "Create library" : "Unlock library";
  $("swapLogin").textContent = create
    ? "Unlock existing library"
    : "Create a local library";
  $("password").autocomplete = create ? "new-password" : "current-password";
  $("loginError").textContent = "";
  $("loginNote").textContent = accountState.cloud
    ? "Save and reopen documents across devices."
    : create
      ? (accountState.empty ? "No library found in this browser profile. " : "") +
        "Choose a new passphrase for this browser only. It cannot be reset. Clearing site data deletes your library. Files from the Mac app stay separate."
      : "Use the email and passphrase you chose in this browser profile. If you saved files in the Mac app, open that app to access them.";
}
async function requireLogin(after) {
  await refreshAccount();
  if (accountState.user) return after();
  if (!accountState.enabled)
    return error("Enable browser storage to use the library.");
  pendingLogin = after;
  authView(accountState.empty === true);
  $("password").value = "";
  $("rememberLogin").checked = false;
  $("loginDialog").showModal();
}
function signedIn() {
  $("loginDialog").close();
  $("password").value = "";
  displayAccount();
  const next = pendingLogin;
  pendingLogin = null;
  if (next) next();
}
button("swapLogin", () => {
  $("password").value = "";
  authView(!signingUp);
  $("password").focus();
});
$("credentials").onsubmit = async (e) => {
  e.preventDefault();
  $("loginSubmit").disabled = true;
  try {
    accountState = await libraryRequest(
      "auth/" + (signingUp ? "signup" : "login"),
      {
        email: $("email").value,
        password: $("password").value,
        staySignedIn: $("rememberLogin").checked,
      },
    );
    signedIn();
  } catch (e) {
    $("loginError").textContent = e.message;
  } finally {
    $("loginSubmit").disabled = false;
  }
};
button("account", () =>
  accountState.user
    ? navigateLibrary("Settings")
    : requireLogin(() => notifySaved("Signed in")),
);
async function reloadLibrary() {
  const data = await libraryRequest("items");
  records = data.documents;
  folders = data.folders;
  accountState.user = data.user;
  displayAccount();
}
async function navigateLibrary(title) {
  drawer(false);
  if (job) {
    if (title === "Convert PDF / PPT") return;
    pendingNav = title;
    askExit();
    return;
  }
  if (title === "Home" || title === "Convert PDF / PPT") {
    section = title;
    $("home").hidden = false;
    $("library").hidden = true;
    highlight();
    window.scrollTo(0, 0);
    if (title !== "Home") $("choose").focus();
    return;
  }
  await requireLogin(async () => {
    try {
      await reloadLibrary();
      section = title;
      folderFilter = null;
      picked.clear();
      $("searchDocs").value = "";
      $("home").hidden = true;
      $("library").hidden = false;
      $("libTitle").textContent = title;
      $("createFolder").hidden = title !== "Folders";
      $("libBody").hidden = title === "Settings";
      $("preferences").hidden = title !== "Settings";
      $("signedIn").textContent = accountState.user.email;
      $("storeLocation").textContent =
        (accountState.cloud
          ? "Your documents are in the connected cloud library."
          : "Your documents are stored in this browser. Cloud sync is not configured.") +
        (accountState.google
          ? ""
          : " Download backups before clearing site data.");
      $("rememberSettings").checked = accountState.user.remembered;
      $("autoSave").checked = accountState.user.autosave;
      $("autoOriginals").checked = accountState.user.retain;
      highlight();
      renderLibrary();
      window.scrollTo(0, 0);
    } catch (e) {
      error(e.message);
    }
  });
}
$("exitDialog").addEventListener("close", () => {
  const target = pendingNav;
  pendingNav = null;
  if (!job) navigateLibrary(target || "Home");
});
button("savePreferences", async () => {
  try {
    accountState = await libraryRequest("settings", {
      staySignedIn: $("rememberSettings").checked,
      autosave: $("autoSave").checked,
      retain: $("autoOriginals").checked,
    });
    displayAccount();
    notifySaved("Settings saved");
  } catch (e) {
    error(e.message);
  }
});
button("logout", async () => {
  try {
    await libraryRequest("auth/logout", {});
    records = [];
    folders = [];
    picked.clear();
    $("docList").replaceChildren();
    $("folders").replaceChildren();
    $("email").value = "";
    $("signedIn").textContent = "";
    await refreshAccount();
    navigateLibrary("Home");
  } catch (e) {
    error(e.message);
  }
});
function fillFolders(id, value) {
  $(id).replaceChildren(
    new Option("No folder", ""),
    ...folders.map((f) => new Option(f.name, f.id)),
  );
  $(id).value = value || "";
}
button("saveLibrary", () =>
  requireLogin(async () => {
    try {
      await reloadLibrary();
      $("saveName").value =
        exportStem() || job.name ||
        (job.files.length > 1
          ? "Combined"
          : job.files[0].name.replace(/\.[^.]+$/, ""));
      $("saveDescription").textContent =
        "Save all " +
        state.pages.length +
        " retained pages as one PDF " +
        (accountState.cloud ? "in your cloud library." : "in this browser.");
      fillFolders("saveFolder");
      $("retainSources").checked = false;
      $("saveDialog").showModal();
      $("saveName").select();
    } catch (e) {
      error(e.message);
    }
  }),
);
button("confirmSave", () => {
  const name = $("saveName").value.trim();
  if (!name) {
    $("saveName").focus();
    return;
  }
  $("saveDialog").close();
  working("Saving your PDF…", async () => {
    await post(url("export"), {
      pages: state.pages,
      layout: exportLayout(),
      save: {
        name,
        folder: $("saveFolder").value,
        retain: $("retainSources").checked,
      },
    });
    await refreshAccount();
    notifySaved("Saved to My Documents");
  });
});
const savedObserver = new IntersectionObserver(
  (entries) => {
    for (const e of entries)
      if (e.isIntersecting) {
        savedObserver.unobserve(e.target);
        queue = queue
          .then(() => e.target.isConnected && e.target.loadPage())
          .catch((e) => error(e.message));
      }
  },
  { rootMargin: "200px" },
);
async function previewSaved(d) {
  const data = await libraryRequest("item/" + d.id + "/pdf");
  const engine = await import("../engine.js?v=mark1");
  $("pdfName").textContent = d.name;
  $("pdfPages").replaceChildren(
    ...Array.from({ length: d.pages }, (_, i) => {
      const img = el("img");
      img.alt = "Page " + (i + 1);
      img.loading = "lazy";
      img.loadPage = async () => (img.src = await engine.savedPage(data, i));
      img.style.minHeight = "200px";
      savedObserver.observe(img);
      return img;
    }),
  );
  $("pdfView").showModal();
  $("pdfPages").scrollTop = 0;
}
$("pdfView").onclose = () => $("pdfPages").replaceChildren();
function reopenProject(data) {
  job = data;
  resetFilename(data.name);
  state = initial(false);
  if (data.settings) {
    const pages = data.settings.pages;
    const kept = new Set(pages.map((p) => p.id));
    state.deleted = state.pages
      .filter((p) => !kept.has(p.id))
      .reverse()
      .map((item) => ({ at: item.id, item }));
    state.pages = pages;
    state.active = pages[0].id;
    state.layout = data.settings.layout;
  } else {
    for (const p of state.pages) {
      p.style = { mode: "original" };
      p.checked = false;
    }
  }
  selection.clear();
  past = [];
  future = [];
  custom = defaults();
  sheetMode = false;
  $("rotateScope").value="page";
  $("format").value = $("outputMode").value = "combined";
  document.body.classList.add("editing");
  history.pushState({ inkEditor: true }, "", location.href);
  window.addEventListener("beforeunload", warnBeforeLeave);
  $("library").hidden = true;
  $("home").hidden = true;
  $("editor").hidden = false;
  setZoom(100);
  render();
  window.scrollTo(0, 0);
  if (!data.settings)
    notifySaved("Opened the saved PDF. The original files were not retained.");
}
async function act(d, operation, params = {}) {
  await working(
    operation === "edit" ? "Opening project…" : "Updating library…",
    async () => {
      const result = await libraryRequest(
        d ? "item/" + d.id + "/" + operation : operation,
        params,
      );
      if (operation === "edit") {
        reopenProject(result);
        return;
      }
      picked.clear();
      await reloadLibrary();
      renderLibrary();
    },
  );
}
function itemPrompt(d, operation) {
  const moving = operation === "move";
  $("itemTitle").textContent = {
    folder: "Create folder",
    rename: "Rename document",
    move: "Move to folder",
  }[operation];
  $("itemName").hidden = moving;
  $("itemFolder").hidden = !moving;
  $("itemName").value = d?.name || "";
  if (moving) fillFolders("itemFolder", d.folder);
  $("itemDialog").showModal();
  if (!moving) $("itemName").select();
  button("itemConfirm", () => {
    const name = $("itemName").value.trim();
    if (!moving && !name) return;
    $("itemDialog").close();
    act(d, operation, moving ? { folder: $("itemFolder").value } : { name });
  });
}
$("itemName").onkeydown = (e) => {
  if (e.key === "Enter") $("itemConfirm").click();
};
button("createFolder", () => itemPrompt(null, "folder"));
function docCard(d) {
  const card = el("article", "docCard");
  const check = el("input");
  check.type = "checkbox";
  check.checked = picked.has(d.id);
  check.setAttribute("aria-label", "Select " + d.name);
  check.onchange = () => {
    if (check.checked) picked.add(d.id);
    else picked.delete(d.id);
    updateBulk();
  };
  const photo = el("button", "cover");
  photo.setAttribute("aria-label", "Preview " + d.name);
  const img = el("img");
  img.alt = "";
  img.loading = "lazy";
  img.src = d.thumb;
  photo.append(img);
  if (!d.deleted) photo.onclick = () => previewSaved(d);
  else {
    photo.disabled = true;
    card.append(photo);
  }
  const body = el("div", "docBody");
  const heading = el("div", "docTop");
  heading.append(el("strong", "", d.name + ".pdf"));
  const star = actionBtn(
    "Star",
    d.favourite ? "Remove favourite" : "Favourite",
    () => act(d, "favourite"),
    true,
  );
  if (d.favourite) star.classList.add("gold");
  if (!d.deleted) heading.append(star);
  const line = el("small", "", new Date(d.created * 1000).toLocaleString());
  const info = el(
    "small",
    "",
    bytes(d.size) +
      " · " +
      d.pages +
      (d.pages === 1 ? " page" : " pages") +
      " · " +
      (d.saving == null
        ? "No estimate"
        : "≈ " +
          Math.abs(d.saving) +
          "% " +
          (d.saving < 0 ? "more ink" : "ink saved")),
  );
  body.append(heading, line, info);
  const folder = folders.find((f) => f.id === d.folder);
  if (folder) body.append(el("small", "folderTag", folder.name));
  const actions = el("div", "docActions");
  if (d.deleted) {
    body.append(
      el(
        "small",
        "",
        Math.max(
          0,
          Math.ceil((d.deleted * 1000 + 2592000000 - Date.now()) / 86400000),
        ) + " days left to restore",
      ),
    );
    actions.append(
      actionBtn("ArchiveRestore", "Restore", () => act(d, "restore")),
    );
  } else {
    card.append(check, photo);
    const download = el("a");
    download.href = "#";
    download.onclick = async (e) => {
      e.preventDefault();
      try {
        const a = el("a");
        a.download = d.name + ".pdf";
        a.href = URL.createObjectURL(
          new Blob([await libraryRequest("item/" + d.id + "/pdf")], {
            type: "application/pdf",
          }),
        );
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 60000);
      } catch (e) {
        error(e.message);
      }
    };
    download.download = d.name + ".pdf";
    download.title = "Download";
    download.setAttribute("aria-label", "Download");
    download.innerHTML = icon("Download");
    actions.append(
      actionBtn("Eye", "Preview", () => previewSaved(d), true),
      download,
      actionBtn("Pencil", "Edit Again", () => act(d, "edit"), true),
      actionBtn(
        "FolderInput",
        "Move to folder",
        () => itemPrompt(d, "move"),
        true,
      ),
      actionBtn("Copy", "Duplicate", () => act(d, "duplicate"), true),
      actionBtn("FileText", "Rename", () => itemPrompt(d, "rename"), true),
      actionBtn("Trash2", "Delete", () => act(d, "delete"), true),
    );
    body.append(el("small", "", d.editable ? "Editable project" : "PDF only"));
  }
  for (const b of actions.children) {
    if (b.title && b.title !== "Restore")
      b.append(
        el(
          "span",
          "actionName",
          b.title === "Move to folder"
            ? "Move"
            : b.title === "Edit Again"
              ? "Edit again"
              : b.title,
        ),
      );
  }
  card.append(body, actions);
  return card;
}
function filtered() {
  const query = $("searchDocs").value.toLowerCase().trim(),
    key = $("sortDocs").value;
  return records
    .filter(
      (d) =>
        Boolean(d.deleted) === (section === "Trash") &&
        (section !== "Favourites" || d.favourite) &&
        (section !== "Folders" ||
          folderFilter === null ||
          d.folder === folderFilter) &&
        (section !== "Recent Files" ||
          d.created * 1000 > Date.now() - 30 * 86400000) &&
        (d.name + ".pdf").toLowerCase().includes(query),
    )
    .sort(
      (a, b) =>
        (descending ? -1 : 1) *
        (key === "name" ? a.name.localeCompare(b.name) : a[key] - b[key]),
    );
}
function updateBulk() {
  const list = filtered();
  $("allDocs").parentElement.hidden = section === "Trash";
  $("allDocs").checked = !!list.length && list.length === picked.size;
  $("allDocs").indeterminate = picked.size > 0 && picked.size < list.length;
  $("libCount").textContent = picked.size
    ? picked.size + " selected"
    : list.length + " documents";
  $("bulk").hidden = !picked.size;
}
function renderLibrary() {
  $("folders").replaceChildren();
  if (section === "Folders") {
    for (const f of [{ id: null, name: "All folders" }, ...folders]) {
      const b = actionBtn("Folder", f.name, () => {
        folderFilter = f.id;
        picked.clear();
        renderLibrary();
      });
      if (folderFilter === f.id) b.classList.add("chosen");
      $("folders").append(b);
    }
  }
  const list = filtered();
  $("docList").replaceChildren(...list.map(docCard));
  if (!list.length) {
    const empty = el("div", "emptyLib");
    empty.innerHTML = icon(section === "Trash" ? "Trash2" : "Files");
    empty.append(
      el(
        "h3",
        "",
        $("searchDocs").value
          ? "No matching documents"
          : section === "Trash"
            ? "Trash is empty"
            : "No documents here yet",
      ),
    );
    if (section === "Trash")
      empty.append(
        el("p", "", "Deleted documents can be restored for 30 days."),
      );
    else
      empty.append(
        actionBtn("FileUp", "Convert files", () =>
          navigateLibrary("Convert PDF / PPT"),
        ),
      );
    $("docList").append(empty);
  }
  updateBulk();
}
$("searchDocs").oninput = () => {
  picked.clear();
  renderLibrary();
};
$("sortDocs").onchange = () => {
  descending = $("sortDocs").value !== "name";
  renderLibrary();
};
button("reverse", () => {
  descending = !descending;
  renderLibrary();
});
function viewList(list) {
  $("docList").classList.toggle("list", list);
  $("listView").classList.toggle("chosen", list);
  $("gridView").classList.toggle("chosen", !list);
  localStorage.setItem("inkLibraryLayout", list ? "list" : "grid");
}
button("gridView", () => viewList(false));
button("listView", () => viewList(true));
$("allDocs").onchange = (e) => {
  picked = new Set(e.target.checked ? filtered().map((d) => d.id) : []);
  renderLibrary();
};
button("bulk", () =>
  working("Preparing ZIP…", async () => {
    const res = await libraryRequest("bulk", { ids: [...picked] });
    const a = el("a");
    a.download = "InkSaver-documents.zip";
    a.href = URL.createObjectURL(await res.blob());
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }),
);
viewList(localStorage.getItem("inkLibraryLayout") === "list");
refreshAccount();
highlight();
new MutationObserver(highlight).observe($("editor"), {
  attributes: true,
  attributeFilter: ["hidden"],
});
window.addEventListener("focus", () => refreshAccount());
button("backup", () =>
  working("Encrypting backup…", async () => {
    const storage = await import("../storage.js?v=mark1"),
      a = el("a");
    a.download =
      "InkSaver-" + new Date().toISOString().slice(0, 10) + ".inksave";
    a.href = URL.createObjectURL(await storage.backup());
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  }),
);
button("importBackup", () => $("backupFile").click());
$("backupFile").onchange = () => {
  const file = $("backupFile").files[0];
  $("backupFile").value = "";
  if (!file) return;
  $("restoreDialog").showModal();
  button("restoreConfirm", () => {
    const passphrase = $("restorePassphrase").value;
    $("restoreDialog").close();
    working("Verifying backup…", async () => {
      await (await import("../storage.js?v=mark1")).restore(file, passphrase);
      await refreshAccount();
      navigateLibrary("Settings");
      notifySaved("Library restored");
    });
  });
};
$("restoreDialog").onclose = () => ($("restorePassphrase").value = "");
