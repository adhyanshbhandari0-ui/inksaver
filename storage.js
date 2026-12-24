import { zipSync } from "./zip.js";
const enc = new TextEncoder(),
  dec = new TextDecoder(),
  random = (n) => crypto.getRandomValues(new Uint8Array(n));
let session;
const database = new Promise((ok, no) => {
  const r = indexedDB.open("InkSaverPages", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("vault");
  r.onerror = () => no(r.error);
  r.onsuccess = () => ok(r.result);
});
async function access(fn, write = false) {
  const db = await database;
  return new Promise((ok, no) => {
    const tx = db.transaction("vault", write ? "readwrite" : "readonly"),
      req = fn(tx.objectStore("vault"));
    tx.oncomplete = () => ok(req?.result);
    tx.onabort = () => no(tx.error);
  });
}
const get = (id) => access((s) => s.get(id));
async function seal(key, bytes, id) {
  const iv = random(12);
  return {
    iv,
    data: await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: enc.encode(id) },
      key,
      bytes,
    ),
  };
}
async function unseal(key, obj, id) {
  if (!obj) throw Error("Saved file unavailable.");
  return new Uint8Array(
    await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: obj.iv, additionalData: enc.encode(id) },
      key,
      obj.data,
    ),
  );
}
// Numeric keys cannot collide with the string email and document IDs.
// IndexedDB clones a non-extractable CryptoKey. Never store the passphrase.
const rememberedSlot = 0;
async function remember(enabled) {
  const current = session;
  await access((store) => enabled
    ? store.put({ email: current.email, key: current.key }, rememberedSlot)
    : store.delete(rememberedSlot), true);
  current.remembered = enabled;
}
async function resume() {
  const saved = await get(rememberedSlot);
  if (!saved) return;
  const { email, key } = saved;
  const record = await get(email);
  try {
    const info = JSON.parse(dec.decode(await unseal(key, record, email)));
    session = { email, key, info, salt: record.salt, version: record.version, remembered: true };
  } catch {
    // A missing or unreadable device key must still allow manual unlock.
    return;
  }
  await purge();
}
const ready = resume().catch(() => { session = null; });
async function account() {
  const result = { enabled: true, cloud: false, google: false, user: null };
  if (!session) result.empty = (await access((store) => store.count())) === 0;
  if (session) {
    const { email, info } = session;
    const { usage, quota } = await navigator.storage.estimate();
    result.user = {
      email,
      remembered: !!session.remembered,
      used: usage,
      limit: quota,
      autosave: info.autosave,
      retain: info.retain,
    };
  }
  return result;
}
async function commit(info, changes = {}, remove = []) {
  const { key, salt, email, version } = session;
  const record = {
    salt,
    version: version + 1,
    ...(await seal(key, enc.encode(JSON.stringify(info)), email)),
  };
  await access((s) => {
    const check = s.get(email);
    check.onsuccess = () => {
      if ((check.result?.version || 0) !== version) {
        s.transaction.abort();
        return;
      }
      s.put(record, email);
      for (const [id, value] of Object.entries(changes)) s.put(value, id);
      for (const id of remove) s.delete(id);
    };
  }, true).catch((e) => {
    throw Error(
      e?.name === "QuotaExceededError"
        ? "Browser storage full. Download the PDF instead."
        : "Library changed in another tab or storage is unavailable. Sign in again.",
    );
  });
  session.info = info;
  session.version++;
}
async function login({ email, password, staySignedIn }, create) {
  email = email.trim().toLowerCase();
  const record = await get(email);
  if (create && record)
    throw Error("A library already exists for this email here. Choose Unlock existing library below.");
  if (!create && !record)
    throw Error("No library for this email in this browser profile. Check your original browser or choose Create a local library below.");
  if (password.length < 10) throw Error("Use at least 10 characters.");
  const salt = record?.salt || random(16);
  const secret = await crypto.subtle.importKey(
    "raw",
    enc.encode(password),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  const key = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: 600000, hash: "SHA-256" },
    secret,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  const info = record
    ? JSON.parse(
        dec.decode(
          await unseal(key, record, email).catch(() => {
            throw Error("Incorrect password or damaged browser data.");
          }),
        ),
      )
    : { documents: [], folders: [], retain: false, autosave: false };
  session = { email, salt, key, info, version: record?.version || 0 };
  try {
    if (create) await commit(info);
    await purge();
    await remember(!!staySignedIn);
  } catch (e) {
    session = null;
    throw e;
  }
  return account();
}
async function purge() {
  const info = structuredClone(session.info),
    remove = [];
  info.documents = info.documents.filter((d) => {
    if (!d.deleted || d.deleted * 1000 > Date.now() - 30 * 86400000)
      return true;
    remove.push(d.id, ...(d.files || []).map((f) => f.id));
    return false;
  });
  if (remove.length) await commit(info, {}, remove);
}
async function raw(id) {
  return unseal(session.key, await get(id), id);
}
export async function storeDoc(fields, data, originals, settings, retain) {
  if (!session) throw Error("Sign in to save.");
  const info = structuredClone(session.info),
    id = crypto.randomUUID(),
    changes = {};
  const d = {
    ...fields,
    id,
    size: data.length,
    created: Date.now() / 1000,
    favourite: false,
    editable: retain ?? info.retain,
  };
  changes[id] = await seal(session.key, data, id);
  if (d.editable) {
    d.files = [];
    d.settings = settings;
    for (const file of originals) {
      const ref = crypto.randomUUID();
      changes[ref] = await seal(session.key, await file.arrayBuffer(), ref);
      d.files.push({ id: ref, name: file.name, type: file.type });
    }
  }
  info.documents.push(d);
  await commit(info, changes);
}
export async function request(path, data = {}) {
  await ready;
  if (path === "auth/logout") {
    if (session) await remember(false);
    session = null;
  }
  if (path === "me" || path === "auth/logout") return account();
  if (path.startsWith("auth/")) return login(data, path === "auth/signup");
  if (!session) throw Error("Sign in to your browser library first.");
  if (path === "items") {
    await purge();
    return { ...session.info, user: (await account()).user };
  }
  const info = structuredClone(session.info);
  if (path === "settings") {
    if (typeof data.staySignedIn === "boolean") await remember(data.staySignedIn);
    Object.assign(info, { retain: data.retain, autosave: data.autosave });
    await commit(info);
    return account();
  }
  if (path === "folder") {
    info.folders.push({ id: crypto.randomUUID(), name: data.name });
    return commit(info);
  }
  if (path === "bulk") {
    const entries = {};
    for (const [i, id] of data.ids.entries()) {
      const d = info.documents.find((d) => d.id === id && !d.deleted);
      if (d)
        entries[i + 1 + " - " + d.name.replace(/[\\/:*?"<>|]/g, "_") + ".pdf"] =
          await raw(id);
    }
    return new Response(zipSync(entries, { level: 0 }));
  }
  const [, id, op] = path.split("/"),
    d = info.documents.find((x) => x.id === id);
  if (!d) throw Error("Document unavailable.");
  const changes = {};
  switch (op) {
    case "pdf":
      return raw(id);
    case "edit": {
      const engine = await import("./engine.js?v=clean1");
      engine.close();
      let result;
      if (d.files)
        for (const f of d.files)
          result = await engine.add(
            new File([await raw(f.id)], f.name, { type: f.type }),
          );
      else
        result = await engine.add(
          new File([await raw(id)], d.name + ".pdf", {
            type: "application/pdf",
          }),
        );
      return { ...result, settings: d.settings, name: d.name };
    }
    case "delete":
      d.deleted = Date.now() / 1000;
      break;
    case "restore":
      d.deleted = null;
      break;
    case "move":
      d.folder = data.folder;
      break;
    case "favourite":
      d.favourite = !d.favourite;
      break;
    case "rename":
      d.name = data.name;
      break;
    case "duplicate": {
      const copy = structuredClone(d);
      for (const item of [copy, ...(copy.files || [])]) {
        const value = await raw(item.id);
        item.id = crypto.randomUUID();
        changes[item.id] = await seal(session.key, value, item.id);
      }
      copy.created = Date.now() / 1000;
      copy.name += " copy";
      info.documents.push(copy);
      break;
    }
    default:
      throw Error("Unknown library action.");
  }
  await commit(info, changes);
}
// Portable snapshots contain only encrypted records. Restore verifies every record before writing.
function refs(info) {
  return info.documents.flatMap((d) => [
    d.id,
    ...(d.files || []).map((f) => f.id),
  ]);
}
export async function backup() {
  const { email, info, version } = session,
    head = await get(email);
  if (head.version !== version)
    throw Error("Sign in again to back up the latest version.");
  const pieces = [enc.encode("INK01"), head.salt];
  for (const record of [head, ...(await Promise.all(refs(info).map(get)))]) {
    const len = new DataView(new ArrayBuffer(4));
    len.setUint32(0, record.data.byteLength);
    pieces.push(len, record.iv, record.data);
  }
  return new Blob(pieces, { type: "application/octet-stream" });
}
export async function restore(file, passphrase) {
  const { email, info } = session;
  if (info.documents.length || info.folders.length)
    throw Error(
      "Import requires an empty local library to protect your files.",
    );
  const bytes = new Uint8Array(await file.arrayBuffer());
  let i = 0;
  function take(n) {
    if (i + n > bytes.length) throw Error("Incomplete backup.");
    i += n;
    return bytes.subarray(i - n, i);
  }
  if (dec.decode(take(5)) !== "INK01")
    throw Error("Choose an InkSaver backup.");
  const salt = take(16);
  const source = await crypto.subtle.importKey(
    "raw",
    enc.encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  const key = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt, iterations: 600000, hash: "SHA-256" },
    source,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"],
  );
  async function read(id) {
    const n = new DataView(take(4).slice().buffer).getUint32(0);
    return unseal(key, { iv: take(12), data: take(n) }, id).catch(() => {
      throw Error("Check the original email, backup passphrase and file.");
    });
  }
  const saved = JSON.parse(dec.decode(await read(email))),
    changes = {};
  for (const d of saved.documents)
    for (const item of [d, ...(d.files || [])]) {
      const data = await read(item.id);
      item.id = crypto.randomUUID();
      changes[item.id] = await seal(session.key, data, item.id);
    }
  await commit(saved, changes);
  await purge();
}
