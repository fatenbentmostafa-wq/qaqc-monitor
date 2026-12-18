// QA-QC Monitor watcher — runs on GitHub Actions every few minutes.
// Lists the WorkDrive folder tree, compares it with the last snapshot, writes events to Firestore.
// Never prints tokens or keys.
import admin from "firebase-admin";
import { readFileSync } from "node:fs";
import { makeKB } from "./kb.mjs";
import { makeCRM, whatsapp, waTargetsFrom } from "./crm.mjs";

// 🔒 Kareem's rule (Dec 18 2026): the app NEVER changes anything on his Zoho (WorkDrive folder or Mail) — under any circumstances.
// Besides the read-only OAuth scopes, every request to Zoho goes through this guard: only reading (GET) is let through;
// the one exception is the sign-in token exchange at accounts.zoho.com. Anything else is refused before it leaves the server.
{ const realFetch = globalThis.fetch;
  globalThis.fetch = (url, opts = {}) => {
    const u = String(url && url.url || url), m = String(opts.method || "GET").toUpperCase();
    if (/(^|\.)zoho(apis)?\.(com|eu|in|com\.au|jp|sa)\b/i.test(new URL(u, "https://x").hostname) && m !== "GET" && !/^https:\/\/accounts\.zoho\.[a-z.]+\/oauth\/v2\/token/i.test(u))
      return Promise.reject(new Error("blocked: the app never changes anything on Zoho (Kareem's rule)"));
    return realFetch(url, opts);
  };
}
const CONF = JSON.parse(readFileSync(new URL("./config.json", import.meta.url), "utf8"));

const ACC = process.env.ZOHO_ACCOUNTS || "https://accounts.zoho.com";
const API = process.env.ZOHO_API || "https://www.zohoapis.com/workdrive/api/v1";
let ROOT = (CONF.folderId || "").trim();   // not a secret: the folder's WorkDrive id
const CID = (process.env.ZOHO_CLIENT_ID || "").trim();
const CSEC = (process.env.ZOHO_CLIENT_SECRET || "").trim();
const GRANT = (process.env.ZOHO_GRANT_CODE || "").trim();

admin.initializeApp({ credential: admin.credential.applicationDefault() });
const db = admin.firestore();
const priv = db.collection("private");          // rules give clients no access here
const statusRef = db.collection("config").doc("status");

async function setStatus(ok, error) {
  await statusRef.set({ lastRun: admin.firestore.FieldValue.serverTimestamp(), ok, error: error || null, ...(ok ? { lastOk: admin.firestore.FieldValue.serverTimestamp() } : {}) }, { merge: true });
}

async function zohoToken() {
  const tokRef = priv.doc("zoho");
  let refresh = (await tokRef.get()).get("refresh");
  const usedGrant = (await tokRef.get()).get("grantUsed");
  if (GRANT && GRANT !== usedGrant) {
    const r = await fetch(`${ACC}/oauth/v2/token`, { method: "POST", body: new URLSearchParams({
      grant_type: "authorization_code", client_id: CID, client_secret: CSEC, code: GRANT }) });
    const j = await r.json();
    if (!j.refresh_token) throw new Error("Zoho grant code refused (" + (j.error || r.status) + ") — make a new code");
    refresh = j.refresh_token;
    await tokRef.set({ refresh, grantUsed: GRANT, at: Date.now() });
    console.log("Zoho connected: refresh token saved");
  }
  if (!refresh) throw new Error("Zoho not connected yet — add the ZOHO_GRANT_CODE secret");
  const r = await fetch(`${ACC}/oauth/v2/token`, { method: "POST", body: new URLSearchParams({
    grant_type: "refresh_token", client_id: CID, client_secret: CSEC, refresh_token: refresh }) });
  const j = await r.json();
  if (!j.access_token) throw new Error("Zoho token refresh failed (" + (j.error || r.status) + ")");
  return j.access_token;
}

async function zget(tok, url) {
  for (let i = 0; i < 4; i++) {
    const r = await fetch(url, { headers: { Authorization: "Zoho-oauthtoken " + tok, Accept: "application/vnd.api+json" } });
    if (r.status === 429 || r.status >= 500) { await new Promise(s => setTimeout(s, 2000 * (i + 1))); continue; }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`WorkDrive ${r.status}: ${JSON.stringify(j.errors || j).slice(0, 200)}`);
    return j;
  }
  throw new Error("WorkDrive busy, try later");
}

// folder id from the share link (or by name), remembered in private/zoho
async function findRoot(tok) {
  const ref = priv.doc("zoho"), known = (await ref.get()).get("folderId");
  if (known) return known;
  let id = "";
  if (CONF.shareLink) {
    try {
      const j = await zget(tok, `${API}/links/${CONF.shareLink}`);
      const a = j.data?.attributes || {};
      id = a.resource_id || a.file_id || "";
      console.log("share link ->", id || "no resource id", Object.keys(a).join(","));
    } catch (e) { console.log("share link lookup failed:", e.message); }
  }
  if (!id && CONF.folderName) {
    try {
      const me = await zget(tok, `${API}/users/me`);
      const team = me.data?.attributes?.preferred_team_id;
      const j = await zget(tok, `${API}/teams/${team}/records?search%5Ball%5D=${encodeURIComponent(CONF.folderName)}&filter%5Btype%5D=folder`);
      const hit = (j.data || []).find(d => (d.attributes?.name || "").trim() === CONF.folderName);
      console.log("search by name:", (j.data || []).map(d => d.attributes?.name + "=" + d.id).join(" | ") || "nothing");
      id = hit ? hit.id : "";
    } catch (e) { console.log("search failed:", e.message); }
  }
  if (!id) throw new Error("couldn't find the folder — send its workdrive.zoho.com link");
  await ref.set({ folderId: id }, { merge: true });
  return id;
}

// whole tree under ROOT: { id: {n,f,p,m,c,s,cb,mb,l} }
async function listTree(tok) {
  const t0 = Date.now();
  const info = await zget(tok, `${API}/files/${ROOT}`);
  const rootName = info.data?.attributes?.name || "Root";
  const items = {};
  const queue = [ROOT];
  let calls = 1;
  // 16 folders at a time (was one by one): a full listing went from ~12 s to ~2 s, so «🔄 حدّث دلوقتي» finishes within seconds
  const one = async fid => {
    for (let off = 0; ; off += 50) {
      const j = await zget(tok, `${API}/files/${fid}/files?page%5Blimit%5D=50&page%5Boffset%5D=${off}`); calls++;
      const list = j.data || [];
      for (const d of list) {
        const a = d.attributes || {};
        const isF = a.is_folder === true || a.type === "folder";
        items[d.id] = {
          n: a.name || a.display_attr_name || "", f: isF ? 1 : 0, p: a.parent_id || fid,
          m: +a.modified_time_in_millisecond || 0, c: +a.created_time_in_millisecond || 0,
          s: +(a.storage_info?.size_in_bytes ?? a.size_in_bytes ?? 0) || 0,
          cb: a.created_by || "", mb: a.modified_by || a.created_by || "", l: a.permalink || ""
        };
        if (isF) queue.push(d.id);
      }
      if (list.length < 50) break;
    }
  };
  let busy = 0;
  await new Promise((resolve, reject) => {
    const pump = () => {
      if (!queue.length && !busy) return resolve();
      while (queue.length && busy < 16) { busy++; one(queue.shift()).then(() => { busy--; pump(); }, reject); }
    };
    pump();
  });
  console.log(`listed ${Object.keys(items).length} items in ${calls} calls, ${Date.now() - t0} ms`);
  return { rootName, items };
}

// snapshot stored in chunks (Firestore docs are max 1 MB)
async function loadSnap() {
  const meta = await priv.doc("snap").get();
  if (!meta.exists) return null;
  const out = {};
  for (let i = 0; i < (meta.get("chunks") || 0); i++) Object.assign(out, (await priv.doc("snap_" + i).get()).get("items") || {});
  return out;
}
async function saveSnap(items) {
  const ids = Object.keys(items), size = 3000, chunks = Math.ceil(ids.length / size) || 1;
  for (let i = 0; i < chunks; i++) {
    const part = {}; for (const id of ids.slice(i * size, (i + 1) * size)) part[id] = items[id];
    await priv.doc("snap_" + i).set({ items: part });
  }
  await priv.doc("snap").set({ chunks, count: ids.length, at: Date.now() });
}

function pathOf(items, id, rootName) {
  const parts = []; let p = id, guard = 0;
  while (p && p !== ROOT && items[p] && guard++ < 50) { parts.unshift(items[p].n); p = items[p].p; }
  return [rootName, ...parts].join(" / ");
}
const subOf = (items, id, rootName) => { const ps = pathOf(items, id, rootName).split(" / "); return ps[1] || rootName; };

// phone notifications (FCM) to everyone allowed in config/app
const WHAT = { add: "اتضاف", edit: "اتعدّل محتواه", del: "اتمسح", move: "اتنقل لمكان تاني", rename: "اتغيّر اسمه" };
const ICON = { add: "📄", edit: "📝", del: "🗑️", move: "📦", rename: "🏷️" };
// WhatsApp for every folder change (Kareem chose «every movement»): one message per scan, up to 12 changes each
async function waFolder(ev) {
  const targets = await waTargetsFrom(db); if (!targets.length) return;
  const hm = t => new Date(t).toLocaleTimeString("ar-EG", { timeZone: "Africa/Cairo", hour: "numeric", minute: "2-digit" });
  const short = p => String(p || "").split(" / ").slice(1).join(" / ") || "الفولدر الرئيسي";
  const line = e => {
    const what = `${ICON[e.type] || "📄"} *${e.kind === "folder" ? "فولدر" : "ملف"} ${WHAT[e.type] || "اتغيّر"}*`;
    const detail = e.type === "rename" ? `${e.oldName}  ←  ${e.name}` : e.name;
    const where = e.type === "move" ? `من: ${short(e.from)}\nلـ: ${short(e.path)}` : `📂 ${short(e.path)}`;
    return `${what}\n${detail}\n${where}\n👤 ${e.by || "مش معروف"} · 🕒 ${hm(e.at)}`;
  };
  const sorted = ev.slice().sort((a, b) => a.at - b.at);
  const chunks = []; for (let i = 0; i < sorted.length && chunks.length < 3; i += 12) chunks.push(sorted.slice(i, i + 12));
  const left = sorted.length - chunks.flat().length;
  for (let i = 0; i < chunks.length; i++) {
    let t = `📂 *حركة جديدة في فولدر QA-QC*${sorted.length > 1 ? ` (${sorted.length})` : ""}\n\n` + chunks[i].map(line).join("\n\n");
    if (i === chunks.length - 1 && left > 0) t += `\n\n… و ${left} حركة كمان — افتح البرنامج تشوفهم كلهم.`;
    for (const w of targets) await whatsapp(t + "\n\n— QA-QC Monitor", w.phone, w.key);
  }
}

async function notify(ev) {
  if (!ev.length) return;
  waFolder(ev).catch(e => console.log("whatsapp folder failed:", e.message));
  const app = (await db.collection("config").doc("app").get()).data() || {};
  const allowed = new Set([...(app.emails || []), app.ownerEmail || ""].map(x => String(x).toLowerCase()));
  const toks = (await db.collection("tokens").get()).docs.filter(d => allowed.has(String(d.get("email") || "").toLowerCase()) && d.get("token"));
  if (!toks.length) { console.log("no phones to notify"); return; }
  const msgs = [];
  if (ev.length <= 3) for (const e of ev) msgs.push({
    title: `${ICON[e.type] || "📄"} ${e.kind === "folder" ? "فولدر " : "ملف "}${WHAT[e.type] || "اتغيّر"}`,
    body: e.type === "rename" ? `${e.oldName} ← ${e.name}\n${[e.path, e.by].filter(Boolean).join(" · ")}`
      : e.type === "move" ? `${e.name}\nمن: ${e.from}\nلـ: ${e.path}${e.by ? "\n" + e.by : ""}`
      : `${e.name}\n${[e.path, e.by].filter(Boolean).join(" · ")}` });
  else {
    const c = k => ev.filter(e => e.type === k).length;
    msgs.push({ title: `🔔 ${ev.length} تغيير جديد في QA-QC`,
      body: [["add", "إضافة"], ["edit", "تعديل محتوى"], ["rename", "تغيير اسم"], ["move", "نقل"], ["del", "مسح"]].filter(([k]) => c(k)).map(([k, l]) => `${l} ${c(k)}`).join(" · ") });
  }
  await pushMsgs(msgs, toks);
}
async function pushMsgs(msgs, toks) {
  if (!toks) {
    const app = (await db.collection("config").doc("app").get()).data() || {};
    const allowed = new Set([...(app.emails || []), app.ownerEmail || ""].map(x => String(x).toLowerCase()));
    toks = (await db.collection("tokens").get()).docs.filter(d => allowed.has(String(d.get("email") || "").toLowerCase()) && d.get("token"));
  }
  if (!toks.length) return;
  const tokens = toks.map(d => d.get("token")), bad = new Set();
  for (const m of msgs) {
    const r = await admin.messaging().sendEachForMulticast({ tokens, notification: m,
      android: { priority: "high", notification: { sound: "default" } } });
    r.responses.forEach((x, i) => { if (!x.success && /not-registered|invalid-registration|invalid-argument/.test(x.error?.code || "")) bad.add(i); });
    console.log(`push: ${r.successCount} sent, ${r.failureCount} failed`);
  }
  for (const i of bad) await toks[i].ref.update({ token: admin.firestore.FieldValue.delete() }).catch(() => {});   // drop only the dead push token, keep the person's settings (Claude token, WhatsApp…)
}

// who deleted it: trashed items are listed in the team folder's trash; there `modified_by` is who trashed it
// (GET /files/{id} answers 401 for trashed items). One trash listing per scan, cached by item id.
let trashMap = null, libId = null;
async function loadTrash(tok) {
  if (trashMap) return trashMap;
  trashMap = {};
  try {
    if (!libId) libId = (await zget(tok, `${API}/files/${ROOT}`)).data?.attributes?.library_id;
    for (let off = 0; off < 1000; off += 50) {
      const j = await zget(tok, `${API}/teamfolders/${libId}/trashedfiles?page%5Blimit%5D=50&page%5Boffset%5D=${off}`);
      for (const d of j.data || []) { const a = d.attributes || {}; trashMap[d.id] = { by: a.modified_by || "", at: +a.status_change_time_in_millisecond || 0 }; }
      if ((j.data || []).length < 50) break;
    }
  } catch (e) { console.log("trash lookup failed:", e.message); }
  return trashMap;
}
async function whoDeleted(tok, id) { const m = await loadTrash(tok); return m[id] || { by: "", at: 0 }; }
// fill in «who deleted» for recent delete events that don't have it yet
async function backfillDeletes(tok) {
  const docs = [];
  for (const v of ["", "مش معروف"]) docs.push(...(await db.collection("events").where("type", "==", "del").where("by", "==", v).limit(15).get()).docs);
  for (const d of docs) {
    const fid = d.get("fid"); if (!fid) continue;
    const w = await whoDeleted(tok, fid);
    if (w.by) await d.ref.update({ by: w.by, ...(w.at ? { at: admin.firestore.Timestamp.fromMillis(w.at) } : {}) });
    else if (!d.get("by")) await d.ref.update({ by: "مش معروف" });
  }
}

let snapMem = null, rootMem = "";   // last snapshot kept in memory between scans of this run
async function scanOnce(tok) {
  trashMap = null; const t0 = Date.now();
  const { rootName, items } = await listTree(tok);
  const old = snapMem || await loadSnap();
  const now = Date.now(), ev = [];
  if (old) {
    for (const [id, x] of Object.entries(items)) {
      const o = old[id];
      const parentPath = pathOf(items, x.p, rootName);
      const base = { kind: x.f ? "folder" : "file", name: x.n, path: parentPath, sub: subOf(items, id, rootName), link: x.l, size: x.f ? null : x.s, fid: id };
      if (!o) ev.push({ ...base, type: "add", by: x.cb, at: x.c || now });
      else {
        // each change is its own clear event: renamed / moved / content changed (a file can get more than one)
        const renamed = o.n !== x.n, moved = o.p !== x.p;
        const contentChanged = !x.f && (o.s !== x.s || (o.m !== x.m && !renamed && !moved));
        if (renamed) ev.push({ ...base, type: "rename", oldName: o.n, by: x.mb, at: x.m || now });
        if (moved) ev.push({ ...base, type: "move", from: pathOf(old, o.p, rootName), by: x.mb, at: x.m || now });
        if (contentChanged) ev.push({ ...base, type: "edit", oldSize: o.f ? null : o.s, by: x.mb, at: x.m || now });
      }
    }
    for (const [id, o] of Object.entries(old)) if (!items[id] && !(old[o.p] && !items[o.p])) // skip children of a deleted folder
      ev.push({ type: "del", kind: o.f ? "folder" : "file", name: o.n, path: pathOf(old, o.p, rootName), sub: subOf(old, id, rootName), by: "", at: now, size: o.f ? null : o.s, fid: id });
  } else console.log("first run: snapshot saved, no events");
  for (const e of ev.filter(e => e.type === "del").slice(0, 25)) {
    const w = await whoDeleted(tok, e.fid); e.by = w.by || "مش معروف"; if (w.at) e.at = w.at;
  }
  for (let i = 0; i < ev.length; i += 400) {
    const b = db.batch();
    for (const e of ev.slice(i, i + 400)) b.set(db.collection("events").doc(), { ...e, at: admin.firestore.Timestamp.fromMillis(Math.min(e.at, now)) });
    await b.commit();
  }
  await saveSnap(items); snapMem = items; rootMem = rootName;
  // the folder check is done → tell the app now
  await setStatus(true);
  console.log(`events written: ${ev.length}, ${Date.now() - t0} ms`);
  try { await notify(ev); } catch (e) { console.log("push failed:", e.message); }
  // the slower extras run in the background, so a «🔄 حدّث دلوقتي» right after never waits for them
  if (!extrasBusy) {
    extrasBusy = true;
    (async () => {
      try { await backfillDeletes(tok); } catch (e) { console.log("backfill failed:", e.message); }
      try { await KB.syncKB(tok, items, rootName); } catch (e) { console.log("kb sync failed:", e.message); }
      try { await CRM.sync(tok, items, KB.download); } catch (e) { console.log("crm sync failed:", e.message); }
      try { await statusRef.set({ health: { ...(await KB.health()), zoho: "ok", at: Date.now() } }, { merge: true }); } catch {}
      await db.collection("config").doc("app").set({ folderName: rootName }, { merge: true }).catch(() => {});
      extrasBusy = false;
    })();
  }
}
let extrasBusy = false;

// One run stays alive ~LOOP_MIN minutes: scans every SCAN_EVERY minutes, and right away when someone
// presses «حدّث دلوقتي» in the app (that writes tokens/{uid}.refreshAt). The next scheduled run queues behind it.
const LOOP_MIN = +(process.env.LOOP_MIN || 20), SCAN_EVERY = +(process.env.SCAN_EVERY || 5);
async function main() {
  if (!CID || !CSEC) { console.log("not set up yet (Zoho client missing) — nothing to do"); return; }
  const start = Date.now(), end = start + LOOP_MIN * 60000;
  let tok = await zohoToken(), tokAt = Date.now();
  if (!ROOT) ROOT = await findRoot(tok);
  await statusRef.set({ liveUntil: admin.firestore.Timestamp.fromMillis(end) }, { merge: true });
  globalThis.KB = makeKB({ db, admin, zget, API, pathOf });
  KB.warmUp(); setInterval(() => KB.warmUp(), 60000);   // keep Claude ready so answers start at once
  globalThis.CRM = makeCRM({ db, admin, zget, notify: m => pushMsgs(m) });
  // v54: a push to the owner's phone only (the Coach's approval requests)
  globalThis.QM_PUSH_OWNER = async m => { const app = (await db.collection("config").doc("app").get()).data() || {}; if (!app.owner) return; const t = await db.collection("tokens").doc(app.owner).get(); if (t.get("token")) await pushMsgs([m], [t]); };
  let want = true, lastScan = 0, lastReq = start, wantAsk = true; const waTested = {};
  let answering = false;
  const answerNow = async () => {
    if (answering) { wantAsk = true; return; }
    answering = true; wantAsk = false;
    try { await KB.answerPending(snapMem || {}); } catch (e) { console.log("answers failed:", e.message); }
    answering = false;
    if (wantAsk) answerNow();
  };
  const unsubAsk = db.collection("ask").where("status", "==", "new").onSnapshot(q => { if (!q.empty) answerNow(); }, e => console.log("ask listen failed:", e.message));
  const unsub = db.collection("tokens").where("refreshAt", ">", admin.firestore.Timestamp.fromMillis(start)).onSnapshot(q => {
    for (const d of q.docs) {
      const t = d.get("refreshAt")?.toMillis?.() || 0; if (t > lastReq) { lastReq = t; want = true; console.log("refresh asked"); }
      // «ابعت رسالة تجربة» from the app's WhatsApp settings
      const w = d.get("wa"), wt = d.get("waTest")?.toMillis?.() || 0;
      if (w && wt > (waTested[d.id] || start)) {
        waTested[d.id] = wt;
        whatsapp("✅ تمام كده! إشعارات *QA-QC Monitor* اشتغلت على الواتساب.\nأول ما م. لقمان يبعت إيميل بمباني للـ CRM أو الـ Handover هتوصلك رسالة هنا.", w.phone, w.key)
          .then(ok => d.ref.set({ waTestResult: ok ? "ok" : "fail", waTestDone: admin.firestore.FieldValue.serverTimestamp() }, { merge: true })).catch(() => {});
      }
    }
  }, e => console.log("listen failed:", e.message));
  // 🔊 the app asks for a spoken answer: tokens/{uid}.ttsReq = {id: askId, at} (own-doc write, no rules change)
  const ttsDone = {};
  const unsubTts = db.collection("tokens").where("ttsAt", ">", admin.firestore.Timestamp.fromMillis(start)).onSnapshot(async q => {
    for (const d of q.docs) {
      const id = d.get("ttsId"), t = d.get("ttsAt")?.toMillis?.() || 0;
      if (!id || ttsDone[d.id + id] || t <= (ttsDone[d.id] || 0)) continue;
      ttsDone[d.id + id] = 1; ttsDone[d.id] = t;
      const a = await db.collection("ask").doc(String(id)).get().catch(() => null);
      if (a && a.exists && a.get("uid") === d.id) KB.speak(a).catch(e => console.log("tts error:", e.message));
    }
  }, e => console.log("tts listen failed:", e.message));
  // 🔊 automatic: every new answer gets its voice right away (unless that person switched «رد بالصوت» off → tokens.voice=false)
  const unsubAuto = db.collection("ask").where("status", "==", "done").onSnapshot(async q => {
    for (const ch of q.docChanges()) {
      const d = ch.doc; if (ch.type === "removed" || d.get("tts") || ttsDone["a" + d.id]) continue;
      if ((d.get("doneAt")?.toMillis?.() || 0) < start - 60000) continue;
      ttsDone["a" + d.id] = 1;
      // v58 (Kareem: «الرد مكتوب بس، والصوت لما أدوس») — the server voices an answer by itself only in a call; in the chat only when he taps 🔊 (ttsId listener)
      if (d.get("call")) KB.speak(d).catch(e => console.log("tts error:", e.message));
    }
  }, e => console.log("auto tts listen failed:", e.message));
  // «🔄 حدّث الاستهلاك» from the owner's menu
  let usageDone = start;
  const unsubUse = db.collection("tokens").where("usageReq", ">", admin.firestore.Timestamp.fromMillis(start)).onSnapshot(q => {
    for (const d of q.docs) { const t = d.get("usageReq")?.toMillis?.() || 0; if (t > usageDone) { usageDone = t; KB.refreshUsage().catch(e => console.log("usage failed:", e.message)); } }
  }, e => console.log("usage listen failed:", e.message));
  // 🧠 crew buttons in the app (owner only): tokens/{owner}.crewReq = {agent, task, at}
  // 📱 My Devices (v58): each of Kareem's phones/tablets reports its battery into tokens/{owner}.devices.{id} (in the background every ~15 min).
  // When one is charging and reaches its limit (95%), push to his phone — once per charge (devAlert.{id}); the charging device rings itself locally.
  try {
    const ownerUid = ((await db.collection("config").doc("app").get()).data() || {}).owner;
    if (ownerUid) db.collection("tokens").doc(ownerUid).onSnapshot(async d => {
      const devs = d.get("devices") || {}, sent = d.get("devAlert") || {}, patch = {};
      for (const [id, x] of Object.entries(devs)) {
        if (!x || typeof x.level !== "number") continue;
        const th = x.th || 95;
        if ((!x.charging || x.level < th - 3) && sent[id]) patch[id] = false;
        else if (x.charging && x.level >= th && !sent[id] && Date.now() - (x.at || 0) < 30 * 60000 && x.notify !== false) {
          patch[id] = true;
          if (d.get("tokenDevice") !== id && d.get("token")) await pushMsgs([{ title: `🔋 ${x.name || "جهازك"} وصل ${x.level}%`, body: "خلص شحن تقريبًا — تقدر تشيله من الشاحن" }], [d]).catch(e => console.log("device push failed:", e.message));
          console.log("devices: battery alert sent");
        }
      }
      if (Object.keys(patch).length) await d.ref.set({ devAlert: patch }, { merge: true }).catch(() => {});
    }, e => console.log("devices listen failed:", e.message));
  } catch (e) { console.log("devices setup failed:", e.message); }
  const unsubCrew = db.collection("tokens").where("crewReq.at", ">", admin.firestore.Timestamp.fromMillis(start - 60000)).onSnapshot(q => {
    for (const d of q.docs) KB.crew.onReq(d).catch(e => console.log("crew req failed:", e.message));
    for (const d of q.docs) KB.crew.personaReq(d).catch(e => console.log("persona req failed:", e.message));
  }, e => console.log("crew listen failed:", e.message));
  // usage of the owner's Claude subscription straight from Anthropic's servers (the limits they report), every 10 min
  let usageAt = 0;
  while (Date.now() < end) {
    if (wantAsk && !answering) answerNow();
    if (Date.now() - usageAt > 10 * 60000) { usageAt = Date.now(); KB.refreshUsage().catch(e => console.log("usage failed:", e.message)); }
    KB.crew.auto();   // daily Watcher report, Coach review twice a week (checks itself every 10 min)
    if (want || Date.now() - lastScan >= SCAN_EVERY * 60000) {
      want = false;
      if (Date.now() - tokAt > 45 * 60000) { tok = await zohoToken(); tokAt = Date.now(); }
      try { await scanOnce(tok); }
      catch (e) { console.log("scan failed:", e.message); await setStatus(false, String(e.message).slice(0, 200)).catch(() => {}); await statusRef.set({ health: { zoho: "fail" } }, { merge: true }).catch(() => {}); }
      lastScan = Date.now();
    }
    await new Promise(r => setTimeout(r, 1000));
  }
  unsub(); unsubAsk();
}

main().then(() => process.exit(0)).catch(async e => {
  console.error("watcher error:", e.message);
  try { await setStatus(false, String(e.message).slice(0, 200)); } catch {}
  process.exit(/not connected yet/.test(e.message) ? 0 : 1);   // waiting for setup is not a failure (no email spam)
});
