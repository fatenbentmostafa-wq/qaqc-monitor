// One-off: show which "who/when" fields WorkDrive returns for recently deleted items (names only, no secrets).
import admin from "firebase-admin";
admin.initializeApp({ credential: admin.credential.applicationDefault() });
const db = admin.firestore();
const ACC = "https://accounts.zoho.com", API = "https://www.zohoapis.com/workdrive/api/v1";
const z = (await db.collection("private").doc("zoho").get()).data();
const r = await fetch(`${ACC}/oauth/v2/token`, { method: "POST", body: new URLSearchParams({ grant_type: "refresh_token",
  client_id: process.env.ZOHO_CLIENT_ID, client_secret: process.env.ZOHO_CLIENT_SECRET, refresh_token: z.refresh }) });
const tok = (await r.json()).access_token;
const get = async u => { const x = await fetch(u, { headers: { Authorization: "Zoho-oauthtoken " + tok, Accept: "application/vnd.api+json" } }); return [x.status, await x.json().catch(() => ({}))]; };
const evs = (await db.collection("events").where("type", "==", "del").limit(3).get()).docs;
for (const d of evs) {
  const fid = d.get("fid"); console.log("== event", d.get("name"), fid);
  const [st, j] = await get(`${API}/files/${fid}`);
  const a = j.data?.attributes || {};
  console.log("status", st, "errors", JSON.stringify(j.errors || null));
  for (const [k, v] of Object.entries(a)) if (/by|status|time_in|owner|creator|user|deleted|trash/i.test(k) && typeof v !== "object") console.log("  ", k, "=", v);
}
// team folder trash / activities, to see where "who deleted" lives
const [s2, me] = await get(`${API}/users/me`); console.log("users/me", s2, Object.keys(me.data?.attributes || {}).join(","));
const root = "uqi2qb776201ebd324717b2f81b3003dceaf4";
const [s3, info] = await get(`${API}/files/${root}`); const ra = info.data?.attributes || {};
console.log("root", s3, "type", ra.type, "resource_type", ra.resource_type, "parent", ra.parent_id, "library", ra.library_id, "is_teamfolder?", ra.is_team_folder);
for (const u of [`${API}/teamfolders/${ra.library_id}/trashedfiles`, `${API}/files/${root}/activities`, `${API}/teamfolders/${ra.library_id}/activities`]) {
  const [s, j] = await get(u); console.log("GET", u.replace(API, ""), s, JSON.stringify(j.errors || null));
  for (const it of (j.data || []).slice(0, 3)) { const a = it.attributes || {}; console.log("   item", Object.entries(a).filter(([k, v]) => typeof v !== "object" && /name|by|action|time_i18|status/i.test(k)).map(([k, v]) => k + "=" + v).join(" | ")); }
}
process.exit(0);
