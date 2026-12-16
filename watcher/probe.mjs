// One-off: does the assistant answer now? Prints status only (not the answer).
import admin from "firebase-admin";
import { makeKB } from "./kb.mjs";
admin.initializeApp({ credential: admin.credential.applicationDefault() });
const db = admin.firestore();
const KB = makeKB({ db, admin, zget: null, API: "", pathOf: () => "" });
const ref = await db.collection("ask").add({ uid: "probe", email: "probe", q: "آخر مبنى اتبعت للـ CRM إيه؟", status: "new", at: admin.firestore.FieldValue.serverTimestamp() });
await KB.answerPending({});
const d = (await ref.get()).data();
console.log("STATUS:", d.status, "| ms:", d.ms, "| answer length:", (d.a || "").length, "| error text:", d.status === "error" ? d.a : "-");
await ref.delete();
process.exit(0);
