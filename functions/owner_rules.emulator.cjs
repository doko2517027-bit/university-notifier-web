const fs = require("node:fs");
const { initializeTestEnvironment, assertSucceeds, assertFails } = require("@firebase/rules-unit-testing");
const { doc, setDoc, getDoc, getDocs, collectionGroup, query, where } = require("firebase/firestore");
(async () => {
  const environment = await initializeTestEnvironment({
    projectId: "demo-owner-restore",
    firestore: { rules: fs.readFileSync(require("node:path").join(__dirname, "../firestore.rules"), "utf8") },
  });
  try {
    await environment.withSecurityRulesDisabled(async context => {
      await setDoc(doc(context.firestore(), "access/caremate-2510044"), { active: true, role: "admin" });
      await setDoc(doc(context.firestore(), "legacyCareMate/2510044/users/2510044"), { name: "owner", legacyOwnerScope: "2510044" });
      await setDoc(doc(context.firestore(), "legacyCareMate/2510044/examSubjects/example/units/example/publishedQuestions/published"), { quiz: [], legacyOwnerScope: "2510044" });
    });
    await environment.withSecurityRulesDisabled(async context => {
      await setDoc(doc(context.firestore(), 'access/caremate-2510058'), {active:true,role:'admin'});
      await setDoc(doc(context.firestore(), 'legacyCareMate/2510058/users/2510058'), {name:'member',legacyOwnerScope:'2510058'});
    });
    const member=environment.authenticatedContext('caremate-2510058',{studentNumber:'2510058'}).firestore();
    await assertSucceeds(getDoc(doc(member,'legacyCareMate/2510058/users/2510058')));
    await assertSucceeds(setDoc(doc(member,'legacyCareMate/2510058/system/app'),{maintenance:false}));
    await assertFails(getDoc(doc(member,'legacyCareMate/2510044/users/2510044')));
    const owner = environment.authenticatedContext("caremate-2510044", { studentNumber: "2510044" }).firestore();
    await assertFails(getDoc(doc(owner,'legacyCareMate/2510058/users/2510058')));
    const other = environment.authenticatedContext("caremate-2510147", { studentNumber: "2510147" }).firestore();
    const forged = environment.authenticatedContext("caremate-2510147", { studentNumber: "2510044" }).firestore();
    const anonymous = environment.unauthenticatedContext().firestore();
    for (const db of [other, forged, anonymous]) {
      await assertFails(getDoc(doc(db, "legacyCareMate/2510044/users/2510044")));
      await assertFails(setDoc(doc(db, "legacyCareMate/2510044/system/app"), { maintenance: true }));
    }
    await assertSucceeds(getDoc(doc(owner, "legacyCareMate/2510044/users/2510044")));
    await assertSucceeds(setDoc(doc(owner, "legacyCareMate/2510044/system/app"), { maintenance: false }));
    await assertSucceeds(getDocs(query(collectionGroup(owner, "publishedQuestions"), where("legacyOwnerScope", "==", "2510044"))));
    await environment.withSecurityRulesDisabled(async context => {
      await setDoc(doc(context.firestore(), "access/caremate-2510147"), { active: true, role: "member", experienceMode: "assignments" });
      await setDoc(doc(context.firestore(), "users/2510147"), { name: "existing-member" });
      await setDoc(doc(context.firestore(), "assignments/2510147"), { items: [] });
      await setDoc(doc(context.firestore(), "systemPrivate/example"), { private: true });
    });
    await assertSucceeds(getDoc(doc(other, "users/2510147")));
    await assertSucceeds(getDoc(doc(other, "assignments/2510147")));
    await assertFails(getDoc(doc(other, "users/2510044")));
    await assertFails(getDoc(doc(owner, "systemPrivate/example")));
    await assertFails(setDoc(doc(other, "legacyCareMate/2510044/system/app"), { maintenance: true }));
    await environment.withSecurityRulesDisabled(context => setDoc(doc(context.firestore(), "access/caremate-2510044"), { active: false }));
    await assertFails(getDoc(doc(owner, "legacyCareMate/2510044/users/2510044")));
    console.log("Owner isolation checks passed");
  } finally { await environment.cleanup(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
