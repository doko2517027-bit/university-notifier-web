import { auth } from "./auth_core.js?v=20261107-1";
import { callCareMate } from "./backend_client.js?v=20261030-1";
const studentNumber = String((await auth.currentUser.getIdTokenResult()).claims.studentNumber || "");
if (studentNumber !== "2510044") location.replace("home.html");
const form = document.getElementById("attendanceForm");
const dateInput = document.getElementById("attendanceDate");
const subjectInput = document.getElementById("attendanceSubject");
const periodInput = document.getElementById("attendancePeriod");
const statusInput = document.getElementById("attendanceStatus");
const saveStatus = document.getElementById("attendanceSaveStatus");
const summary = document.getElementById("attendanceSummary");
const list = document.getElementById("attendanceList");
dateInput.value = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

const labels = { present: "出席", late: "遅刻", early_leave: "早退", absent: "欠席", late_and_early_leave: "遅刻・早退" };
let records = [];

function keyOf(record) {
  return `${record.date || ""}|${Number(record.period || 0)}|${String(record.subject || "").trim()}`;
}

function timestamp(record) {
  const value = record.editedAt || record.updatedAt || record.startStampedAt;
  return value?.toMillis?.() || (value instanceof Date ? value.getTime() : Date.parse(value || "") || 0);
}

function effectiveStatus(record) {
  return record.manualEdited && labels[record.editedStatus] ? record.editedStatus : record.status;
}

function preferredRecords() {
  const map = new Map();
  for (const record of records) {
    if (record.attendanceNotificationTest === true) continue;
    const key = keyOf(record);
    const current = map.get(key);
    if (!current || (record.manualEdited === true && current.manualEdited !== true) || (record.manualEdited === current.manualEdited && timestamp(record) > timestamp(current))) map.set(key, record);
  }
  return [...map.values()].filter((record) => labels[effectiveStatus(record)]);
}

function element(tag, content, className = "") {
  const node = document.createElement(tag);
  node.textContent = String(content ?? "");
  if (className) node.className = className;
  return node;
}

function render() {
  const visible = preferredRecords();
  const names = [...new Set(records.map((record) => String(record.subject || "").trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b, "ja"));
  const suggestions = document.getElementById("subjectSuggestions");
  suggestions.replaceChildren(...names.map((name) => { const option = document.createElement("option"); option.value = name; return option; }));

  const bySubject = new Map();
  for (const record of visible) {
    const name = String(record.subject || "科目名なし");
    const counts = bySubject.get(name) || { present: 0, late: 0, early: 0, absent: 0 };
    const status = effectiveStatus(record);
    if (status === "present") counts.present++;
    if (status === "late" || status === "late_and_early_leave") counts.late++;
    if (status === "early_leave" || status === "late_and_early_leave") counts.early++;
    if (status === "absent") counts.absent++;
    bySubject.set(name, counts);
  }
  summary.replaceChildren();
  if (!bySubject.size) summary.append(element("p", "まだ出席記録はありません。", "cm-subtitle"));
  for (const [subject, counts] of [...bySubject].sort(([a], [b]) => a.localeCompare(b, "ja"))) {
    const card = element("article", "", "cm-item");
    card.append(element("h3", subject));
    card.append(element("p", `出席 ${counts.present}回 · 遅刻 ${counts.late}回 · 早退 ${counts.early}回 · 欠席 ${counts.absent}回`));
    card.append(element("p", `欠席換算 ${counts.absent + Math.floor((counts.late + counts.early) / 3)}回（遅刻・早退合計${counts.late + counts.early}回）`));
    summary.append(card);
  }

  list.replaceChildren();
  if (!visible.length) list.append(element("p", "記録はありません。", "cm-subtitle"));
  for (const record of visible.sort((a, b) => String(b.date).localeCompare(String(a.date)) || Number(b.period || 0) - Number(a.period || 0)).slice(0, 200)) {
    const card = element("article", "", "cm-item");
    const period = Number(record.period || 0);
    card.append(element("h3", `${record.date || "日付不明"}${period ? ` ${period}限` : ""} · ${record.subject || "科目名なし"}`));
    card.append(element("p", labels[effectiveStatus(record)]));
    const button = element("button", "この記録を変更", "cm-button");
    button.type = "button";
    button.addEventListener("click", () => {
      dateInput.value = record.date || dateInput.value;
      subjectInput.value = record.subject || "";
      periodInput.value = String(period);
      statusInput.value = effectiveStatus(record) === "late_and_early_leave" ? "late" : effectiveStatus(record);
      form.scrollIntoView({ behavior: "smooth", block: "start" });
      subjectInput.focus();
    });
    card.append(button);
    list.append(card);
  }
  if (visible.length > 200) list.append(element("p", `新しい順に200件を表示中（全${visible.length}件）`, "cm-subtitle"));
}

async function refresh() {
  const result = await callCareMate("getLegacyCareMate", { view: "attendance" });
  records = result.data.records;
  render();
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const date = dateInput.value;
  const subject = subjectInput.value.trim();
  const period = Number(periodInput.value);
  const status = statusInput.value;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !subject || !labels[status] || !Number.isInteger(period) || period < 0 || period > 9) return;
  const button = form.querySelector("button[type=submit]");
  button.disabled = true;
  saveStatus.textContent = "保存中…";
  try {
    await callCareMate("saveLegacyAttendance", { date, subject, period, status });
    await refresh();
    saveStatus.textContent = "保存しました。";
  } catch (error) {
    console.error("出席記録保存エラー:", error);
    saveStatus.textContent = "保存できませんでした。通信状態を確認してください。";
  } finally { button.disabled = false; }
});

try { await refresh(); }
catch (error) {
  console.error("出席記録取得エラー:", error);
  summary.textContent = "記録を取得できませんでした。";
  list.textContent = "通信状態を確認してください。";
}
