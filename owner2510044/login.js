import { auth } from "../auth_core.js?v=20261107-1";
import { signInWithCustomToken } from "https://www.gstatic.com/firebasejs/12.2.1/firebase-auth.js";
import { callCareMate } from "../backend_client.js?v=20261201-owner1";
import { doc, getDoc } from "./owner_firestore.js?owner=20261201-2";
import { db } from "../auth_core.js?v=20261107-1";
document.body.classList.remove("page-loading", "page-busy");
document.body.classList.add("page-loaded");
const number = document.getElementById("studentNumber");
const password = document.getElementById("appPassword");
const button = document.getElementById("loginButton");
number.value = "2510044"; number.readOnly = true;
document.getElementById("registerButton")?.remove();
button.onclick = async () => {
  if (button.disabled) return;
  button.disabled = true; button.textContent = "ログイン中…";
  try {
    const { data } = await callCareMate("authenticateLegacyCareMate", { studentNumber: "2510044", password: password.value });
    await signInWithCustomToken(auth, data.token);
    const user = (await getDoc(doc(db, "users", "2510044"))).data() || {};
    for (const [key, value] of Object.entries({ studentNumber:"2510044", registered:"true", loggedIn:"true", migrated:"true", department:user.department || "", major:user.major || "", grade:user.grade || "" })) {
      localStorage.setItem(key, value);
    }
    location.replace("index.html");
  } catch (error) {
    alert(error.message || "ログインできませんでした。");
    button.disabled = false; button.textContent = "ログイン";
  }
};
password.onkeydown = event => { if (event.key === "Enter") { event.preventDefault(); button.click(); } };
