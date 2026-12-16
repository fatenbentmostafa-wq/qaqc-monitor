// One-off: time 2 questions (prints timing/status only).
import admin from "firebase-admin";
import { makeKB } from "./kb.mjs";
admin.initializeApp({ credential: admin.credential.applicationDefault() });
const db = admin.firestore();
const KB = makeKB({ db, admin, zget: null, API: "", pathOf: () => "" });
for (const q of ["آخر مبنى اتبعت للـ CRM إيه؟", "كام مبنى جاهز للتسليم؟"]) {
  const ref = await db.collection("ask").add({ uid: "probe", email: "probe", q, status: "new", at: admin.firestore.FieldValue.serverTimestamp() });
  const t0 = Date.now(); await KB.answerPending({});
  const d = (await ref.get()).data();
  console.log("STATUS:", d.status, "| total ms:", Date.now() - t0, "| answer length:", (d.a || "").length);
  await ref.delete();
}
process.exit(0);
