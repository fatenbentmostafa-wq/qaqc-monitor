// 📱 My Devices (v58) — runs by itself in the background every ~15 min (Android WorkManager), even with the app closed,
// and right away when the app asks. It reads this device's battery, tells Kareem's app (Firestore, his own doc) and
// rings a local notification once per charge when the battery reaches the limit (95% by default).
// The app hands it what it needs once (event "setAuth"): his sign-in refresh token, uid, this device's id and name.
const kv = k => { try { const v = CapacitorKV.get(k); return (v && v.value) || ""; } catch (e) { return ""; } };

addEventListener("setAuth", (resolve, reject, args) => {
  try { for (const k of ["rt", "uid", "dev", "name", "model", "apiKey", "pid", "th", "notify"]) if (args && args[k] != null) CapacitorKV.set(k, String(args[k])); resolve({ ok: true }); }
  catch (e) { reject(e); }
});

addEventListener("checkIn", async (resolve, reject, args) => {
  try {
    const b = CapacitorDevice.getBatteryStatus();
    const level = Math.round(b.batteryLevel <= 1 ? b.batteryLevel * 100 : b.batteryLevel), charging = !!b.isCharging;
    const th = +kv("th") || 95;
    let fired = kv("fired") === "1";
    if (!charging || level < th - 3) { if (fired) CapacitorKV.set("fired", "0"); fired = false; }   // a new charge → may ring again
    if (charging && level >= th && !fired && kv("notify") !== "0") {
      CapacitorNotifications.schedule([{ id: 9500, title: "🔋 " + (kv("name") || "الجهاز") + " وصل " + level + "%", body: "خلص شحن تقريبًا — تقدر تشيله من الشاحن", scheduleAt: new Date(Date.now() + 1000) }]);
      CapacitorKV.set("fired", "1"); fired = true;
    }
    const rt = kv("rt"), uid = kv("uid"), dev = kv("dev"), key = kv("apiKey"), pid = kv("pid");
    let sent = false;
    if (rt && uid && dev && key && pid) {
      const r = await fetch("https://securetoken.googleapis.com/v1/token?key=" + key, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: "grant_type=refresh_token&refresh_token=" + encodeURIComponent(rt) });
      const j = await r.json();
      if (j && j.id_token) {
        if (j.refresh_token && j.refresh_token !== rt) CapacitorKV.set("rt", j.refresh_token);
        const f = {}; f[dev] = { mapValue: { fields: { level: { integerValue: String(level) }, charging: { booleanValue: charging }, at: { integerValue: String(Date.now()) },
          name: { stringValue: kv("name") }, model: { stringValue: kv("model") }, alerted: { booleanValue: fired }, th: { integerValue: String(th) } } } };
        const w = await fetch("https://firestore.googleapis.com/v1/projects/" + pid + "/databases/(default)/documents/tokens/" + uid + "?updateMask.fieldPaths=devices." + dev,
          { method: "PATCH", headers: { "Content-Type": "application/json", "Authorization": "Bearer " + j.id_token }, body: JSON.stringify({ fields: { devices: { mapValue: { fields: f } } } }) });
        sent = w.status === 200;
      }
    }
    resolve({ level, charging, sent });
  } catch (e) { reject(e); }
});
