import admin from "firebase-admin";
admin.initializeApp({ credential: admin.credential.applicationDefault() }); const db = admin.firestore();
const app = (await db.collection("config").doc("app").get()).data() || {};
const st = db.collection("config").doc("status"); const res = [];
for (let k = 0; k < 3; k++) {
  const before = (await st.get()).data().lastRun?.toMillis?.() || 0; const t0 = Date.now();
  await db.collection("tokens").doc(app.owner).set({ refreshAt: admin.firestore.FieldValue.serverTimestamp() }, { merge: true });
  let ms = null;
  for (let i = 0; i < 300; i++) { await new Promise(r => setTimeout(r, 100)); const d = (await st.get()).data(); if ((d.lastRun?.toMillis?.() || 0) > before) { ms = Date.now() - t0; break; } }
  res.push(ms); await new Promise(r => setTimeout(r, 3000));
}
const ref = await db.collection("ask").add({ uid: app.owner, email: app.ownerEmail || "", q: "اختبار صوت: قول أهلا يا حج", status: "new", want: "claude", at: admin.firestore.FieldValue.serverTimestamp() });
const t1 = Date.now(); let ans = null, voice = null, tts = null;
for (let i = 0; i < 120; i++) { await new Promise(r => setTimeout(r, 1000)); const d = (await ref.get()).data() || {}; if (!ans && d.status === "done") ans = Date.now() - t1; tts = d.tts; if (d.say) { voice = { ms: Date.now() - t1, kb: Math.round(d.say.length * 0.75 / 1024) }; break; } if (d.tts === "fail") { voice = "fail " + d.ttsErr; break; } }
await ref.delete();
console.log("RESULT refresh=" + res.join(",") + " answer_ms=" + ans + " voice=" + JSON.stringify(voice) + " tts=" + tts);
process.exit(0);
