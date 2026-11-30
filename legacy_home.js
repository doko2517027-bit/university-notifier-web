import { auth, db } from "./auth_core.js?v=20261107-1";
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/12.2.1/firebase-firestore.js";
import { callCareMate } from "./backend_client.js?v=20261030-1";

const token = await auth.currentUser.getIdTokenResult();
const byId = id => document.getElementById(id);
if (token.claims.studentNumber !== "2510044") {
  location.replace("home.html");
} else {
  const navigation = document.querySelector("nav.bottom-nav");
  navigation.replaceWith(byId("legacyNavigation").content.firstElementChild.cloneNode(true));
  document.body.classList.remove("page-loading");
  document.body.classList.add("page-loaded");
  for (const id of ["attendancePopupOverlay", "rankingPopupOverlay"]) byId(id)?.remove();
  const go = (id, href) => {
    const node = byId(id);
    if (node) {
      node.onclick = () => location.assign(href);
      if (node.tagName !== "BUTTON" && node.tagName !== "A") {
        node.tabIndex = 0;
        node.setAttribute("role", "link");
        node.onkeydown = event => { if (event.key === "Enter") location.assign(href); };
      }
    }
  };
  go("examCard", "exam.html");
  go("attendanceCard", "attendance.html");
  go("studyAnalyticsCard", "study_analytics.html");
  go("profileButton", "admin.html");
  go("activeMailButton", "https://activemail.kagoyamail.jp/");
  byId("themeButton").onclick = () => {
    const dark = document.documentElement.classList.toggle("dark");
    localStorage.setItem("theme", dark ? "dark" : "light");
  };
  const settingsTab = byId("settingsTab");
  if (settingsTab) { settingsTab.href = "admin.html"; settingsTab.textContent = "👑 管理"; }
  const text = (id, value) => { if (byId(id)) byId(id).textContent = value; };
  text("version", "CareMate");
  text("weatherMain", "天気");
  text("weatherLocation", "");
  byId("weatherCard").onclick = () => location.assign("https://www.jma.go.jp/bosai/forecast/");
  byId("homeSearchForm").onsubmit = event => {
    event.preventDefault();
    const term = byId("homeSearchInput").value.trim();
    if (term) location.assign("https://www.google.com/search?q=" + encodeURIComponent(term));
  };
  text("homeTodayDate", new Intl.DateTimeFormat("ja-JP", { timeZone: "Asia/Tokyo", dateStyle: "full" }).format(new Date()));
  text("homeTodayCount", "");
  text("homeNextLecture", "");
  text("homeTodayStatus", "自分の予定・課題はカレンダーから確認できます。");
  byId("homeTodayForm").hidden = true;
  const todayLink = document.querySelector(".home-today-calendar-link");
  if (todayLink) todayLink.textContent = "課題・自分の予定カレンダーを開く →";
  text("homeCourseNews", "");
  text("homeSystemNews", "");
  const courseLink = document.createElement("a");
  courseLink.href = "manaba.html"; courseLink.textContent = "コースニュース・コンテンツを開く";
  byId("homeCourseNews").append(courseLink);
  const links = document.createElement("div");
  links.className = "home-restored-links";
  for (const [href, label] of [["assignments.html", "課題一覧"], ["home.html?view=calendar", "課題・予定カレンダー"], ["attendance.html", "出席管理"]]) {
    const link = document.createElement("a"); link.href = href; link.textContent = label; links.append(link);
  }
  byId("lectureScheduleCard").before(links);
  void getDoc(doc(db, "users", "2510044")).then(snapshot => {
    const user = snapshot.data() || {};
    text("userName", (user.name || user.fullName || "2510044") + "さん");
    const photo = user.profile?.photo;
    if (typeof photo === "string" && photo.startsWith("https://")) byId("topProfileImage").src = photo;
  }).catch(() => text("userName", "2510044さん"));

  const dateInput = document.createElement("input");
  dateInput.type = "date"; dateInput.id = "lectureDateInput";
  dateInput.setAttribute("aria-label", "講義日を選択");
  byId("lectureDatePickerButton").replaceWith(dateInput);
  const list = byId("lectureScheduleList");
  const render = (days, index) => {
    const day = days[index];
    list.replaceChildren();
    if (!day) { text("lectureScheduleList", "保存済みの講義予定はありません。"); return; }
    dateInput.value = day.date;
    for (const item of day.schedules || []) {
      const card = document.createElement("div"); card.className = "card";
      const title = document.createElement("h3");
      title.textContent = [item.period ? item.period + "限" : "", item.subject || item.name || item.title || "大学の予定"].filter(Boolean).join("　");
      card.append(title);
      for (const value of [
        [item.startTime, item.endTime].filter(Boolean).join("〜"),
        [item.building, item.room || item.classroom].filter(Boolean).join(" "),
        item.teacher || item.instructor, item.classGroup, item.note || item.notes,
      ]) {
        if (!value) continue;
        const line = document.createElement("p"); line.textContent = String(value); card.append(line);
      }
      list.append(card);
    }
    if (!list.children.length) list.textContent = "この日の講義予定はありません。";
    byId("lecturePrev").disabled = index <= 0;
    byId("lectureNext").disabled = index >= days.length - 1;
  };
  try {
    const { data } = await callCareMate("getLegacyCareMate", {});
    const days = (data.schedule.allDays?.length ? data.schedule.allDays : data.schedule.days || [])
      .filter(day => day.date).sort((a, b) => a.date.localeCompare(b.date));
    const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(new Date());
    let index = days.findIndex(day => day.date >= today);
    if (index < 0) index = Math.max(0, days.length - 1);
    render(days, index);
    byId("lecturePrev").onclick = () => render(days, --index);
    byId("lectureNext").onclick = () => render(days, ++index);
    dateInput.onchange = () => {
      const found = days.findIndex(day => day.date === dateInput.value);
      if (found < 0) { list.textContent = "この日付の時間割は保存されていません。"; return; }
      index = found; render(days, index);
    };
  } catch (error) {
    list.textContent = error.message || "時間割を取得できませんでした。";
    const retry = document.createElement("button");
    retry.textContent = "再読み込み"; retry.className = "btn"; retry.onclick = () => location.reload(); list.append(retry);
  }
}
