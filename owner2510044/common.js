import { newsDatePresentation } from "./news_date_policy.mjs?v=20261201-16";
import { collection as sharedCollection } from "https://www.gstatic.com/firebasejs/12.2.1/firebase-firestore.js";
import { getStorage } from "https://www.gstatic.com/firebasejs/12.2.1/firebase-storage.js";

import {
  getDatabase,
  ref,
  set,
  update,
  remove,
  onValue,
  onDisconnect,
  serverTimestamp as databaseServerTimestamp,
} from "./owner_database.js?owner=20261211-1";

import {
  getFirestore,
  doc,
  getDoc,
  getOptimizationDoc,
  updateDoc,
  collection,
  query,
  where,
  getDocs,
  getDocsFromCache,
  setDoc,
  writeBatch,
  limit,
  startAfter,
  onSnapshot,
  orderBy,
  serverTimestamp,
} from "./owner_firestore.js?owner=20261211-1";

import {
  initializeApp,
  getApps,
  getApp,
} from "https://www.gstatic.com/firebasejs/12.2.1/firebase-app.js";

import {
  getAuth,
  signInWithCustomToken,
  getIdTokenResult,
  onAuthStateChanged,
  signOut,
} from "https://www.gstatic.com/firebasejs/12.2.1/firebase-auth.js";

import {
  getFunctions,
  httpsCallable,
} from "./owner_functions.js?owner=20261211-1";

import {
  registerDevicePushSubscription,
  requestPushPermissionWithEducation,
} from "./push_subscription.js?owner=20261211-1";

import {
  DEVICE_TOUCH_LAST_SUCCESS_KEY,
  DEVICE_TOUCH_PENDING_KEY,
  createCareMateDeviceTouchController,
  isCareMateForceLogoutCheckDue,
  isVerifiedCareMateDeviceTouchIdentity,
  requiresCareMateReauthentication,
  shouldForceLogoutCareMateSession,
  shouldStartCareMateDeviceTouch,
} from "./device_touch_controller.mjs?owner=20261211-1";

import { describePresenceDevice } from "./presence_device_label.mjs?owner=20261211-1";
import { initializeGlobalStudyTracking } from "./study_tracking.js?owner=20261211-1";
const firebaseConfig = {
  apiKey: "AIzaSyAEtS2NGZKqHFh29kmR9OjEpshbC1yvjFY",
  authDomain: "universitynotifier-67517.firebaseapp.com",
  projectId: "universitynotifier-67517",
  storageBucket: "universitynotifier-67517.firebasestorage.app",
  messagingSenderId: "908622250178",
  appId: "1:908622250178:web:3e355fce8698fcf179bb5b",
  databaseURL: "https://universitynotifier-67517-default-rtdb.firebaseio.com",
};

let app;

// アプリ内では拡大・縮小を行わず、通常のスクロール操作だけを残す。
document.addEventListener(
  "touchmove",
  (event) => {
    if (event.touches.length > 1) event.preventDefault();
  },
  { passive: false },
);
document.addEventListener("gesturestart", (event) => event.preventDefault());

if (!getApps().length) {
  app = initializeApp(firebaseConfig);
} else {
  app = getApp();
}

function getAttendanceNow(normalized) {
  if (
    normalized?.attendanceNotificationTest === true &&
    normalized?.attendanceNotificationTestClock
  ) {
    const testDate = new Date(normalized.attendanceNotificationTestClock);

    if (!Number.isNaN(testDate.getTime())) {
      return testDate;
    }
  }

  return new Date();
}

export const db = getFirestore(app);
export const storage = getStorage(app);
export const realtimeDb = getDatabase(app);
export const auth = getAuth(app);
export const functions = getFunctions(app, "asia-northeast1");

export const studentNumber = localStorage.getItem("studentNumber");

const DEVICE_ID_STORAGE_KEY = "careMateDeviceId";
const DEVICE_ID_COOKIE_KEY = "careMateDeviceId";
const FORCE_LOGOUT_CHECK_STORAGE_KEY = "careMateForceLogoutCheckedAt";
const FORCE_LOGOUT_CHECK_INTERVAL_MS = 60 * 1000;
const PUSH_REFRESH_STORAGE_KEY = "careMatePushRefreshAt";
const PUSH_REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1000;

export function getOrCreateCareMateDeviceId() {
  const storedDeviceId = localStorage.getItem(DEVICE_ID_STORAGE_KEY) || "";

  if (/^[a-zA-Z0-9_-]{16,80}$/.test(storedDeviceId)) {
    persistCareMateDeviceIdCookie(storedDeviceId);
    return storedDeviceId;
  }

  const cookieDeviceId = readCareMateDeviceIdCookie();
  if (/^[a-zA-Z0-9_-]{16,80}$/.test(cookieDeviceId)) {
    localStorage.setItem(DEVICE_ID_STORAGE_KEY, cookieDeviceId);
    return cookieDeviceId;
  }

  const generatedDeviceId = crypto.randomUUID
    ? crypto.randomUUID()
    : Array.from(crypto.getRandomValues(new Uint8Array(20)), (byte) =>
        byte.toString(16).padStart(2, "0"),
      ).join("");

  localStorage.setItem(DEVICE_ID_STORAGE_KEY, generatedDeviceId);
  persistCareMateDeviceIdCookie(generatedDeviceId);
  return generatedDeviceId;
}

function readCareMateDeviceIdCookie() {
  const prefix = `${DEVICE_ID_COOKIE_KEY}=`;
  const item = String(document.cookie || "")
    .split(";")
    .map((value) => value.trim())
    .find((value) => value.startsWith(prefix));
  return item ? decodeURIComponent(item.slice(prefix.length)) : "";
}

function persistCareMateDeviceIdCookie(deviceId) {
  try {
    document.cookie = `${DEVICE_ID_COOKIE_KEY}=${encodeURIComponent(deviceId)}; Max-Age=31536000; Path=/; SameSite=Lax; Secure`;
  } catch {
    // Cookieが利用できない環境ではlocalStorageだけで継続する。
  }
}

export function clearCareMateStoragePreservingDeviceId() {
  const deviceId = getOrCreateCareMateDeviceId();
  const theme = localStorage.getItem("theme");
  localStorage.clear();
  localStorage.setItem(DEVICE_ID_STORAGE_KEY, deviceId);
  if (theme) localStorage.setItem("theme", theme);
  persistCareMateDeviceIdCookie(deviceId);
}

export async function signInCareMateAuth(studentNumber, password) {
  const authenticateCareMate = httpsCallable(functions, "authenticateCareMate", {
    timeout: 30000,
  });

  const result = await authenticateCareMate({
    studentNumber: String(studentNumber || "").trim(),
    password: String(password || ""),
    deviceId: getOrCreateCareMateDeviceId(),
  });

  await signInWithCustomToken(auth, result.data.token);
}

function shouldStartDeviceTouchOnCurrentPage() {
  return shouldStartCareMateDeviceTouch({
    studentNumber,
    loggedIn: localStorage.getItem("loggedIn") === "true",
    pathname: location.pathname,
  });
}

async function verifyCareMateDeviceTouchIdentity() {
  await auth.authStateReady();

  const currentUser = auth.currentUser;
  if (!currentUser || currentUser.uid !== `caremate-${studentNumber}`) {
    return false;
  }

  const token = await getIdTokenResult(currentUser);
  const tokenStudentNumber = String(token.claims?.studentNumber || "");
  if (tokenStudentNumber !== studentNumber) return false;

  const profileSnapshot = await getDoc(doc(db, "users", studentNumber));
  const profileStudentNumber = String(
    profileSnapshot.data()?.studentNumber || studentNumber,
  );

  return isVerifiedCareMateDeviceTouchIdentity({
    uid: currentUser.uid,
    studentNumber,
    tokenStudentNumber,
    profileExists: profileSnapshot.exists(),
    profileStudentNumber,
  });
}

function timestampToMillis(value) {
  if (!value) return 0;
  if (typeof value.toMillis === "function") return value.toMillis();
  const parsed = new Date(value).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
}

function getCareMateAuthenticationTimeMillis(tokenResult) {
  const authTime = Date.parse(String(tokenResult?.authTime || ""));
  if (Number.isFinite(authTime)) return authTime;
  return Number(tokenResult?.claims?.auth_time || 0) * 1000;
}

let forceLogoutInProgress = false;

export async function removeCurrentCareMatePresence() {
  if (!/^\d{7}$/.test(String(studentNumber || ""))) return;
  const deviceId = getOrCreateCareMateDeviceId();
  const statusRef = ref(realtimeDb, `status/${studentNumber}/${deviceId}`);
  try {
    await Promise.race([
      (async () => {
        await onDisconnect(statusRef).cancel();
        await remove(statusRef);
      })(),
      new Promise((resolve) => setTimeout(resolve, 1500)),
    ]);
  } catch (error) {
    // ログアウト自体は妨げず、認証が残っている間だけ削除を試みる。
    console.warn("端末の接続状態を削除できませんでした:", error);
  }
}

export async function logoutCareMateSession(redirectTo = "login.html") {
  await removeCurrentCareMatePresence();
  localStorage.removeItem("loggedIn");
  localStorage.removeItem(DEVICE_TOUCH_LAST_SUCCESS_KEY);
  localStorage.removeItem(DEVICE_TOUCH_PENDING_KEY);
  localStorage.removeItem(FORCE_LOGOUT_CHECK_STORAGE_KEY);
  try {
    await signOut(auth);
  } catch (error) {
    console.warn("Firebase認証のログアウトに失敗しました:", error);
  } finally {
    location.replace(redirectTo);
  }
}

async function forceLogoutCurrentCareMateDevice() {
  if (forceLogoutInProgress) return;

  forceLogoutInProgress = true;
  await removeCurrentCareMatePresence();
  localStorage.removeItem("loggedIn");
  localStorage.removeItem(DEVICE_TOUCH_LAST_SUCCESS_KEY);
  localStorage.removeItem(DEVICE_TOUCH_PENDING_KEY);
  localStorage.removeItem(FORCE_LOGOUT_CHECK_STORAGE_KEY);

  try {
    await signOut(auth);
  } catch (error) {
    console.warn("Firebase認証のログアウトに失敗しました:", error);
  } finally {
    location.replace("login.html");
  }
}

let forceLogoutWatcherInitialized = false;
let forceLogoutWatcherStarting = null;
let forceLogoutCheckInFlight = null;
let careMateAuthenticationGuardInFlight = null;

async function ensureCareMateAuthenticatedSession() {
  if (!shouldStartDeviceTouchOnCurrentPage()) return false;
  if (careMateAuthenticationGuardInFlight) {
    return careMateAuthenticationGuardInFlight;
  }

  const task = (async () => {
    try {
      await auth.authStateReady();
      const requiresReauthentication = requiresCareMateReauthentication({
        studentNumber,
        loggedIn: localStorage.getItem("loggedIn") === "true",
        uid: auth.currentUser?.uid || "",
      });

      if (requiresReauthentication) {
        await forceLogoutCurrentCareMateDevice();
        return false;
      }

      return auth.currentUser?.uid === `caremate-${studentNumber}`;
    } catch (error) {
      // Firebaseの一時障害では画面を止めず、次回の復帰時に再確認する。
      console.warn("CareMate認証状態を確認できませんでした:", error);
      return false;
    }
  })();

  careMateAuthenticationGuardInFlight = task;

  try {
    return await task;
  } finally {
    if (careMateAuthenticationGuardInFlight === task) {
      careMateAuthenticationGuardInFlight = null;
    }
  }
}

async function checkCareMateDeviceLogout() {
  if (!shouldStartDeviceTouchOnCurrentPage()) return false;
  if (forceLogoutCheckInFlight) return forceLogoutCheckInFlight;

  const now = Date.now();
  const lastCheckedAt = Number(
    localStorage.getItem(FORCE_LOGOUT_CHECK_STORAGE_KEY) || 0,
  );
  if (
    !isCareMateForceLogoutCheckDue({
      now,
      lastCheckedAt,
      intervalMs: FORCE_LOGOUT_CHECK_INTERVAL_MS,
    })
  ) {
    return false;
  }

  localStorage.setItem(FORCE_LOGOUT_CHECK_STORAGE_KEY, String(now));
  const task = (async () => {
    try {
      const checkDeviceLogout = httpsCallable(
        functions,
        "checkCareMateDeviceLogout",
      );
      const result = await checkDeviceLogout({
        studentNumber,
        deviceId: getOrCreateCareMateDeviceId(),
      });

      if (result.data?.forceLogout === true) {
        await forceLogoutCurrentCareMateDevice();
        return true;
      }
    } catch (error) {
      // 旧ログイン状態向けの補助確認なので、失敗しても画面を止めない。
      console.warn("強制ログアウトの補助確認に失敗しました:", error);
    }

    return false;
  })();

  forceLogoutCheckInFlight = task;

  try {
    return await task;
  } finally {
    if (forceLogoutCheckInFlight === task) forceLogoutCheckInFlight = null;
  }
}

function initializeCareMateForceLogoutWatcher() {
  if (forceLogoutWatcherInitialized || forceLogoutWatcherStarting) return;
  if (!shouldStartDeviceTouchOnCurrentPage()) return;

  forceLogoutWatcherStarting = (async () => {
    if (!(await verifyCareMateDeviceTouchIdentity())) return;

    const currentUser = auth.currentUser;
    if (!currentUser) return;

    const token = await getIdTokenResult(currentUser);
    const authTimeMillis = getCareMateAuthenticationTimeMillis(token);
    const deviceId = getOrCreateCareMateDeviceId();
    const handleRequest = (snapshot, scope) => {
      const requestedAt = timestampToMillis(
        snapshot.data()?.forceLogoutRequestedAt,
      );
      const forceLogout = shouldForceLogoutCareMateSession({
        authTimeMillis,
        deviceRequestedAt: scope === "device" ? requestedAt : 0,
        allDevicesRequestedAt: scope === "all" ? requestedAt : 0,
      });

      if (forceLogout) void forceLogoutCurrentCareMateDevice();
    };
    const handleError = (error) => {
      // 監視失敗は通常利用を妨げず、定期touchで再確認する。
      console.warn("強制ログアウト状態を確認できませんでした:", error);
    };

    onSnapshot(
      doc(db, "userDeviceAccess", studentNumber),
      (snapshot) => handleRequest(snapshot, "all"),
      handleError,
    );
    onSnapshot(
      doc(
        db,
        "userDeviceAccess",
        studentNumber,
        "logoutRequests",
        deviceId,
      ),
      (snapshot) => handleRequest(snapshot, "device"),
      handleError,
    );
    forceLogoutWatcherInitialized = true;
  })()
    .catch((error) => {
      console.warn("強制ログアウト監視を開始できませんでした:", error);
    })
    .finally(() => {
      forceLogoutWatcherStarting = null;
    });
}

const runCareMateDeviceTouch = createCareMateDeviceTouchController({
  storage: localStorage,
  shouldStart: shouldStartDeviceTouchOnCurrentPage,
  verifyIdentity: verifyCareMateDeviceTouchIdentity,
  getDeviceId: getOrCreateCareMateDeviceId,
  sendTouch: async (deviceId) => {
    const touchDevice = httpsCallable(functions, "touchCareMateDevice");
    const result = await touchDevice({ deviceId });

    if (result.data?.forceLogout === true) {
      await forceLogoutCurrentCareMateDevice();
      return false;
    }

    return result.data?.ok === true;
  },
  onError: (error) => {
    // 端末履歴の更新失敗は、アプリの通常利用を妨げない。
    console.warn("端末の最終利用時刻を更新できませんでした:", error);
  },
});

export async function touchCareMateDevice() {
  return runCareMateDeviceTouch();
}

let deviceTouchLifecycleInitialized = false;
let pushRefreshInFlight = null;
let pushPermissionPromptInFlight = null;

function refreshCareMatePushSubscription() {
  if (!("Notification" in window) || Notification.permission !== "granted") {
    return;
  }

  const lastRefresh = Number(localStorage.getItem(PUSH_REFRESH_STORAGE_KEY) || 0);
  if (Date.now() - lastRefresh < PUSH_REFRESH_INTERVAL_MS) return;
  if (pushRefreshInFlight) return;

  pushRefreshInFlight = (async () => {
    if (!(await verifyCareMateDeviceTouchIdentity())) return;
    await registerDevicePushSubscription(db, studentNumber, "app-open");
    localStorage.setItem(PUSH_REFRESH_STORAGE_KEY, String(Date.now()));
  })()
    .catch((error) => {
      // 通知先の回復に失敗してもアプリの表示・認証は止めない。
      console.warn("Push通知先を更新できませんでした:", error);
    })
    .finally(() => {
      pushRefreshInFlight = null;
    });
}

function promptForCareMatePushPermission() {
  if (pushPermissionPromptInFlight) return;
  if ("Notification" in window && Notification.permission === "granted") {
    return;
  }

  pushPermissionPromptInFlight = (async () => {
    const permission = await requestPushPermissionWithEducation();
    if (permission !== "granted") return;

    await registerDevicePushSubscription(db, studentNumber, "permission-prompt");
    localStorage.setItem(PUSH_REFRESH_STORAGE_KEY, String(Date.now()));
  })()
    .catch((error) => {
      // 通知設定失敗でアプリ本体は止めない。
      console.warn("Push通知の設定を完了できませんでした:", error);
    })
    .finally(() => {
      pushPermissionPromptInFlight = null;
    });
}

function initializeCareMateDeviceTouch() {
  if (deviceTouchLifecycleInitialized) return;
  if (!shouldStartDeviceTouchOnCurrentPage()) return;

  deviceTouchLifecycleInitialized = true;
  const requestTouch = () => {
    void ensureCareMateAuthenticatedSession().then((authenticated) => {
      if (!authenticated) return;

      initializeCareMateForceLogoutWatcher();
      void checkCareMateDeviceLogout();
      void touchCareMateDevice();
      promptForCareMatePushPermission();
      refreshCareMatePushSubscription();
    });
  };

  requestTouch();
  window.addEventListener("focus", requestTouch);
  window.addEventListener("online", requestTouch);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) requestTouch();
  });
  setInterval(() => {
    if (!document.hidden) requestTouch();
  }, 5 * 60 * 1000);
  setInterval(() => {
    if (!document.hidden) void checkCareMateDeviceLogout();
  }, FORCE_LOGOUT_CHECK_INTERVAL_MS);
}

export async function refreshAdminClaim() {
  if (!auth.currentUser) return false;

  const token = await getIdTokenResult(auth.currentUser);
  return token.claims.admin === true;
}

// ======================
// 学籍番号から学生情報を取得
// ======================

export function parseStudentNumber(value) {
  const normalizedStudentNumber = String(value || "").replace(/\D/g, "");

  if (!/^\d{7}$/.test(normalizedStudentNumber)) {
    return {
      valid: false,
      studentNumber: normalizedStudentNumber,
      admissionYear: null,
      departmentCode: "",
      department: "",
      major: "",
      curriculumId: "",
    };
  }

  // 先頭2桁＝入学年度
  const admissionYear = 2000 + Number(normalizedStudentNumber.slice(0, 2));

  // 3・4桁目＝学科・専攻コード
  const departmentCode = normalizedStudentNumber.slice(2, 4);

  let department = "";
  let major = "";
  let curriculumPrefix = "";

  switch (departmentCode) {
    case "10":
      department = "看護学科";

      major = "";

      curriculumPrefix = "nursing";

      break;

    case "20":
      department = "リハビリテーション学科";

      major = "理学療法学専攻";

      curriculumPrefix = "physical_therapy";

      break;

    case "30":
      department = "リハビリテーション学科";

      major = "作業療法学専攻";

      curriculumPrefix = "occupational_therapy";

      break;

    case "40":
      department = "医療薬学科";

      major = "";

      curriculumPrefix = "pharmacy";

      break;

    default:
      return {
        valid: false,
        studentNumber: normalizedStudentNumber,
        admissionYear,
        departmentCode,
        department: "",
        major: "",
        curriculumId: "",
      };
  }

  return {
    valid: true,

    studentNumber: normalizedStudentNumber,

    admissionYear,

    departmentCode,

    department,

    major,

    curriculumId: `${curriculumPrefix}_${admissionYear}`,
  };
}

// 現在ログイン中の学生情報
export const studentAcademicContext = parseStudentNumber(studentNumber);

function applyCareMateTheme(theme, button = document.getElementById("themeButton")) {
  const dark = theme === "dark";
  document.documentElement.classList.toggle("dark", dark);
  document.documentElement.dataset.caremateTheme = dark ? "dark" : "light";
  document.documentElement.removeAttribute("data-caremate-photo-background");
  localStorage.setItem("theme", dark ? "dark" : "light");
  if (button) { button.textContent = dark ? "☀️" : "🌙"; button.setAttribute("aria-label", dark ? "ライトモードに切り替える" : "ダークモードに切り替える"); }
}
export function setupTheme(button) {
  applyCareMateTheme(localStorage.getItem("theme"), button);
  if (button) button.onclick = () => applyCareMateTheme(document.documentElement.classList.contains("dark") ? "light" : "dark", button);
  document.querySelectorAll("#profileButton, [data-profile-button]").forEach(link => {
    if (link.dataset.profileNavigationBound) return;
    link.dataset.profileNavigationBound = "true";
    link.addEventListener("click", () => location.assign("profile.html"));
  });
  window.addEventListener("storage", event => { if (event.key === "theme") applyCareMateTheme(event.newValue, button); });
}
function escapeCommonHtml(value) {
  return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#039;");
}

export function setupOfflineAlert() {
  // 全画面共通の表示処理は、認証モジュールに依存しないスクリプトで実行する。
  window.CareMateOfflineStatus?.refresh();
}

export async function loadProfileImage(img) {
  if (!img) return;

  const publicSnap = await cachedGetDoc(
    `publicUsers/${studentNumber}`,
    doc(db, "publicUsers", studentNumber),
  );

  if (publicSnap.exists() && publicSnap.data().photo) {
    img.src = publicSnap.data().photo;
    return;
  }

  const userSnap = await cachedGetDoc(
    `users/${studentNumber}`,
    doc(db, "users", studentNumber),
  );

  if (userSnap.exists() && userSnap.data().profile?.photo) {
    img.src = userSnap.data().profile.photo;
    return;
  }

  img.src = "images/default.png";
}

export async function loadUserName(element, user = null) {
  if (!element || !studentNumber) return;
  const publicUser = await cachedGetDoc(`publicUsers/${studentNumber}`, doc(db, "publicUsers", studentNumber));
  const profile = publicUser.exists() ? publicUser.data() : user || (await getDoc(doc(db, "users", studentNumber))).data() || {};
  element.textContent = `${profile.name || profile.fullName || studentNumber}さん`;
}
export function showPage() {
  document.body.classList.remove("page-loading");
  document.body.classList.add("page-loaded");
}

export function showLoadingIndicator(message = "読み込み中…") {
  document.body.dataset.loadingMessage = message;
  document.body.classList.add("page-busy");
}

export function hideLoadingIndicator() {
  document.body.classList.remove("page-busy");
  delete document.body.dataset.loadingMessage;
}

function setupAutoBackButton() {
  if (
    document.getElementById("backButton") ||
    document.querySelector(".bottom-nav") ||
    document.querySelector("[data-no-auto-back]")
  ) {
    return;
  }

  const fileName = location.pathname.split("/").pop() || "index.html";
  const topLevelPages = new Set([
    "index.html",
    "login.html",
    "register.html",
    "clinical_login.html",
    "clinical_entry.html",
    "clinical_portal.html",
  ]);

  if (topLevelPages.has(fileName)) {
    return;
  }

  const button = document.createElement("button");
  button.type = "button";
  button.className = "auto-back-button";
  button.setAttribute("aria-label", "前の画面に戻る");
  button.textContent = "← 戻る";
  button.onclick = () => {
    if (history.length > 1) {
      history.back();
    } else {
      location.href = "index.html";
    }
  };

  document.body.prepend(button);

  if (!document.getElementById("autoBackButtonStyle")) {
    const style = document.createElement("style");
    style.id = "autoBackButtonStyle";
    style.textContent = `
      .auto-back-button {
        position: fixed;
        z-index: 1000;
        top: max(14px, env(safe-area-inset-top));
        left: max(14px, env(safe-area-inset-left));
        min-height: 40px;
        padding: 0 14px;
        border: 1px solid var(--border, #d8e1e6);
        border-radius: 999px;
        background: var(--card, #fff);
        color: var(--text, #13213b);
        box-shadow: 0 6px 20px rgba(15, 23, 42, .12);
        font: inherit;
        font-weight: 700;
        cursor: pointer;
      }
      .auto-back-button:hover { transform: translateY(-1px); }
      @media (max-width: 780px) {
        .auto-back-button { min-height: 38px; padding: 0 12px; font-size: .9rem; }
      }
    `;
    document.head.append(style);
  }
}

export async function initializePage(tasks = []) {
  ensureCalendarNavTab();
  ensureOwnerAdminNavTab();
  setupAutoBackButton();
  showPage();
  // ページ固有データが遅い場合も、保存済みテーマを先に復元する。
  initializeGlobalStudyTracking({
    db,
    studentNumber,
    loggedIn: localStorage.getItem("loggedIn") === "true",
  });

  await Promise.all(tasks).catch((error) => {
    console.error("初期読み込みエラー:", error);
  });

  initializeCareMateDeviceTouch();
}

function ensureCalendarNavTab() {
  for (const nav of document.querySelectorAll(".bottom-nav")) {
    if (nav.querySelector('a[href="calendar.html"]')) continue;
    const home = nav.querySelector('a[href="index.html"]');
    if (!home) continue;
    const link = document.createElement("a");
    link.href = "calendar.html";
    link.className = "calendar-nav-link";
    link.innerHTML = '<span class="nav-icon-wrap"><span class="nav-icon">📅</span></span><span>カレンダー</span>';
    home.insertAdjacentElement("afterend", link);
  }
}

function ensureOwnerAdminNavTab() {
  document.querySelectorAll('.bottom-nav a[href="requests.html"]').forEach(link => link.remove());
  if (!["2510044","2510058"].includes(studentNumber)) return;
  if (studentNumber !== '2510044') document.querySelectorAll('a[href="nursing.html"]').forEach(link=>link.remove());
  for (const nav of document.querySelectorAll(".bottom-nav")) {
    if (studentNumber === '2510044' && !nav.querySelector('a[href="nursing.html"]')) {
      const nursing = document.createElement('a');
      nursing.href = 'nursing.html';
      nursing.innerHTML = '<span class="nav-icon-wrap"><span class="nav-icon">📋</span></span><span>看護記録</span>';
      nursing.classList.toggle('active', location.pathname.endsWith('/nursing.html'));
      const admin = nav.querySelector('a[href="admin.html"], a[href="settings.html"]');
      if (admin) nav.insertBefore(nursing, admin); else nav.append(nursing);
    }
    const settingsTabs = [...nav.querySelectorAll('a[href="settings.html"], #settingsTab')];
    const adminTab = settingsTabs.shift() || nav.querySelector('a[href="admin.html"]') || document.createElement("a");
    settingsTabs.forEach(tab => tab.remove());
    adminTab.href = "admin.html";
    adminTab.id = "settingsTab";
    adminTab.setAttribute("aria-label", "管理画面を開く");
    adminTab.innerHTML = '<span class="nav-icon-wrap"><span class="nav-icon">👑</span><span id="adminReportBadge" class="nav-notification-badge" hidden>0</span></span><span>管理</span>';
    if (!adminTab.isConnected) nav.append(adminTab);
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => {
    ensureCalendarNavTab();
    ensureOwnerAdminNavTab();
  }, { once: true });
} else {
  ensureCalendarNavTab();
  ensureOwnerAdminNavTab();
}

export function showNewsSkeleton(target, count = 3) {
  if (!target) return;

  let html = "";

  for (let i = 0; i < count; i++) {
    html += `

        <div class="news-card skeleton-card">

            <div class="skeleton skeleton-title"></div>

            <div class="skeleton skeleton-text"></div>

            <div class="skeleton skeleton-text short"></div>

        </div>

        `;
  }

  target.innerHTML = html;
}

export function showPostSkeleton(target, count = 5) {
  if (!target) return;

  let html = "";

  for (let i = 0; i < count; i++) {
    html += `

        <div class="card post-card">

            <div class="post-header">

                <div>

                    <div class="skeleton skeleton-title"></div>

                    <div class="skeleton skeleton-text short"></div>

                </div>

            </div>

            <br>

            <div class="skeleton skeleton-text"></div>
            <div class="skeleton skeleton-text"></div>
            <div class="skeleton skeleton-text short"></div>

        </div>

        `;
  }

  target.innerHTML = html;
}

export function showAssignmentSkeleton(target, count = 4) {
  if (!target) return;

  let html = "";

  for (let i = 0; i < count; i++) {
    html += `

        <div class="card setting-card">

            <div class="skeleton skeleton-title"></div>

            <div class="skeleton skeleton-text"></div>

            <div class="skeleton skeleton-text short"></div>

        </div>

        `;
  }

  target.innerHTML = html;
}

let toastTimer;

export function showToast(message) {
  let toast = document.getElementById("toast");

  if (!toast) {
    toast = document.createElement("div");

    toast.id = "toast";

    toast.className = "toast";

    document.body.appendChild(toast);
  }

  toast.textContent = message;

  toast.classList.add("show");

  clearTimeout(toastTimer);

  toastTimer = setTimeout(() => {
    toast.classList.remove("show");
  }, 1800);
}

export function updateAccentColor(department, major) {
  const root = document.documentElement;

  if (department === "看護学科") {
    root.style.setProperty("--accent", "#F7EAC5");
  } else if (major === "理学療法学専攻") {
    root.style.setProperty("--accent", "#DDEBF7");
  } else if (major === "作業療法学専攻") {
    root.style.setProperty("--accent", "#E2EFDA");
  } else {
    root.style.setProperty("--accent", "#BEE9E8"); // style.cssのデフォルト
  }
}

export function formatDateTime(timestamp) {
  if (!timestamp) return "";

  const date = timestamp.toDate();

  return (
    `${date.getMonth() + 1}/${date.getDate()} ` +
    `${String(date.getHours()).padStart(2, "0")}:` +
    `${String(date.getMinutes()).padStart(2, "0")}`
  );
}

const profilePhotoCache = new Map();

const firestoreCache = new Map();

async function cachedGetDoc(path, ref) {
  if (firestoreCache.has(path)) {
    return firestoreCache.get(path);
  }

  const request = getDoc(ref).catch((error) => {
    firestoreCache.delete(path);

    throw error;
  });

  /*
    Snapshot取得後ではなく、
    リクエスト開始時点でPromiseを保存する。

    同じページ内で同時に
    publicUsers/xxxx
    users/xxxx
    などを要求しても、
    Firestore通信は1回だけになる。
    */
  firestoreCache.set(path, request);

  return request;
}

export async function getProfilePhoto(studentNumber) {
  if (profilePhotoCache.has(studentNumber)) {
    return profilePhotoCache.get(studentNumber);
  }

  const publicSnap = await cachedGetDoc(
    `publicUsers/${studentNumber}`,
    doc(db, "publicUsers", studentNumber),
  );

  if (publicSnap.exists() && publicSnap.data().photo) {
    profilePhotoCache.set(studentNumber, publicSnap.data().photo);

    return publicSnap.data().photo;
  }

  const userSnap = await cachedGetDoc(
    `users/${studentNumber}`,
    doc(db, "users", studentNumber),
  );

  if (userSnap.exists() && userSnap.data().profile?.photo) {
    profilePhotoCache.set(studentNumber, userSnap.data().profile.photo);

    return userSnap.data().profile.photo;
  }

  profilePhotoCache.set(studentNumber, "images/default.png");

  return "images/default.png";
}

export async function isAdmin() {
  if (!studentNumber) {
    return false;
  }

  const snap = await cachedGetDoc(
    `admins/${studentNumber}`,
    doc(db, "admins", studentNumber),
  );

  return snap.exists() && snap.data().enabled === true;
}

export async function setupAdminTab() {
  const settingsTab = document.getElementById("settingsTab");

  if (!settingsTab) {
    return;
  }

  const admin = await isAdmin();

  if (!admin) {
    return;
  }

  settingsTab.href = "admin.html";

  settingsTab.innerHTML = `
        <span class="nav-icon-wrap">
            <span class="nav-icon">👑</span>
            <span id="adminReportBadge" class="nav-notification-badge" hidden>0</span>
        </span>
        <span>管理</span>
    `;

  try {
    onSnapshot(sharedCollection(db, "reports"), (reportsSnapshot) => {
      const unresolvedCount = reportsSnapshot.docs.filter(
        (item) =>
          item.data().type === "questionAnswer" && !["closed", "corrected", "resolved"].includes(
            item.data().status || "open",
          ),
      ).length;

      ["adminReportBadge", "adminReportCardBadge"].forEach((id) => {
        const badge = document.getElementById(id);

        if (!badge) {
          return;
        }

        badge.textContent =
          unresolvedCount > 99 ? "99+" : String(unresolvedCount);
        badge.hidden = unresolvedCount === 0;
      });
    });
  } catch (error) {
    console.error("管理通報バッジ取得エラー:", error);
  }
}

const SECRET = "UniversityNotifier2026";

export async function encryptData(data) {
  const text = JSON.stringify(data);

  const encoder = new TextEncoder();

  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(SECRET.padEnd(32, "0")),
    "AES-GCM",
    false,
    ["encrypt"],
  );

  const iv = crypto.getRandomValues(new Uint8Array(12));

  const encrypted = await crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv,
    },
    key,
    encoder.encode(text),
  );

  const result = new Uint8Array(iv.length + encrypted.byteLength);

  result.set(iv);
  result.set(new Uint8Array(encrypted), iv.length);

  return btoa(String.fromCharCode(...result));
}

export async function decryptData(encryptedText) {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();

  const raw = Uint8Array.from(atob(encryptedText), (c) => c.charCodeAt(0));

  const iv = raw.slice(0, 12);
  const data = raw.slice(12);

  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(SECRET.padEnd(32, "0")),
    "AES-GCM",
    false,
    ["decrypt"],
  );

  const decrypted = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv,
    },
    key,
    data,
  );

  return JSON.parse(decoder.decode(decrypted));
}

let lastTouchEnd = 0;

document.addEventListener(
  "touchend",
  (e) => {
    const now = Date.now();

    if (now - lastTouchEnd <= 300) {
      e.preventDefault();
    }

    lastTouchEnd = now;
  },
  { passive: false },
);

export function renderPostCard({
  postId,
  post,
  photo,
  time,
  liked = false,
  showMenu = false,
  clickable = false,
}) {
  return `

<div class="card post-card ${clickable ? "clickable-post" : ""}"
    ${clickable ? `data-post-id="${postId}"` : ""}>

    <div class="post-header">

        <div>
            <div class="student-number">
                <img
                src="${photo}"
                loading="lazy"
                class="top-profile-image">
                ${post.studentNumber}
            </div>

            <div class="post-time">
                ${time}
            </div>
        </div>

        ${
          showMenu
            ? `
        <button
            class="delete-button"
            data-id="${postId}"
            data-owner="${post.studentNumber}">
            ⋯
        </button>
        `
            : ""
        }

    </div>

    <div class="post-text">
        ${post.text || ""}
    </div>

    ${
      post.images?.length
        ? `
    <div class="post-images">
        ${post.images
          .map(
            (image) => `
            <img
                src="${image.url}"
                class="post-image"
                data-url="${image.url}">
        `,
          )
          .join("")}
    </div>
    `
        : ""
    }

    ${
      post.pdfs?.length
        ? `
        ${post.pdfs
          .map(
            (pdf) => `
            <div class="post-pdf" data-url="${pdf.url}">
                <div class="pdf-title">📄 ${pdf.name}</div>
                <div class="pdf-subtitle">タップして開く</div>
            </div>
        `,
          )
          .join("")}
    `
        : ""
    }

    <div class="post-footer">

        <button
            class="like-button ${liked ? "liked" : ""}"
            data-id="${postId}">
            ${liked ? "❤️" : "🤍"}
        </button>

        <span class="like-count">
            ${post.likeCount ?? 0}
        </span>

        <button
            class="comment-button"
            data-id="${postId}">
            💬
        </button>

        <span class="comment-count">
            ${post.commentCount ?? 0}
        </span>

    </div>

</div>

`;
}

export async function updateAssignmentNavBadge() {
  const badge = document.getElementById("assignmentNavBadge");

  if (!badge || !studentNumber) {
    return;
  }

  try {
    const snap = await cachedGetDoc(
      `assignments/${studentNumber}`,
      doc(db, "assignments", studentNumber),
    );

    if (!snap.exists()) {
      badge.hidden = true;
      badge.textContent = "0";

      return;
    }

    const assignments = snap.data().assignments || [];

    const count = Array.isArray(assignments) ? assignments.length : 0;

    if (count <= 0) {
      badge.hidden = true;
      badge.textContent = "0";

      return;
    }

    badge.hidden = false;

    badge.textContent = count > 99 ? "99+" : String(count);
  } catch (error) {
    console.error("課題バッジ取得エラー:", error);

    badge.hidden = true;
  }
}




let ownerNewsReadCache = null;
let ownerNewsReadCacheAt = 0;
let ownerNewsCatalogCache = null;
let ownerNewsCatalogCacheAt = 0;

function ownerNewsCacheAllowed(error) {
  return /^(?:8|(?:firestore\/)?(?:resource-exhausted|deadline-exceeded|unavailable|network-request-failed))$/.test(String(error?.code || ""));
}

export async function loadOwnerReadNewsIds() {
  if (ownerNewsReadCache && Date.now() - ownerNewsReadCacheAt < 60000) return ownerNewsReadCache;
  ownerNewsReadCacheAt = Date.now();
  ownerNewsReadCache = (async () => {
    const ref = doc(db, "users", studentNumber, "preferences", "newsReadIndex");
    let snapshot;
    try { snapshot = await getOptimizationDoc(ref); }
    catch (error) {
      if (!ownerNewsCacheAllowed(error)) throw error;
      let saved = await getDocsFromCache(collection(db, "users", studentNumber, "readNews"));
      if (!saved.docs.length) saved = await getDocs(collection(db, "users", studentNumber, "readNews"));
      return new Set(saved.docs.map(row => row.id));
    }
    if (snapshot.exists() && snapshot.data().initialized === true) {
      return new Set(Object.keys(snapshot.data().ids || {}));
    }
    // One-time migration of existing read markers; retain the old documents.
    const legacy = await getDocs(collection(db, "users", studentNumber, "readNews"));
    const ids = Object.fromEntries(legacy.docs.map(row => [row.id, true]));
    await setDoc(ref, { ids, initialized: true }, { merge: true });
    return new Set(Object.keys(ids));
  })();
  try { return await ownerNewsReadCache; } catch (error) { ownerNewsReadCache = null; throw error; }
}

export async function saveOwnerNewsRead(type, newsId) {
  const readId = `${type}_${newsId}`;
  const batch = writeBatch(db);
  batch.set(doc(db, "users", studentNumber, "readNews", readId), { type, newsId, studentNumber, readAt: serverTimestamp() });
  batch.set(doc(db, "users", studentNumber, "preferences", "newsReadIndex"), { ids: { [readId]: true } }, { merge: true });
  await batch.commit();
  if (ownerNewsReadCache) (await ownerNewsReadCache).add(readId);
}

export async function loadOwnerNewsCatalog() {
  if (ownerNewsCatalogCache && Date.now() - ownerNewsCatalogCacheAt < 60000) return ownerNewsCatalogCache;
  ownerNewsCatalogCacheAt = Date.now();
  ownerNewsCatalogCache = (async () => {
    let state;
    try { state = await getOptimizationDoc(doc(db, "system", "courseNewsMirrorIndex")); }
    catch (error) {
      if (!ownerNewsCacheAllowed(error)) throw error;
      let saved = await getDocsFromCache(collection(db, "courseNews", studentNumber, "news"));
      let fromCache = true;
      if (!saved.docs.length) {
        saved = await getDocs(collection(db, "courseNews", studentNumber, "news"));
        fromCache = saved.metadata?.fromCache === true;
      }
      if (!saved.docs.length) throw error;
      const docs = [...saved.docs].sort((a,b) => newsDatePresentation(b.data()).timestamp - newsDatePresentation(a.data()).timestamp);
      return { ids: docs.map(row => row.id), sorted: false, docs, fromCache };
    }
    const data = state.exists() ? state.data() : {};
    if (data.newsIdsReady && data.sortReady) return { ids: data.newsIds || [], sorted: true };
    // Until the one-time server migration is finished, use the complete legacy
    // snapshot once per page so older news is never silently hidden.
    const legacy = await getDocs(collection(db, "courseNews", studentNumber, "news"));
    const docs = [...legacy.docs].sort((a,b) => newsDatePresentation(b.data()).timestamp - newsDatePresentation(a.data()).timestamp);
    return { ids: docs.map(row => row.id), sorted: false, docs };
  })();
  try { return await ownerNewsCatalogCache; } catch (error) { ownerNewsCatalogCache = null; throw error; }
}

export async function loadOwnerCourseNewsPage({ cursor = null, pageSize = 15, catalog = null } = {}) {
  const index = catalog || await loadOwnerNewsCatalog();
  if (!index.sorted) {
    const offset = cursor ? index.docs.findIndex(row => row.id === cursor.id) + 1 : 0;
    const docs = index.docs.slice(offset, offset + pageSize);
    return { docs, cursor: docs.at(-1) || null, hasMore: offset + docs.length < index.docs.length, catalog: index };
  }
  const clauses = [orderBy("sourceSortAt", "desc"), limit(pageSize)];
  if (cursor) clauses.push(startAfter(cursor));
  const result = await getDocs(query(collection(db, "courseNews", studentNumber, "news"), ...clauses));
  return { docs: result.docs, cursor: result.docs.at(-1) || null, hasMore: result.docs.length === pageSize, catalog: index };
}

export async function updateNewsNavBadge() {
  const badge = document.getElementById("newsNavBadge");

  if (!badge || !studentNumber) {
    return;
  }

  try {

    const department = localStorage.getItem("department") || "";

    const major = localStorage.getItem("major") || "";

    const grade = (localStorage.getItem("grade") || "").replace("年", "");

    let universityQuery = null;

    if (grade && (department || major)) {
      if (department) {
        universityQuery = query(
          collection(db, "news"),
          where("department", "==", department),
          where("grade", "==", grade),
        );
      } else {
        universityQuery = query(
          collection(db, "news"),
          where("major", "==", major),
          where("grade", "==", grade),
        );
      }
    }

    /*
        4種類を全部同時取得
        */
    const [readNewsIds, universitySnapshot, courseCatalog] = await Promise.all([
      loadOwnerReadNewsIds(),
      universityQuery ? getDocs(universityQuery) : Promise.resolve(null),
      loadOwnerNewsCatalog(),
    ]);

    let universityUnreadCount = 0;

    let courseUnreadCount = 0;



    universitySnapshot?.forEach((newsDoc) => {
      if (!readNewsIds.has(`university_${newsDoc.id}`)) {
        universityUnreadCount++;
      }
    });

    for (const id of courseCatalog.ids) {
      if (!readNewsIds.has(`course_${id}`)) courseUnreadCount++;
    }

    const totalCount =
      universityUnreadCount + courseUnreadCount;

    if (totalCount <= 0) {
      badge.hidden = true;

      badge.textContent = "0";

      return;
    }

    badge.hidden = false;

    badge.textContent = totalCount > 99 ? "99+" : String(totalCount);
  } catch (error) {
    console.error("お知らせバッジ取得エラー:", error);

    badge.hidden = true;
  }
}

let presenceInitialized = false;
let presenceStarting = null;

const presencePageNames = {
  "index.html": "ホーム画面",
  "calendar.html": "カレンダー",
  "news.html": "お知らせ",
  "profile.html": "プロフィール",
  "settings.html": "設定画面",
  "assignment.html": "課題画面",
  "exam.html": "テスト対策",
  "quiz.html": "四択問題",
  "fill_blank.html": "穴埋め問題",
  "daily_question.html": "今日の1問",
  "must_remember.html": "重要ポイント",
  "weather-settings.html": "天気設定",
  "admin.html": "管理画面",
  "exam_admin.html": "テスト管理",
  "exam_materials_admin.html": "資料管理",
  "exam_questions_admin.html": "問題管理",
};

function getCurrentPageFileName() {
  const pathname = location.pathname || "";

  const fileName = pathname.split("/").pop();

  return fileName || "index.html";
}

function getCurrentPageName() {
  const fileName = getCurrentPageFileName();

  return (
    presencePageNames[fileName] || document.title || fileName || "ページ不明"
  );
}

async function getPresenceDeviceLabel() {
  let clientHintModel = "";
  try {
    if (typeof navigator.userAgentData?.getHighEntropyValues === "function") {
      const hints = await navigator.userAgentData.getHighEntropyValues(["model"]);
      clientHintModel = String(hints?.model || "");
    }
  } catch {
    // 取得できないブラウザでは通常のUser-Agent表示へフォールバックする。
  }
  return describePresenceDevice({
    userAgent: navigator.userAgent || "",
    maxTouchPoints: navigator.maxTouchPoints || 0,
    clientHintModel,
  });
}

export async function setupPresence() {
  if (presenceInitialized) {
    return true;
  }

  if (presenceStarting) return presenceStarting;

  const startTask = (async () => {
    if (!/^\d{7}$/.test(String(studentNumber || ""))) return false;
    if (localStorage.getItem("loggedIn") !== "true") return false;

    // Firebase Authはページ読み込み後に前回の認証を復元する。
    // 復元前にRealtime Databaseへ書くと端末によってpermission-deniedとなり、
    // 管理画面が「接続履歴なし」のままになるため、本人認証を待ってから開始する。
    await auth.authStateReady();
    const currentUser = auth.currentUser;
    if (!currentUser || currentUser.uid !== `caremate-${studentNumber}`) {
      return false;
    }

    const token = await getIdTokenResult(currentUser);
    if (String(token.claims?.studentNumber || "") !== studentNumber) {
      return false;
    }

    presenceInitialized = true;

    const deviceId = getOrCreateCareMateDeviceId();

    const deviceLabel = await getPresenceDeviceLabel();

    // 旧版が学生直下へ保存していた1台分の値だけを消し、端末ID配下の
    // 新しい記録は残す。これにより同じ端末が「旧端末」と重複しない。
    try {
      await update(ref(realtimeDb, `status/${studentNumber}`), {
        studentNumber: null,
        deviceId: null,
        deviceLabel: null,
        state: null,
        page: null,
        pageName: null,
        lastChanged: null,
      });
    } catch (error) {
      console.warn("旧形式の接続表示を整理できませんでした:", error);
    }

    const statusRef = ref(realtimeDb, `status/${studentNumber}/${deviceId}`);

    const connectedRef = ref(realtimeDb, ".info/connected");

    const page = getCurrentPageFileName();

    const pageName = getCurrentPageName();

    onValue(connectedRef, async (snapshot) => {
      if (snapshot.val() !== true) {
        return;
      }

      try {
        await onDisconnect(statusRef).set({
          studentNumber,
          deviceId,
          deviceLabel,
          state: "offline",
          page,
          pageName,
          lastChanged: databaseServerTimestamp(),
        });

        await set(statusRef, {
          studentNumber,
          deviceId,
          deviceLabel,
          state: "online",
          page,
          pageName,
          lastChanged: databaseServerTimestamp(),
        });
      } catch (error) {
        // 一時的な通信断なら.info/connectedの次回trueで再試行される。
        console.error("オンライン状態設定エラー:", error);
      }
    });

    document.addEventListener("visibilitychange", async () => {
      try {
        if (document.hidden) {
          await update(statusRef, {
            state: "away",
            page: getCurrentPageFileName(),
            pageName: getCurrentPageName(),
            lastChanged: databaseServerTimestamp(),
          });
        } else {
          await update(statusRef, {
            state: "online",
            page: getCurrentPageFileName(),
            pageName: getCurrentPageName(),
            lastChanged: databaseServerTimestamp(),
          });
        }
      } catch (error) {
        console.error("画面状態更新エラー:", error);
      }
    });

    return true;
  })();

  presenceStarting = startTask;
  try {
    return await startTask;
  } finally {
    if (presenceStarting === startTask) presenceStarting = null;
  }
}

if (studentNumber && localStorage.getItem("loggedIn") === "true") {
  // 認証復元完了の通知を起点にすることで、端末性能や回線速度に左右されない。
  onAuthStateChanged(auth, (currentUser) => {
    if (currentUser?.uid !== `caremate-${studentNumber}`) return;
    setupPresence().catch((error) => {
      console.error("Presence開始エラー:", error);
    });
  });

  // オフライン起動後に通信が戻った場合も、未開始なら再試行する。
  window.addEventListener("online", () => {
    setupPresence().catch((error) => {
      console.error("Presence再開エラー:", error);
    });
  });

  initializeCareMateDeviceTouch();
}

// ======================
// 出席通知・標準Web Push
// ======================

export async function setupAttendanceWebPush() {
  try {
    if (!studentNumber) {
      return;
    }

    if (localStorage.getItem("loggedIn") !== "true") {
      return;
    }

    await registerDevicePushSubscription(db, studentNumber, "attendance");

    console.log("出席Web Push購読情報保存完了");
  } catch (error) {
    console.error("出席Web Push設定エラー:", error);
  }
}
