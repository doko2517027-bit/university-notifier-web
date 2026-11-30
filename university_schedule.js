import { auth } from "./auth_core.js?v=20261107-1";
import { callCareMate } from "./backend_client.js?v=20261030-1";

const token = await auth.currentUser.getIdTokenResult();
if (token.claims.studentNumber !== "2510044") {
  location.replace("home.html");
} else {
  const list = document.getElementById("scheduleList");
  const select = document.getElementById("scheduleDate");
  const search = document.getElementById("scheduleSearch");
  const status = document.getElementById("scheduleStatus");
  try {
    const { data } = await callCareMate("getLegacyCareMate", {});
    const schedule = data.schedule;
    const days = (schedule.allDays?.length ? schedule.allDays : schedule.days || []).filter(day => day.date);
    days.sort((a, b) => a.date.localeCompare(b.date));
    for (const day of days) select.add(new Option(day.date + (day.label ? " " + day.label.replace(/\n/g, " ") : ""), day.date));
    const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(new Date());
    select.value = days.find(day => day.date >= today)?.date || days.at(-1)?.date || "";
    const field = (parent, text, tag = "p") => {
      const node = document.createElement(tag);
      node.textContent = text;
      parent.append(node);
    };
    const render = () => {
      list.replaceChildren();
      const day = days.find(item => item.date === select.value);
      const term = search.value.normalize("NFKC").toLowerCase().trim();
      const rows = (day?.schedules || []).filter(item =>
        !term || JSON.stringify(item).normalize("NFKC").toLowerCase().includes(term));
      status.textContent = rows.length ? rows.length + "件" : "この日付に表示できる予定はありません。";
      for (const item of rows) {
        const card = document.createElement("section");
        card.className = "cm-panel";
        field(card, String(item.subject || item.name || item.title || "大学の予定"), "h2");
        const details = [
          ["時限", item.period], ["時間", [item.startTime, item.endTime].filter(Boolean).join("〜")],
          ["対象学年", item.grade], ["クラス", item.classGroup || item.className],
          ["建物", item.building], ["教室", item.room || item.classroom],
          ["担当教員", item.teacher || item.instructor], ["備考", item.note || item.notes],
        ];
        details.filter(([, value]) => value !== undefined && value !== null && value !== "")
          .forEach(([label, value]) => field(card, label + "　" + String(value)));
        list.append(card);
      }
    };
    select.onchange = search.oninput = render;
    render();
  } catch (error) {
    status.textContent = error.message || "大学時間割を取得できませんでした。";
    const retry = document.createElement("button");
    retry.className = "cm-button"; retry.textContent = "再読み込み";
    retry.onclick = () => location.reload(); list.append(retry);
  }
}
