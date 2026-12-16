import admin from "firebase-admin";
admin.initializeApp({ credential: admin.credential.applicationDefault() }); const db = admin.firestore();
const app = (await db.collection("config").doc("app").get()).data() || {};
const st = db.collection("config").doc("status");
const res = [];
for (let k = 0; k < 3; k++) {
  const before = (await st.get()).data().lastRun?.toMillis?.() || 0;
  const t0 = Date.now();
  await db.collection("tokens").doc(app.owner).set({ refreshAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
  let ms = null;
  for (let i = 0; i < 300; i++) { await new Promise(r => setTimeout(r, 100)); const d = (await st.get()).data(); if ((d.lastRun?.toMillis?.() || 0) > before) { ms = Date.now() - t0; break; } }
  res.push(ms); await new Promise(r => setTimeout(r, 4000));
}
console.log("REFRESH_MS " + res.join(" "));   // timings only, no data
process.exit(0);
