import { auth, authPersistenceReady } from "../auth_core.js?v=20261107-1";
const entry = document.querySelector("script[data-owner-entry]")?.dataset.ownerEntry;
try {
  const entryUrl = new URL(entry, location.href);
  entryUrl.searchParams.set("ownerRelease", "20261211-1");
  // Remove retired navigation left in stale DOM and this account's invitation display cache.
  document.querySelectorAll('a[href="matetalk.html"], #mateTalkNavBadge').forEach(node => node.remove());
  if (localStorage.getItem("theme") !== "dark") localStorage.setItem("theme", "light");
  localStorage.removeItem("careMateReferralPersonalization:2510044");
  if ("serviceWorker" in navigator) void navigator.serviceWorker.register(new URL("./sw.js", import.meta.url).href).then(reg => reg.update()).catch(() => {});
  await authPersistenceReady;
  await auth.authStateReady();
  if (!auth.currentUser || !["caremate-2510044","caremate-2510058"].includes(auth.currentUser.uid)) {
    location.replace("../index.html");
  } else {
    const token = await auth.currentUser.getIdTokenResult();
    if (auth.currentUser.uid !== `caremate-${token.claims.studentNumber}`) throw new Error("この画面は利用できません。");
    if (entryUrl.pathname.endsWith('/nursing.js') && token.claims.studentNumber !== '2510044') throw new Error('看護記録は2510044専用です。');
    localStorage.setItem("studentNumber", token.claims.studentNumber);
    localStorage.setItem("loggedIn", "true");
    document.body.classList.remove("page-loading", "page-busy");
    document.body.classList.add("page-loaded");
    await import(entryUrl.href);
  }
} catch (error) {
  document.body.classList.remove("page-loading", "page-busy");
  document.body.replaceChildren();
  const message = document.createElement("p");
  message.textContent = error.message || "画面を開けませんでした。";
  const back = document.createElement("a");
  back.href = "../index.html"; back.textContent = "ログイン画面へ";
  document.body.append(message, back);
}
