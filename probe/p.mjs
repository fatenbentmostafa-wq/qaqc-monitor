import admin from "firebase-admin";
admin.initializeApp({ credential: admin.credential.applicationDefault() }); const db = admin.firestore();
const app = (await db.collection("config").doc("app").get()).data() || {};
const out = [];
for (const q of ["آخر مبنى اتبعت للـ CRM إيه؟", "قول أهلا يا حج"]) {
  const ref = await db.collection("ask").add({ uid: app.owner, email: app.ownerEmail || "", q, status: "new", want: "claude", at: admin.firestore.FieldValue.serverTimestamp() });
  const t1 = Date.now(); let ans = null, voice = null, eng = null;
  for (let i = 0; i < 600; i++) { await new Promise(r => setTimeout(r, 250)); const d = (await ref.get()).data() || {}; if (!ans && d.status === "done") { ans = Date.now() - t1; eng = d.engine; } if (d.say || d.tts === "fail") { voice = d.say ? Date.now() - t1 : "fail"; break; } }
  await ref.delete(); out.push(`ans=${ans} voice=${voice} eng=${eng}`);
}
console.log("RESULT " + out.join(" | ")); process.exit(0);
