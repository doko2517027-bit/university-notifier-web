const { legacyNumber, withLegacyScope, accounts: legacyAccounts } = require('./legacy_scope.cjs');
/**
 * CareMate - Firebase Cloud Functions
 *
 * 新CareMate用の最小構成
 *
 * 残す機能：
 * ・学籍番号とアプリ用パスワードによるログイン
 * ・Firebase Authentication
 * ・管理者が許可したユーザーのみログイン可能
 * ・アプリ用パスワード変更
 * ・ワンタイム認証文言の発行・照合
 *
 * テスト対策の問題データ・公開設定はFirestoreに保存。
 *
 * manaba課題取得・期限通知はRender側で処理。
 *
 * 注意：
 * フロントエンドとFirestoreルールの修正が完了するまで
 * デプロイしないこと。
 */

"use strict";

const crypto = require("node:crypto");

const {
  onCall,
  HttpsError,
} = require("firebase-functions/v2/https");

const {
  initializeApp,
  getApps,
} = require("firebase-admin/app");

const {
  getAuth,
} = require("firebase-admin/auth");

const {
  getFirestore,
  FieldValue,
} = require("firebase-admin/firestore");

const {
  hashPassword,
  matchesPasswordHash,
  needsPasswordUpgrade,
  isValidNewPassword,
} = require("./password_change_policy.js");
const { PRIMARY_ADMIN_NUMBER, isPrimaryAdmin, canManageAccount } = require("./admin_policy.js");


// ========================================
// Firebase初期化
// ========================================

if (!getApps().length) {
  initializeApp();
}

const db = getFirestore();

const adminAuth = getAuth();


// ========================================
// 基本設定
// ========================================

const REGION = "asia-northeast1";

const SITE_ORIGIN =
  "https://doko2517027-bit.github.io";

const CALL_OPTIONS = {
  region: REGION,
  cors: [SITE_ORIGIN],
  serviceAccount: "caremate-functions@universitynotifier-67517.iam.gserviceaccount.com",
  maxInstances: 3,
  concurrency: 20,
  timeoutSeconds: 30,
};

const STUDENT_NUMBER_PATTERN = /^\d{7}$/;
// Firebase Web API keys identify a project; they are not privileged secrets.
// Password verification is performed only from this rate-limited backend.
const STUDY_APP_WEB_API_KEY = "AIzaSyAEtS2NGZKqHFh29kmR9OjEpshbC1yvjFY";
const LOGIN_ATTEMPT_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_ATTEMPTS = 8;
const credentialRef = (studentNumber) => db.collection("systemPrivate").doc("careMateCredentials")
  .collection("accounts").doc(studentNumber);
const manabaRef = (studentNumber) => db.collection("systemPrivate").doc("manabaCredentials")
  .collection("accounts").doc(studentNumber);
async function reserveLoginAttempt(request, studentNumber, { maxAttempts = MAX_LOGIN_ATTEMPTS, windowMs = LOGIN_ATTEMPT_WINDOW_MS } = {}) {
  const source = String(
    request.rawRequest?.ip ||
    request.rawRequest?.socket?.remoteAddress ||
    "unknown"
  ).slice(0, 128);
  const key = crypto.createHash("sha256")
    .update(`${studentNumber}|${source}`)
    .digest("hex");
  const ref = db.collection("systemPrivate").doc("loginThrottle")
    .collection("clients").doc(key);
  const now = Date.now();
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const existing = snapshot.data() || {};
    const activeWindow = Number(existing.windowEndMs || 0) > now;
    const count = activeWindow ? Number(existing.count || 0) : 0;
    if (count >= maxAttempts) {
      throw new HttpsError(
        "resource-exhausted",
        "試行回数が多すぎます。15分後にお試しください。"
      );
    }
    transaction.set(ref, {
      count: count + 1,
      windowEndMs: activeWindow ? existing.windowEndMs : now + windowMs,
    });
  });
  return ref;
}


// ========================================
// 認証エラー
// ========================================

function unauthorized() {
  return new HttpsError(
    "unauthenticated",
    "学籍番号またはパスワードが違います。"
  );
}


// ========================================
// 学籍番号からFirebase UIDを取得
// ========================================

function authUidForStudent(studentNumber) {
  return `caremate-${studentNumber}`;
}


// ========================================
// 利用許可の確認
// ========================================

function approvedStudentFromSnapshot(studentNumber, snapshot) {

  const uid = authUidForStudent(studentNumber);
  const access = snapshot.data();

  if (
    !snapshot.exists ||
    access?.active !== true
  ) {
    throw new HttpsError(
      "permission-denied",
      "このアカウントには利用許可がありません。"
    );
  }

  return {
    uid,
    role:
      access?.role === "admin"
        ? "admin"
        : "member",
    access,
  };
}

async function requireApprovedStudent(studentNumber) {
  const snapshot = await db.collection("access").doc(authUidForStudent(studentNumber)).get();
  return approvedStudentFromSnapshot(studentNumber, snapshot);
}

async function resolveExperienceMode(studentNumber, grant, knownAccess) {
  const accessRef = db.collection("access").doc(authUidForStudent(studentNumber));
  const current = knownAccess?.experienceMode;
  if (["assignments", "study-only"].includes(current)) return current;
  // Existing users predate the two-route entry and retain their assignment access.
  if (current !== "pending") return "assignments";
  if (typeof grant !== "string" || grant.length < 32 || grant.length > 128) {
    throw new HttpsError("failed-precondition", "管理者が発行した入口文言から、もう一度ログイン画面を開いてください。");
  }
  const grantHash = crypto.createHash("sha256").update(grant).digest("hex");
  const grantRef = db.collection("systemPrivate").doc("entranceGrants").collection("tokens").doc(grantHash);
  return db.runTransaction(async (transaction) => {
    const [currentAccess, token] = await Promise.all([transaction.get(accessRef), transaction.get(grantRef)]);
    const mode = token.data()?.experienceMode;
    const expiresAt = token.data()?.expiresAt?.toMillis?.() || 0;
    if (currentAccess.data()?.experienceMode !== "pending" || token.data()?.usedAt || expiresAt <= Date.now()
      || !["assignments", "study-only"].includes(mode)) {
      throw new HttpsError("permission-denied", "入口の認証情報が無効です。新しい文言を発行してください。");
    }
    transaction.update(accessRef, { experienceMode: mode, experienceModeSetAt: FieldValue.serverTimestamp() });
    transaction.update(grantRef, { usedAt: FieldValue.serverTimestamp(), usedBy: studentNumber });
    return mode;
  });
}

async function requireAdmin(request) {
  const studentNumber = authenticatedStudentNumber(request);
  const { uid, role } = await requireApprovedStudent(studentNumber);
  if (role !== "admin") {
    throw new HttpsError("permission-denied", "管理者権限がありません。");
  }
  return { studentNumber, uid };
}

function requireManageableAccount(actorNumber, targetNumber, access) {
  if (!canManageAccount(actorNumber, targetNumber, access?.role)) {
    throw new HttpsError("permission-denied", "この管理者アカウントは変更できません。");
  }
}

// A claim in an old token is not sufficient: check the current allow-list.
async function requireLegacyOwner(request) {
  const number = authenticatedStudentNumber(request);
  if (!legacyAccounts.has(number)) throw new HttpsError("permission-denied", "この画面は利用できません。");
  await requireApprovedStudent(number);
  return number;
}
exports.getLegacyCareMate = onCall(CALL_OPTIONS, async request => {
  const number = await requireLegacyOwner(request);
  if (request.data?.view === "attendance") {
    const rows = await db.collection("users").doc(number).collection("attendanceRecords").get();
    return { records: rows.docs.map(row => {
      const value = row.data();
      return { ...value, id: row.id, editedAt: value.editedAt?.toDate?.().toISOString() || null,
        updatedAt: value.updatedAt?.toDate?.().toISOString() || null };
    }) };
  }
  const schedule = await db.doc("schedule/ns_yamate").get();
  return { schedule: schedule.data() || {} };
});
exports.saveLegacyAttendance = onCall(CALL_OPTIONS, async request => {
  const number = await requireLegacyOwner(request);
  const { date, subject, period, status } = request.data || {};
  const labels = { present: "出席", late: "遅刻", early_leave: "早退", absent: "欠席" };
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)
    || typeof subject !== "string" || !subject.trim() || subject.length > 120
    || !Number.isInteger(period) || period < 0 || period > 9 || !Object.hasOwn(labels, status)) {
    throw new HttpsError("invalid-argument", "入力内容を確認してください。");
  }
  const entries = db.collection("users").doc(number).collection("attendanceRecords");
  const existing = await entries.where("date", "==", date).get();
  const match = existing.docs.find(row => row.data().subject === subject && Number(row.data().period || 0) === period);
  const id = match?.id || crypto.createHash("sha256").update(date + "|" + period + "|" + subject).digest("hex");
  await entries.doc(id).set({
    date, subject: subject.trim(), period, status, editedStatus: status, manualEdited: true,
    statusLabel: labels[status], statusFinalized: true, editedBy: number,
    editedAt: FieldValue.serverTimestamp(), editReason: "本人入力",
  }, { merge: true });
  return { saved: true };
});

exports.checkCareMateAccess = onCall(CALL_OPTIONS, async (request) => {
  const studentNumber = authenticatedStudentNumber(request);
  const { role } = await requireApprovedStudent(studentNumber);
  const access = await db.collection("access").doc(authUidForStudent(studentNumber)).get();
  const experienceMode = access.data()?.experienceMode === "study-only" ? "study-only" : "assignments";
  return { active: true, role, experienceMode, assignmentAccess: experienceMode === "assignments" };
});

// 管理者が新しい学生アカウントを登録する。管理者権限は画面ではなく
// サーバーで照合し、同一学籍番号の二重登録をトランザクションで防ぐ。
exports.createCareMateAccount = onCall(CALL_OPTIONS, async (request) => {
  const { studentNumber: createdBy } = await requireAdmin(request);
  const studentNumber = String(request.data?.studentNumber || "").trim();
  const name = String(request.data?.name || "").trim();
  const password = request.data?.password;
  if (!STUDENT_NUMBER_PATTERN.test(studentNumber)) {
    throw new HttpsError("invalid-argument", "学籍番号は7桁で入力してください。");
  }
  if (!name || name.length > 80) {
    throw new HttpsError("invalid-argument", "氏名を入力してください（80文字以内）。");
  }
  if (!isValidNewPassword(password)) {
    throw new HttpsError("invalid-argument", "初期パスワードは6〜128文字で設定してください。");
  }

  const uid = authUidForStudent(studentNumber);
  const accessRef = db.collection("access").doc(uid);
  const userRef = db.collection("users").doc(studentNumber);
  const secretRef = credentialRef(studentNumber);
  await db.runTransaction(async (transaction) => {
    const [accessSnapshot, userSnapshot, secretSnapshot] = await Promise.all([
      transaction.get(accessRef), transaction.get(userRef), transaction.get(secretRef),
    ]);
    if (accessSnapshot.exists || userSnapshot.exists || secretSnapshot.exists) {
      throw new HttpsError("already-exists", "この学籍番号はすでに登録されています。");
    }
    const now = FieldValue.serverTimestamp();
    transaction.create(userRef, {
      name,
      createdAt: now,
      createdBy,
    });
    transaction.create(secretRef, { hash: hashPassword(password), createdAt: now });
    transaction.create(accessRef, {
      active: true,
      role: "member",
      experienceMode: "pending",
      createdAt: now,
      createdBy,
    });
  });
  return { created: true, studentNumber, role: "member" };
});

// 管理者によるパスワード再設定。初期・再設定パスワードはFirestoreへ
// ハッシュでのみ保存し、学生には現在のパスワードを求めない。
exports.adminSetStudentAppPassword = onCall(CALL_OPTIONS, async (request) => {
  const { studentNumber: actorNumber } = await requireAdmin(request);
  const studentNumber = String(request.data?.studentNumber || "").trim();
  const password = request.data?.password;
  if (!STUDENT_NUMBER_PATTERN.test(studentNumber) || !isValidNewPassword(password)) {
    throw new HttpsError("invalid-argument", "学籍番号または新しいパスワードを確認してください。");
  }
  const accessRef = db.collection("access").doc(authUidForStudent(studentNumber));
  const userRef = db.collection("users").doc(studentNumber);
  const secretRef = credentialRef(studentNumber);
  await db.runTransaction(async (transaction) => {
    const [access, user] = await Promise.all([transaction.get(accessRef), transaction.get(userRef)]);
    if (!access.exists || access.data()?.active !== true || !user.exists) {
      throw new HttpsError("not-found", "利用中の学生が見つかりません。");
    }
    requireManageableAccount(actorNumber, studentNumber, access.data());
    transaction.set(secretRef, { hash: hashPassword(password), passwordChangedAt: FieldValue.serverTimestamp() }, { merge: true });
    transaction.update(userRef, { passwordChangedAt: FieldValue.serverTimestamp() });
  });
  return { changed: true };
});

exports.adminListCareMateAccounts = onCall(CALL_OPTIONS, async (request) => {
  const { studentNumber: actorNumber } = await requireAdmin(request);
  const snapshot = await db.collection("access").get();
  const accounts = await Promise.all(snapshot.docs.map(async (accessDoc) => {
    const number = accessDoc.id.replace(/^caremate-/, "");
    if (!STUDENT_NUMBER_PATTERN.test(number)) return null;
    const user = await db.collection("users").doc(number).get();
    const access = accessDoc.data() || {};
    return {
      studentNumber: number,
      name: String(user.data()?.name || "（氏名未登録）"),
      role: access.role === "admin" ? "admin" : "member",
      active: access.active === true,
      hasManabaPassword: user.data()?.manabaCredentialConfigured === true,
      department: String(user.data()?.department || ''), major: String(user.data()?.major || ''), grade: String(user.data()?.grade || ''),
      manabaVerified: user.data()?.manabaVerified === true,
      assignmentNotifications: access.experienceMode !== 'study-only' && user.data()?.notificationSettings?.assignment !== false,
      lastLoginAt: user.data()?.lastLoginAt?.toDate?.()?.toISOString?.() || null,
      experienceMode: access.experienceMode === "study-only" ? "study-only" : access.experienceMode === "pending" ? "pending" : "assignments",
    };
  }));
  return {
    canManageRoles: actorNumber === PRIMARY_ADMIN_NUMBER,
    currentStudentNumber: actorNumber,
    accounts: accounts.filter(Boolean).sort((a, b) => a.studentNumber.localeCompare(b.studentNumber)),
  };
});

// Read-only, point-in-time audit. This is not a penetration test or a proof
// that deployed rules, IAM and the Render integration are safe.
exports.adminRunSecurityCheck = onCall(CALL_OPTIONS, async (request) => {
  await requireAdmin(request);
  const snapshot = await db.collection("access").get();
  const primary = snapshot.docs.find((doc) => doc.id === authUidForStudent(PRIMARY_ADMIN_NUMBER));
  const invalidAccess = snapshot.docs.filter((doc) =>
    !/^caremate-\d{7}$/.test(doc.id) || !["admin", "member"].includes(doc.data()?.role)
  );
  const active = snapshot.docs.filter((doc) =>
    /^caremate-\d{7}$/.test(doc.id) && doc.data()?.active === true
  );
  const allAccounts = snapshot.docs.filter((accessDoc) => /^caremate-\d{7}$/.test(accessDoc.id));
  const users = await Promise.all(allAccounts.map((accessDoc) =>
    db.collection("users").doc(accessDoc.id.slice("caremate-".length)).get()
  ));
  const missingUsers = users.filter((doc, index) => active.includes(allAccounts[index]) && !doc.exists).length;
  const readableHashes = users.filter((doc) => doc.exists && typeof doc.data()?.appPasswordHash === "string").length;
  const legacyManaba = users.filter((doc) => doc.exists && typeof doc.data()?.manabaPasswordEncrypted === "string").length;
  const privateHashes = await Promise.all(active.map((doc) => credentialRef(doc.id.slice("caremate-".length)).get()));
  const missingOrWeakHashes = privateHashes.filter((doc) => !/^pbkdf2-v1\$(direct|layered)\$600000\$/.test(String(doc.data()?.hash || ""))).length;
  const privateManaba = await Promise.all(active.map((doc) => manabaRef(doc.id.slice("caremate-".length)).get()));
  const missingManaba = active.filter((doc, index) => {
    const user = users[allAccounts.indexOf(doc)]?.data() || {};
    return user.manabaCredentialConfigured === true && typeof privateManaba[index].data()?.password !== "string";
  }).length;
  const cronHealth = (await db.collection("system").doc("assignmentCronHealth").get()).data() || {};
  const cronAgeMs = Date.now() - Number(cronHealth.updatedAtMs || 0);
  const cronHealthy = cronHealth.status === "success" && cronAgeMs >= 0 && cronAgeMs <= 10 * 60 * 60 * 1000;
  let runtimeServiceAccount = process.env.CAREMATE_RUNTIME_SERVICE_ACCOUNT || "";
  try {
    if (!runtimeServiceAccount) {
    const metadata = await fetch(
      "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/email",
      { headers: { "Metadata-Flavor": "Google" }, signal: AbortSignal.timeout(2000) }
    );
    if (metadata.ok) runtimeServiceAccount = (await metadata.text()).trim();
    }
  } catch {
    runtimeServiceAccount = "";
  }
  const isolatedRuntime = runtimeServiceAccount === "caremate-functions@universitynotifier-67517.iam.gserviceaccount.com";
  return {
    checkedAt: new Date().toISOString(),
    checks: [
      { id: "primary", level: primary?.data()?.active === true && primary?.data()?.role === "admin" ? "pass" : "fail", text: "主管理者2510044の利用権限" },
      { id: "roles", level: invalidAccess.length ? "fail" : "pass", text: `権限データの形式（異常 ${invalidAccess.length} 件）` },
      { id: "users", level: missingUsers ? "fail" : "pass", text: `有効な利用者の登録整合性（不一致 ${missingUsers} 件）` },
      { id: "hashes", level: readableHashes || missingOrWeakHashes ? "fail" : "pass", text: `ログイン認証情報の分離・強度（公開側 ${readableHashes} 件、未移行・不整合 ${missingOrWeakHashes} 件）` },
      { id: "manaba", level: legacyManaba || missingManaba ? "warn" : "pass", text: `manaba認証情報の分離（公開側 ${legacyManaba} 件、保存不整合 ${missingManaba} 件）` },
      { id: "runtime", level: isolatedRuntime ? "pass" : "fail", text: `Firebase関数の専用実行権限（${isolatedRuntime ? "分離済み" : "要確認"}）` },
      { id: "render", level: cronHealthy ? "pass" : "warn", text: `Render課題取得の最終実行（${cronHealth.status === "success" ? "成功" : "未確認または失敗"}）` },
    ],
  };
});

// Only the designated primary administrator may grant or revoke admin access.
// Firestore client rules deny access writes, so this is the sole role editor.
exports.adminSetCareMateRole = onCall(CALL_OPTIONS, async (request) => {
  const { studentNumber: actorNumber } = await requireAdmin(request);
  if (!isPrimaryAdmin(actorNumber, "admin")) {
    throw new HttpsError("permission-denied", "管理者権限の設定は主管理者のみ可能です。");
  }
  const studentNumber = String(request.data?.studentNumber || "").trim();
  const role = request.data?.role;
  if (!STUDENT_NUMBER_PATTERN.test(studentNumber) || !["admin", "member"].includes(role)) {
    throw new HttpsError("invalid-argument", "学籍番号または権限を確認してください。");
  }
  if (studentNumber === PRIMARY_ADMIN_NUMBER) {
    throw new HttpsError("failed-precondition", "主管理者の権限は変更できません。");
  }
  const accessRef = db.collection("access").doc(authUidForStudent(studentNumber));
  const userRef = db.collection("users").doc(studentNumber);
  await db.runTransaction(async (transaction) => {
    const [access, user] = await Promise.all([transaction.get(accessRef), transaction.get(userRef)]);
    if (!access.exists || access.data()?.active !== true || !user.exists) {
      throw new HttpsError("not-found", "利用中の学生が見つかりません。");
    }
    transaction.update(accessRef, {
      role,
      roleChangedAt: FieldValue.serverTimestamp(),
      roleChangedBy: actorNumber,
    });
  });
  return { changed: true, role };
});

async function saveManabaCredential(studentNumber, password) {
  if (typeof password !== "string" || !password || password.length > 256) {
    throw new HttpsError("invalid-argument", "manabaパスワードを確認してください。");
  }
  const userRef = db.collection("users").doc(studentNumber);
  await db.runTransaction(async (transaction) => {
    const user = await transaction.get(userRef);
    if (!user.exists) throw new HttpsError("not-found", "登録情報が見つかりません。");
    transaction.set(manabaRef(studentNumber), { password, updatedAt: FieldValue.serverTimestamp() }, { merge: true });
    transaction.update(userRef, {
      manabaPasswordEncrypted: FieldValue.delete(), manabaCredentialConfigured: true,
      manabaSetupSkipped: false, manabaResetRequired: false, manabaVerified: null,
      manabaVerifiedAt: null, manabaVerificationError: null,
    });
  });
}

async function removeManabaCredential(studentNumber) {
  const userRef = db.collection("users").doc(studentNumber);
  await db.runTransaction(async (transaction) => {
    const user = await transaction.get(userRef);
    if (!user.exists) throw new HttpsError("not-found", "登録情報が見つかりません。");
    transaction.delete(manabaRef(studentNumber));
    transaction.update(userRef, {
      manabaPasswordEncrypted: FieldValue.delete(), manabaCredentialConfigured: false,
      manabaSetupSkipped: true, manabaResetRequired: false, manabaVerified: null,
      manabaVerifiedAt: null, manabaVerificationError: null,
    });
  });
}

exports.setMyManabaPassword = onCall(CALL_OPTIONS, async (request) => {
  const studentNumber = authenticatedStudentNumber(request);
  await requireApprovedStudent(studentNumber);
  const access = await db.collection("access").doc(authUidForStudent(studentNumber)).get();
  if (access.data()?.experienceMode === "study-only") throw new HttpsError("permission-denied", "この画面ではmanaba連携を利用しません。");
  await saveManabaCredential(studentNumber, request.data?.password);
  return { changed: true };
});

exports.removeMyManabaPassword = onCall(CALL_OPTIONS, async (request) => {
  const studentNumber = authenticatedStudentNumber(request);
  await requireApprovedStudent(studentNumber);
  await removeManabaCredential(studentNumber);
  return { removed: true };
});

exports.adminSetStudentManabaPassword = onCall(CALL_OPTIONS, async (request) => {
  const { studentNumber: actorNumber } = await requireAdmin(request);
  const studentNumber = String(request.data?.studentNumber || "").trim();
  if (!STUDENT_NUMBER_PATTERN.test(studentNumber)) {
    throw new HttpsError("invalid-argument", "学籍番号またはmanabaパスワードを確認してください。");
  }
  const accessRef = db.collection("access").doc(authUidForStudent(studentNumber));
  const access = await accessRef.get();
  if (!access.exists || access.data()?.active !== true) throw new HttpsError("not-found", "利用中の学生が見つかりません。");
  requireManageableAccount(actorNumber, studentNumber, access.data());
  await saveManabaCredential(studentNumber, request.data?.password);
  return { changed: true };
});

exports.adminRemoveStudentManabaPassword = onCall(CALL_OPTIONS, async (request) => {
  const { studentNumber: actorNumber } = await requireAdmin(request);
  const studentNumber = String(request.data?.studentNumber || "").trim();
  if (!STUDENT_NUMBER_PATTERN.test(studentNumber)) throw new HttpsError("invalid-argument", "学籍番号を確認してください。");
  const accessRef = db.collection("access").doc(authUidForStudent(studentNumber));
  const access = await accessRef.get();
  if (!access.exists || access.data()?.active !== true) throw new HttpsError("not-found", "利用中の学生が見つかりません。");
  requireManageableAccount(actorNumber, studentNumber, access.data());
  await removeManabaCredential(studentNumber);
  return { removed: true };
});

// 登録解除は復元可能なアクセス停止として扱い、履修・課題・学習履歴を
// 即時消去しない。既存番号の再登録も重複チェックにより防止する。
exports.adminDeactivateStudent = onCall(CALL_OPTIONS, async (request) => {
  const { studentNumber: adminNumber } = await requireAdmin(request);
  const studentNumber = String(request.data?.studentNumber || "").trim();
  if (!STUDENT_NUMBER_PATTERN.test(studentNumber)) throw new HttpsError("invalid-argument", "学籍番号を確認してください。");
  if (studentNumber === adminNumber) throw new HttpsError("failed-precondition", "管理者本人はこの操作で解除できません。");
  const accessRef = db.collection("access").doc(authUidForStudent(studentNumber));
  await db.runTransaction(async (transaction) => {
    const access = await transaction.get(accessRef);
    if (!access.exists || access.data()?.active !== true) throw new HttpsError("not-found", "利用中の学生が見つかりません。");
    requireManageableAccount(adminNumber, studentNumber, access.data());
    transaction.update(accessRef, { active: false, revokedAt: FieldValue.serverTimestamp(), revokedBy: adminNumber });
  });
  return { deactivated: true };
});

exports.deactivateMyCareMateAccount = onCall(CALL_OPTIONS, async (request) => {
  const studentNumber = authenticatedStudentNumber(request);
  await requireApprovedStudent(studentNumber);
  if (studentNumber === PRIMARY_ADMIN_NUMBER) {
    throw new HttpsError("failed-precondition", "主管理者は自分の登録を解除できません。");
  }
  const accessRef = db.collection("access").doc(authUidForStudent(studentNumber));
  await db.runTransaction(async (transaction) => {
    const access = await transaction.get(accessRef);
    if (!access.exists || access.data()?.active !== true) throw new HttpsError("failed-precondition", "登録解除済みです。");
    transaction.update(accessRef, { active: false, revokedAt: FieldValue.serverTimestamp(), selfRevoked: true });
  });
  return { deactivated: true };
});

// CareMateUniv: only the fixed primary administrator may permanently remove
// another study-app account. The browser never receives Admin SDK privileges.
exports.deleteStudyAppUser = onCall(CALL_OPTIONS, async (request) => {
  const actorUid = request.auth?.uid;
  const targetUid = String(request.data?.targetUid || "").trim();
  if (!actorUid) throw new HttpsError("unauthenticated", "ログインが必要です。");
  if (!/^[A-Za-z0-9_-]{6,128}$/.test(targetUid)) {
    throw new HttpsError("invalid-argument", "削除対象を確認してください。");
  }

  const actorSnapshot = await db.collection("studyAppUsers").doc(actorUid).get();
  const actor = actorSnapshot.data() || {};
  if (actor.active !== true || actor.role !== "admin" || actor.studentNumber !== "2510044") {
    throw new HttpsError("permission-denied", "主管理者だけが登録を削除できます。");
  }
  if (targetUid === actorUid) {
    throw new HttpsError("permission-denied", "主管理者は削除できません。");
  }

  const targetRef = db.collection("studyAppUsers").doc(targetUid);
  const targetSnapshot = await targetRef.get();
  if (!targetSnapshot.exists) throw new HttpsError("not-found", "対象ユーザーが見つかりません。");
  const target = targetSnapshot.data() || {};
  if (target.studentNumber === "2510044") {
    throw new HttpsError("permission-denied", "主管理者は削除できません。");
  }

  const [progressSnapshot, reportsSnapshot] = await Promise.all([
    targetRef.collection("progress").get(),
    db.collection("studyAppReports").where("reporterUid", "==", targetUid).get(),
  ]);
  // Remove the login first. A missing Auth permission must never erase the
  // profile and learning records while leaving a usable login behind.
  try {
    await adminAuth.deleteUser(targetUid);
  } catch (error) {
    if (error?.code !== "auth/user-not-found") {
      throw new HttpsError("failed-precondition", "認証アカウントを削除できませんでした。登録情報は保持されています。管理設定を確認してください。");
    }
  }
  const writer = db.bulkWriter();
  progressSnapshot.docs.forEach((item) => writer.delete(item.ref));
  reportsSnapshot.docs.forEach((item) => writer.delete(item.ref));
  if (typeof target.studentNumber === "string") {
    writer.delete(db.collection("studyAppStudentNumbers").doc(target.studentNumber));
  }
  writer.delete(targetRef);
  await writer.close();

  return { deleted: true };
});

async function requireStudyAppAdministrator(request) {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "ログインが必要です。");
  const snapshot = await db.collection("studyAppUsers").doc(uid).get();
  const profile = snapshot.data() || {};
  if (!snapshot.exists || profile.active !== true || !["admin", "staff"].includes(profile.role)) {
    throw new HttpsError("permission-denied", "管理者権限がありません。");
  }
  return { uid, profile };
}

// Read-only diagnostic. Never returns credentials or account data.
exports.checkStudyUserManagementPermissions = onCall(CALL_OPTIONS, async (request) => {
  await requireStudyAppAdministrator(request);
  const requested = ["firebaseauth.users.create", "firebaseauth.users.update", "firebaseauth.users.delete"];
  try {
    const token = await getApps()[0].options.credential.getAccessToken();
    const response = await fetch(
      "https://cloudresourcemanager.googleapis.com/v1/projects/universitynotifier-67517:testIamPermissions",
      {
        method: "POST",
        headers: { authorization: `Bearer ${token.access_token}`, "content-type": "application/json" },
        body: JSON.stringify({ permissions: requested }),
        signal: AbortSignal.timeout(10000),
      },
    );
    if (!response.ok) throw new Error("permission check unavailable");
    const granted = new Set((await response.json()).permissions || []);
    return { create: granted.has(requested[0]), update: granted.has(requested[1]), delete: granted.has(requested[2]) };
  } catch {
    throw new HttpsError("unavailable", "認証サーバーの権限を確認できませんでした。");
  }
});

exports.listStudyAuthorSubjects = onCall(CALL_OPTIONS, async request => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "ログインが必要です。");
  const profile = (await db.collection("studyAppUsers").doc(uid).get()).data();
  if (profile?.active !== true || profile.role !== "author") {
    throw new HttpsError("permission-denied", "問題作成者の権限が必要です。");
  }
  const subjects = await db.collection("studyAppSubjects").get();
  return { subjects: subjects.docs.map(row => {
    const item = row.data();
    return { id: row.id, name: String(item.name || ""), categoryId: String(item.categoryId || ""),
      order: Number(item.order) || 0, catalogOrder: Number.isFinite(item.catalogOrder) ? item.catalogOrder : null };
  }).sort((a, b) => (a.catalogOrder ?? Infinity) - (b.catalogOrder ?? Infinity)
    || a.order - b.order || a.name.localeCompare(b.name, "ja")) };
});

exports.listStudyAuthorReports = onCall(CALL_OPTIONS, async request => {
  const uid = request.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "ログインが必要です。");
  const profile = (await db.collection("studyAppUsers").doc(uid).get()).data();
  if (profile?.active !== true || profile.role !== "author") {
    throw new HttpsError("permission-denied", "問題作成者の権限が必要です。");
  }
  const reports = await db.collection("studyAppReports").orderBy("createdAt", "desc").limit(100).get();
  const lookups = new Map();
  const results = await Promise.all(reports.docs.map(async row => {
    const report = row.data();
    const { subjectId, unitId } = report;
    if (!subjectId || !unitId || subjectId.includes("/") || unitId.includes("/")) return null;
    const key = `${subjectId}/${unitId}`;
    if (!lookups.has(key)) {
      const subject = db.collection("studyAppSubjects").doc(subjectId);
      lookups.set(key, Promise.all([subject.get(), subject.collection("units").doc(unitId).get()]));
    }
    const [subject, unit] = (await lookups.get(key)).map(snapshot => snapshot.data());
    if (!subject?.published || !unit?.published) return null;
    const items = ["quiz", "fill_blank"].includes(report.type) ? unit[report.type] : null;
    if (!Array.isArray(items)) return null;
    const question = report.questionId ? items.find(item => item.id === report.questionId) : items[report.index];
    if (!question) return null;
    return {
      subject: subject.name, unit: unit.name, question: question.question,
      reason: report.reason, status: report.status,
      createdAt: report.createdAt?.toMillis?.() || 0,
    };
  }));
  return { reports: results.filter(Boolean) };
});

// Cloudinary upload signatures are short-lived and only issued to active
// CareMateUniv administrators. The API secret stays in Render and is never
// returned to the browser or committed to Git.
exports.createStudyAppUploadSignature = onCall(CALL_OPTIONS, async (request) => {
  const actor = await requireStudyAppAdministrator(request);
  const cloudName = String(process.env.CLOUDINARY_CLOUD_NAME || "").trim();
  const apiKey = String(process.env.CLOUDINARY_API_KEY || "").trim();
  const apiSecret = String(process.env.CLOUDINARY_API_SECRET || "").trim();
  if (!cloudName || !apiKey || !apiSecret) {
    throw new HttpsError("failed-precondition", "安全なファイルアップロードの設定が完了していません。");
  }
  const purpose = request.data?.purpose === "notice" ? "notice" : "question";
  const contentType = String(request.data?.contentType || "").toLowerCase();
  const size = Number(request.data?.size);
  const isPdf = purpose === "notice" && contentType === "application/pdf";
  const allowedImageTypes = new Set(["image/jpeg", "image/png", "image/webp"]);
  if ((!isPdf && !allowedImageTypes.has(contentType)) || !Number.isFinite(size) || size <= 0
    || size > (isPdf ? 20 : 10) * 1024 * 1024) {
    throw new HttpsError("invalid-argument", isPdf ? "PDFは20MB以下にしてください。" : "画像はJPEG・PNG・WebPの10MB以下にしてください。");
  }
  await reserveLoginAttempt(request, `study-upload-${actor.uid}`, { maxAttempts: 36, windowMs: 15 * 60 * 1000 });
  const timestamp = Math.floor(Date.now() / 1000);
  const folder = purpose === "notice" ? "caremate-univ/notices" : "caremate-univ/questions";
  const publicId = `${timestamp}-${crypto.randomUUID()}`;
  const allowedFormats = isPdf ? "pdf" : "jpg,png,webp";
  const parameters = {
    allowed_formats: allowedFormats,
    folder,
    overwrite: "false",
    public_id: publicId,
    timestamp: String(timestamp),
  };
  const canonical = Object.keys(parameters).sort().map((key) => `${key}=${parameters[key]}`).join("&");
  const signature = crypto.createHash("sha1").update(`${canonical}${apiSecret}`).digest("hex");
  return {
    cloudName,
    apiKey,
    signature,
    timestamp,
    folder,
    publicId,
    allowedFormats,
    resourceType: isPdf ? "raw" : "image",
  };
});

// CareMateUniv: administrators can issue a temporary password without knowing
// the old one. Delegated administrators cannot take over the primary admin or
// another delegated administrator account.
exports.adminResetStudyAppPassword = onCall(CALL_OPTIONS, async (request) => {
  const actor = await requireStudyAppAdministrator(request);
  const targetUid = String(request.data?.targetUid || "").trim();
  const nextPassword = request.data?.nextPassword;
  if (!/^[A-Za-z0-9_-]{6,128}$/.test(targetUid)
    || typeof nextPassword !== "string" || nextPassword.length < 8 || nextPassword.length > 128) {
    throw new HttpsError("invalid-argument", "対象者と8文字以上の仮パスワードを確認してください。");
  }
  const targetSnapshot = await db.collection("studyAppUsers").doc(targetUid).get();
  const target = targetSnapshot.data() || {};
  if (!targetSnapshot.exists || target.active !== true) throw new HttpsError("not-found", "利用中のアカウントが見つかりません。");
  const actorIsPrimary = actor.profile.studentNumber === "2510044";
  const changingSelf = actor.uid === targetUid;
  if (!actorIsPrimary && (target.studentNumber === "2510044" || (["admin", "staff"].includes(target.role) && !changingSelf))) {
    throw new HttpsError("permission-denied", "この管理者アカウントのパスワードは変更できません。");
  }
  try {
    await adminAuth.updateUser(targetUid, { password: nextPassword });
    await adminAuth.revokeRefreshTokens(targetUid);
  } catch (error) {
    throw new HttpsError("failed-precondition", "認証サーバーでパスワードを変更できませんでした。管理設定を確認してください。");
  }
  await targetSnapshot.ref.set({ mustChangePassword: true, passwordResetAt: FieldValue.serverTimestamp(), passwordResetBy: actor.profile.studentNumber }, { merge: true });
  return { changed: true };
});

// CareMateUniv: a signed-in user changes their own password after the current
// password has been verified by Firebase Authentication.  The browser signs in
// with a custom token, so client-side reauthentication cannot be used here.
exports.changeStudyAppPassword = onCall(CALL_OPTIONS, async (request) => {
  const uid = String(request.auth?.uid || "");
  const currentPassword = request.data?.currentPassword;
  const nextPassword = request.data?.nextPassword;
  if (!uid) throw new HttpsError("unauthenticated", "ログインが必要です。");
  if (typeof currentPassword !== "string" || currentPassword.length < 8 || currentPassword.length > 128
    || typeof nextPassword !== "string" || nextPassword.length < 8 || nextPassword.length > 128) {
    throw new HttpsError("invalid-argument", "現在のパスワードと8文字以上の新しいパスワードを確認してください。");
  }
  if (currentPassword === nextPassword) {
    throw new HttpsError("invalid-argument", "現在とは異なる新しいパスワードを設定してください。");
  }
  const profileSnapshot = await db.collection("studyAppUsers").doc(uid).get();
  const profile = profileSnapshot.data() || {};
  if (!profileSnapshot.exists || profile.active !== true) {
    throw new HttpsError("permission-denied", "このアカウントは利用できません。");
  }
  let authUser;
  try { authUser = await adminAuth.getUser(uid); }
  catch { throw new HttpsError("unauthenticated", "再度ログインしてください。"); }
  try {
    const response = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${STUDY_APP_WEB_API_KEY}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: authUser.email, password: currentPassword, returnSecureToken: true }),
        signal: AbortSignal.timeout(8_000),
      }
    );
    if (!response.ok) {
      throw new HttpsError("unauthenticated", "現在のパスワードが違います。");
    }
    const verification = await response.json();
    if (verification?.localId !== uid) {
      throw new HttpsError("unauthenticated", "現在のパスワードが違います。");
    }
  } catch (error) {
    if (error instanceof HttpsError) throw error;
    throw new HttpsError("unavailable", "認証サービスへ接続できませんでした。少し待ってからお試しください。");
  }
  await adminAuth.updateUser(uid, { password: nextPassword });
  await profileSnapshot.ref.set({
    mustChangePassword: false,
    passwordChangedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  return { changed: true };
});

// CareMateUniv: after an administrator removes or reorders questions, remove
// orphan correction reports and rewrite per-question progress keys so every
// analytics view continues to refer to the same remaining questions.
exports.cleanupStudyAppQuestionDeletion = onCall(CALL_OPTIONS, async (request) => {
  await requireStudyAppAdministrator(request);
  const subjectId = String(request.data?.subjectId || "").trim();
  const unitId = String(request.data?.unitId || "").trim();
  const maps = request.data?.maps;
  const total = Number(request.data?.total);
  const validId = (value) => /^[A-Za-z0-9_-]{1,180}$/.test(value);
  const validMap = (value) => Array.isArray(value) && value.length <= 500
    && value.every((entry) => Number.isInteger(entry) && entry >= -1 && entry < 500);
  if (!validId(subjectId) || !validId(unitId) || !maps
    || !validMap(maps.quiz) || !validMap(maps.fill_blank)
    || !Number.isInteger(total) || total < 0 || total > 1000) {
    throw new HttpsError("invalid-argument", "問題削除の連動情報が正しくありません。");
  }

  const [reportsSnapshot, progressSnapshot] = await Promise.all([
    db.collection("studyAppReports").where("subjectId", "==", subjectId).get(),
    db.collectionGroup("progress").where("unitId", "==", unitId).get(),
  ]);
  const writer = db.bulkWriter();
  let deletedReports = 0;
  let updatedReports = 0;
  let updatedProgress = 0;

  reportsSnapshot.docs.forEach((snapshot) => {
    const report = snapshot.data() || {};
    if (report.unitId !== unitId || !Object.hasOwn(maps, report.type)) return;
    const oldIndex = Number(report.index);
    const nextIndex = Number.isInteger(oldIndex) ? maps[report.type][oldIndex] : -1;
    if (!Number.isInteger(nextIndex) || nextIndex < 0) {
      writer.delete(snapshot.ref);
      deletedReports += 1;
    } else if (nextIndex !== oldIndex) {
      writer.update(snapshot.ref, { index: nextIndex, updatedAt: FieldValue.serverTimestamp() });
      updatedReports += 1;
    }
  });

  progressSnapshot.docs.forEach((snapshot) => {
    const progress = snapshot.data() || {};
    if (progress.subjectId !== subjectId) return;
    const oldStats = progress.questionStats && typeof progress.questionStats === "object"
      ? progress.questionStats : {};
    const nextStats = {};
    let removedAttempts = 0;
    let removedCorrect = 0;
    let changed = false;
    Object.entries(oldStats).forEach(([key, value]) => {
      const match = /^(quiz|fill_blank):(\d+)$/.exec(key);
      if (!match) { nextStats[key] = value; return; }
      const oldIndex = Number(match[2]);
      const nextIndex = maps[match[1]][oldIndex];
      if (!Number.isInteger(nextIndex) || nextIndex < 0) {
        removedAttempts += Math.max(0, Number(value?.attempts || 0));
        removedCorrect += Math.max(0, Number(value?.correct || 0));
        changed = true;
        return;
      }
      const nextKey = `${match[1]}:${nextIndex}`;
      nextStats[nextKey] = value;
      if (nextKey !== key) changed = true;
    });
    if (!changed && Number(progress.total) === total) return;
    const answeredKeys = Object.keys(nextStats).filter((key) => /^(quiz|fill_blank):\d+$/.test(key)).length;
    writer.update(snapshot.ref, {
      questionStats: nextStats,
      attemptCount: Math.max(0, Number(progress.attemptCount || 0) - removedAttempts),
      correctCount: Math.max(0, Number(progress.correctCount || 0) - removedCorrect),
      answered: Math.min(total, answeredKeys),
      total,
      position: total ? Math.min(Math.max(0, Number(progress.position || 0)), total - 1) : 0,
      updatedAt: FieldValue.serverTimestamp(),
    });
    updatedProgress += 1;
  });
  await writer.close();
  return { deletedReports, updatedReports, updatedProgress };
});

// The public form never reveals whether a student number exists. Firebase sends
// its standard one-time reset link directly to the registered Active!Mail inbox;
// passwords are never emailed in plain text.
exports.requestStudyAppPasswordReset = onCall(CALL_OPTIONS, async (request) => {
  const studentNumber = String(request.data?.studentNumber || "").trim();
  if (!STUDENT_NUMBER_PATTERN.test(studentNumber)) {
    throw new HttpsError("invalid-argument", "学籍番号を確認してください。");
  }
  await reserveLoginAttempt(request, `study-reset-${studentNumber}`);
  const genericResult = { accepted: true };
  // Always make the same provider request shape, even when the number is not
  // registered. This prevents the public response and broad timing profile
  // from becoming an account-enumeration oracle.
  let resetEmail = `${studentNumber}@sums.ac.jp`;
  const numberSnapshot = await db.collection("studyAppStudentNumbers").doc(studentNumber).get();
  const uid = String(numberSnapshot.data()?.uid || "");
  if (numberSnapshot.exists && numberSnapshot.data()?.deleted !== true && uid) {
    const profileSnapshot = await db.collection("studyAppUsers").doc(uid).get();
    const profile = profileSnapshot.data() || {};
    if (profileSnapshot.exists && profile.active === true && !["admin", "staff"].includes(profile.role)) {
      try {
        const user = await adminAuth.getUser(uid);
        if (String(user.email || "").toLowerCase().endsWith("@sums.ac.jp")) resetEmail = user.email;
      } catch { /* Public response remains intentionally identical. */ }
    }
  }
  try {
    const response = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=${STUDY_APP_WEB_API_KEY}`, {
      method: "POST",
      headers: { "content-type": "application/json", "X-Firebase-Locale": "ja" },
      body: JSON.stringify({ requestType: "PASSWORD_RESET", email: resetEmail }),
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) {
      const providerError = await response.json().catch(() => ({}));
      const providerCode = String(providerError?.error?.message || "unknown").split(" : ")[0];
      // EMAIL_NOT_FOUND is deliberately indistinguishable from success.
      if (["EMAIL_NOT_FOUND", "USER_NOT_FOUND"].includes(providerCode)) return genericResult;
      console.warn("Study app password reset provider rejected request", response.status, providerCode);
      throw new Error("password reset email rejected");
    }
  } catch (error) {
    console.warn("Study app password reset delivery failed", error?.name || "Error");
    throw new HttpsError("unavailable", "メール送信サービスへ接続できませんでした。少し待ってからお試しください。");
  }
  return genericResult;
});

exports.manageStudyEmailRegistration = onCall(CALL_OPTIONS, async request => {
  await requireStudyAppAdministrator(request);
  const { action, password, passwordConfirm } = request.data || {};
  const studentNumber = String(request.data?.studentNumber || "").trim();
  if (!STUDENT_NUMBER_PATTERN.test(studentNumber) || studentNumber === "2510044") {
    throw new HttpsError("invalid-argument", "学籍番号を確認してください。");
  }
  const email = `${studentNumber}@sums.ac.jp`;
  const numberRef = db.collection("studyAppStudentNumbers").doc(studentNumber);
  const pendingRef = db.collection("studyAppEmailRegistrations").doc(studentNumber);
  const [number, pending] = await Promise.all([numberRef.get(), pendingRef.get()]);
  if (number.exists) throw new HttpsError("already-exists", "この学籍番号はすでに本登録済みです。");
  if (action === "send") {
    const role = request.data?.role;
    const name = String(request.data?.name || "").trim();
    if (!["student", "author"].includes(role) || !name || name.length > 80) {
      throw new HttpsError("invalid-argument", "氏名と役割を確認してください。");
    }
    await reserveLoginAttempt(request, `study-enroll-${studentNumber}`, { maxAttempts: 3, windowMs: 60 * 60 * 1000 });
    let uid = pending.data()?.uid;
    if (!uid) {
      let user;
      try { user = await adminAuth.createUser({ email, password: crypto.randomBytes(32).toString("hex") }); }
      catch (error) {
        if (error.code === "auth/email-already-exists") throw new HttpsError("already-exists", "この大学メールではすでに登録手続きが始まっています。");
        throw error;
      }
      uid = user.uid;
      await pendingRef.create({ uid, name, role, createdAt: FieldValue.serverTimestamp() });
    }
    const post = async (method, data) => {
      const response = await fetch(`https://identitytoolkit.googleapis.com/v1/accounts:${method}?key=${STUDY_APP_WEB_API_KEY}`, {
        method: "POST", headers: { "content-type": "application/json", "X-Firebase-Locale": "ja" },
        body: JSON.stringify(data), signal: AbortSignal.timeout(12_000),
      });
      if (!response.ok) throw new HttpsError("unavailable", "確認メールを送信できませんでした。時間をおいて再試行してください。");
      return response.json();
    };
    const session = await post("signInWithCustomToken", { token: await adminAuth.createCustomToken(uid), returnSecureToken: true });
    await post("sendOobCode", { requestType: "VERIFY_EMAIL", idToken: session.idToken });
    return { sent: true };
  }
  if (!pending.exists || !["status", "finish"].includes(action)) throw new HttpsError("not-found", "仮登録が見つかりません。");
  const { uid, role, name } = pending.data();
  const user = await adminAuth.getUser(uid);
  const verified = user.email === email && user.emailVerified === true && !user.disabled;
  if (action === "status") return { verified };
  if (!verified) throw new HttpsError("failed-precondition", "大学メールの確認がまだ完了していません。");
  if (typeof password !== "string" || password.length < 8 || password.length > 128 || password !== passwordConfirm) {
    throw new HttpsError("invalid-argument", "同じパスワードを2回入力してください（8〜128文字）。");
  }
  const profileRef = db.collection("studyAppUsers").doc(uid);
  const attempt = crypto.randomUUID();
  await db.runTransaction(async transaction => {
    const lock = await transaction.get(pendingRef);
    if (lock.data()?.uid !== uid || (lock.data()?.finishUntil || 0) > Date.now()) {
      throw new HttpsError("failed-precondition", "登録処理中です。少し待って確認してください。");
    }
    transaction.update(pendingRef, { finishAttempt: attempt, finishUntil: Date.now() + 60_000 });
  });
  try {
  await adminAuth.updateUser(uid, { password });
  await db.runTransaction(async transaction => {
    const snapshots = await Promise.all([transaction.get(numberRef), transaction.get(profileRef), transaction.get(pendingRef)]);
    if (snapshots[0].exists || snapshots[1].exists || snapshots[2].data()?.finishAttempt !== attempt) {
      throw new HttpsError("already-exists", "登録状況が変更されました。");
    }
    transaction.create(profileRef, { studentNumber, name, email, emailVerified: true, active: true, role, createdAt: FieldValue.serverTimestamp() });
    transaction.create(numberRef, { uid, studentNumber, deleted: false, createdAt: FieldValue.serverTimestamp() });
    transaction.delete(pendingRef);
  });
  } catch (error) {
    await db.runTransaction(async transaction => {
      const lock = await transaction.get(pendingRef);
      if (lock.data()?.finishAttempt === attempt) transaction.update(pendingRef, { finishUntil: 0 });
    }).catch(() => {});
    throw error;
  }
  return { completed: true };
});

async function ensureVerifiedStudentProfile({ uid, studentNumber, email }) {
  const profileRef = db.collection("studyAppUsers").doc(uid);
  const numberRef = db.collection("studyAppStudentNumbers").doc(studentNumber);
  await db.runTransaction(async (transaction) => {
    const pending = await transaction.get(db.collection("studyAppEmailRegistrations").doc(studentNumber));
    if (pending.exists) throw new HttpsError("failed-precondition", "管理画面で本登録を完了してください。");
    const [profileSnapshot, numberSnapshot] = await Promise.all([
      transaction.get(profileRef),
      transaction.get(numberRef),
    ]);
    if (profileSnapshot.exists) {
      const profile = profileSnapshot.data() || {};
      if (profile.studentNumber !== studentNumber || profile.role !== "student") {
        throw new HttpsError("permission-denied", "このアカウントでは登録できません。");
      }
      if (profile.active !== true) throw new HttpsError("permission-denied", "このアカウントは利用できません。");
    }
    if (numberSnapshot.exists) {
      const indexed = numberSnapshot.data() || {};
      if (indexed.uid !== uid || indexed.deleted === true) {
        throw new HttpsError("already-exists", "この学籍番号はすでに登録されています。");
      }
    }
    if (!profileSnapshot.exists) {
      transaction.set(profileRef, {
        studentNumber,
        name: "学生",
        email,
        emailVerified: true,
        role: "student",
        active: true,
        createdAt: FieldValue.serverTimestamp(),
        verifiedAt: FieldValue.serverTimestamp(),
      });
    }
    if (!numberSnapshot.exists) {
      transaction.set(numberRef, {
        uid,
        studentNumber,
        deleted: false,
        createdAt: FieldValue.serverTimestamp(),
      });
    }
  });
}

async function verifyStudyAppPassword(email, password, expectedUid) {
  try {
    const response = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${STUDY_APP_WEB_API_KEY}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password, returnSecureToken: true }),
        signal: AbortSignal.timeout(8_000),
      }
    );
    if (!response.ok) throw unauthorized();
    const verification = await response.json();
    if (verification?.localId !== expectedUid) throw unauthorized();
  } catch (error) {
    if (error instanceof HttpsError) throw error;
    throw new HttpsError("unavailable", "認証サービスへ接続できませんでした。少し待ってからお試しください。");
  }
}

// Email verification proves possession of the fixed university mailbox. The
// profile and student-number index are created together on the server so an
// interrupted browser transaction cannot leave a duplicate or impersonated
// registration behind.
exports.completeStudyAppRegistration = onCall(CALL_OPTIONS, async (request) => {
  const uid = String(request.auth?.uid || "");
  const studentNumber = String(request.data?.studentNumber || "").trim();
  const tokenEmail = String(request.auth?.token?.email || "").toLowerCase();
  if (!uid || !STUDENT_NUMBER_PATTERN.test(studentNumber)) {
    throw new HttpsError("invalid-argument", "学籍番号を確認してください。");
  }
  if (request.auth?.token?.email_verified !== true
    || tokenEmail !== `${studentNumber}@sums.ac.jp`) {
    throw new HttpsError("failed-precondition", "大学メールの確認を完了してください。");
  }
  await reserveLoginAttempt(request, `study-register-${studentNumber}`);
  let authUser;
  try { authUser = await adminAuth.getUser(uid); }
  catch { throw new HttpsError("unauthenticated", "登録を最初からやり直してください。"); }
  if (authUser.disabled || authUser.emailVerified !== true
    || String(authUser.email || "").toLowerCase() !== tokenEmail) {
    throw new HttpsError("failed-precondition", "大学メールの確認を完了してください。");
  }
  await ensureVerifiedStudentProfile({ uid, studentNumber, email: tokenEmail });
  return { registered: true, studentNumber, role: "student" };
});


// ========================================
// Firebase認証済みユーザーを確認
// ========================================

function authenticatedStudentNumber(request) {

  const studentNumber = String(
    request.auth?.token?.studentNumber || ""
  );

  if (
    !STUDENT_NUMBER_PATTERN.test(studentNumber) ||
    request.auth?.uid !==
      authUidForStudent(studentNumber)
  ) {
    throw new HttpsError(
      "unauthenticated",
      "ログインが必要です。"
    );
  }

  return studentNumber;
}


// ========================================
// CareMateUniv: 学籍番号とパスワードによるログイン
// ========================================

exports.authenticateStudyApp = onCall(CALL_OPTIONS, async (request) => {
  const studentNumber = String(request.data?.studentNumber || "").trim();
  const password = request.data?.password;
  if (!STUDENT_NUMBER_PATTERN.test(studentNumber)
    || typeof password !== "string"
    || password.length < 8
    || password.length > 128) {
    throw new HttpsError("invalid-argument", "学籍番号またはパスワードを確認してください。");
  }

  const attemptRef = await reserveLoginAttempt(request, `study-${studentNumber}`);
  const numberSnapshot = await db.collection("studyAppStudentNumbers").doc(studentNumber).get();
  if (numberSnapshot.exists && numberSnapshot.data()?.deleted === true) throw unauthorized();
  let uid = String(numberSnapshot.data()?.uid || "");
  let profile = {};
  let profileExists = false;
  if (uid) {
    const profileSnapshot = await db.collection("studyAppUsers").doc(uid).get();
    profileExists = profileSnapshot.exists;
    profile = profileSnapshot.data() || {};
    if (!profileExists || profile.active !== true || profile.studentNumber !== studentNumber) throw unauthorized();
  }

  let authUser;
  try {
    authUser = uid
      ? await adminAuth.getUser(uid)
      : await adminAuth.getUserByEmail(`${studentNumber}@sums.ac.jp`);
  } catch {
    throw unauthorized();
  }
  uid ||= authUser.uid;
  const invitedIdentity = profileExists && (
    ["admin", "staff", "author"].includes(profile.role)
    || (profile.role === "student" && profile.invitedStudent === true)
  )
    && String(authUser.email || "").toLowerCase() === `${studentNumber}@admin.caremateuniv.app`;
  if (!authUser.email || authUser.disabled
    || (!invitedIdentity && authUser.emailVerified !== true)) {
    throw unauthorized();
  }
  await verifyStudyAppPassword(authUser.email, password, uid);
  if (!profileExists) {
    const expectedEmail = `${studentNumber}@sums.ac.jp`;
    if (String(authUser.email).toLowerCase() !== expectedEmail) throw unauthorized();
    await ensureVerifiedStudentProfile({ uid, studentNumber, email: expectedEmail });
    profile = { role: "student" };
  }

  const token = await adminAuth.createCustomToken(uid, {
    studyApp: true,
    studentNumber,
    role: ["admin", "staff", "author"].includes(profile.role) ? profile.role : "student",
  });
  await attemptRef.delete();
  return { token, role: profile.role === "admin" ? "admin" : "student" };
});


// ========================================
// ① CareMateログイン認証
// ========================================

exports.authenticateCareMate = onCall(
  CALL_OPTIONS,

  async (request) => {

    const studentNumber = String(
      request.data?.studentNumber || ""
    ).trim();

    const password = request.data?.password;

    // 入力内容を確認
    if (
      !STUDENT_NUMBER_PATTERN.test(studentNumber) ||
      typeof password !== "string" ||
      !password ||
      password.length > 128
    ) {
      throw new HttpsError(
        "invalid-argument",
        "ログイン情報が不足しています。"
      );
    }

    // These independent reads used to run one after another. Starting them
    // together preserves the checks while removing several network round trips.
    const [attemptRef, userSnapshot, privateCredential, accessSnapshot] = await Promise.all([
      reserveLoginAttempt(request, studentNumber),
      db.collection("users").doc(studentNumber).get(),
      credentialRef(studentNumber).get(),
      db.collection("access").doc(authUidForStudent(studentNumber)).get(),
    ]);
    const storedHash = privateCredential.data()?.hash;
    if (!userSnapshot.exists || !matchesPasswordHash(password, storedHash)) {
      throw unauthorized();
    }

    // 管理者による利用許可を確認
    const {
      uid,
      role,
      access,
    } = approvedStudentFromSnapshot(studentNumber, accessSnapshot);

    const experienceMode = await resolveExperienceMode(studentNumber, request.data?.entranceGrant, access);
    const isAdmin = ["admin", "staff"].includes(role);

    const passwordUpgrade = needsPasswordUpgrade(storedHash)
      ? db.runTransaction(async (transaction) => {
        const currentSecret = await transaction.get(credentialRef(studentNumber));
        const currentHash = currentSecret.data()?.hash;
        if (currentHash === storedHash) {
          transaction.set(credentialRef(studentNumber), {
            hash: hashPassword(password),
            passwordChangedAt: FieldValue.serverTimestamp(),
          }, { merge: true });
        }
      })
      : Promise.resolve();

    // Firebase Authentication用トークンを発行
    const [token] = await Promise.all([
      adminAuth.createCustomToken(uid, {
        studentNumber,
        admin: isAdmin,
        assignmentAccess: experienceMode === "assignments",
      }),
      attemptRef.delete(),
      passwordUpgrade,
    ]);

    return {
      token,
      admin: isAdmin,
      role,
      experienceMode,
      assignmentAccess: experienceMode === "assignments",
    };
  }
);


// ========================================
// ② アプリ用パスワード変更
// ========================================

exports.changeCareMatePassword = onCall(
  CALL_OPTIONS,

  async (request) => {

    // Firebase認証を確認
    const studentNumber =
      authenticatedStudentNumber(request);

    // 利用許可を確認
    await requireApprovedStudent(studentNumber);

    const currentPassword =
      request.data?.currentPassword;

    const newPassword =
      request.data?.newPassword;

    if (
      typeof currentPassword !== "string" ||
      !isValidNewPassword(newPassword)
    ) {
      throw new HttpsError(
        "invalid-argument",
        "パスワードの入力を確認してください。"
      );
    }

    const userRef = db
      .collection("users")
      .doc(studentNumber);
    const secretRef = credentialRef(studentNumber);

    await db.runTransaction(
      async (transaction) => {

        const [userSnapshot, secretSnapshot] = await Promise.all([
          transaction.get(userRef), transaction.get(secretRef),
        ]);

        if (!userSnapshot.exists) {
          throw new HttpsError(
            "not-found",
            "登録情報が見つかりません。"
          );
        }

        const storedHash = secretSnapshot.data()?.hash;

        // 現在のパスワードを照合
        if (
          !matchesPasswordHash(
            currentPassword,
            storedHash
          )
        ) {
          throw new HttpsError(
            "permission-denied",
            "現在のパスワードが違います。"
          );
        }

        if (matchesPasswordHash(newPassword, storedHash)) {
          throw new HttpsError(
            "invalid-argument",
            "別のパスワードを入力してください。"
          );
        }

        transaction.set(secretRef, { hash: hashPassword(newPassword), passwordChangedAt: FieldValue.serverTimestamp() }, { merge: true });
        transaction.update(userRef, { passwordChangedAt: FieldValue.serverTimestamp() });
      }
    );

    return {
      changed: true,
    };
  }
);


// ========================================
// ③ ワンタイム入口認証
// ========================================

// entrance_gate.jsから認証関数を読み込む
const {
  issueEntrancePhrase,
  redeemEntrancePhrase,
} = require("./entrance_gate.js");


// 管理者による認証文言の発行
exports.issueEntrancePhrase =
  issueEntrancePhrase;


// 認証文言の照合・使用済み処理
exports.redeemEntrancePhrase =
  redeemEntrancePhrase;

// The restored application is a separate data scope and is available to one existing account.
exports.checkLegacyCareMateAccess = onCall(CALL_OPTIONS, async request => {
  await requireLegacyOwner(request);
  return { active: true, studentNumber: authenticatedStudentNumber(request) };
});
exports.authenticateLegacyCareMate = onCall(CALL_OPTIONS, async request => {
  if (!/^\d{7}$/.test(String(request.data?.studentNumber || "").trim())) {
    throw unauthorized();
  }
  try {
    return await exports.authenticateCareMate.run(request);
  } catch (error) {
    if (error?.code === 8 || error?.code === "8") {
      throw new HttpsError("unavailable", "保存先の利用上限に達しているため、新しいログインを確認できません。パスワードの変更は不要です。ログイン済みの端末では、そのログイン状態を維持してください。");
    }
    throw error;
  }
});

if (process.env.CAREMATE_RUNTIME_SERVICE_ACCOUNT) {
  const legacy = require("./owner2510044/index.js");
  const ownerManual = require("./owner2510044/owner_manual.cjs").createOwnerManual({db, FieldValue, HttpsError, manabaRef});
  for (const [name, handler] of Object.entries(legacy)) {
    if (!handler.__endpoint?.callableTrigger || typeof handler.run !== "function"
      || name === "authenticateCareMate") continue;
    const method = "owner" + name[0].toUpperCase() + name.slice(1);
    exports[method] = { run: async request => {
      await requireLegacyOwner(request);
      if (name === "changeCareMatePassword") return exports.changeCareMatePassword.run(request);
      if (name === "runExternalAuthCheck" || name === "requestStudentUpdateCheck") {
        return name === "runExternalAuthCheck" ? withLegacyScope(authenticatedStudentNumber(request), () => ownerManual.verify(request)) : withLegacyScope(authenticatedStudentNumber(request), () => ownerManual.refresh(request));
      }

      return withLegacyScope(authenticatedStudentNumber(request), () => handler.run(request));
    } };
  }
}

// Mirror only this account's course results. Private records and preferences stay isolated.
async function mirrorLegacyMember(number) {
 const root = `legacyCareMate/${number}`;
 const access = await db.doc(`access/caremate-${number}`).get();
 if (access.data()?.active !== true) return false;
 for (const collection of ['assignments', 'calendarAssignments', 'manabaActivity']) {
  const source = await db.doc(`${collection}/${number}`).get();
  if (source.exists) await db.doc(`${root}/${collection}/${number}`).set({...source.data(), legacyOwnerScope:number}, {merge:true});
 }
 const [schedule, profile] = await Promise.all([db.doc('legacyCareMate/2510044/schedule/ns_yamate').get(), db.doc(`users/${number}`).get()]);
 if (schedule.exists) await db.doc(`${root}/schedule/ns_yamate`).set({...schedule.data(),legacyOwnerScope:number},{merge:true});
 if (profile.exists) {
  const flags=Object.fromEntries(Object.entries(profile.data()).filter(([key])=>key.startsWith('manaba') && !/password/i.test(key)));
  await db.doc(`${root}/users/${number}`).set(flags,{merge:true});
 }
 const checkpointRef=db.doc(`${root}/system/memberMirror`);
 const checkpoint=(await checkpointRef.get()).data()||{};
 const startedAt=new Date();
 let history=db.collection(`calendarAssignments/${number}/items`).orderBy('lastSeenAt');
 if(checkpoint.checkedAt) history=history.where('lastSeenAt','>=',checkpoint.checkedAt);
 let cursor=null;
 do {
  const page=await (cursor?history.startAfter(cursor):history).limit(400).get();
  if(!page.empty){const batch=db.batch();for(const row of page.docs)batch.set(db.doc(`${root}/calendarAssignments/${number}/items/${row.id}`),{...row.data(),legacyOwnerScope:number},{merge:true});await batch.commit();}
  cursor=page.size===400?page.docs.at(-1):null;
 }while(cursor);
 const meta=(await db.doc(`manabaActivity/${number}`).get()).data()||{};
 const previous=checkpoint.fingerprints||{},index=meta.itemIndex||{};
 const changed=Object.keys(index).filter(id=>index[id]?.fingerprint && previous[id]!==index[id].fingerprint);
 const fingerprints={...previous};
 for(let offset=0;offset<changed.length;offset+=150){
  const ids=changed.slice(offset,offset+150),rows=await db.getAll(...ids.map(id=>db.doc(`manabaActivity/${number}/items/${id}`)));
  const batch=db.batch();let writes=0;
  for(const row of rows){if(!row.exists)continue;const item=row.data();batch.set(db.doc(`${root}/manabaActivity/${number}/items/${row.id}`),{...item,legacyOwnerScope:number},{merge:true});writes++;
   if(item.category==='course_news'){batch.set(db.doc(`${root}/courseNews/${number}/news/${row.id}`),{...item,course:item.courseName||item.course||'',posted:item.sourceUpdatedAt||item.dateText||item.postedAt||'',sourceSortAt:item.sourceUpdatedAt||item.firstSeenAt||startedAt,createdAt:item.firstSeenAt||startedAt,legacyOwnerScope:number},{merge:true});writes++;}
   fingerprints[row.id]=index[row.id].fingerprint;
  }
  if(writes)await batch.commit();
 }
 await checkpointRef.set({checkedAt:startedAt,fingerprints},{merge:true});
 return true;
}
exports.ownerSyncPushSubscription = {run:async request=>{
 const number=await requireLegacyOwner(request);
 const device=String(request.data?.deviceId||'');
 if (!/^[a-zA-Z0-9_-]{1,128}$/.test(device)) throw new HttpsError('invalid-argument','通知端末を確認できません。');
 const source=await db.doc(`legacyCareMate/${number}/users/${number}/pushSubscriptions/${device}`).get();
 if (!source.exists || !String(source.data().endpoint||'').startsWith('https://')) throw new HttpsError('failed-precondition','通知先が未登録です。');
 await db.doc(`users/${number}/pushSubscriptions/${device}`).set(source.data(),{merge:true});
 return {registered:true};
}};

exports.runLegacyCareMateNotifications = onCall(CALL_OPTIONS, async request => {
  await requireLegacyOwner(request);
  const credentials = request.data?.pushCredentials;
  if (credentials && typeof credentials.privateKey === "string"
    && typeof credentials.publicKey === "string") {
    process.env.WEB_PUSH_PRIVATE_KEY = credentials.privateKey;
    process.env.WEB_PUSH_PUBLIC_KEY = credentials.publicKey;
  }
  const legacy = require("./owner2510044/index.js");
  const results = [];
  for (const name of ["sendCalendarReminders", "sendAttendanceNotifications", "checkOwnerActiveMail"]) {
    try {
      await withLegacyScope(authenticatedStudentNumber(request), () => legacy[name].run({ scheduleTime: new Date().toISOString() }));
      results.push({ name, success: true });
    } catch (error) {
      console.warn("Owner periodic task failed", name, error.code || error.name);
      results.push({ name, success: false, code: String(/^mail-[a-z-]+$/.test(error.message || "") ? error.message : error.code || error.name).replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64) });
    }
  }
  await db.doc(`legacyCareMate/${authenticatedStudentNumber(request)}/system/periodicHealth`).set({
    results, updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  if (authenticatedStudentNumber(request) === '2510044') {
    try {
      if (await mirrorLegacyMember('2510058')) await withLegacyScope('2510058', async()=>{
        for (const name of ['sendCalendarReminders','sendAttendanceNotifications','checkOwnerActiveMail']) await legacy[name].run({scheduleTime:new Date().toISOString()});
      });
      results.push({name:'sync2510058',success:true});
    } catch(error) { results.push({name:'sync2510058',success:false,code:String(error.code||error.name)}); }
  }
  return { results };
});

exports.ownerSetMyManabaPassword = { run: async request => {
  await requireLegacyOwner(request);
  await exports.setMyManabaPassword.run(request);
  await db.doc(`legacyCareMate/${authenticatedStudentNumber(request)}/users/${authenticatedStudentNumber(request)}`).set({
    manabaCredentialConfigured: true, manabaVerified: null, manabaResetRequired: false,
  }, { merge: true });
  return { changed: true };
} };

// CareMateUniv Web Push: independent of legacy CareMate subscriptions.
const studyNotifications = require('./study_notifications.cjs').createStudyNotifications({ db, FieldValue, HttpsError });
for (const [name, action] of Object.entries({ getStudyPushConfig: 'config', registerStudyPush: 'register', sendStudyAnnouncementNotification: 'sendAnnouncement', testStudyOwnerNotification: 'test' })) {
  exports[name] = onCall(CALL_OPTIONS, studyNotifications[action]);
}

// A receipt can only acknowledge the one test notification identified by its short-lived signature.
exports.recordLegacyPushReceipt={run:async request=>{
 const policy=require('./legacy_push_receipts.cjs').receiptPolicy(process.env.WEB_PUSH_PRIVATE_KEY||'');
 const receipt=policy.verify(request.data?.token);
 if(!receipt||!['displayed','failed'].includes(request.data?.status))throw new HttpsError('permission-denied','確認できません。');
 const ref=db.doc(`legacyCareMate/${receipt.number}/pushTestReceipts/${receipt.id}`);
 await db.runTransaction(async tx=>{const snap=await tx.get(ref);if(!snap.exists||snap.data().studentNumber!==receipt.number)throw new HttpsError('not-found','確認できません。');if(['displayed','failed'].includes(snap.data().status))return;
 tx.update(ref,{status:request.data.status,deviceRespondedAt:FieldValue.serverTimestamp(),errorName:['NotAllowedError','TypeError','InvalidStateError','AbortError'].includes(request.data.errorName)?request.data.errorName:null});});return {ok:true};
}};
