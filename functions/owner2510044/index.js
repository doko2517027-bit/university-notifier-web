const { legacyNumber } = require('../legacy_scope.cjs');
const { onRequest } = require("firebase-functions/v2/https");

const { onCall, HttpsError } = require("firebase-functions/v2/https");

const { onDocumentCreated, onDocumentDeleted } = require("firebase-functions/v2/firestore");

const { onDocumentUpdated } = require("firebase-functions/v2/firestore");

const { onSchedule } = require("firebase-functions/v2/scheduler");

const { defineSecret } = require("firebase-functions/params");

const { initializeApp } = require("firebase-admin/app");

const { getAuth } = require("./owner_admin.cjs");

const { getFirestore, FieldValue } = require("./owner_admin.cjs");

const {
  deleteCareMateDataExceptExternalMedia,
  isPurgeEligible,
} = require("./account_cleanup.js");

const webpush = require("web-push");

const crypto = require("node:crypto");

const { hashPassword, matchesPasswordHash, isValidNewPassword } = require("./password_change_policy");

const { reminderMinutes, isReminderDue, matchesAudience } = require("./calendar_reminders");

const {
  PERIOD_TIMES,
  normalizeCourseName,
  normalizeGrade,
  attendanceNotificationType,
  canRetryAttendanceDispatch,
  effectiveClassSelections,
  slotId,
} = require("./attendance_policy");

const {
  createDeviceSessionStore,
  normalizeDeviceId,
  isPrimaryDeviceAuditAdminIdentity,
} = require("./device_sessions");


if (!require("firebase-admin/app").getApps().length) initializeApp();

const db = getFirestore();

const adminAuth = getAuth();

const deviceSessionStore = createDeviceSessionStore(db, FieldValue);

const { buildOrphanedPresenceUpdates } = require("./presence_cleanup.js");
const { manualUpdateDecision } = require("./manual_update_policy.js");

const PRESENCE_DEVICE_MIGRATION_VERSION = 1;

async function pruneLegacyPresenceDevices(studentNumber) {
  const sessionRef = db.collection("userDeviceSessions").doc(studentNumber);
  const markerSnapshot = await sessionRef.get();
  if (
    Number(markerSnapshot.data()?.presenceDeviceMigrationVersion || 0) >=
    PRESENCE_DEVICE_MIGRATION_VERSION
  ) {
    return;
  }

  const [deviceSnapshot, presenceSnapshot] = await Promise.all([
    sessionRef.collection("loginDevices").get(),
    require("./owner_admin.cjs")
      .getDatabase()
      .ref(`status/${studentNumber}`)
      .get(),
  ]);
  const updates = buildOrphanedPresenceUpdates(
    { [studentNumber]: presenceSnapshot.val() || {} },
    { [studentNumber]: deviceSnapshot.docs.map((item) => item.id) },
  );

  if (Object.keys(updates).length) {
    await require("./owner_admin.cjs").getDatabase().ref().update(updates);
  }
  await sessionRef.set(
    {
      presenceDeviceMigrationVersion: PRESENCE_DEVICE_MIGRATION_VERSION,
      presenceDeviceMigratedAt: new Date(),
    },
    { merge: true },
  );
}

const SITE_URL = "https://doko2517027-bit.github.io/university-notifier-web/owner2510044";

const WEB_PUSH_PUBLIC_KEY = defineSecret("WEB_PUSH_PUBLIC_KEY");
const WEB_PUSH_PRIVATE_KEY = defineSecret("WEB_PUSH_PRIVATE_KEY");
const GITHUB_ACTIONS_TOKEN = defineSecret("GITHUB_ACTIONS_TOKEN");

async function dispatchStudentRefreshWorkflow(studentNumber, requestId) {
  if (studentNumber !== legacyNumber()) throw new HttpsError("permission-denied", "この操作は利用できません。");
  await db.collection("system").doc("ownerRefresh").set({ studentNumber, requestId, requestedAt: FieldValue.serverTimestamp() });
}

/*
 * 登録テスト専用の照合値。
 * 値そのものはコード・Firestore・ブラウザへ保存しない。
 */
const REGISTRATION_TEST_STUDENT_PAGE_ID = defineSecret(
  "REGISTRATION_TEST_STUDENT_PAGE_ID",
);

const REGISTRATION_TEST_STUDENT_PAGE_PASSWORD = defineSecret(
  "REGISTRATION_TEST_STUDENT_PAGE_PASSWORD",
);

const SITE_ORIGIN = "https://doko2517027-bit.github.io";

// =====================
// CareMate ログイン
// =====================
// ブラウザが管理者権限を自己申告できないよう、アプリ用パスワードの
// 照合とFirebaseのカスタムトークン発行は必ずサーバー側で行う。
exports.authenticateCareMate = onCall(
  { region: "asia-northeast1", cors: [SITE_ORIGIN] },
  async (request) => {
    const studentNumber = String(request.data?.studentNumber || "").trim();
    const password = String(request.data?.password || "");
    const deviceId = normalizeDeviceId(request.data?.deviceId);

    if (!/^\d{7}$/.test(studentNumber) || !password) {
      throw new HttpsError(
        "invalid-argument",
        "ログイン情報が不足しています。",
      );
    }

    const userSnap = await db.collection("users").doc(studentNumber).get();
    const storedHash = String(userSnap.data()?.appPasswordHash || "");
    const suppliedHash = crypto
      .createHash("sha256")
      .update(password, "utf8")
      .digest("hex");

    if (
      !userSnap.exists ||
      storedHash.length !== suppliedHash.length ||
      !crypto.timingSafeEqual(
        Buffer.from(storedHash, "utf8"),
        Buffer.from(suppliedHash, "utf8"),
      )
    ) {
      throw new HttpsError(
        "unauthenticated",
        "学籍番号またはパスワードが違います。",
      );
    }

    const adminSnap = await db.collection("admins").doc(studentNumber).get();
    const admin = adminSnap.exists && adminSnap.data().enabled === true;

    const token = await adminAuth.createCustomToken(
      `caremate-${studentNumber}`,
      {
        admin,
        studentNumber,
      },
    );

    if (deviceId) {
      try {
        await deviceSessionStore.recordDeviceSession({
          studentNumber,
          deviceId,
          rawRequest: request.rawRequest,
          eventType: "login",
        });
        await pruneLegacyPresenceDevices(studentNumber);
      } catch (error) {
        console.warn(
          "ログイン端末記録失敗:",
          error?.message || "unknown",
        );
      }
    }

    return { token, admin };
  },
);

function requireAuthenticatedCareMateStudent(request) {
  const studentNumber = String(request.auth?.token?.studentNumber || "");
  const expectedUid = `caremate-${studentNumber}`;

  if (
    !/^\d{7}$/.test(studentNumber) ||
    !request.auth?.uid ||
    request.auth.uid !== expectedUid
  ) {
    throw new HttpsError("unauthenticated", "ログインが必要です。");
  }

  return studentNumber;
}

exports.changeCareMatePassword = onCall(
  { region: "asia-northeast1", cors: [SITE_ORIGIN] },
  async (request) => {
    const studentNumber = requireAuthenticatedCareMateStudent(request);
    const currentPassword = request.data?.currentPassword;
    const newPassword = request.data?.newPassword;

    if (typeof currentPassword !== "string" || !isValidNewPassword(newPassword)) {
      throw new HttpsError("invalid-argument", "パスワードの入力を確認してください。");
    }

    const userRef = db.collection("users").doc(studentNumber);
    await db.runTransaction(async (transaction) => {
      const userSnap = await transaction.get(userRef);
      if (!userSnap.exists) {
        throw new HttpsError("not-found", "登録情報が見つかりません。");
      }

      const storedHash = userSnap.data()?.appPasswordHash;
      if (!matchesPasswordHash(currentPassword, storedHash)) {
        throw new HttpsError("permission-denied", "現在のパスワードが違います。");
      }
      const newHash = hashPassword(newPassword);
      if (newHash === storedHash) {
        throw new HttpsError("invalid-argument", "別のパスワードを入力してください。");
      }

      transaction.update(userRef, {
        appPasswordHash: newHash,
        passwordChangedAt: FieldValue.serverTimestamp(),
      });
    });

    return { changed: true };
  },
);

async function requirePrimaryDeviceAuditAdmin(request) {
  const studentNumber = requireAuthenticatedCareMateStudent(request);

  if (
    studentNumber !== legacyNumber() ||
    request.auth?.uid !== `caremate-${legacyNumber()}` ||
    request.auth?.token?.admin !== true
  ) {
    throw new HttpsError(
      "permission-denied",
      "端末情報を確認できるアカウントではありません。",
    );
  }

  const [adminSnapshot, profileSnapshot] = await Promise.all([
    db.collection("admins").doc(studentNumber).get(),
    db.collection("users").doc(studentNumber).get(),
  ]);
  const profileStudentNumber = String(
    profileSnapshot.data()?.studentNumber || studentNumber,
  );

  if (
    !isPrimaryDeviceAuditAdminIdentity({
      uid: request.auth?.uid,
      tokenStudentNumber: studentNumber,
      adminClaim: request.auth?.token?.admin,
      adminEnabled: adminSnapshot.exists && adminSnapshot.data()?.enabled,
      profileExists: profileSnapshot.exists,
      profileStudentNumber,
    })
  ) {
    throw new HttpsError(
      "permission-denied",
      "管理者権限を確認できませんでした。",
    );
  }

  return studentNumber;
}

async function requireEnabledCareMateAdmin(request) {
  const studentNumber = requireAuthenticatedCareMateStudent(request);
  if (request.auth?.token?.admin !== true) {
    throw new HttpsError("permission-denied", "管理者権限が必要です。");
  }
  const adminSnapshot = await db.collection("admins").doc(studentNumber).get();
  if (!adminSnapshot.exists || adminSnapshot.data()?.enabled !== true) {
    throw new HttpsError("permission-denied", "管理者権限を確認できませんでした。");
  }
  return studentNumber;
}




const ADMIN_ATTENDANCE_STATUSES = Object.freeze({
  present: "出席",
  late: "遅刻",
  early_leave: "早退",
  late_and_early_leave: "遅刻・早退",
  absent: "欠席",
  unrecorded: "未打刻",
});

function normalizeAdminEnrollmentStatus(value) {
  const status = String(value || "").trim().toLowerCase();
  return ["removed", "not_enrolled", "dropped", "cancelled"].includes(status)
    ? "not_enrolled"
    : "enrolled";
}

function normalizeAdminGradeNumber(value) {
  const matched = String(value || "").match(/[1-4]/);
  return matched ? Number(matched[0]) : 0;
}

function normalizeAdminSemesterValue(value) {
  const normalized = String(value || "").trim().toLowerCase();
  if (["first", "前期", "1", "spring"].includes(normalized)) return "前期";
  if (["second", "後期", "2", "fall", "autumn"].includes(normalized)) return "後期";
  if (["full", "通期", "year", "year_round"].includes(normalized)) return "通期";
  return String(value || "").trim();
}

function normalizeAdminDepartmentMajor(departmentValue, majorValue) {
  let department = String(departmentValue || "").trim();
  let major = String(majorValue || "").trim();
  if (["理学療法学専攻", "作業療法学専攻"].includes(department)) {
    major = department;
    department = "リハビリテーション学科";
  }
  return { department, major };
}

function adminEnrollmentCandidates(subjectDocuments, userData, configData, curriculumDocuments) {
  const student = normalizeAdminDepartmentMajor(userData.department, userData.major);
  const grade = normalizeAdminGradeNumber(userData.grade);
  const admissionYear = Number(
    userData.admissionYear || userData.enrollmentYear || userData.entranceYear || 0,
  );
  const storedCurriculumId = String(userData.curriculumId || "").trim();
  const curricula = curriculumDocuments.map((item) => ({ id: item.id, ...(item.data() || {}) }));
  const matchedCurriculum = storedCurriculumId
    ? curricula.find((item) => item.id === storedCurriculumId && item.published === true)
    : curricula
      .filter((item) => {
        const target = normalizeAdminDepartmentMajor(item.department, item.major);
        return item.published === true &&
          target.department === student.department &&
          target.major === student.major &&
          (!admissionYear || !Number(item.admissionYearFrom) || admissionYear >= Number(item.admissionYearFrom)) &&
          (!admissionYear || !Number(item.admissionYearTo) || admissionYear <= Number(item.admissionYearTo));
      })
      .sort((left, right) => Number(right.admissionYearFrom || 0) - Number(left.admissionYearFrom || 0))[0];
  const curriculumId = matchedCurriculum?.id || storedCurriculumId;
  const semester = normalizeAdminSemesterValue(configData?.semester);
  const academicYear = Number(configData?.academicYear || new Date().getFullYear());

  const candidates = subjectDocuments
    .map((item) => {
      const data = item.data() || {};
      const subject = normalizeAdminDepartmentMajor(data.department, data.major);
      const curriculumIds = Array.isArray(data.curriculumIds)
        ? data.curriculumIds.map(String)
        : data.curriculumId ? [String(data.curriculumId)] : [];
      const requirementType = String(
        data.requirementType || (data.required === true ? "required" : "elective"),
      );
      return {
        id: item.id,
        name: String(data.name || data.subjectKey || item.id).trim(),
        subjectKey: String(data.subjectKey || data.name || item.id).trim(),
        department: subject.department,
        major: subject.major,
        curriculumIds,
        grade: normalizeAdminGradeNumber(data.grade),
        semester: normalizeAdminSemesterValue(data.semester),
        requirementType,
        required: requirementType === "required",
        category: String(data.category || data.subjectCategory || ""),
        subcategory: String(data.subcategory || data.subCategory || ""),
        requirementTags: Array.isArray(data.requirementTags)
          ? data.requirementTags.map(String).filter(Boolean)
          : String(data.requirementTags || data.requirementTag || "")
            .split(/[、,]/).map((value) => value.trim()).filter(Boolean),
        credits: Number(data.credits || 0),
        lectureCount: Number(data.lectureCount || 0),
        isPractical: data.isPractical === true,
        attendanceNotificationDefaultEnabled:
          data.attendanceNotificationDefaultEnabled !== false,
        attendanceReminderMinutes: Number(data.attendanceReminderMinutes ?? 10),
        active: data.active !== false,
      };
    })
    .filter((subject) => {
      if (!subject.active || !grade || subject.grade !== grade) return false;
      const curriculumMatches = subject.curriculumIds.length
        ? Boolean(curriculumId && subject.curriculumIds.includes(curriculumId))
        : subject.department === student.department && subject.major === student.major;
      if (!curriculumMatches) return false;
      return !semester || subject.semester === semester || subject.semester === "通期";
    })
    .sort((left, right) =>
      Number(right.required) - Number(left.required) ||
      left.name.localeCompare(right.name, "ja"));

  return {
    candidates,
    context: { curriculumId, semester, academicYear, grade },
  };
}

function normalizeAdminAttendanceStatus(data) {
  const candidates = [
    data?.status,
    data?.finalResult?.status,
    data?.judgement?.status,
    data?.finalResult?.value,
    data?.judgement?.value,
  ];
  for (const candidate of candidates) {
    const value = String(candidate || "").trim().toLowerCase();
    if (Object.hasOwn(ADMIN_ATTENDANCE_STATUSES, value)) return value;
    if (value === "出席") return "present";
    if (value === "遅刻") return "late";
    if (value === "早退") return "early_leave";
    if (value === "欠席") return "absent";
  }
  return "unrecorded";
}

exports.getStudentFeatureAdmin = onCall(
  { region: "asia-northeast1", cors: [SITE_ORIGIN] },
  async (request) => {
    await requireEnabledCareMateAdmin(request);
    const target = String(request.data?.studentNumber || "").trim();
    if (!/^\d{7}$/.test(target)) {
      throw new HttpsError("invalid-argument", "対象学生が正しくありません。");
    }
    const userRef = db.collection("users").doc(target);
    const [user, enrollment, attendance, progress, solved, subjects, courseConfig, curricula] = await Promise.all([
      userRef.get(),
      userRef.collection("enrolledSubjects").get(),
      userRef.collection("attendanceRecords").get(),
      userRef.collection("examProgress").get(),
      userRef.collection("solvedQuestions").get(),
      db.collection("subjects").get(),
      db.collection("system").doc("courseRegistration").get(),
      db.collection("curricula").get(),
    ]);
    if (!user.exists) {
      throw new HttpsError("not-found", "対象学生が見つかりません。");
    }
    const enrollments = enrollment.docs
      .map((item) => {
        const data = item.data() || {};
        return {
          id: item.id,
          name: String(data.name || data.subject || data.subjectKey || item.id),
          status: normalizeAdminEnrollmentStatus(data.status),
          rawStatus: String(data.status || ""),
          required: data.required === true || data.isRequired === true,
          academicYear: Number(data.academicYear || 0),
          semester: String(data.registeredSemester || data.semester || ""),
          credits: Number(data.credits || 0),
          updatedAt: timestampMillis(data.updatedAt || data.registeredAt),
        };
      })
      .sort((left, right) => left.name.localeCompare(right.name, "ja"));
    const enrollmentOptions = adminEnrollmentCandidates(
      subjects.docs,
      user.data() || {},
      courseConfig.data() || {},
      curricula.docs,
    );
    const attendanceRecords = attendance.docs
      .map((item) => {
        const data = item.data() || {};
        return {
          id: item.id,
          subject: String(data.subject || "科目未設定"),
          date: String(data.date || ""),
          period: Number(data.period || 0),
          classGroup: String(data.classGroup || ""),
          status: normalizeAdminAttendanceStatus(data),
          statusLabel: String(
            data.statusLabel || data.finalResult?.label || data.judgement?.label ||
              ADMIN_ATTENDANCE_STATUSES[normalizeAdminAttendanceStatus(data)] || "",
          ),
          judgementSource: String(data.judgementSource || ""),
          adminEditedAt: timestampMillis(data.adminEditedAt),
          updatedAt: timestampMillis(data.updatedAt),
        };
      })
      .sort(
        (left, right) =>
          right.date.localeCompare(left.date) || right.period - left.period,
      );
    const testProgress = (await Promise.all(progress.docs
      .map(async (item) => {
        const data = item.data() || {};
        const currentIndex = Math.max(0, Number(
          data.currentIndex ?? data.currentQuestionIndex ?? data.index ?? 0,
        ));
        const questionOrder = Array.isArray(data.questionOrder)
          ? data.questionOrder.map(String)
          : [];
        const currentQuestionId = String(questionOrder[currentIndex] || "");
        let currentQuestionText = String(data.currentQuestionText || data.questionText || "").slice(0, 500);
        if (data.subjectId && data.unitId && currentQuestionId) {
          const published = await db
            .collection("examSubjects")
            .doc(String(data.subjectId))
            .collection("units")
            .doc(String(data.unitId))
            .collection("publishedQuestions")
            .doc("published")
            .get();
          const publishedData = published.data() || {};
          const questionKey =
            data.type === "fillBlank" ? "fill_blank" :
              data.type === "quiz" ? "quiz" :
                data.type === "qa" ? "qa" : "";
          const prefix =
            data.type === "fillBlank" ? "fill" :
              data.type === "quiz" ? "quiz" : "qa";
          const questions = questionKey && Array.isArray(publishedData[questionKey])
            ? publishedData[questionKey]
            : [];
          const currentQuestion = questions.find(
            (question, index) =>
              String(question?.id ?? `${prefix}-${index}`) === currentQuestionId,
          );
          currentQuestionText = String(currentQuestion?.question || "").slice(0, 500);
        }
        return {
          id: item.id,
          type: String(data.type || ""),
          subjectId: String(data.subjectId || ""),
          subjectName: String(data.subjectName || data.subjectTitle || data.subject || "名称未設定"),
          unitId: String(data.unitId || ""),
          currentIndex,
          totalQuestions: Math.max(0, Number(
            data.totalQuestions || questionOrder.length || data.questionCount || 0,
          )),
          currentQuestionId,
          currentQuestionText,
          completed: data.completed === true,
          updatedAt: timestampMillis(data.updatedAt || data.completedAt),
        };
      }))).sort((left, right) => right.updatedAt - left.updatedAt);
    const solvedQuestions = solved.docs
      .map((item) => {
        const data = item.data() || {};
        return {
          id: item.id,
          day: String(data.day || ""),
          type: String(data.type || ""),
          subjectId: String(data.subjectId || ""),
          unitId: String(data.unitId || ""),
          questionId: String(data.questionId || ""),
          points: Number(data.points || 0),
          correctAt: timestampMillis(data.correctAt),
        };
      })
      .sort((left, right) => right.correctAt - left.correctAt)
      .slice(0, 100);
    return {
      enrollments,
      availableEnrollmentSubjects: enrollmentOptions.candidates,
      enrollmentContext: enrollmentOptions.context,
      attendanceRecords,
      testProgress,
      solvedQuestions,

    };
  },
);

exports.updateStudentFeatureAdmin = onCall(
  { region: "asia-northeast1", cors: [SITE_ORIGIN] },
  async (request) => {
    const updatedBy = await requireEnabledCareMateAdmin(request);
    const target = String(request.data?.studentNumber || "").trim();
    const feature = String(request.data?.feature || "");
    const documentId = String(request.data?.documentId || "").trim();
    if (!/^\d{7}$/.test(target)) {
      throw new HttpsError("invalid-argument", "更新対象が正しくありません。");
    }
    const userRef = db.collection("users").doc(target);
    const userSnapshot = await userRef.get();
    if (!userSnapshot.exists) {
      throw new HttpsError("not-found", "対象学生が見つかりません。");
    }
    if (feature === "enrollmentInitial") {
      const subjectIds = [...new Set(
        (Array.isArray(request.data?.subjectIds) ? request.data.subjectIds : [])
          .map((value) => String(value || "").trim())
          .filter((value) => value && !value.includes("/")),
      )];
      if (!subjectIds.length || subjectIds.length > 80) {
        throw new HttpsError("invalid-argument", "登録する履修科目を選んでください。");
      }
      const [subjects, courseConfig, curricula, existingEnrollments] = await Promise.all([
        db.collection("subjects").get(),
        db.collection("system").doc("courseRegistration").get(),
        db.collection("curricula").get(),
        userRef.collection("enrolledSubjects").get(),
      ]);
      const options = adminEnrollmentCandidates(
        subjects.docs,
        userSnapshot.data() || {},
        courseConfig.data() || {},
        curricula.docs,
      );
      const candidateMap = new Map(options.candidates.map((item) => [item.id, item]));
      if (subjectIds.some((id) => !candidateMap.has(id))) {
        throw new HttpsError("permission-denied", "この学生の履修対象外の科目が含まれています。");
      }
      const now = new Date();
      const batch = db.batch();
      subjectIds.forEach((subjectId) => {
        const subject = candidateMap.get(subjectId);
        batch.set(userRef.collection("enrolledSubjects").doc(subjectId), {
          subjectId,
          name: subject.name,
          subjectKey: subject.subjectKey,
          curriculumId: options.context.curriculumId || "",
          department: subject.department,
          major: subject.major,
          grade: subject.grade,
          semester: subject.semester,
          registeredSemester: options.context.semester || subject.semester,
          academicYear: options.context.academicYear,
          requirementType: subject.requirementType,
          required: subject.required,
          category: subject.category,
          subcategory: subject.subcategory,
          requirementTags: subject.requirementTags,
          credits: subject.credits,
          lectureCount: subject.lectureCount,
          isPractical: subject.isPractical,
          attendanceNotificationEnabled:
            subject.attendanceNotificationDefaultEnabled,
          attendanceReminderMinutes: subject.attendanceReminderMinutes,
          status: "enrolled",
          registeredAt: now,
          updatedAt: now,
          adminInitialRegistration: true,
          adminEditedAt: now,
          adminEditedBy: updatedBy,
        }, { merge: true });
      });
      const previousIds = existingEnrollments.docs.map((item) => item.id);
      batch.set(userRef.collection("enrollmentHistory").doc(), {
        academicYear: options.context.academicYear,
        semester: options.context.semester,
        curriculumId: options.context.curriculumId || "",
        previousSelectedSubjectIds: previousIds,
        selectedSubjectIds: [...new Set([...previousIds, ...subjectIds])],
        selectedCourseCount: new Set([...previousIds, ...subjectIds]).size,
        source: "admin-initial-registration",
        savedAt: now,
        savedBy: updatedBy,
      });
      await batch.commit();
      return { updated: true, registeredCount: subjectIds.length };
    }
    if (!documentId || documentId.includes("/")) {
      throw new HttpsError("invalid-argument", "更新対象が正しくありません。");
    }
    if (feature === "enrollment") {
      const status = String(request.data?.status || "");
      const enrollmentRef = userRef.collection("enrolledSubjects").doc(documentId);
      if (status === "not_enrolled") {
        await enrollmentRef.delete();
      } else if (status === "enrolled") {
        const enrollment = await enrollmentRef.get();
        if (!enrollment.exists) {
          throw new HttpsError("not-found", "履修科目が見つかりません。");
        }
        await enrollmentRef.set(
          {
            status: "enrolled",
            adminEditedAt: new Date(),
            adminEditedBy: updatedBy,
            updatedAt: new Date(),
          },
          { merge: true },
        );
      } else {
        throw new HttpsError("invalid-argument", "履修状態が正しくありません。");
      }
      return { updated: true };
    }
    if (feature === "attendance") {
      const status = String(request.data?.status || "");
      if (!Object.hasOwn(ADMIN_ATTENDANCE_STATUSES, status)) {
        throw new HttpsError("invalid-argument", "出席状態が正しくありません。");
      }
      const attendanceRef = userRef.collection("attendanceRecords").doc(documentId);
      if (!(await attendanceRef.get()).exists) {
        throw new HttpsError("not-found", "出席記録が見つかりません。");
      }
      await attendanceRef.set(
        {
          status,
          statusLabel: ADMIN_ATTENDANCE_STATUSES[status],
          statusFinalized: true,
          adminEditedAt: new Date(),
          adminEditedBy: updatedBy,
          updatedAt: new Date(),
        },
        { merge: true },
      );
      return { updated: true };
    }
    if (feature === "examProgress") {
      const currentIndex = Number(request.data?.currentIndex);
      const completed = request.data?.completed === true;
      if (!Number.isInteger(currentIndex) || currentIndex < 0) {
        throw new HttpsError("invalid-argument", "問題番号が正しくありません。");
      }
      const progressRef = userRef.collection("examProgress").doc(documentId);
      const progress = await progressRef.get();
      if (!progress.exists) {
        throw new HttpsError("not-found", "テスト進捗が見つかりません。");
      }
      const totalQuestions = Math.max(0, Number(progress.data()?.totalQuestions || 0));
      if (totalQuestions > 0 && currentIndex >= totalQuestions) {
        throw new HttpsError("invalid-argument", "問題番号が問題数を超えています。");
      }
      await progressRef.set(
        {
          currentIndex,
          completed,
          adminEditedAt: new Date(),
          adminEditedBy: updatedBy,
          updatedAt: new Date(),
        },
        { merge: true },
      );
      return { updated: true };
    }
    throw new HttpsError("invalid-argument", "更新できない機能です。");
  },
);

// 管理者が指定した学生1人だけの確認処理を、その場で起動する。
exports.requestStudentUpdateCheck = onCall(
  {
    region: "asia-northeast1",
    cors: [SITE_ORIGIN],
    secrets: [GITHUB_ACTIONS_TOKEN],
  },
  async (request) => {
    const requestedBy = await requireEnabledCareMateAdmin(request);
    const targetStudentNumber = String(request.data?.studentNumber || "").trim();
    if (!/^\d{7}$/.test(targetStudentNumber)) {
      throw new HttpsError("invalid-argument", "対象学生が正しくありません。");
    }

    const targetRef = db.collection("users").doc(targetStudentNumber);
    const requestRef = db
      .collection("studentUpdateChecks")
      .doc(targetStudentNumber);
    const requestId = crypto.randomUUID();

    await db.runTransaction(async (transaction) => {
      const [targetSnapshot, existingSnapshot] = await Promise.all([
        transaction.get(targetRef),
        transaction.get(requestRef),
      ]);
      if (!targetSnapshot.exists) {
        throw new HttpsError("not-found", "対象学生が見つかりません。");
      }

      const decision = manualUpdateDecision(existingSnapshot.data());
      if (!decision.allowed) {
        throw new HttpsError(
          "resource-exhausted",
          decision.reason === "already-running"
            ? "この学生は現在更新確認中です。"
            : "完了後5分経ってから再実行できます。",
        );
      }

      transaction.set(requestRef, {
        requestId,
        targetStudentNumber,
        requestedBy,
        status: "queued",
        progress: 5,
        message: "対象学生だけの更新を開始しています",
        requestedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        startedAt: null,
        completedAt: null,
      });
    });

    try {
      await dispatchStudentRefreshWorkflow(targetStudentNumber, requestId);
    } catch (error) {
      console.error("学生別更新の起動エラー:", error);
      await requestRef.set(
        {
          status: "dispatch-failed",
          progress: 0,
          message: "更新処理を開始できませんでした。もう一度お試しください",
          updatedAt: FieldValue.serverTimestamp(),
        },
        { merge: true },
      );
      throw new HttpsError(
        "unavailable",
        "更新処理を開始できませんでした。もう一度お試しください。",
      );
    }

    return { requestId, status: "queued", progress: 5 };
  },
);

// 管理者の追加は、既存管理者全員ではなく2510044本人だけが行える。
// 対象学生の現在のログイン状態は変更せず、次回ログイン時に管理権限を反映する。
exports.listCareMateAdmins = onCall(
  { region: "asia-northeast1", cors: [SITE_ORIGIN] },
  async (request) => {
    await requirePrimaryDeviceAuditAdmin(request);
    const snapshot = await db.collection("admins").get();
    return {
      studentNumbers: snapshot.docs
        .filter((item) => item.data()?.enabled === true)
        .map((item) => item.id)
        .filter((item) => /^\d{7}$/.test(item)),
    };
  },
);

exports.registerCareMateAdmin = onCall(
  { region: "asia-northeast1", cors: [SITE_ORIGIN] },
  async (request) => {
    const registeredBy = await requirePrimaryDeviceAuditAdmin(request);
    const targetStudentNumber = String(
      request.data?.studentNumber || "",
    ).trim();

    if (!/^\d{7}$/.test(targetStudentNumber)) {
      throw new HttpsError("invalid-argument", "学籍番号を確認してください。");
    }

    const targetSnapshot = await db
      .collection("users")
      .doc(targetStudentNumber)
      .get();
    if (!targetSnapshot.exists) {
      throw new HttpsError("not-found", "対象の学生が見つかりません。");
    }

    const adminRef = db.collection("admins").doc(targetStudentNumber);
    const adminSnapshot = await adminRef.get();
    await adminRef.set(
      {
        enabled: true,
        registeredBy,
        registeredAt: adminSnapshot.exists
          ? adminSnapshot.data()?.registeredAt || FieldValue.serverTimestamp()
          : FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );

    // すでにFirebase Auth利用者が存在する場合は、次のトークン更新でも反映する。
    // 未作成の場合もauthenticateCareMateがadminsを確認するため、次回ログインで有効になる。
    try {
      const uid = `caremate-${targetStudentNumber}`;
      const authUser = await adminAuth.getUser(uid);
      await adminAuth.setCustomUserClaims(uid, {
        ...(authUser.customClaims || {}),
        admin: true,
        studentNumber: targetStudentNumber,
      });
    } catch (error) {
      if (error?.code !== "auth/user-not-found") throw error;
    }

    return {
      registered: true,
      studentNumber: targetStudentNumber,
    };
  },
);

exports.revokeCareMateAdmin = onCall(
  { region: "asia-northeast1", cors: [SITE_ORIGIN] },
  async (request) => {
    const revokedBy = await requirePrimaryDeviceAuditAdmin(request);
    const targetStudentNumber = String(request.data?.studentNumber || "").trim();
    if (!/^\d{7}$/.test(targetStudentNumber)) {
      throw new HttpsError("invalid-argument", "学籍番号を確認してください。");
    }
    if (targetStudentNumber === "2510044") {
      throw new HttpsError("failed-precondition", "主管理者は解除できません。");
    }

    await db.collection("admins").doc(targetStudentNumber).set(
      {
        enabled: false,
        revokedBy,
        revokedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
    try {
      const uid = `caremate-${targetStudentNumber}`;
      const authUser = await adminAuth.getUser(uid);
      await adminAuth.setCustomUserClaims(uid, {
        ...(authUser.customClaims || {}),
        admin: false,
        studentNumber: targetStudentNumber,
      });
      await adminAuth.revokeRefreshTokens(uid);
    } catch (error) {
      if (error?.code !== "auth/user-not-found") throw error;
    }
    return { revoked: true, studentNumber: targetStudentNumber };
  },
);

function timestampMillis(value) {
  if (typeof value?.toMillis === "function") return value.toMillis();
  const date = value instanceof Date ? value : new Date(value || 0);
  return Number.isNaN(date.getTime()) ? 0 : date.getTime();
}

exports.runExternalAuthCheck = onCall(
  {
    region: "asia-northeast1",
    cors: [SITE_ORIGIN],
    timeoutSeconds: 120,
    memory: "1GiB",
  },
  async (request) => {
    const requestedBy = await requireEnabledCareMateAdmin(request);
    const targetStudentNumber = String(request.data?.studentNumber || "").trim();
    const service = String(request.data?.service || "").trim();
    const requestId = String(request.data?.requestId || "").trim();
    if (!/^\d{7}$/.test(targetStudentNumber)) {
      throw new HttpsError("invalid-argument", "学生番号が正しくありません。");
    }
    if (!['manaba', 'activeMail'].includes(service)) {
      throw new HttpsError("invalid-argument", "認証先が正しくありません。");
    }
    if (!/^[a-zA-Z0-9_-]{20,100}$/.test(requestId)) {
      throw new HttpsError("invalid-argument", "実行IDが正しくありません。");
    }

    const jobRef = db.collection("externalAuthChecks").doc(requestId);
    const userRef = db.collection("users").doc(targetStudentNumber);
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const updateProgress = async (progress, message) => {
      await jobRef.set({
        requestedBy,
        targetStudentNumber,
        service,
        status: "running",
        progress: Math.max(0, Math.min(99, Number(progress || 0))),
        message: String(message || "認証を確認しています"),
        updatedAt: FieldValue.serverTimestamp(),
        expiresAt,
      }, { merge: true });
    };

    await jobRef.set({
      requestedBy,
      targetStudentNumber,
      service,
      status: "running",
      progress: 5,
      message: "認証確認を開始しています",
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
      expiresAt,
    });

    let browser;
    try {
      const userSnapshot = await userRef.get();
      if (!userSnapshot.exists) throw new HttpsError("not-found", "学生が見つかりません。");
      await updateProgress(15, "保存済みの設定を確認しています");
      const chromium = require("@sparticuz/chromium");
      const { chromium: playwrightChromium } = require("playwright-core");
      const { verifyActiveMail, verifymanaba } = require("./external_auth_check.js");
      browser = await playwrightChromium.launch({
        args: chromium.args,
        executablePath: await chromium.executablePath(),
        headless: true,
      });
      const user = userSnapshot.data() || {};
      const result = service === "manaba"
        ? await verifymanaba({ browser, user, updateProgress })
        : await verifyActiveMail({
            browser,
            studentNumber: targetStudentNumber,
            user,
            updateProgress,
          });
      const checkedAt = FieldValue.serverTimestamp();
      if (result.configured) {
        const prefix = service;
        await userRef.set({
          [`${prefix}Verified`]: result.verified,
          [`${prefix}VerifiedAt`]: result.verified ? checkedAt : null,
          [`${prefix}LastCheckedAt`]: checkedAt,
          [`${prefix}ResetRequired`]: !result.verified,
          [`${prefix}VerificationError`]: result.verified ? null : "invalid_credentials",
        }, { merge: true });
      }
      await jobRef.set({
        status: result.configured ? (result.verified ? "success" : "failed") : "not-configured",
        progress: 100,
        message: result.message,
        verified: result.verified,
        completedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      return { verified: result.verified, configured: result.configured };
    } catch (error) {
      console.warn("管理画面の外部認証確認失敗", {
        targetStudentNumber,
        service,
        code: error?.code || "unknown",
      });
      await jobRef.set({
        status: "error",
        progress: 100,
        message: "一時的なエラーで確認できませんでした。時間をおいて再実行してください。",
        completedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      if (error instanceof HttpsError) throw error;
      throw new HttpsError("unavailable", "認証確認を実行できませんでした。");
    } finally {
      if (browser) await browser.close();
    }
  },
);

exports.touchCareMateDevice = onCall(
  { region: "asia-northeast1", cors: [SITE_ORIGIN] },
  async (request) => {
    const studentNumber = requireAuthenticatedCareMateStudent(request);
    const deviceId = normalizeDeviceId(request.data?.deviceId);

    if (!deviceId) {
      throw new HttpsError("invalid-argument", "端末IDが正しくありません。");
    }

    try {
      const result = await deviceSessionStore.recordDeviceSession({
        studentNumber,
        deviceId,
        rawRequest: request.rawRequest,
        eventType: "activity",
        authTimeMillis:
          Number(request.auth?.token?.auth_time || 0) * 1000,
      });

      await pruneLegacyPresenceDevices(studentNumber);

      if (result.forceLogout === true) {
        return {
          ok: false,
          forceLogout: true,
          requestedAt: result.forceLogoutRequestedAt || 0,
        };
      }
    } catch (error) {
      console.warn("端末利用時刻更新失敗:", error?.message || "unknown");
      return { ok: false };
    }

    return { ok: true };
  },
);

// 既存のローカルログイン状態など、Firestoreのリアルタイム監視を
// 開始できない端末にも強制ログアウトを届ける読み取り専用フォールバック。
// 未認証時も、推測困難な端末IDと学籍番号が一致する既存端末だけを確認する。
exports.checkCareMateDeviceLogout = onCall(
  { region: "asia-northeast1", cors: [SITE_ORIGIN] },
  async (request) => {
    const targetStudentNumber = String(
      request.data?.studentNumber || "",
    ).trim();
    const deviceId = normalizeDeviceId(request.data?.deviceId);

    if (!/^\d{7}$/.test(targetStudentNumber) || !deviceId) {
      throw new HttpsError(
        "invalid-argument",
        "端末情報が正しくありません。",
      );
    }

    if (request.auth) {
      const authenticatedStudentNumber =
        requireAuthenticatedCareMateStudent(request);
      if (authenticatedStudentNumber !== targetStudentNumber) {
        throw new HttpsError(
          "permission-denied",
          "他の学生の端末状態は確認できません。",
        );
      }
    }

    const result = await deviceSessionStore.checkDeviceLogout(
      targetStudentNumber,
      deviceId,
      Number(request.auth?.token?.auth_time || 0) * 1000,
    );

    return { forceLogout: result.forceLogout === true };
  },
);

exports.listUserLoginDevices = onCall(
  { region: "asia-northeast1", cors: [SITE_ORIGIN] },
  async (request) => {
    await requirePrimaryDeviceAuditAdmin(request);
    const targetStudentNumber = String(
      request.data?.studentNumber || "",
    ).trim();

    if (!/^\d{7}$/.test(targetStudentNumber)) {
      throw new HttpsError("invalid-argument", "学籍番号が正しくありません。");
    }

    return deviceSessionStore.listUserDevices(targetStudentNumber);
  },
);

exports.listDeviceRiskSummaries = onCall(
  { region: "asia-northeast1", cors: [SITE_ORIGIN] },
  async (request) => {
    await requirePrimaryDeviceAuditAdmin(request);
    return { summaries: await deviceSessionStore.listRiskSummaries() };
  },
);

exports.deleteUserLoginDevice = onCall(
  { region: "asia-northeast1", cors: [SITE_ORIGIN] },
  async (request) => {
    await requirePrimaryDeviceAuditAdmin(request);
    const targetStudentNumber = String(
      request.data?.studentNumber || "",
    ).trim();
    const deviceId = normalizeDeviceId(request.data?.deviceId);

    if (!/^\d{7}$/.test(targetStudentNumber) || !deviceId) {
      throw new HttpsError("invalid-argument", "削除対象が正しくありません。");
    }

    return deviceSessionStore.deleteUserDevice(
      targetStudentNumber,
      deviceId,
    );
  },
);

exports.forceLogoutUserDevice = onCall(
  { region: "asia-northeast1", cors: [SITE_ORIGIN] },
  async (request) => {
    await requirePrimaryDeviceAuditAdmin(request);
    const targetStudentNumber = String(
      request.data?.studentNumber || "",
    ).trim();
    const deviceId = normalizeDeviceId(request.data?.deviceId);

    if (!/^\d{7}$/.test(targetStudentNumber) || !deviceId) {
      throw new HttpsError(
        "invalid-argument",
        "ログアウト対象が正しくありません。",
      );
    }

    const result = await deviceSessionStore.requestDeviceLogout(
      targetStudentNumber,
      deviceId,
    );

    if (result.requested !== true) {
      throw new HttpsError(
        "not-found",
        "対象端末の履歴が見つかりません。",
      );
    }

    return result;
  },
);

exports.forceLogoutAllUserDevices = onCall(
  { region: "asia-northeast1", cors: [SITE_ORIGIN] },
  async (request) => {
    await requirePrimaryDeviceAuditAdmin(request);
    const targetStudentNumber = String(
      request.data?.studentNumber || "",
    ).trim();

    if (!/^\d{7}$/.test(targetStudentNumber)) {
      throw new HttpsError(
        "invalid-argument",
        "ログアウト対象が正しくありません。",
      );
    }

    const result = await deviceSessionStore.requestAllDevicesLogout(
      targetStudentNumber,
    );

    try {
      await adminAuth.revokeRefreshTokens(`caremate-${targetStudentNumber}`);
    } catch (error) {
      if (error?.code !== "auth/user-not-found") throw error;
    }

    return result;
  },
);

exports.cleanupStaleLoginDevices = onSchedule(
  {
    region: "asia-northeast1",
    schedule: "every day 04:20",
    timeZone: "Asia/Tokyo",
  },
  async () => {
    const result = await deviceSessionStore.cleanupExpiredRecords();
    console.log("古いログイン端末情報を削除しました", result);

    const realtimeDb = require("./owner_admin.cjs").getDatabase();
    // 新しいジョブを増やさず、既存の日次処理で卒業・退学後30日の保持期限を適用する。
    const now = new Date();
    const snapshot = await db.collection("users")
      .where("scheduledDeleteAt", "<=", now.toISOString())
      .get();
    for (const userDoc of snapshot.docs) {
      if (!isPurgeEligible(userDoc.data(), now.getTime())) continue;
      try {
        await deleteCareMateDataExceptExternalMedia(
          { db, auth: adminAuth, realtimeDb },
          userDoc.id,
        );
        console.log(`卒業・退学後30日を経過したアカウントを削除: ${userDoc.id}`);
      } catch (error) {
        console.error(`アカウント自動削除失敗: ${userDoc.id}`, error);
      }
    }

    const expiredChecks = await db.collection("externalAuthChecks")
      .where("expiresAt", "<=", now)
      .limit(400)
      .get();
    if (!expiredChecks.empty) {
      const batch = db.batch();
      expiredChecks.docs.forEach((document) => batch.delete(document.ref));
      await batch.commit();
      console.log(`期限切れ認証確認履歴を削除: ${expiredChecks.size}件`);
    }


  },
);

// ======================
// 学生ページ認証
// ======================

async function createStudentPageRegistrationProof(studentNumber) {
  if (studentNumber !== "2510044") return "";
  const token = crypto.randomBytes(32).toString("hex");
  await db.collection("registrationVerificationProofs").doc(crypto.createHash("sha256").update(token).digest("hex")).set({studentNumber, expiresAt:new Date(Date.now()+30*60000)});
  return token;
}

exports.verifyStudentPageCredentials = onRequest(
  {
    region: "asia-northeast1",
    timeoutSeconds: 60,
    memory: "1GiB",
    cors: [SITE_ORIGIN],
    secrets: [
      REGISTRATION_TEST_STUDENT_PAGE_ID,
      REGISTRATION_TEST_STUDENT_PAGE_PASSWORD,
    ],
  },

  async (request, response) => {
    if (request.method !== "POST") {
      response.status(405).json({
        verified: false,
        message: "POSTで送信してください。",
      });

      return;
    }

    const studentPageId = String(request.body?.studentPageId || "").trim();

    const studentPagePassword = String(request.body?.studentPagePassword || "");
    const studentNumber = String(request.body?.studentNumber || "").trim();

    if (!studentPageId || !studentPagePassword) {
      response.status(400).json({
        verified: false,
        message: "学生ページIDとパスワードを入力してください。",
      });

      return;
    }

    /*
     * テスト用の値が秘密管理に設定されている場合は、
     * その値と一致したときだけ登録を許可する。
     * 秘密値はレスポンスやログへ一切出さない。
     */
    const testId = REGISTRATION_TEST_STUDENT_PAGE_ID.value();

    const testPassword = REGISTRATION_TEST_STUDENT_PAGE_PASSWORD.value();

    if (testId && testPassword) {
      const verified =
        studentPageId === testId && studentPagePassword === testPassword;
      response.json({
        verified,
        mode: "test",
        registrationVerificationToken: verified
          ? await createStudentPageRegistrationProof(studentNumber)
          : "",
      });

      return;
    }

    let browser;

    try {
      // 大きなブラウザ依存は、この認証確認を実行する時だけ読み込む。
      // 他の関数やデプロイ解析の起動を遅らせない。
      const chromium = require("@sparticuz/chromium");
      const { chromium: playwrightChromium } = require("playwright-core");

      browser = await playwrightChromium.launch({
        args: chromium.args,
        executablePath: await chromium.executablePath(),
        headless: true,
      });

      const context = await browser.newContext();

      const page = await context.newPage();

      await page.goto("https://sums.ac.jp/", {
        waitUntil: "domcontentloaded",
        timeout: 45_000,
      });

      const popupPromise = context.waitForEvent("page");

      await page
        .locator("#cn_01")
        .getByRole("link", { name: "在学生の皆様へ" })
        .click();

      const studentPage = await popupPromise;

      await studentPage.waitForLoadState("domcontentloaded");

      await studentPage
        .getByRole("textbox", { name: "ログインＩＤを入力" })
        .fill(studentPageId);

      await studentPage
        .getByRole("textbox", { name: "パスワードを入力" })
        .fill(studentPagePassword);

      await studentPage.getByRole("button", { name: "Submit" }).click();

      await studentPage.waitForLoadState("networkidle", { timeout: 30_000 });

      const verified =
        (await studentPage
          .getByRole("link", { name: "授業について。" })
          .count()) > 0;

      response.json({
        verified,
        registrationVerificationToken: verified
          ? await createStudentPageRegistrationProof(studentNumber)
          : "",
      });
    } catch (error) {
      console.warn("学生ページ認証失敗:", error?.message || "unknown");

      response.json({ verified: false });
    } finally {
      if (browser) {
        await browser.close();
      }
    }
  },
);

function scheduleDocumentId(user) {
  if (String(user.department || "").trim() === "看護学科") return "ns_yamate";
  if (String(user.major || "").includes("理学療法")) return "pt";
  if (String(user.major || "").includes("作業療法")) return "ot";
  return "";
}

async function sendToUserDevices(
  userId,
  payload,
  { excludeDeviceIds = [], diagnostics = false } = {},
) {
  const [devices,userSnapshot] = await Promise.all([
    db.collection('users').doc(userId).collection('pushSubscriptions').get(),
    db.collection('users').doc(userId).get(),
  ]);
  // Old and device-specific registrations may refer to different iPhones.
  // Always include both formats, deduplicating by endpoint rather than format.
  const targets=require('./push_targets.cjs').collectPushTargets(devices.docs,userSnapshot.data()||{},excludeDeviceIds);

  const results = [];
  for (const device of targets) {
    try {
      let receipt;
      if(diagnostics){receipt=require('../legacy_push_receipts.cjs').receiptPolicy(WEB_PUSH_PRIVATE_KEY.value()).issue(userId);await db.collection('pushTestReceipts').doc(receipt.id).set({studentNumber:userId,status:'sending',createdAt:FieldValue.serverTimestamp(),expiresAt:new Date(receipt.expires)});}
      await webpush.sendNotification(
        device.subscription,
        JSON.stringify({...payload,...(receipt?{receiptToken:receipt.token}:{})}),
        diagnostics ? {TTL:60,urgency:'high'} : undefined,
      );
      if(receipt)await db.collection('pushTestReceipts').doc(receipt.id).set({acceptedAt:FieldValue.serverTimestamp()},{merge:true});
      results.push({ deviceId: device.deviceId, result: "sent" });
    } catch (error) {
      if (error?.statusCode === 404 || error?.statusCode === 410) {
        await device.ref?.delete();
      }
      results.push({
        deviceId: device.deviceId,
        result: "failed",
        statusCode: error?.statusCode || null,
      });
    }
  }
  return results;
}

// Push権限は許可済みなのにホームで未登録判定になる端末向けの本人確認。
// 学籍番号はクライアント入力を使わず、認証トークンから確定する。
exports.confirmPushNotificationWorking = onCall(
  { region: "asia-northeast1", cors: [SITE_ORIGIN] },
  async (request) => {
    const studentNumber = requireAuthenticatedCareMateStudent(request);
    await db.collection("users").doc(studentNumber).set(
      {
        pushSelfReportedWorking: true,
        pushSelfReportedAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );
    return { ok: true };
  },
);

// 押した本人のCareMateアカウントにだけ送る。短時間の連打もサーバー側で抑止する。
exports.sendMyPushTestNotification = onCall(
  {
    region: "asia-northeast1",
    cors: [SITE_ORIGIN],
    secrets: [WEB_PUSH_PUBLIC_KEY, WEB_PUSH_PRIVATE_KEY],
  },
  async (request) => {
    const studentNumber = requireAuthenticatedCareMateStudent(request);
    const userRef = db.collection("users").doc(studentNumber);
    const now = Date.now();
    await db.runTransaction(async (transaction) => {
      const snapshot = await transaction.get(userRef);
      const previous = snapshot.data()?.lastSelfPushTestAt?.toDate?.()?.getTime?.() || 0;
      if (now - previous < 30_000) {
        throw new HttpsError(
          "resource-exhausted",
          "テスト通知は30秒ほど待ってから再度お試しください。",
        );
      }
      transaction.set(userRef, {
        lastSelfPushTestAt: FieldValue.serverTimestamp(),
      }, { merge: true });
    });

    webpush.setVapidDetails(
      "mailto:caremate.app.notice@gmail.com",
      WEB_PUSH_PUBLIC_KEY.value(),
      WEB_PUSH_PRIVATE_KEY.value(),
    );
    const results = await sendToUserDevices(studentNumber, {
      title: "CareMate テスト通知",
      body: "正常にPush通知を受信できています。",
      icon: `${SITE_URL}/icon-192.png`,
      badge: `${SITE_URL}/icon-192.png`,
      url: `${SITE_URL}/index.html`,
      type: "push-test",
      studentNumber,
      tag: `caremate-test-${Date.now()}`,
    }, {diagnostics:true});
    const sentCount = results.filter((item) => item.result === "sent").length;
    return { ok: sentCount > 0, sentCount, targetCount: results.length };
  },
);

// 端末を開いていない学生のホーム画面アイコンは正確に判定できないため、
// 旧判定APIは安全のため無効化する。
exports.notifyStudentsNeedingAppReinstall = onCall(
  { region: "asia-northeast1", cors: [SITE_ORIGIN] },
  async () => {
    throw new HttpsError(
      "failed-precondition",
      "再インストール対象を正確に判定できないため、この通知機能は無効です。",
    );
  },
);

// 2510044が設定した月額アラートを1日1回確認する。
// 同じ月・同じ金額では重複通知せず、未設定時は外部請求データを照会しない。
exports.sendCalendarReminders = onSchedule(
  {
    schedule: "every 5 minutes",
    timeZone: "Asia/Tokyo",
    region: "asia-northeast1",
    timeoutSeconds: 180,
    secrets: [WEB_PUSH_PUBLIC_KEY, WEB_PUSH_PRIVATE_KEY],
  },
  async () => {
    webpush.setVapidDetails(
      "mailto:kidokohei.shonaniryo2517027@gmail.com",
      WEB_PUSH_PUBLIC_KEY.value(),
      WEB_PUSH_PRIVATE_KEY.value(),
    );
    const now = new Date();
    const earliest = new Date(now.getTime() - 30 * 60000);
    const latest = new Date(now.getTime() + 1440 * 60000);
    const [users, personal, shared] = await Promise.all([
      db.collection("users").get(),
      db.collection("calendarEvents").where("startAt", ">=", earliest).where("startAt", "<=", latest).get(),
      db.collection("calendarSharedEvents").where("startAt", ">=", earliest).where("startAt", "<=", latest).get(),
    ]);
    const pending = [];
    function queue(userId, kind, id, item, url, minutes) {
      for (const advance of reminderMinutes(minutes)) {
        if (!isReminderDue(item.startAt || item.deadlineAt, advance, now)) continue;
        pending.push({ userId, kind, id, item, url, advance });
      }
    }
    for (const event of personal.docs) {
      const item = event.data();
      if (users.docs.some((user) => user.id === item.ownerId)) {
        queue(item.ownerId, "personal", event.id, item, `${SITE_URL}/calendar.html`, item.reminderMinutes);
      }
    }
    for (const user of users.docs) {
      for (const event of shared.docs) {
        const item = event.data();
        if (matchesAudience(item, user.data() || {})) {
          queue(user.id, "shared", event.id, item, `${SITE_URL}/calendar.html`, item.reminderMinutes);
        }
      }
    }
    // 課題は本人が通知を選んだ項目だけを参照する。過去の課題履歴は削除しない。
    await Promise.all(users.docs.map(async (user) => {
      const preferences = await db.collection("calendarReminderPreferences").doc(user.id).collection("items").get();
      for (const preference of preferences.docs) {
        const minutes = reminderMinutes(preference.data().reminderMinutes);
        if (!minutes.length) continue;
        const archived = await db.collection("calendarAssignments").doc(user.id).collection("items").doc(preference.id).get();
        if (archived.exists) queue(user.id, "assignment", preference.id, archived.data(),
          `${SITE_URL}/assignments.html`, minutes);
      }
    }));
    for (let index = 0; index < pending.length; index += 10) {
      const batch = pending.slice(index, index + 10);
      const results = await Promise.allSettled(batch.map(async ({ userId, kind, id, item, url, advance }) => {
        const start = (item.startAt || item.deadlineAt)?.toDate?.() || new Date(item.startAt || item.deadlineAt);
        const key = crypto.createHash("sha256").update(`${userId}|${kind}|${id}|${advance}|${start.getTime()}`).digest("hex");
        const ref = db.collection("calendarReminderDispatches").doc(key);
        try {
          await ref.create({ userId, kind, eventId: id, advance, createdAt: now,
            expiresAt: new Date(now.getTime() + 45 * 86400000) });
        } catch (error) {
          if (error.code === 6 || error.code === "already-exists") return;
          throw error;
        }
        try {
          const prefix = advance === 1440 ? "明日" : advance === 60 ? "1時間後" : advance === 10 ? "10分後" : "まもなく";
          const results = await sendToUserDevices(userId, {
            title: `📅 ${item.title || "予定"}`,
            body: `${prefix}です${item.course ? `（${item.course}）` : ""}`,
            url,
            tag: `calendar-${key}`,
          });
          if (results.some((result) => result.result === "sent")) {
            await ref.update({ sentAt: new Date(), results });
          } else {
            await ref.delete();
          }
        } catch (error) {
          await ref.delete();
          throw error;
        }
      }));
      results.forEach((result) => { if (result.status === "rejected") console.error("カレンダー通知失敗", result.reason); });
    }
    // 送達記録は重複防止用。45日経過分だけ少量ずつ整理する。
    if (now.getUTCHours() === 18 && now.getUTCMinutes() < 5) {
      const expired = await db.collection("calendarReminderDispatches")
        .where("expiresAt", "<=", now).limit(200).get();
      await Promise.all(expired.docs.map((item) => item.ref.delete()));
    }
  },
);

function attendanceDeadline(date, time, extraMinutes) {
  const base = new Date(`${date}T${time}:00+09:00`);
  if (Number.isNaN(base.getTime())) return null;
  return new Date(base.getTime() + extraMinutes * 60 * 1000);
}

/*
 * 開始・終了いずれかの打刻期限を過ぎた未打刻記録を、
 * サーバー側でも欠席として確定する。画面を開かなくても
 * 今日の集計と管理画面が同じ状態になるようにする。
 */
async function finalizeExpiredAttendanceRecords(
  userDoc,
  date,
  now = new Date(),
) {
  const snapshot = await userDoc.ref
    .collection("attendanceRecords")
    .where("date", "==", date)
    .get();
  const updates = [];

  for (const recordDoc of snapshot.docs) {
    const record = recordDoc.data() || {};
    if (
      record.absenceTapped ||
      record.manualEdited ||
      record.endStampedAt ||
      record.endKind
    )
      continue;

    const startDeadline = attendanceDeadline(record.date, record.startTime, 30);
    const endDeadline = attendanceDeadline(record.date, record.endTime, 10);
    const hasStart = Boolean(
      record.startStampedAt || record.startClientAt || record.startKind,
    );
    const expired = !hasStart
      ? startDeadline && now > startDeadline
      : endDeadline && now > endDeadline;

    if (!expired) continue;

    updates.push(
      recordDoc.ref.update({
        status: "absent",
        finalLabel: "欠席",
        finalized: true,
        autoFinalizedReason: hasStart
          ? "end_stamp_expired"
          : "start_stamp_expired",
        autoFinalizedAt: now,
        updatedAt: now,
      }),
    );
  }

  await Promise.all(updates);
}

function tokyoParts(now = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Tokyo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(now)
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, part.value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    minutes: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

function timeMinutes(value) {
  const [hour, minute] = String(value || "")
    .split(":")
    .map(Number);
  return Number.isFinite(hour) && Number.isFinite(minute)
    ? hour * 60 + minute
    : -1;
}

const CLASS_SELECTION_NONE = "__NONE__";

function normalizePeriodNumber(value) {
  const match = String(value || "")
    .normalize("NFKC")
    .match(/\d+/);

  return match ? Number(match[0]) : 0;
}

function toHalfWidthAlphabet(value) {
  return String(value || "").replace(/[Ａ-Ｚａ-ｚ]/g, (character) =>
    String.fromCharCode(character.charCodeAt(0) - 0xfee0),
  );
}

function extractClassGroups(value) {
  if (!value) {
    return [];
  }

  const original = toHalfWidthAlphabet(String(value)).toUpperCase().trim();

  if (/^(全員|共通|合同|指定なし|なし|ALL)$/i.test(original)) {
    return [];
  }

  const text = original
    .replaceAll("クラス", "")
    .replaceAll("組", "")
    .replaceAll("班", "")
    .trim();

  if (!text) {
    return [];
  }

  const groups = [];

  /*
    A-D
    A〜D
    A～D
    */

  for (const match of text.matchAll(/([A-Z])\s*[-–—〜～]\s*([A-Z])/g)) {
    const start = match[1].charCodeAt(0);

    const end = match[2].charCodeAt(0);

    if (start <= end) {
      for (let code = start; code <= end; code++) {
        groups.push(String.fromCharCode(code));
      }
    }
  }

  /*
    Aクラス
    A/B
    A・B
    A,B
    */

  groups.push(...(text.match(/[A-Z]/g) || []));

  return [...new Set(groups)].sort();
}

function createClassSelectionKey(subject, date, period) {
  return (
    `${String(subject || "").trim()}_` +
    `${date}_` +
    `${normalizePeriodNumber(period)}`
  );
}

function normalizeClassSelection(value) {
  if (value && typeof value === "object") {
    return normalizeClassSelection(
      value.classGroup || value.class || value.value,
    );
  }

  const raw = String(value || "").trim();

  if (raw === CLASS_SELECTION_NONE) {
    return CLASS_SELECTION_NONE;
  }

  return extractClassGroups(raw)[0] || "";
}

function resolveClassSelection(selections, subject, date, period) {
  const fixed = selections?.__fixedSubjects?.[String(subject || "").normalize("NFKC").replace(/\s+/g, "")];
  if (fixed) return normalizeClassSelection(fixed);
  const daily = selections?.[`${subject}_${date}`];
  if (daily) return normalizeClassSelection(daily);
  const periodNumber = normalizePeriodNumber(period);

  /*
    新形式を最優先。
    下は過去データ互換。
    */

  const keys = [
    createClassSelectionKey(subject, date, periodNumber),

    `${subject}_${date}_${periodNumber}限`,

    `${date}_${subject}_${periodNumber}`,
  ];

  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(selections || {}, key)) {
      continue;
    }

    const selected = normalizeClassSelection(selections[key]);

    if (selected) {
      return selected;
    }
  }

  return "";
}

function mergeScheduleRows(rows, preferred) {
  if (!rows.length) {
    return null;
  }

  const merged = {
    ...rows[0],

    ...(preferred || {}),
  };

  const fields = [
    "subjectId",
    "subjectKey",
    "startTime",
    "endTime",
    "teacher",
    "building",
    "room",
    "testId",
  ];

  for (const field of fields) {
    if (String(merged[field] || "").trim()) {
      continue;
    }

    const row = rows.find((item) => String(item[field] || "").trim());

    if (row) {
      merged[field] = row[field];
    }
  }

  return merged;
}

async function sendClassSelectionNotification(
  userDoc,
  { date, subject, period, options },
) {
  const normalizedSubject = normalizeCourseName(subject);

  const dispatchId =
    `${userDoc.id}_` +
    `${date}_` +
    `${period}_` +
    `${encodeURIComponent(normalizedSubject || subject)}_class_selection`;

  const dispatchRef = db
    .collection("classSelectionNotificationDispatches")
    .doc(dispatchId);

  let claimed = false;

  await db.runTransaction(async (transaction) => {
    const existing = await transaction.get(dispatchRef);

    /*
            同じ日・科目・時限について
            1回だけ通知
            */

    if (existing.exists) {
      return;
    }

    transaction.create(dispatchRef, {
      userId: userDoc.id,

      date,

      subject,

      period,

      options,

      createdAt: new Date(),
    });

    claimed = true;
  });

  if (!claimed) {
    return;
  }

  const optionText = options.map((value) => `${value}クラス`).join("・");

  const query = new URLSearchParams({
    classSelection: "1",
    date,
    subject,
    period: String(period),
  }).toString();

  const payload = {
    title: "🏫 クラス選択が必要です",

    body:
      `${subject}（${period}限）でクラス分けがあります。` +
      `${optionText}・クラスなし から選択してください。`,

    url: `${SITE_URL}/index.html?${query}`,

    tag: `class-selection-${date}-${period}-${encodeURIComponent(subject)}`,
  };

  const results = await sendToUserDevices(userDoc.id, payload);

  await dispatchRef.update({
    results,
    sentAt: new Date(),
  });
}

// 個人時間割（公式PDF×履修科目）からだけ出席・退席通知を生成する。
async function processAttendanceNotifications() {
  webpush.setVapidDetails(
    "mailto:kidokohei.shonaniryo2517027@gmail.com",
    WEB_PUSH_PUBLIC_KEY.value(),
    WEB_PUSH_PRIVATE_KEY.value(),
  );
  const realClock = tokyoParts();
  const scheduleCache = new Map();
  const appSettings =
    (await db.collection("system").doc("app").get()).data() || {};
  const attendanceOverrides = appSettings.attendanceOverrides || {};
  const users = await db.collection("users").get();

  const processUser = async (userDoc) => {
    const user = userDoc.data() || {};
    await finalizeExpiredAttendanceRecords(userDoc, realClock.date);
    const testClock = user.attendanceTestClock || {};
    const testClockActive =
      userDoc.id === "2510044" &&
      testClock.enabled === true &&
      /^\d{4}-\d{2}-\d{2}$/.test(testClock.date || "") &&
      /^\d{2}:\d{2}$/.test(testClock.time || "") &&
      Date.parse(testClock.expiresAt || "") > Date.now();
    const clock = testClockActive
      ? {
          date: testClock.date,
          minutes: timeMinutes(testClock.time),
          test: true,
        }
      : realClock;
    const scheduleId = scheduleDocumentId(user);
    if (!scheduleId) return;
    if (!scheduleCache.has(scheduleId)) {
      scheduleCache.set(
        scheduleId,
        db.collection("schedule").doc(scheduleId).get().then(
          (snapshot) => snapshot.data() || {},
        ),
      );
    }
    const scheduleData = await scheduleCache.get(scheduleId);
    const enrolledSnap = await userDoc.ref.collection("enrolledSubjects").get();
    const enrolled = new Set();
    enrolledSnap.docs.forEach((doc) => {
      const item = doc.data();
      if (item.status === "removed") return;
      [doc.id, item.name, item.subjectKey, item.subjectId].forEach((value) => {
        const normalized = normalizeCourseName(value);
        if (normalized) enrolled.add(normalized);
      });
    });
    if (!enrolled.size) return;

    const day = (scheduleData.allDays || []).find(
      (item) => item.date === clock.date,
    );
    const schedules = [...(day?.schedules || [])];
    const notificationTest = user.attendanceNotificationTest || {};
    const notificationTestLectures = Array.isArray(notificationTest.lectures)
      ? notificationTest.lectures
      : [notificationTest];
    const notificationTestActive =
      userDoc.id === "2510044" &&
      notificationTest.enabled === true &&
      notificationTest.date === realClock.date &&
      Date.parse(notificationTest.expiresAt || "") > Date.now() &&
      notificationTestLectures.some((test) =>
        enrolled.has(normalizeCourseName(test.subject)),
      );
    if (notificationTestActive) {
      for (const test of notificationTestLectures) {
        if (!enrolled.has(normalizeCourseName(test.subject))) continue;
        schedules.push({
          subject: test.subject,
          grade: user.grade || "",
          period: test.period || 1,
          classGroup: test.classGroup || "",
          startTime: test.startTime,
          endTime: test.endTime,
          attendanceNotificationTest: true,
          testId: `${notificationTest.testId || "today"}_${test.period}_${test.classGroup || "all"}`,
        });
      }
    }

    const grade = normalizeGrade(user.grade);

    const classSelections = effectiveClassSelections(user);

    /*
        まず

        ・履修済み
        ・本人の学年

        だけにする。
        */

    const eligibleSchedules = schedules.filter((item) => {
      if (!enrolled.has(normalizeCourseName(item.subject))) {
        return false;
      }

      const itemGrade = normalizeGrade(item.grade);

      if (grade && itemGrade && itemGrade !== grade) {
        return false;
      }

      return true;
    });

    /*
        日付 × 科目 × 時限
        で講義をまとめる。

        同じ科目・同じ時限の
        A/B/Cクラスを1つの選択単位にする。
        */

    const lectureGroups = new Map();

    for (const rawItem of eligibleSchedules) {
      const subject = String(rawItem.subject || "").trim();

      const periodNumber = normalizePeriodNumber(rawItem.period);

      if (!subject || !periodNumber) {
        continue;
      }

      const lectureKey = `${clock.date}|${subject}|${periodNumber}`;

      if (!lectureGroups.has(lectureKey)) {
        lectureGroups.set(lectureKey, {
          date: clock.date,

          subject,

          period: periodNumber,

          rows: [],

          options: new Set(),
        });
      }

      const lectureGroup = lectureGroups.get(lectureKey);

      lectureGroup.rows.push(rawItem);

      extractClassGroups(rawItem.classGroup).forEach((value) =>
        lectureGroup.options.add(value),
      );
    }

    /*
        各「日付 × 科目 × 時限」を判定
        */

    for (const lectureGroup of lectureGroups.values()) {
      const options = [...lectureGroup.options].sort();

      const selectedClass = resolveClassSelection(
        classSelections,

        lectureGroup.subject,

        lectureGroup.date,

        lectureGroup.period,
      );

      /*
            classGroupが書かれている講義。

            候補がAだけでも
            クラス選択必須。
            */

      if (options.length > 0 && !selectedClass) {
        /*
                出席・退席通知はまだ送らない。

                先に
                「クラスを選んでください」
                Pushを送る。
                */

        await sendClassSelectionNotification(userDoc, {
          date: lectureGroup.date,

          subject: lectureGroup.subject,

          period: lectureGroup.period,

          options,
        });

        continue;
      }

      /*
            「クラスなし」

            → 本人は今日この講義を受けない。

            出席通知も退席通知も送らない。
            */

      if (selectedClass === CLASS_SELECTION_NONE) {
        continue;
      }

      let matchingRows = lectureGroup.rows;

      /*
            クラス分けされている場合は
            選択されたクラスだけ残す。
            */

      if (options.length > 0) {
        matchingRows = lectureGroup.rows.filter((row) => {
          const rowGroups = extractClassGroups(row.classGroup);

          /*
                            classGroupなしの補助情報行
                            */

          if (rowGroups.length === 0) {
            return true;
          }

          return rowGroups.includes(selectedClass);
        });
      }

      if (!matchingRows.length) {
        continue;
      }

      /*
            選択クラスの行を優先
            */

      const preferred =
        matchingRows.find((row) =>
          extractClassGroups(row.classGroup).includes(selectedClass),
        ) || matchingRows[0];

      const item = mergeScheduleRows(matchingRows, preferred);

      if (!item) {
        continue;
      }

      const periodNumber = lectureGroup.period;

      /*
            通知テストの場合は
            テスト専用scheduleIdを使う。
            */

      const recordScheduleId = item.attendanceNotificationTest
        ? `${scheduleId}_test_${item.testId}`
        : scheduleId;

      const recordId = slotId(
        recordScheduleId,
        clock.date,
        periodNumber,
        lectureGroup.subject,
      );

      const override = attendanceOverrides[recordId] || {};

      const defaults = PERIOD_TIMES[periodNumber] || {};

      const startTime =
        override.startTime || item.startTime || defaults.startTime;

      const endTime = override.endTime || item.endTime || defaults.endTime;

      if (!startTime || !endTime) {
        continue;
      }

      /*
            選択済みクラスを通知・打刻側へ渡す。

            クラス指定なしなら空欄。
            */

      const group = options.length > 0 ? selectedClass : "";

      const notificationType = attendanceNotificationType(
        clock.minutes,
        timeMinutes(startTime),
        timeMinutes(endTime),
      );

      if (!notificationType) {
        continue;
      }

      /*
             学生画面が保存する attendanceRecords を確認する。
             定時前に終了打刻済みなら、終了5分前通知は送らない。
            */
      const recordSnapshots = await userDoc.ref
        .collection("attendanceRecords")
        .where("date", "==", clock.date)
        .get();

      const record = recordSnapshots.docs.find((snapshot) => {
        const data = snapshot.data() || {};

        return (
          Number(data.period) === periodNumber &&
          data.subject === lectureGroup.subject &&
          Boolean(data.attendanceNotificationTest) ===
            Boolean(item.attendanceNotificationTest) &&
          (!item.attendanceNotificationTest || data.testId === item.testId)
        );
      });

      if (
        record &&
        (notificationType === "arrival" ||
          record.data().endStampedAt ||
          record.data().endKind)
      ) {
        continue;
      }

      const dispatchId =
        `${userDoc.id}_` +
        `${recordId}_` +
        `${notificationType}_` +
        `${encodeURIComponent(group || "all")}`;

      const dispatchRef = db
        .collection("attendanceNotificationDispatches")
        .doc(dispatchId);

      let claimed = false;
      let previousResults = [];

      await db.runTransaction(async (transaction) => {
        const existing = await transaction.get(dispatchRef);

        if (existing.exists) {
          const previous = existing.data() || {};
          previousResults = Array.isArray(previous.results)
            ? previous.results
            : [];
          const lastAttemptAt =
            previous.claimedAt?.toMillis?.() ||
            previous.createdAt?.toMillis?.() ||
            0;
          if (!canRetryAttendanceDispatch(previousResults, lastAttemptAt, Date.now())) {
            return;
          }

          transaction.update(dispatchRef, {
            claimedAt: new Date(),
            attemptCount: FieldValue.increment(1),
          });
          claimed = true;
          return;
        }

        transaction.create(dispatchRef, {
          userId: userDoc.id,

          recordId,

          notificationType,

          group,

          testClock: clock.test === true,

          evaluatedDate: clock.date,

          evaluatedMinutes: clock.minutes,

          createdAt: new Date(),
          claimedAt: new Date(),
          attemptCount: 1,
        });

        claimed = true;
      });

      if (!claimed) {
        continue;
      }

      const query = new URLSearchParams({
        action: notificationType,

        recordId,

        scheduleId: recordScheduleId,

        date: clock.date,

        period: String(periodNumber),

        subject: lectureGroup.subject,

        classGroup: group,

        startTime,

        endTime,

        /*
                     テストの開始・終了打刻を同じ記録へ保存するため、
                     通知URLにもテストIDを渡す。
                    */
        testId: item.testId || "",

        notificationTest: item.attendanceNotificationTest ? "1" : "",
      }).toString();

      const label = group ? `（${group}クラス）` : "";

      const payload =
        notificationType === "arrival"
          ? {
              title: `📚 出席確認 ${label}`,

              body: `${lectureGroup.subject}：出席または欠席を選択してください`,

              url: `${SITE_URL}/attendance_check.html?${query}`,

              tag: `attendance-${recordId}-${encodeURIComponent(
                group || "all",
              )}`,
            }
          : {
              title: `🚪 退席確認 ${label}`,

              body: `${lectureGroup.subject}：退席または早退を選択してください`,

              url: `${SITE_URL}/attendance_check.html?${query}`,

              tag: `departure-${recordId}`,
            };

      const sentResults = previousResults.filter(
        (result) => result.result === "sent",
      );
      const attemptedResults = await sendToUserDevices(userDoc.id, payload, {
        excludeDeviceIds: sentResults.map((result) => result.deviceId),
      });
      const results = [...sentResults, ...attemptedResults];

      await dispatchRef.update({
        results,
        sentAt: new Date(),
      });

      /*
            テスト通知の場合は
            結果をユーザーdocへ保存
            */

      if (item.attendanceNotificationTest) {
        const testUpdate = {
          "attendanceNotificationTest.lastSentAt": new Date(),

          "attendanceNotificationTest.lastResults": results,
        };

        /*
         * テスト表示は、退席通知を送った瞬間から20分後に消す。
         */
        if (notificationType === "departure") {
          testUpdate["attendanceNotificationTest.departureSentAt"] = new Date();
        }

        await userDoc.ref.update(testUpdate);
      }
    }
  };

  // 学生ごとの通信を並行させ、後続学生の通知が予定時刻を過ぎないようにする。
  // 1人の処理失敗も他の学生へ波及させない。
  for (let index = 0; index < users.docs.length; index += 6) {
    const batch = users.docs.slice(index, index + 6);
    const outcomes = await Promise.allSettled(batch.map(processUser));
    outcomes.forEach((outcome, offset) => {
      if (outcome.status === "rejected") {
        console.error(
          `出席通知処理失敗: ${batch[offset].id}`,
          outcome.reason,
        );
      }
    });
  }
}

exports.sendAttendanceNotifications = onSchedule(
  {
    schedule: "* * * * *",
    timeZone: "Asia/Tokyo",
    region: "asia-northeast1",
    timeoutSeconds: 180,
    secrets: [WEB_PUSH_PUBLIC_KEY, WEB_PUSH_PRIVATE_KEY],
  },
  processAttendanceNotifications,
);

// ======================
// 出席通知テスト
// 2510044だけに送信
// ======================

const { officialStartDate, statusRetentionDate } = require("./academic_lifecycle.js");

// 年度末確認は反映予定日まで回答だけを保存し、以降は未回答者の分を毎日適用する。
exports.applyAnnualTransitions = onSchedule(
  {
    schedule: "0 2 * * *",
    timeZone: "Asia/Tokyo",
    region: "asia-northeast1",
  },
  async () => {
    const systemRef = db.collection("system").doc("app");
    const systemSnap = await systemRef.get();
    const transition = systemSnap.data()?.annualTransition;

    // 受付を停止しても、停止前に本人が確定した回答は予定日に反映する。
    if (!transition?.activationDate) return;

    const dateParts = new Intl.DateTimeFormat("en", {
      timeZone: "Asia/Tokyo",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date());
    const part = (type) => dateParts.find((item) => item.type === type)?.value;
    const japanToday = `${part("year")}-${part("month")}-${part("day")}`;

    if (String(transition.activationDate) > japanToday) return;

    const academicYear = Number(transition.academicYear);

    if (!Number.isInteger(academicYear)) {
      console.error("年度末確認の年度が不正です", transition);
      return;
    }

    const usersSnap = await db.collection("users").get();
    const commits = [];
    let batch = db.batch();
    let operations = 0;
    let appliedCount = 0;

    for (const userDoc of usersSnap.docs) {
      const user = userDoc.data();
      const response = user.annualTransitionResponse;

      if (
        Number(response?.academicYear) !== academicYear ||
        response?.decisionVersion !== 2 ||
        !["promote", "repeat", "graduate", "withdraw", "leave"].includes(
          response?.action,
        ) ||
        Number(user.annualProgression?.academicYear) === academicYear
      )
        continue;

      if ((!response.recommendedAction || response.action !== response.recommendedAction) &&
          !String(response.overrideReason || "").trim()) continue;

      const grade = Number(String(user.grade || "").replace("年", ""));
      const action = response.action;
      const entry = {
        academicYear,
        action,
        leaveStartDate: action === "leave" ? response.leaveStartDate : null,
        effectiveDate: ["graduate", "withdraw"].includes(action) ? response.effectiveDate : null,
        appliedAt: new Date().toISOString(),
        source: "student_annual_transition",
      };
      const changes = {
        annualProgression: entry,
        academicProgressionHistory: FieldValue.arrayUnion(entry),
        annualTransitionAppliedAt: new Date().toISOString(),
        updatedAt: FieldValue.serverTimestamp(),
      };

      if (
        action === "promote" &&
        Number.isInteger(grade) &&
        grade >= 1 &&
        grade < 4
      ) {
        changes.grade = String(user.grade).includes("年")
          ? `${grade + 1}年`
          : String(grade + 1);
        changes.academicStatus = "active";
      } else if (action === "repeat") {
        changes.academicStatus = "repeat";
      } else if (action === "leave") {
        const leaveSince = officialStartDate(response.leaveStartDate);
        if (!leaveSince) continue;
        changes.academicStatus = "leave";
        changes.leaveSince = leaveSince;
        changes.leaveStartDate = response.leaveStartDate;
        changes.leaveAcademicYear = academicYear + 1;
        changes.leaveSemester = "前期";
      } else if (action === "graduate" && grade === 4) {
        const retention = statusRetentionDate(response.effectiveDate);
        if (!retention) continue;
        changes.academicStatus = "graduated";
        changes.graduatedAt = retention.officialAt;
        changes.scheduledDeleteAt = retention.deleteAt;
        changes.deletionLifecycleVersion = 1;
      } else if (action === "withdraw") {
        const retention = statusRetentionDate(response.effectiveDate);
        if (!retention) continue;
        changes.academicStatus = "withdrawn";
        changes.withdrawnAt = retention.officialAt;
        changes.scheduledDeleteAt = retention.deleteAt;
        changes.deletionLifecycleVersion = 1;
      } else continue;

      // 回答の変更と同時に反映処理が走っても、古い回答を適用しない。
      batch.update(userDoc.ref, changes, { lastUpdateTime: userDoc.updateTime });
      operations += 1;
      appliedCount += 1;

      if (operations === 450) {
        commits.push(batch.commit());
        batch = db.batch();
        operations = 0;
      }
    }

    if (operations > 0) commits.push(batch.commit());

    await Promise.all(commits);

    await systemRef.update({
      "annualTransition.appliedAt": new Date().toISOString(),
      "annualTransition.appliedCount": FieldValue.increment(appliedCount),
      updatedAt: FieldValue.serverTimestamp(),
    });

    console.log(
      `年度末確認を反映しました: ${academicYear}年度 ${appliedCount}件（未回答者のため受付継続）`,
    );
  },
);

exports.sendAttendanceTest = onRequest(
  {
    secrets: [WEB_PUSH_PUBLIC_KEY, WEB_PUSH_PRIVATE_KEY],
  },

  async (request, response) => {
    try {
      const studentNumber = "2510044";

      webpush.setVapidDetails(
        "mailto:kidokohei.shonaniryo2517027@gmail.com",
        WEB_PUSH_PUBLIC_KEY.value(),
        WEB_PUSH_PRIVATE_KEY.value(),
      );

      const payload = {
        title: "📅 出席打刻テスト",

        body: "成人看護学 打刻可能時間です\n出席しますか？",

        url: "https://doko2517027-bit.github.io/university-notifier-web/index.html?attendance=1&subject=成人看護学",
      };

      const results = await sendToUserDevices(studentNumber, payload);

      if (!results.length) {
        response.status(400).json({
          message: "通知を受け取れる登録端末がありません",
          results,
        });

        return;
      }

      response.json({
        message: "端末別Web Push送信完了",
        results,
      });
    } catch (error) {
      console.error("標準Web Push送信エラー:", error);

      response.status(500).send(error.message || "通知送信に失敗しました");
    }
  },
);

// ======================
// 出席確認待ちを管理者へ通知
// ======================

exports.notifyAttendanceReviewRequired = onDocumentUpdated(
  {
    document: "users/{studentNumber}/attendanceRecords/{recordId}",

    region: "asia-northeast1",

    secrets: [WEB_PUSH_PUBLIC_KEY, WEB_PUSH_PRIVATE_KEY],
  },

  async (event) => {
    const before = event.data.before.data() || {};

    const after = event.data.after.data() || {};

    if (
      after.earlyEndReviewRequired !== true ||
      after.earlyEndReviewStatus !== "pending" ||
      before.earlyEndReviewStatus === "pending"
    ) {
      return;
    }

    webpush.setVapidDetails(
      "mailto:kidokohei.shonaniryo2517027@gmail.com",
      WEB_PUSH_PUBLIC_KEY.value(),
      WEB_PUSH_PRIVATE_KEY.value(),
    );

    const payload = {
      title: "⚠️ 出席確認待ち",

      body:
        `${after.studentNumber || event.params.studentNumber}：` +
        `${after.subject || "科目未設定"} の確認が必要です`,

      url: `${SITE_URL}/attendance_admin.html`,
    };

    const admins = await db.collection("admins").get();

    await Promise.all(
      admins.docs.map((admin) => sendToUserDevices(admin.id, payload)),
    );
  },
);

// ======================
// テスト問題の答え違い報告
// 管理者全員へWeb Pushを送信
// ======================

exports.notifyQuestionAnswerReport = onDocumentCreated(
  {
    document: "reports/{reportId}",
    region: "asia-northeast1",
    secrets: [WEB_PUSH_PUBLIC_KEY, WEB_PUSH_PRIVATE_KEY],
  },

  async (event) => {
    const snapshot = event.data;

    if (!snapshot) {
      return;
    }

    const report = snapshot.data();

    if (report.type !== "questionAnswer") {
      return;
    }

    webpush.setVapidDetails(
      "mailto:kidokohei.shonaniryo2517027@gmail.com",
      WEB_PUSH_PUBLIC_KEY.value(),
      WEB_PUSH_PRIVATE_KEY.value(),
    );

    const adminSnapshot = await db.collection("admins").get();

    const payload = JSON.stringify({
      title: "⚠️ テスト問題の答え違い報告",
      body:
        `${report.questionType || "問題"}：` +
        `${String(report.question || "").slice(0, 80)}`,
      url: "https://doko2517027-bit.github.io/university-notifier-web/admin.html",
    });

    const notificationTargets = [];

    for (const adminDoc of adminSnapshot.docs) {
      const userRef = db.collection("users").doc(adminDoc.id);
      const deviceSnapshot = await userRef
        .collection("pushSubscriptions")
        .get();
      const seenEndpoints = new Set();

      for (const deviceDoc of deviceSnapshot.docs) {
        const subscription = deviceDoc.data();

        if (
          subscription?.endpoint &&
          !seenEndpoints.has(subscription.endpoint)
        ) {
          seenEndpoints.add(subscription.endpoint);
          notificationTargets.push({
            adminId: adminDoc.id,
            deviceId: deviceDoc.id,
            subscription,
            deviceRef: deviceDoc.ref,
          });
        }
      }

      // 端末別データがまだない利用者は旧形式を利用する。
      if (
        notificationTargets.every((target) => target.adminId !== adminDoc.id)
      ) {
        const userSnapshot = await userRef.get();
        const legacySubscription =
          userSnapshot.data()?.pushSubscription ||
          userSnapshot.data()?.subscription;

        if (legacySubscription?.endpoint) {
          notificationTargets.push({
            adminId: adminDoc.id,
            deviceId: "legacy",
            subscription: legacySubscription,
            deviceRef: null,
          });
        }
      }
    }

    const results = await Promise.all(
      notificationTargets.map(async (target) => {
        const { adminId, deviceId, subscription, deviceRef } = target;

        if (
          !subscription?.endpoint ||
          !subscription?.keys?.p256dh ||
          !subscription?.keys?.auth
        ) {
          return {
            adminId,
            deviceId,
            result: "invalid",
          };
        }

        try {
          await webpush.sendNotification(subscription, payload);
          return { adminId, deviceId, result: "sent" };
        } catch (error) {
          const statusCode = error?.statusCode || null;

          if (deviceRef && (statusCode === 404 || statusCode === 410)) {
            await deviceRef.delete();
          }

          return {
            adminId,
            deviceId,
            result:
              statusCode === 404 || statusCode === 410 ? "expired" : "failed",
            statusCode,
          };
        }
      }),
    );

    await snapshot.ref.update({
      notificationSentAt: new Date(),
      notificationResults: results,
    });
  },
);

// ======================
// CareMate お知らせの即時通知
// ======================

// Invoked only by the protected owner notification runner.
exports.checkOwnerActiveMail = {run: () => require("./owner_mail.cjs").checkOwnerMail({db,FieldValue,sendToUserDevices})};
