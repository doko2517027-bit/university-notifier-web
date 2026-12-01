import { callCareMate } from "../backend_client.js?v=20261201-owner1";
import {
  db,
  initializePage,
  encryptData,
  setupOfflineAlert,
} from "./common.js?owner=20261201-17";

import {
  doc,
  getDoc,
  updateDoc,
} from "./owner_firestore.js?owner=20261201-17";

const manabaPassword = document.getElementById("manabaPassword");
const savePassword = document.getElementById("savePassword");
const studentNumber = document.getElementById("studentNumber");
const skipButton = document.getElementById("skipButton");

await initializePage();

const value = localStorage.getItem("studentNumber");

if (!value) {
  location.href = "login.html";
}

studentNumber.value = value;

savePassword.addEventListener("click", async () => {
  if (manabaPassword.value.trim() === "") {
    alert("manabaパスワードを入力してください。");
    return;
  }

  const userRef = doc(db, "users", value);

  const userSnap = await getDoc(userRef);

  if (!userSnap.exists()) {
    alert("登録情報が見つかりません。");
    location.href = "login.html";
    return;
  }

  const user = userSnap.data();

  await callCareMate("ownerSetMyManabaPassword", { password: manabaPassword.value });
  localStorage.setItem("registered", "true");
  localStorage.setItem("loggedIn", "true");
  localStorage.setItem("studentNumber", value);
  localStorage.setItem("department", user.department || "");
  localStorage.setItem("major", user.major || "");
  localStorage.setItem("grade", user.grade || "");
  localStorage.setItem("manabaId", user.manabaId || "");
  localStorage.setItem("migrated", "true");

  alert("manabaパスワードを設定しました。");

  location.href = "index.html";
});

skipButton.onclick = async () => {
  await updateDoc(doc(db, "users", value), {
    manabaSetupSkipped: true,
    manabaResetRequired: false,
  });

  location.href = "index.html";
};
