import {
  db, studentNumber, setupTheme, initializePage, loadProfileImage,
  loadUserName, loadMyRanking, setupAdminTab, updateAssignmentNavBadge,
  updateNewsNavBadge,
} from "./common.js?owner=20261201-2";
import { loadPersonalTimetableData } from "./personal_timetable_data.js?owner=20261201-2";
import { filterSelectedClassEntries, extractClassGroups, effectiveClassSelections } from "./class_selection.js?owner=20261201-2";
import { JAPANESE_HOLIDAYS } from "./calendar_holidays.mjs?owner=20261201-2";
import {
  REMINDER_OPTIONS, dateKey, parsemanabaDeadline, monthCells,
  matchesSharedAudience, safeReminderMinutes, normalizeCalendarView,
  weekDays, shiftCalendarDate,
} from "./calendar_model.mjs?owner=20261201-2";
import {
  collection, doc, getDoc, getDocs, query, where, addDoc, updateDoc,
  deleteDoc, setDoc, serverTimestamp,
} from "./owner_firestore.js?owner=20261201-2";

const $ = (id) => document.getElementById(id);
const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[char]);
const toDate = (value) => value?.toDate?.() || (value ? new Date(value) : null);
const dateTime = (value) => {
  const date = toDate(value);
  return date && !Number.isNaN(date.getTime()) ? date : null;
};
const formatDay = (key) => {
  const date = new Date(`${key}T00:00:00`);
  return `${date.getMonth() + 1}月${date.getDate()}日（${"日月火水木金土"[date.getDay()]}）`;
};
const formatTime = (date) => date?.toLocaleTimeString("ja-JP", { hour: "2-digit", minute: "2-digit" }) || "";
const safemanabaUrl = (raw) => {
  try {
    const url = new URL(String(raw || ""), "https://sums.manaba.jp/ct/");
    return url.origin === "https://sums.manaba.jp" && url.pathname.startsWith("/ct/") ? url.href : "";
  } catch { return ""; }
};

let user = {};
let events = [];
let reminderPreferences = new Map();
let filter = "all";
let selectedDate = dateKey(new Date());
let visibleMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
const viewStorageKey = `caremateCalendarView:${studentNumber}`;
let calendarView = "month";
try { calendarView = normalizeCalendarView(localStorage.getItem(viewStorageKey)); } catch { /* 保存不可の環境では月表示 */ }
let activeEvent = null;
let editingEvent = null;

setupTheme($("themeButton"));
$("profileButton").onclick = () => { location.href = "profile.html"; };

function showMessage(message, isError = false) {
  $("calendarMessage").textContent = message;
  $("calendarMessage").classList.toggle("error", isError);
}

async function assignmentId(item) {
  const identity = String(item.url || `${item.course || ""}|${item.title || ""}`);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(identity));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function assignmentEvent(id, item) {
  const deadline = dateTime(item.deadlineAt) || parsemanabaDeadline(item.deadlineText || item.deadline);
  if (!deadline) return null;
  return {
    kind: "assignment", id, date: dateKey(deadline), startAt: deadline,
    title: item.title || "課題", subtitle: item.course || "科目名なし",
    note: `締切：${formatDay(dateKey(deadline))} ${formatTime(deadline)}`,
    url: safemanabaUrl(item.url),
  };
}

async function loadCalendarData() {
  showMessage("予定を読み込み中...");
  let profileError = false;
  try {
    const profile = await getDoc(doc(db, "users", studentNumber));
    user = profile.data() || {};
  } catch (error) {
    console.warn("カレンダーのプロフィール取得失敗:", error);
    user = {};
    profileError = true;
  }
  const sources = await Promise.allSettled([
    getDocs(query(collection(db, "calendarEvents"), where("ownerId", "==", studentNumber))),
    getDocs(collection(db, "calendarSharedEvents")),
    getDocs(collection(db, "calendarAssignments", studentNumber, "items")),
    getDoc(doc(db, "assignments", studentNumber)),
    getDocs(collection(db, "calendarReminderPreferences", studentNumber, "items")),
    loadPersonalTimetableData({ userData: user, includeCommonEvents: true }),
  ]);
  const [personal, shared, archived, currentAssignments, preferences, timetable] = sources.map((result) =>
    result.status === "fulfilled" ? result.value : null,
  );
  reminderPreferences = new Map((preferences?.docs || []).map((snapshot) => [snapshot.id, safeReminderMinutes(snapshot.data()?.reminderMinutes)]));
  const next = [];

  for (const snapshot of personal?.docs || []) {
    const data = snapshot.data();
    const startAt = dateTime(data.startAt);
    if (!startAt) continue;
    const endAt = dateTime(data.endAt) || startAt;
    for (let day = new Date(startAt.getFullYear(), startAt.getMonth(), startAt.getDate()); day <= endAt; day.setDate(day.getDate() + 1)) {
      next.push({ kind: "personal", id: snapshot.id, date: dateKey(day), startAt, endAt,
        title: data.title, subtitle: data.location || "個人の予定", note: data.note || "",
        location: data.location || "", allDay: data.allDay === true,
        reminderMinutes: safeReminderMinutes(data.reminderMinutes), category: data.category || "personal" });
      if (next.length > 10000) break;
    }
  }
  for (const snapshot of shared?.docs || []) {
    const data = snapshot.data();
    if (!matchesSharedAudience(data, user)) continue;
    const startAt = dateTime(data.startAt);
    if (!startAt) continue;
    const endAt = dateTime(data.endAt) || startAt;
    for (let day = new Date(startAt.getFullYear(), startAt.getMonth(), startAt.getDate()); day <= endAt; day.setDate(day.getDate() + 1)) {
      next.push({ kind: "shared", id: snapshot.id, date: dateKey(day), startAt, endAt,
        title: data.title, subtitle: data.location || "学年共有", note: data.note || "",
        location: data.location || "", allDay: data.allDay === true });
      if (next.length > 10000) break;
    }
  }
  const archivedIds = new Set();
  for (const snapshot of archived?.docs || []) {
    archivedIds.add(snapshot.id);
    const event = assignmentEvent(snapshot.id, snapshot.data());
    if (event) next.push(event);
  }
  for (const item of currentAssignments?.data()?.assignments || []) {
    const id = await assignmentId(item);
    if (archivedIds.has(id)) continue;
    const event = assignmentEvent(id, item);
    if (event) next.push(event);
  }
  for (const entry of filterSelectedClassEntries(timetable?.entries, effectiveClassSelections(user))) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.date || "")) continue;
    const periodLabel = entry.period > 0 ? `${entry.period}限` : "時限未設定";
    const classGroups = extractClassGroups(entry.classGroup);
    const classLabel = classGroups.length ? `・${classGroups.join("/")}クラス` : "";
    next.push({ kind: "timetable", id: entry.entryId, date: entry.date,
      startAt: new Date(`${entry.date}T${entry.startTime || "09:00"}:00`),
      title: entry.subject, subtitle: `${periodLabel}${classLabel}${entry.room ? `・${entry.room}` : ""}`,
      note: [entry.teacher, entry.building, entry.room].filter(Boolean).join(" / "),
      isCommon: entry.isCommonScheduleEvent });
  }
  events = next;
  const failed = sources.filter((source) => source.status === "rejected").length + Number(profileError);
  showMessage(failed ? `${failed}種類の予定を取得できませんでした。再読み込みで再試行できます。` : "", Boolean(failed));
  render();
}

function visibleEventsForDate(key) {
  return events.filter((event) => event.date === key && (filter === "all" || event.kind === filter))
    .sort((a, b) => (a.startAt?.getTime() || 0) - (b.startAt?.getTime() || 0));
}

function renderOverview() {
  const today = dateKey(new Date());
  const weekEnd = new Date(); weekEnd.setDate(weekEnd.getDate() + 7);
  const assignments = events.filter((event) => event.kind === "assignment" && event.startAt >= new Date() && event.startAt <= weekEnd).length;
  const classes = events.filter((event) => event.kind === "timetable" && event.date === today).length;
  const todayPlans = events.filter((event) => ["personal", "shared"].includes(event.kind) && event.date === today).length;
  $("calendarOverview").innerHTML = `<div><small>7日以内の課題</small><strong>${assignments}</strong></div><div><small>今日の時間割</small><strong>${classes}</strong></div><div><small>今日の予定</small><strong>${todayPlans}</strong></div>`;
}

function render() {
  renderOverview();
  const selected = new Date(`${selectedDate}T00:00:00`);
  const dates = weekDays(selectedDate);
  const weekStart = new Date(`${dates[0]}T00:00:00`);
  const weekEnd = new Date(`${dates[6]}T00:00:00`);
  const periodTitle = calendarView === "month"
    ? `${visibleMonth.getFullYear()}年 ${visibleMonth.getMonth() + 1}月`
    : calendarView === "week"
      ? `${weekStart.getFullYear()}年${weekStart.getMonth() + 1}月${weekStart.getDate()}日〜${weekEnd.getFullYear() !== weekStart.getFullYear() ? `${weekEnd.getFullYear()}年` : ""}${weekEnd.getMonth() + 1}月${weekEnd.getDate()}日`
      : `${selected.getFullYear()}年${selected.getMonth() + 1}月${selected.getDate()}日（${"日月火水木金土"[selected.getDay()]}）`;
  $("calendarMonthTitle").textContent = periodTitle;
  $("calendarPrev").setAttribute("aria-label", `前の${calendarView === "month" ? "月" : calendarView === "week" ? "週" : "日"}`);
  $("calendarNext").setAttribute("aria-label", `次の${calendarView === "month" ? "月" : calendarView === "week" ? "週" : "日"}`);
  $("calendarHolidayNote").hidden = [2026, 2027].includes(selected.getFullYear());
  $("calendarMonthView").hidden = calendarView !== "month";
  $("calendarWeekView").hidden = calendarView !== "week";
  $("calendarDayView").hidden = calendarView !== "day";
  document.querySelectorAll(".calendar-view-switch button").forEach((button) => {
    const active = button.dataset.view === calendarView;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  if (calendarView === "month") renderMonth();
  if (calendarView === "week") renderWeek(dates);
  if (calendarView === "day") renderDaySpotlight();
  document.querySelectorAll(".calendar-filters button").forEach((button) => button.classList.toggle("active", button.dataset.filter === filter));
  renderDay();
}

function renderMonth() {
  const today = dateKey(new Date());
  $("calendarGrid").innerHTML = monthCells(visibleMonth.getFullYear(), visibleMonth.getMonth()).map(({ date, inMonth }) => {
    const dayEvents = visibleEventsForDate(date);
    const holiday = JAPANESE_HOLIDAYS[date];
    const dayNumber = Number(date.slice(-2));
    return `<button type="button" class="calendar-day${inMonth ? "" : " outside"}${date === selectedDate ? " selected" : ""}${date === today ? " today" : ""}${holiday ? " holiday" : ""}" data-date="${date}" aria-label="${escapeHtml(`${date}${holiday ? ` ${holiday}` : ""} 予定${dayEvents.length}件`)}">
      <span class="calendar-day-number">${dayNumber}</span>${dayEvents.length ? `<span class="calendar-day-count">${dayEvents.length}件</span>` : ""}${holiday ? `<span class="calendar-holiday-label">${escapeHtml(holiday)}</span>` : ""}
      <span class="calendar-day-items">${dayEvents.slice(0, 2).map((item) => `<span class="calendar-dot ${item.kind}" title="${escapeHtml(item.title)}">${escapeHtml(item.title)}</span>`).join("")}${dayEvents.length > 2 ? `<small>＋${dayEvents.length - 2}件</small>` : ""}</span></button>`;
  }).join("");
  $("calendarGrid").querySelectorAll("[data-date]").forEach((button) => {
    button.onclick = () => {
      openDayPopup(button.dataset.date);
    };
  });
}

function renderWeek(dates) {
  const today = dateKey(new Date());
  $("calendarWeekView").innerHTML = dates.map((date) => {
    const day = new Date(`${date}T00:00:00`);
    const holiday = JAPANESE_HOLIDAYS[date];
    const dayEvents = visibleEventsForDate(date);
    return `<div class="calendar-week-day${date === today ? " today" : ""}${date === selectedDate ? " selected" : ""}">
      <button class="calendar-week-date" type="button" data-date="${date}" aria-label="${escapeHtml(formatDay(date))}の予定">
        <span>${"日月火水木金土"[day.getDay()]}</span><b>${day.getDate()}</b><small>${day.getMonth() + 1}月</small>
      </button>
      <div class="calendar-week-content">${holiday ? `<span class="calendar-week-holiday">${escapeHtml(holiday)}</span>` : ""}
        ${dayEvents.length ? dayEvents.map((event) => `<button class="calendar-week-event ${event.kind}" type="button" data-kind="${event.kind}" data-id="${escapeHtml(event.id)}" data-date="${date}"><span>${event.allDay ? "終日" : formatTime(event.startAt)}</span><b>${escapeHtml(event.title)}</b></button>`).join("") : '<span class="calendar-week-empty">予定なし</span>'}
      </div></div>`;
  }).join("");
  $("calendarWeekView").querySelectorAll(".calendar-week-date").forEach((button) => {
    button.onclick = () => openDayPopup(button.dataset.date);
  });
  $("calendarWeekView").querySelectorAll(".calendar-week-event").forEach((button) => {
    button.onclick = () => {
      selectedDate = button.dataset.date;
      render();
      openDetail(events.find((event) => event.date === selectedDate && event.kind === button.dataset.kind && event.id === button.dataset.id));
    };
  });
}

function renderDaySpotlight() {
  const date = new Date(`${selectedDate}T00:00:00`);
  const holiday = JAPANESE_HOLIDAYS[selectedDate];
  const count = visibleEventsForDate(selectedDate).length;
  $("calendarDayView").innerHTML = `<span class="calendar-day-view-number">${date.getDate()}</span>
    <div><b>${date.getMonth() + 1}月${date.getDate()}日・${"日月火水木金土"[date.getDay()]}曜日</b>
    <p>${holiday ? `${escapeHtml(holiday)}・` : ""}${count ? `予定 ${count}件` : "予定はありません"}</p></div>`;
}

function renderDay() {
  $("calendarSelectedTitle").textContent = formatDay(selectedDate);
  const holiday = JAPANESE_HOLIDAYS[selectedDate];
  const dayEvents = visibleEventsForDate(selectedDate);
  $("calendarDayEvents").innerHTML = `${holiday ? `<div class="calendar-holiday-card">🇯🇵 ${escapeHtml(holiday)}</div>` : ""}${dayEvents.length ? dayEvents.map((event) => `<button type="button" class="calendar-agenda-item ${event.kind}" data-kind="${event.kind}" data-id="${escapeHtml(event.id)}"><span class="calendar-agenda-time">${event.allDay ? "終日" : formatTime(event.startAt)}</span><span><b>${escapeHtml(event.title)}</b><small>${escapeHtml(event.subtitle)}</small></span><span aria-hidden="true">›</span></button>`).join("") : '<p class="calendar-empty">この日の予定はありません。</p>'}`;
  $("calendarDayEvents").querySelectorAll("[data-id]").forEach((button) => {
    button.onclick = () => openDetail(events.find((event) => event.id === button.dataset.id && event.kind === button.dataset.kind && event.date === selectedDate));
  });
}

function openDayPopup(date = selectedDate) {
  selectedDate = date;
  const selected = new Date(`${selectedDate}T00:00:00`);
  if (selected.getMonth() !== visibleMonth.getMonth() || selected.getFullYear() !== visibleMonth.getFullYear()) {
    visibleMonth = new Date(selected.getFullYear(), selected.getMonth(), 1);
  }
  render();
  $("calendarDayOverlay").hidden = false;
}

function closeDayPopup() {
  $("calendarDayOverlay").hidden = true;
}

function reminderCheckboxes(selected = []) {
  return REMINDER_OPTIONS.map(({ minutes, label }) => `<label><input type="checkbox" value="${minutes}" ${selected.includes(minutes) ? "checked" : ""} />${label}</label>`).join("");
}

function openDetail(event) {
  if (!event) return;
  activeEvent = event;
  const labels = { assignment: "課題の締切", timetable: "大学の時間割", personal: "自分の予定", shared: "学年共有の予定" };
  $("calendarDetailKind").textContent = labels[event.kind];
  $("calendarDetailKind").className = `calendar-detail-kind ${event.kind}`;
  $("calendarDetailTitle").textContent = event.title;
  const dateText = `${formatDay(event.date)}${event.allDay ? "・終日" : ` ${formatTime(event.startAt)}`}`;
  $("calendarDetailBody").innerHTML = `<p><b>日時</b><br>${escapeHtml(dateText)}</p>${event.subtitle ? `<p><b>関連</b><br>${escapeHtml(event.subtitle)}</p>` : ""}${event.location ? `<p><b>場所</b><br>${escapeHtml(event.location)}</p>` : ""}${event.note ? `<p><b>詳細</b><br>${escapeHtml(event.note).replace(/\n/g, "<br>")}</p>` : ""}`;
  $("calendarDetailOpen").hidden = !["assignment", "timetable"].includes(event.kind);
  $("calendarDetailOpen").textContent = event.kind === "assignment" ? "課題を開く" : "時間割で見る";
  $("calendarDetailEdit").hidden = event.kind !== "personal";
  $("calendarDetailDelete").hidden = event.kind !== "personal";
  const assignmentReminder = event.kind === "assignment" && event.startAt > new Date();
  $("calendarAssignmentReminder").hidden = !assignmentReminder;
  if (assignmentReminder) $("calendarAssignmentReminderChoices").innerHTML = reminderCheckboxes(reminderPreferences.get(event.id) || []);
  $("calendarDetailOverlay").hidden = false;
}

function closeDetail() { $("calendarDetailOverlay").hidden = true; activeEvent = null; }
function openEditor(event = null, date = selectedDate) {
  editingEvent = event;
  const form = $("calendarEventForm");
  form.reset();
  const start = event?.startAt || new Date(`${date}T09:00:00`);
  const end = event?.endAt || new Date(`${date}T10:00:00`);
  form.elements.title.value = event?.title || "";
  form.elements.startDate.value = dateKey(start);
  form.elements.endDate.value = dateKey(end);
  form.elements.startTime.value = formatTime(start);
  form.elements.endTime.value = formatTime(end);
  form.elements.allDay.checked = event?.allDay || false;
  form.elements.category.value = event?.category || "personal";
  form.elements.location.value = event?.location || "";
  form.elements.note.value = event?.note || "";
  $("calendarEventReminders").innerHTML = reminderCheckboxes(event?.reminderMinutes || []);
  $("calendarEditorTitle").textContent = event ? "予定を編集" : "予定を追加";
  $("calendarEditorOverlay").hidden = false;
  form.elements.title.focus();
}
function closeEditor() { $("calendarEditorOverlay").hidden = true; editingEvent = null; }

function movePeriod(amount) {
  selectedDate = shiftCalendarDate(selectedDate, calendarView, amount);
  const date = new Date(`${selectedDate}T00:00:00`);
  visibleMonth = new Date(date.getFullYear(), date.getMonth(), 1);
  render();
}
$("calendarPrev").onclick = () => movePeriod(-1);
$("calendarNext").onclick = () => movePeriod(1);
$("calendarToday").onclick = () => { selectedDate = dateKey(new Date()); visibleMonth = new Date(new Date().getFullYear(), new Date().getMonth(), 1); render(); };
document.querySelectorAll(".calendar-view-switch button").forEach((button) => {
  button.onclick = () => {
    calendarView = normalizeCalendarView(button.dataset.view);
    try { localStorage.setItem(viewStorageKey, calendarView); } catch { /* 表示はそのまま継続 */ }
    render();
  };
});
$("calendarNewEvent").onclick = () => openEditor();
$("calendarAddOnDay").onclick = () => openEditor();
document.querySelectorAll(".calendar-filters button").forEach((button) => {
  button.onclick = () => { filter = button.dataset.filter; render(); };
});
$("calendarDetailClose").onclick = closeDetail;
$("calendarDayClose").onclick = closeDayPopup;
$("calendarEditorClose").onclick = closeEditor;
$("calendarDayOverlay").onclick = (event) => { if (event.target.id === "calendarDayOverlay") closeDayPopup(); };
$("calendarDetailOverlay").onclick = (event) => { if (event.target.id === "calendarDetailOverlay") closeDetail(); };
$("calendarEditorOverlay").onclick = (event) => { if (event.target.id === "calendarEditorOverlay") closeEditor(); };
document.addEventListener("keydown", (event) => { if (event.key === "Escape") { closeDayPopup(); closeDetail(); closeEditor(); } });
$("calendarDetailOpen").onclick = () => {
  if (!activeEvent) return;
  location.href = activeEvent.kind === "assignment" ? (activeEvent.url || "assignments.html") : "personal_timetable.html";
};
$("calendarDetailEdit").onclick = () => { if (activeEvent?.kind === "personal") { const event = activeEvent; closeDetail(); openEditor(event); } };
$("calendarDetailDelete").onclick = async () => {
  if (activeEvent?.kind !== "personal") return;
  if (!confirm(`「${activeEvent.title}」を削除しますか？`)) return;
  try { await deleteDoc(doc(db, "calendarEvents", activeEvent.id)); closeDetail(); await loadCalendarData(); showMessage("予定を削除しました。"); }
  catch (error) { showMessage(`削除できませんでした：${error.message}`, true); }
};
$("calendarAssignmentReminderSave").onclick = async () => {
  if (activeEvent?.kind !== "assignment") return;
  const minutes = safeReminderMinutes([...$("calendarAssignmentReminderChoices").querySelectorAll("input:checked")].map((input) => input.value));
  try {
    await setDoc(doc(db, "calendarReminderPreferences", studentNumber, "items", activeEvent.id), { reminderMinutes: minutes, updatedAt: serverTimestamp() });
    reminderPreferences.set(activeEvent.id, minutes);
    showMessage("課題のリマインダーを保存しました。");
  } catch (error) { showMessage(`通知設定を保存できませんでした：${error.message}`, true); }
};
$("calendarEventForm").onsubmit = async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const title = form.elements.title.value.trim();
  const allDay = form.elements.allDay.checked;
  const startAt = new Date(`${form.elements.startDate.value}T${allDay ? "00:00" : form.elements.startTime.value || "09:00"}:00`);
  const endAt = new Date(`${form.elements.endDate.value}T${allDay ? "23:59" : form.elements.endTime.value || "10:00"}:00`);
  if (!title || Number.isNaN(startAt.getTime()) || Number.isNaN(endAt.getTime()) || endAt < startAt) {
    showMessage("タイトルと正しい開始・終了日時を入力してください。", true); return;
  }
  const reminderMinutes = safeReminderMinutes([...$("calendarEventReminders").querySelectorAll("input:checked")].map((input) => input.value));
  const data = { ownerId: studentNumber, title, startAt, endAt, allDay,
    category: form.elements.category.value, location: form.elements.location.value.trim(),
    note: form.elements.note.value.trim(), reminderMinutes, updatedAt: serverTimestamp() };
  try {
    if (editingEvent) await updateDoc(doc(db, "calendarEvents", editingEvent.id), data);
    else await addDoc(collection(db, "calendarEvents"), { ...data, createdAt: serverTimestamp() });
    selectedDate = dateKey(startAt);
    visibleMonth = new Date(startAt.getFullYear(), startAt.getMonth(), 1);
    closeEditor(); await loadCalendarData(); showMessage("予定を保存しました。");
  } catch (error) { showMessage(`予定を保存できませんでした：${error.message}`, true); }
};

await initializePage([
  setupAdminTab(), loadUserName($("userName")), loadProfileImage($("topProfileImage")),
  loadMyRanking(), updateAssignmentNavBadge(), updateNewsNavBadge(), loadCalendarData(),
]);
