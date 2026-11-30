const test = require("node:test");
const assert = require("node:assert/strict");
const { initializeApp } = require("firebase-admin/app");
initializeApp({ projectId: "demo-owner-restore" });
const scoped = require("./owner2510044/owner_admin.cjs");
const handlers = require("./index.js");
test("restored server always prefixes document and collection paths", () => {
  const db = scoped.getFirestore();
  assert.equal(db.doc("users/2510044").path, "legacyCareMate/2510044/users/2510044");
  assert.equal(db.collection("users").path, "legacyCareMate/2510044/users");
  assert.equal(db.doc("legacyCareMate/2510044/system/app").path, "legacyCareMate/2510044/system/app");
});
test("legacy Auth operations cannot target another account", () => {
  const auth = scoped.getAuth();
  assert.throws(() => auth.updateUser("caremate-2510147", { disabled: true }), /2510044/);
  assert.throws(() => auth.deleteUser("caremate-2510147"), /2510044/);
  assert.throws(() => auth.createUser({ uid: "new-user" }), /2510044/);
});
test("legacy access rejects every other UID before accessing stored data", async () => {
  await assert.rejects(handlers.checkLegacyCareMateAccess.run({ auth: { uid: "caremate-2510147", token: { studentNumber: "2510147" } } }), /利用できません/);
  await assert.rejects(handlers.checkLegacyCareMateAccess.run({ auth: { uid: "unrelated", token: { studentNumber: "2510044" } } }), /利用できません|本人|ログインが必要/);
});
