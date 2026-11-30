import { auth, authPersistenceReady } from "../auth_core.js?v=20261107-1";
import { callCareMate } from "../backend_client.js?v=20261201-owner1";
const entry = document.querySelector("script[data-owner-entry]")?.dataset.ownerEntry;
try {
  const entryUrl = new URL(entry, location.href);
  entryUrl.searchParams.set("ownerRelease", "20261201-6");
  // Remove retired navigation left in stale DOM and this account's invitation display cache.
  document.querySelectorAll('a[href="matetalk.html"], #mateTalkNavBadge').forEach(node => node.remove());
  if (localStorage.getItem("theme") !== "dark") localStorage.setItem("theme", "light");
  localStorage.removeItem("careMateReferralPersonalization:2510044");
  if ("serviceWorker" in navigator) void navigator.serviceWorker.register(new URL("./sw.js", import.meta.url).href).then(reg => reg.update()).catch(() => {});
  await authPersistenceReady;
  await auth.authStateReady();
  if (entry?.split("?")[0] !== "login.js") {
    if (!auth.currentUser || auth.currentUser.uid !== "caremate-2510044") {
      location.replace("login.html");
    } else {
      await callCareMate("checkLegacyCareMateAccess", {});
      localStorage.setItem("studentNumber", "2510044");
      localStorage.setItem("loggedIn", "true");
      await import(entryUrl.href);
    }
  } else {
    await import(entryUrl.href);
  }
} catch (error) {
  document.body.classList.remove("page-loading", "page-busy");
  document.body.replaceChildren();
  const message = document.createElement("p");
  message.textContent = error.message || "画面を開けませんでした。";
  const back = document.createElement("a");
  back.href = "login.html"; back.textContent = "ログイン画面へ";
  document.body.append(message, back);
}
