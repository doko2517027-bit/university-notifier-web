const PERIOD_TIMES = Object.freeze({
  1: { startTime: "09:00", endTime: "10:30" },
  2: { startTime: "10:40", endTime: "12:10" },
  3: { startTime: "13:00", endTime: "14:30" },
  4: { startTime: "14:40", endTime: "16:10" },
  5: { startTime: "16:20", endTime: "17:50" },
});

function effectiveClassSelections(user = {}) {
  const selections = user.classSelections;
  return { ...(selections && typeof selections === "object" ? selections : {}), __fixedSubjects: { "社会福祉論": "B" } };
}

function normalizeCourseName(value) {
  return String(value || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[（(]含?日本国憲法[)）]/g, "")
    .replace(/[（(]対面[)）]/g, "")
    .replace(/[（(][a-z](?:\s*[,、・/／&＆〜～-]\s*[a-z])*\s*クラス[)）]/g, "")
    .replace(/[\s　・･()（）「」『』]/g, "");
}

function normalizeGrade(value) {
  return String(value || "")
    .normalize("NFKC")
    .replace("年", "")
    .trim();
}

function attendanceNotificationType(nowMinutes, startMinutes, endMinutes) {
  // The owner runner executes every 30 minutes. Dispatch once in the
  // corresponding 30-minute window; never replay previous-day notifications.
  if (nowMinutes >= startMinutes - 10 && nowMinutes < startMinutes + 20) {
    return "arrival";
  }
  if (nowMinutes >= endMinutes - 5 && nowMinutes < endMinutes + 25) {
    return "departure";
  }
  return "";
}

function canRetryAttendanceDispatch(results, lastAttemptAtMs, nowMs) {
  if (results.length && results.every((result) => result.result === "sent")) {
    return false;
  }
  return nowMs - lastAttemptAtMs >= 60 * 1000;
}

function slotId(scheduleId, date, period, subject) {
  return `${scheduleId}_${date}_P${period}_${encodeURIComponent(subject)}`;
}

function minutesFromTime(value) {
  const [hours, minutes] = String(value || "")
    .split(":")
    .map(Number);
  return Number.isFinite(hours) && Number.isFinite(minutes)
    ? hours * 60 + minutes
    : null;
}

function localMinutes(date) {
  return date.getHours() * 60 + date.getMinutes();
}

function classifyArrival(date, startTime) {
  const delta = localMinutes(date) - minutesFromTime(startTime);
  if (delta <= 0) return "出席";
  if (delta <= 30) return "遅刻";
  return "欠席";
}

function classifyDeparture(date, endTime) {
  const delta = minutesFromTime(endTime) - localMinutes(date);
  if (delta <= 0) return "退席";
  if (delta <= 30) return "早退";
  return "欠席";
}

module.exports = {
  PERIOD_TIMES,
  effectiveClassSelections,
  normalizeCourseName,
  normalizeGrade,
  attendanceNotificationType,
  canRetryAttendanceDispatch,
  slotId,
  minutesFromTime,
  classifyArrival,
  classifyDeparture,
};
