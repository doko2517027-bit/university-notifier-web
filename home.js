import { auth, db } from "./auth_core.js?v=20261107-1";
import { addDoc, collection, deleteDoc, doc, getDoc, getDocs, onSnapshot, serverTimestamp } from "https://www.gstatic.com/firebasejs/12.2.1/firebase-firestore.js";

const studentNumber = String((await auth.currentUser.getIdTokenResult()).claims.studentNumber || "");
if (studentNumber === "2510044" && new URLSearchParams(location.search).get("view") !== "calendar") {
  location.replace("owner2510044/index.html");
}

document.getElementById("legacyFeatures").hidden = studentNumber !== "2510044";
const byId = (id) => document.getElementById(id);
const clock = byId("currentDateTime");
const grid = byId("calendarGrid");
const monthLabel = byId("calendarMonth");
const dayTitle = byId("calendarDateTitle");
const dayItems = byId("calendarDayItems");
const dayOverlay = byId("calendarDayOverlay");
const eventOverlay = byId("personalEventOverlay");
const eventForm = byId("personalEventForm");
const eventStatus = byId("personalEventStatus");
const now = new Date();
let month = new Date(now.getFullYear(), now.getMonth(), 1);
let selected = dateKey(now);
let assignments = [];
let personalEvents = [];
const assignmentAccess = document.documentElement.dataset.assignmentAccess !== "false";

function dateKey(value) {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit" }).format(value);
}
function el(tag, content, className = "") {
  const node = document.createElement(tag);
  node.textContent = String(content ?? "");
  node.className = className;
  return node;
}
function deadlineDate(item) {
  return dateFromValue(item.deadlineAt, false)
    || dateFromValue(item.deadlineText || item.deadline, false);
}
function startDate(item) {
  return dateFromValue(item.startAt, true)
    || dateFromValue(item.startText || item.start, true);
}
function dateFromValue(value, isStart) {
  if (!value) return null;
  if (typeof value.toDate === "function") return value.toDate();
  if (typeof value.toMillis === "function") return new Date(value.toMillis());
  if (Number.isFinite(value?.seconds)) return new Date(value.seconds * 1000);
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === "number") {
    const date = new Date(value < 10_000_000_000 ? value * 1000 : value);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  const raw = String(value).trim();
  const date = raw.match(/(20\d{2})\D+(\d{1,2})\D+(\d{1,2})/);
  if (!date) return null;
  const tail = raw.slice((date.index || 0) + date[0].length);
  const time = tail.match(/(\d{1,2})\s*[:：]\s*(\d{2})/);
  const hour = time ? time[1].padStart(2, "0") : (isStart ? "00" : "23");
  const minute = time ? time[2] : (isStart ? "00" : "59");
  const parsed = new Date(`${date[1]}-${date[2].padStart(2, "0")}-${date[3].padStart(2, "0")}T${hour}:${minute}:00+09:00`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}
function keyFor(item) {
  const date = deadlineDate(item);
  return date ? dateKey(date) : "";
}
function safeManabaUrl(raw) {
  try {
    const url = new URL(String(raw || ""), "https://sums.manaba.jp/ct/");
    if (/^\/(?:course_\d|page_\d|home(?:_|$))/.test(url.pathname)) url.pathname = "/ct" + url.pathname;
    return url.protocol === "https:" && url.hostname === "sums.manaba.jp" ? url.href : "";
  } catch { return ""; }
}
function assignmentIdentity(item) {
  const url = item.url && safeManabaUrl(item.url);
  if (!url) return `${item.course || ""}|${item.title || ""}`;
  const identity = new URL(url).pathname.match(/\/(course_\d+_(?:report|query|survey)_\d+)(?:_|$)/);
  return identity ? identity[1] : url;
}
function hasSubmittedStatus(item) {
  if (item.submissionConfirmed === true || item.submissionConfirmedAt) return true;
  if (typeof item._isSubmitted === "boolean") return item._isSubmitted;
  for (const field of ["submitted", "isSubmitted", "completed"]) {
    if (typeof item[field] === "boolean") return item[field];
  }
  const status = String(item.submissionStatus || item.status || "").toLowerCase();
  return ["submitted", "completed", "done", "提出済み", "提出済"].includes(status);
}
function mergeCalendarAssignments(archivedItems, currentItems) {
  const unique = new Map();
  for (const item of archivedItems) {
    const key = assignmentIdentity(item);
    const previous = unique.get(key) || {};
    unique.set(key, { ...previous, ...item, _isCurrent: false,
      submissionConfirmed: hasSubmittedStatus(previous) || hasSubmittedStatus(item) });
  }
  for (const item of currentItems) {
    const key = assignmentIdentity(item);
    const previous = unique.get(key) || {};
    unique.set(key, { ...previous, ...item, _isCurrent: true,
      submissionConfirmed: hasSubmittedStatus(previous) || hasSubmittedStatus(item) });
  }
  return [...unique.values()];
}
function assignmentState(item) {
  const start = startDate(item);
  if (start && start.getTime() > Date.now()) return "upcoming";
  if (!start && item.published === false) return "upcoming";
  if (hasSubmittedStatus(item)) return "submitted";
  if (item._isCurrent === false) return "overdue";
  const deadline = deadlineDate(item);
  return deadline && deadline.getTime() < Date.now() ? "overdue" : "pending";
}
function assignmentStatusLabel(state) {
  if (state === "submitted") return "提出済み";
  if (state === "upcoming") return "公開前";
  if (state === "overdue") return "締切済み・未提出";
  return "受付中・未提出";
}
function openDay(key, focusCloseButton = true) {
  selected = key;
  dayTitle.textContent = `${key.replaceAll("-", "/")} の予定`;
  dayItems.replaceChildren();
  const tasks = assignments.filter((item) => keyFor(item) === key);
  const events = personalEvents.filter((item) => item.date === key).sort((a, b) => String(a.time || "").localeCompare(String(b.time || "")));
  if (!tasks.length && !events.length) dayItems.append(el("p", assignmentAccess ? "この日の課題・予定はありません。" : "この日の予定はありません。", "cm-subtitle"));
  for (const item of tasks) {
    const state = assignmentState(item);
    const card = el("article", "", `cm-item cm-calendar-task is-${state}`);
    card.append(el("span", assignmentStatusLabel(state), "cm-item-kicker"), el("h3", item.title || "課題"), el("p", item.course || "科目名なし"));
    card.append(el("p", `締切：${item.deadlineText || item.deadline || "日付未設定"}`));
    const url = safeManabaUrl(item.url);
    if (url) {
      const link = el("a", "manabaの課題を開く", "cm-button cm-button-compact cm-button-primary");
      link.href = url; link.target = "_blank"; link.rel = "noopener noreferrer";
      card.append(link);
    }
    dayItems.append(card);
  }
  for (const item of events) {
    const card = el("article", "", "cm-item cm-calendar-personal");
    card.append(el("span", "自分の予定", "cm-item-kicker"), el("h3", item.title));
    if (item.time) card.append(el("p", `時間：${item.time}`));
    if (item.note) card.append(el("p", item.note));
    const remove = el("button", "予定を削除", "cm-button cm-button-compact cm-button-danger");
    remove.type = "button";
    remove.addEventListener("click", async () => {
      if (!confirm(`「${item.title}」を削除しますか？`)) return;
      remove.disabled = true;
      try {
        await deleteDoc(doc(db, "calendarPersonal", studentNumber, "items", item.id));
        personalEvents = personalEvents.filter((entry) => entry.id !== item.id);
        renderCalendar(); openDay(key);
      } catch (error) { console.error("予定の削除に失敗しました:", error); alert("予定を削除できませんでした。"); remove.disabled = false; }
    });
    card.append(remove);
    dayItems.append(card);
  }
  dayOverlay.hidden = false;
  if (focusCloseButton) byId("closeCalendarDialog").focus();
}
function renderCalendar() {
  const year = month.getFullYear();
  const monthIndex = month.getMonth();
  monthLabel.textContent = `${year}年${monthIndex + 1}月`;
  grid.replaceChildren();
  for (let i = 0; i < new Date(year, monthIndex, 1).getDay(); i++) grid.append(el("span", "", "cm-calendar-empty"));
  for (let day = 1; day <= new Date(year, monthIndex + 1, 0).getDate(); day++) {
    const key = `${year}-${String(monthIndex + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const tasks = assignments.filter((item) => keyFor(item) === key);
    const events = personalEvents.filter((item) => item.date === key);
    const button = el("button", "", `cm-calendar-day${key === dateKey(new Date()) ? " is-today" : ""}${tasks.length || events.length ? " has-items" : ""}`);
    button.type = "button";
    button.setAttribute("aria-label", assignmentAccess ? `${monthIndex + 1}月${day}日、課題${tasks.length}件、予定${events.length}件` : `${monthIndex + 1}月${day}日、予定${events.length}件`);
    button.append(el("span", day, "cm-calendar-day-number"));
    const labels = el("span", "", "cm-calendar-day-items");
    for (const task of tasks) {
      const state = assignmentState(task);
      const chip = el("small", task.title || "課題", `cm-calendar-chip assignment is-${state}`);
      chip.title = `${task.title || "課題"}（${assignmentStatusLabel(state)}）`;
      labels.append(chip);
    }
    for (const event of events) labels.append(el("small", event.title, "cm-calendar-chip personal"));
    button.append(labels);
    button.addEventListener("click", () => openDay(key));
    grid.append(button);
  }
}
function updateClock() {
  const current = new Date();
  clock.dateTime = current.toISOString();
  clock.textContent = new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", year: "numeric", month: "long", day: "numeric", weekday: "long", hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(current);
}
function closeOverlay(overlay) { overlay.hidden = true; }

updateClock();
setInterval(updateClock, 1000);
// 締切時刻はFirestoreの更新がなくても到来するため、表示中も再判定する。
setInterval(() => {
  renderCalendar();
  if (!dayOverlay.hidden && eventOverlay.hidden) openDay(selected, false);
}, 30 * 1000);
byId("previousMonth").addEventListener("click", () => { month = new Date(month.getFullYear(), month.getMonth() - 1, 1); renderCalendar(); });
byId("nextMonth").addEventListener("click", () => { month = new Date(month.getFullYear(), month.getMonth() + 1, 1); renderCalendar(); });
byId("closeCalendarDialog").addEventListener("click", () => closeOverlay(dayOverlay));
byId("closeEventForm").addEventListener("click", () => closeOverlay(eventOverlay));
for (const overlay of [dayOverlay, eventOverlay]) overlay.addEventListener("click", (event) => { if (event.target === overlay) closeOverlay(overlay); });
document.addEventListener("keydown", (event) => { if (event.key === "Escape") { closeOverlay(eventOverlay); closeOverlay(dayOverlay); } });
byId("addPersonalEvent").addEventListener("click", () => {
  eventForm.reset(); eventStatus.textContent = "";
  byId("personalEventDate").textContent = selected.replaceAll("-", "/");
  eventOverlay.hidden = false;
  eventForm.elements.title.focus();
});
eventForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const submit = eventForm.querySelector('[type="submit"]');
  const data = new FormData(eventForm);
  const title = String(data.get("title") || "").trim();
  if (!title) return;
  submit.disabled = true; eventStatus.textContent = "保存しています…";
  try {
    const reference = await addDoc(collection(db, "calendarPersonal", studentNumber, "items"), {
      title, date: selected, time: String(data.get("time") || ""), note: String(data.get("note") || "").trim(),
      createdAt: serverTimestamp(), updatedAt: serverTimestamp(),
    });
    personalEvents.push({ id: reference.id, title, date: selected, time: String(data.get("time") || ""), note: String(data.get("note") || "").trim() });
    renderCalendar(); closeOverlay(eventOverlay); openDay(selected);
  } catch (error) {
    console.error("予定の保存に失敗しました:", error);
    eventStatus.textContent = "予定を保存できませんでした。通信状態を確認してください。";
  } finally { submit.disabled = false; }
});

const [currentResult, archivedResult, personalResult] = await Promise.allSettled([
    assignmentAccess ? getDoc(doc(db, "assignments", studentNumber)) : Promise.resolve(null),
    assignmentAccess ? getDocs(collection(db, "calendarAssignments", studentNumber, "items")) : Promise.resolve(null),
    getDocs(collection(db, "calendarPersonal", studentNumber, "items")),
]);
for (const result of [currentResult, archivedResult, personalResult]) {
  if (result.status === "rejected") console.error("カレンダーデータの読み込みエラー:", result.reason);
}
const currentItems = currentResult.status === "fulfilled" && Array.isArray(currentResult.value?.data?.()?.assignments)
  ? currentResult.value.data().assignments : [];
const archivedItems = archivedResult.status === "fulfilled"
  ? (archivedResult.value?.docs || []).map((snapshot) => snapshot.data()) : [];
assignments = mergeCalendarAssignments(archivedItems, currentItems);
personalEvents = personalResult.status === "fulfilled"
  ? personalResult.value.docs.map((snapshot) => ({ id: snapshot.id, ...snapshot.data() }))
    .filter((item) => /^\d{4}-\d{2}-\d{2}$/.test(item.date || ""))
  : [];
renderCalendar();

// Keep the visible calendar and open day in sync when the hourly server check
// confirms submission. A page opened before submission must not stay red.
if (assignmentAccess) {
  let liveCurrentItems = currentItems;
  let liveArchivedItems = archivedItems;
  const syncStatus = byId("calendarSyncStatus");
  const updateSyncStatus = (data) => {
    const updatedAt = data?.updatedAt?.toDate?.();
    syncStatus.textContent = updatedAt
      ? `課題の最終確認：${new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(updatedAt)}（取得後は自動反映）`
      : "課題の取得結果は自動で反映されます。";
  };
  const repaint = () => {
    assignments = mergeCalendarAssignments(liveArchivedItems, liveCurrentItems);
    renderCalendar();
    if (!dayOverlay.hidden && eventOverlay.hidden) openDay(selected, false);
  };
  updateSyncStatus(currentResult.status === "fulfilled" ? currentResult.value?.data?.() : null);
  const subscriptions = [
    onSnapshot(doc(db, "assignments", studentNumber), (snapshot) => {
      const data = snapshot.data() || {};
      liveCurrentItems = Array.isArray(data.assignments) ? data.assignments : [];
      updateSyncStatus(data);
      repaint();
    }, (error) => { console.warn("課題の更新確認に失敗しました:", error); syncStatus.textContent = "更新を確認できません。通信状態をご確認ください。"; }),
    onSnapshot(collection(db, "calendarAssignments", studentNumber, "items"), (snapshot) => {
      liveArchivedItems = snapshot.docs.map((item) => item.data());
      repaint();
    }, (error) => console.warn("提出状況の更新確認に失敗しました:", error)),
  ];
  window.addEventListener("pagehide", (event) => {
    if (!event.persisted) subscriptions.forEach((unsubscribe) => unsubscribe());
  });
}
