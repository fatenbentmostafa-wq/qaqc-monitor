// One-off: counts only.
import admin from "firebase-admin";
admin.initializeApp({ credential: admin.credential.applicationDefault() });
const docs = (await admin.firestore().collection("crm").get()).docs.map(d => d.data());
for (const k of ["crm", "ho"]) {
  const by = {};
  for (const d of docs.filter(d => d.kind === k)) { const b = by[d.building]; if (!b || d.at.toMillis() > b.at.toMillis()) by[d.building] = d; }
  const list = Object.values(by);
  const units = list.reduce((a, d) => a + (+d.units || 0), 0), noUnits = list.filter(d => !d.units).length;
  console.log(`${k}: entries ${docs.filter(d => d.kind === k).length} | unique buildings ${list.length} | units ${units} (buildings without unit count: ${noUnits}) | ok ${list.filter(d => d.dash === "ok").length}`);
}
const all = new Set(docs.map(d => d.building)); console.log("unique buildings any kind:", all.size);
process.exit(0);
