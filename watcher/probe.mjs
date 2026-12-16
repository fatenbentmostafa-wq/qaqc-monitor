// One-off: counts only (no names/data) of the crm list.
import admin from "firebase-admin";
admin.initializeApp({ credential: admin.credential.applicationDefault() });
const docs = (await admin.firestore().collection("crm").get()).docs.map(d => d.data());
const c = f => docs.filter(f).length;
console.log("crm docs:", docs.length, "| crm:", c(d => d.kind === "crm"), "ok", c(d => d.kind === "crm" && d.dash === "ok"),
  "| ho:", c(d => d.kind === "ho"), "ok", c(d => d.kind === "ho" && d.dash === "ok"), "| missing-from-dashboard:", c(d => /مش موجود/.test(d.dashNote || "")));
process.exit(0);
