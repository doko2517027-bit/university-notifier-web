import { VERSION } from "./version.js?owner=20261201-18";

import {
  getAdminScope,
  saveAdminScope,
  scopeLabel,
  withAdminScope,
  matchesAdminScope,
} from "./admin_scope.js?owner=20261201-18";

import {
  db,
  auth,
  studentNumber,
  setupTheme,
  initializePage,
  loadProfileImage,
  loadUserName,
  setupAdminTab,
  isAdmin,
  showToast,
  updateAssignmentNavBadge,
  updateNewsNavBadge,
  logoutCareMateSession,
} from "./common.js?owner=20261201-18";

import { getIdTokenResult } from "https://www.gstatic.com/firebasejs/12.2.1/firebase-auth.js";

import {
  doc,
  getDoc,
  setDoc,
  updateDoc,
  collection,
  getDocs,
  onSnapshot,
  serverTimestamp,
} from "./owner_firestore.js?owner=20261201-18";

import { registerDevicePushSubscription } from "./push_subscription.js?owner=20261201-18";

/* ========================================
   HTML要素
======================================== */

const userName = document.getElementById("userName");

const themeButton = document.getElementById("themeButton");

const topProfileImage = document.getElementById("topProfileImage");

const userCount = document.getElementById("userCount");

const adminScopeDepartment = document.getElementById("adminScopeDepartment");
const adminScopeMajor = document.getElementById("adminScopeMajor");
const adminScopeGrade = document.getElementById("adminScopeGrade");
const adminScopeCurrent = document.getElementById("adminScopeCurrent");

const versionText = document.getElementById("versionText");

const firestoreStatus = document.getElementById("firestoreStatus");

const renderStatus = document.getElementById("renderStatus");

const lastCronText = document.getElementById("lastCronText");
const lastCronStartedText = document.getElementById("lastCronStartedText");
const lastCronErrorText = document.getElementById("lastCronErrorText");
const dashboardRefresh = document.getElementById("dashboardRefresh");

const lastScheduleCheckText = document.getElementById("lastScheduleCheckText");

const lastAssignmentCheckText = document.getElementById(
  "lastAssignmentCheckText",
);




const notifySchedule = document.getElementById("notifySchedule");

const notifyAssignment = document.getElementById("notifyAssignment");

const notifyReminder = document.getElementById("notifyReminder");

const notifyCourseNews = document.getElementById("notifyCourseNews");


const enablePushButton = document.getElementById("enablePushButton");

const sendTestPush = document.getElementById("sendTestPush");

const logoutButton = document.getElementById("logout");

/* ========================================
   状態
======================================== */

let systemAppPromise = null;

function currentAdminScope() {
  return saveAdminScope({
    department: adminScopeDepartment?.value || "",
    major: adminScopeMajor?.value || "",
    grade: adminScopeGrade?.value || "",
  });
}

function renderAdminScope() {
  const scope = currentAdminScope();

  if (adminScopeCurrent) {
    adminScopeCurrent.textContent = `現在の管理対象：${scopeLabel(scope)}`;
  }

  loadDashboard();
}

function getSystemAppSnapshot() {
  return getDoc(doc(db, "system", "app"));
}

/* ========================================
   初期化
======================================== */

setupTheme(themeButton);

const admin = await isAdmin();

if (!admin) {
  alert("管理者のみアクセスできます。");

  location.href = "index.html";

  throw new Error("管理者権限がありません。");
}

await initializePage([
  setupAdminTab(),
  loadUserName(userName),
  loadProfileImage(topProfileImage),
  loadDashboard(),
  loadSystemStatus(),
  loadNotificationSettings(),
  updateAssignmentNavBadge(),
  updateNewsNavBadge(),
]);

const storedAdminScope = getAdminScope();

if (adminScopeDepartment)
  adminScopeDepartment.value = storedAdminScope.department;
if (adminScopeMajor) adminScopeMajor.value = storedAdminScope.major;
if (adminScopeGrade) adminScopeGrade.value = storedAdminScope.grade;

renderAdminScope();

setupEvents();

/* ========================================
   ダッシュボード
======================================== */

async function loadDashboard() {
  setText(versionText, `Version ${VERSION}`);

  try {
    const usersSnapshot = await getDocs(collection(db, "users"));

    const scopedUsers = usersSnapshot.docs
      .map((userDocument) => userDocument.data())
      .filter((user) => matchesAdminScope(user, getAdminScope()));

    setText(userCount, `${scopedUsers.length}人`);

    setText(firestoreStatus, "🟢 正常");
  } catch (error) {
    console.error("ダッシュボード取得エラー:", error);

    setText(userCount, "取得失敗");

    setText(firestoreStatus, "🔴 エラー");
  }
}

/* ========================================
   システム状態
======================================== */

async function loadSystemStatus() {
  try {
    const snapshot = await getSystemAppSnapshot();

    if (!snapshot.exists()) {
      setText(renderStatus, "⚫ 未確認");

      setText(lastCronText, "----");

      setText(lastScheduleCheckText, "----");

      setText(lastAssignmentCheckText, "----");
      setText(lastCronStartedText, "最終開始：----");
      if (lastCronErrorText) lastCronErrorText.hidden = true;

      return;
    }

    const data = snapshot.data();

    const lastSuccess = adminTimestampMillis(data.lastCronAt);
    const lastStarted = adminTimestampMillis(data.lastCronStartedAt);
    const lastError = adminTimestampMillis(data.lastCronErrorAt);
    const ageMinutes = lastSuccess ? (Date.now() - lastSuccess) / 60_000 : Infinity;
    const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Tokyo", hour: "2-digit", hourCycle: "h23" }).format(new Date()));
    const withinSchedule = hour >= 7 && hour <= 22;
    let statusText = "⚫ 実行履歴なし";
    if (data.renderStatus === "blocked_quota") statusText = "🟠 無料枠の回復待ち";
    else if (data.renderStatus === "attention") statusText = "🟡 更新完了・メール認証の確認が必要";
    else if (lastError > lastSuccess) statusText = "🔴 直近エラーあり";
    else if (data.renderStatus === "running" && lastStarted && Date.now() - lastStarted < 60 * 60_000) statusText = "🟡 実行中";
    else if (ageMinutes <= 90) statusText = "🟢 最近の実行を確認";
    else if (!withinSchedule) statusText = "⚪ 次の定期実行待ち";
    else if (lastSuccess) statusText = "🟠 実行遅延・要確認";
    setText(renderStatus, statusText);
    setText(lastCronText, `最終成功：${formatAdminDate(data.lastCronAt)}`);
    setText(lastCronStartedText, `最終開始：${formatAdminDate(data.lastCronStartedAt)}`);
    if (lastCronErrorText) {
      const errorMessage = String(data.lastCronError || "").trim();
      lastCronErrorText.textContent = lastError > lastSuccess ? `直近エラー (${formatAdminDate(data.lastCronErrorAt)}): ${errorMessage || "詳細なし"}` : "";
      if (data.renderStatus === "blocked_quota" && data.quotaRetryAfter) lastCronErrorText.textContent += ` ／ 再試行の目安：${formatAdminDate(data.quotaRetryAfter)}（日本時間）`;
      if (data.renderStatus === "attention") lastCronErrorText.textContent = "Active!Mail側が画像認証を要求しています。課題・時間割の取得と出席・予定通知の処理は完了しています。新着メール自動通知は未復旧です。";
      lastCronErrorText.hidden = data.renderStatus !== "attention" && lastError <= lastSuccess;
    }

    setText(lastScheduleCheckText, formatAdminDate(data.lastScheduleCheckAt));

    setText(
      lastAssignmentCheckText,
      formatAdminDate(data.lastAssignmentCheckAt),
    );
  } catch (error) {
    console.error("システム状態取得エラー:", error);

    setText(renderStatus, "🔴 取得失敗");
  }
}

function formatAdminDate(timestamp) {
  if (!timestamp) {
    return "----";
  }

  try {
    const date =
      typeof timestamp.toDate === "function"
        ? timestamp.toDate()
        : new Date(timestamp);

    if (Number.isNaN(date.getTime())) {
      return "----";
    }

    return (
      `${date.getFullYear()}/` +
      `${date.getMonth() + 1}/` +
      `${date.getDate()} ` +
      `${String(date.getHours()).padStart(2, "0")}:` +
      `${String(date.getMinutes()).padStart(2, "0")}`
    );
  } catch {
    return "----";
  }
}

function adminTimestampMillis(timestamp) {
  try {
    if (timestamp && typeof timestamp.toMillis === "function") return timestamp.toMillis();
    if (timestamp && typeof timestamp.toDate === "function") return timestamp.toDate().getTime();
    const value = new Date(timestamp).getTime();
    return Number.isFinite(value) ? value : 0;
  } catch { return 0; }
}

/* ========================================
   メンテナンス設定
======================================== */



/* ========================================
   管理者本人の通知設定
======================================== */

async function loadNotificationSettings() {
  if (!studentNumber) {
    return;
  }

  try {
    const snapshot = await getDoc(doc(db, "users", studentNumber));

    if (!snapshot.exists()) {
      return;
    }

    const settings = snapshot.data().notificationSettings || {};

    setChecked(notifySchedule, settings.schedule ?? true);

    setChecked(notifyAssignment, settings.assignment ?? true);

    setChecked(notifyReminder, settings.reminder ?? true);

    setChecked(notifyCourseNews, settings.courseNews ?? true);


  } catch (error) {
    console.error("通知設定取得エラー:", error);
  }
}

async function saveNotificationSettings() {
  if (!studentNumber) {
    return;
  }

  try {
    await updateDoc(doc(db, "users", studentNumber), {
      notificationSettings: {
        schedule: getChecked(notifySchedule, true),

        assignment: getChecked(notifyAssignment, true),

        reminder: getChecked(notifyReminder, true),

        courseNews: getChecked(notifyCourseNews, true),


      },
    });

    showToast("通知設定を保存しました");
  } catch (error) {
    console.error("通知設定保存エラー:", error);

    alert("通知設定の保存に失敗しました。");
  }
}

/* ========================================
   イベント
======================================== */

function setupEvents() {
  if (dashboardRefresh) dashboardRefresh.addEventListener("click", async () => {
    dashboardRefresh.disabled = true;
    dashboardRefresh.textContent = "更新中…";
    systemAppPromise = null;
    await Promise.all([loadDashboard(), loadSystemStatus()]);
    dashboardRefresh.disabled = false;
    dashboardRefresh.textContent = "状態を更新";
  });
  [adminScopeDepartment, adminScopeMajor, adminScopeGrade]
    .filter(Boolean)
    .forEach((input) => {
      input.addEventListener("change", renderAdminScope);
    });

  document.querySelectorAll(".admin-menu-card[onclick]").forEach((card) => {
    const match = card
      .getAttribute("onclick")
      ?.match(/location\.href='([^']+)'/);

    if (!match) {
      return;
    }

    card.onclick = () => {
      location.href = withAdminScope(match[1]);
    };
  });

  if (enablePushButton) {
    enablePushButton.onclick = enablePushNotification;
  }

  if (sendTestPush) {
    sendTestPush.onclick = sendTestNotification;
  }


  if (logoutButton) {
    logoutButton.onclick = async () => {
      if (!confirm("ログアウトしますか？")) {
        return;
      }

      await logoutCareMateSession();
    };
  }

  [
    notifySchedule,
    notifyAssignment,
    notifyReminder,
    notifyCourseNews,
  ]
    .filter(Boolean)
    .forEach((input) => {
      input.addEventListener("change", saveNotificationSettings);
    });
}

/* ========================================
   Push通知
======================================== */

async function enablePushNotification() {
  try {
    await registerDevicePushSubscription(db, studentNumber, "admin", "sw.js");

    showToast("通知を再登録しました");
  } catch (error) {
    console.error("Push通知登録エラー:", error);

    alert(error.message || "通知の登録に失敗しました。");
  }
}

async function sendTestNotification() {
  if (!("Notification" in window)) {
    alert("この端末は通知に対応していません。");

    return;
  }

  const permission = await Notification.requestPermission();

  if (permission !== "granted") {
    alert("通知が許可されていません。");

    return;
  }

  new Notification("CareMate テスト通知", {
    body: "通知は正常に動作しています。",

    icon: "icon-192.png",
  });
}

/* ========================================
   共通
======================================== */

function setText(element, value) {
  if (!element) {
    return;
  }

  element.textContent = String(value ?? "");
}

function setChecked(element, value) {
  if (!element) {
    return;
  }

  element.checked = value === true;
}

function getChecked(element, fallback) {
  if (!element) {
    return fallback;
  }

  return element.checked;
}
