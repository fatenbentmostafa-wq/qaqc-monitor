import admin from "firebase-admin";
admin.initializeApp({ credential: admin.credential.applicationDefault() }); const db = admin.firestore();
const app = (await db.collection("config").doc("app").get()).data() || {};
const out = [];
for (const q of ["قول أهلا يا حج", "آخر مبنى اتبعت للـ CRM إيه؟", "إيه اللي اترفع على الفولدر النهارده؟"]) {
  const ref = await db.collection("ask").add({ uid: app.owner, email: app.ownerEmail || "", q, status: "new", want: "claude", at: admin.firestore.FieldValue.serverTimestamp() });
  const t1 = Date.now(); let ans = null, v0 = null, all = null, eng = null, n = null;
  for (let i = 0; i < 400; i++) { await new Promise(r => setTimeout(r, 200)); const d = (await ref.get()).data() || {}; if (!ans && d.status === "done") { ans = Date.now() - t1; eng = d.engine; }
    if (!v0 && d.say0) v0 = Date.now() - t1; n = d.sayCount; if (d.tts === "done" || d.tts === "fail") { all = d.tts === "done" ? Date.now() - t1 : "fail " + d.ttsErr; break; } }
  await ref.delete(); out.push(`ans=${ans} firstVoice=${v0} allVoice=${all} parts=${n} ${eng}`);
  await new Promise(r => setTimeout(r, 2000));
}
console.log("RESULT " + out.join(" | ")); process.exit(0);
