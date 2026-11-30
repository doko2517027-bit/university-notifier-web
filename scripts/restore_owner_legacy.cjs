"use strict";
const { initializeApp, cert } = require("firebase-admin/app");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const fs = require("node:fs");
const { parseEnv } = require("node:util");
const path = require("node:path");

async function main() {
  const environment = parseEnv(fs.readFileSync(path.resolve(__dirname, "../../university_notifier_server/.env"), "utf8"));
  const account = JSON.parse(environment.FIREBASE_CREDENTIALS);
  if (account.project_id !== "universitynotifier-67517") throw new Error("Unexpected project");
  const db = getFirestore(initializeApp({ credential: cert(account) }));
  let copied = 0;
  let skipped = 0;
  async function copyDocument(snapshot) {
    if (snapshot.exists) {
      const target = db.doc("legacyCareMate/2510044/" + snapshot.ref.path);
      try {
        await target.create({ ...snapshot.data(), legacyOwnerScope: "2510044" });
        copied++;
      } catch (error) {
        if (error.code !== 6) throw error;
        skipped++;
      }
    }
    for (const collection of await snapshot.ref.listCollections()) {
      for (const row of (await collection.get()).docs) await copyDocument(row);
    }
  }
  for (const name of ["schedule", "subjects", "examSubjects", "system", "today"]) {
    for (const row of (await db.collection(name).get()).docs) await copyDocument(row);
  }
  for (const name of ["users", "publicUsers", "assignments", "calendarAssignments", "calendarEvents", "calendarReminderPreferences", "manabaActivity", "developers", "admins", "referralAccounts", "userDeviceSessions"]) {
    await copyDocument(await db.collection(name).doc("2510044").get());
  }
  await db.doc("legacyCareMate/2510044").set({
    studentNumber: "2510044", restoredAt: FieldValue.serverTimestamp(), sourceRevision: "72b1f63927e802384e5a49c7a3d7e854101fbc6f",
  }, { merge: true });
  await db.doc("legacyCareMate/2510044/admins/2510044").set({ active: true, enabled: true, legacyOwnerScope: "2510044" }, { merge: true });
  await db.doc("legacyCareMate/2510044/system/app").set({
    maintenance: false, maintenanceMode: false, legacyOwnerScope: "2510044",
  }, { merge: true });
  console.log(JSON.stringify({ copied, skipped }));
}
main().catch(error => { console.error(error.code || error.name); process.exitCode = 1; });
