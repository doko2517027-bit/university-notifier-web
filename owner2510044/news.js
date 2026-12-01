import { newsDatePresentation } from "./news_date_policy.mjs?v=20261201-15";
import { renderScheduleMetadata } from "./schedule_meta_ui.mjs?v=20261201-23";
import {
  db,
  studentNumber,
  setupTheme,
  initializePage,
  loadProfileImage,
  loadUserName,
  setupAdminTab,
  updateAssignmentNavBadge,
  updateNewsNavBadge,
  loadOwnerReadNewsIds,
  saveOwnerNewsRead,
  loadOwnerCourseNewsPage,
  loadOwnerNewsCatalog,
} from "./common.js?owner=20261201-18";

import {
  doc,
  getDoc,
  setDoc,
  collection,
  query,
  where,
  getDocs,
  orderBy,
  serverTimestamp,
} from "./owner_firestore.js?owner=20261201-18";
import { cloudinaryNewsAttachmentUrl } from "./news_attachments.mjs?owner=20261201-18";
import { richNewsHtmlFromText, sanitizeRichNewsHtml } from "./news_rich_text.mjs?owner=20261201-18";
function escapeNewsText(value) {
  return String(value || "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[char]);
}

const userName = document.getElementById("userName");
const themeButton = document.getElementById("themeButton");
const newsList = document.getElementById("newsList");
const universityTab = document.getElementById("universityTab");
const courseTab = document.getElementById("courseTab");
const universityNews = document.getElementById("universityNews");
const courseNews = document.getElementById("courseNews");
const topProfileImage = document.getElementById("topProfileImage");
const universityNewsBadge = document.getElementById("universityNewsBadge");
const courseNewsBadge = document.getElementById("courseNewsBadge");
const markAllReadButton = document.getElementById("markAllReadButton");

let readNewsIds = new Set();
let courseLoadedDocs = [];
let coursePageState = null;
const newsDetailMap = new Map();

function showNewsDetail(type, newsId) {
  const notice = newsDetailMap.get(`${type}_${newsId}`);
  if (!notice) return;
  document.getElementById("newsDetailModal")?.remove();
  const modal = document.createElement("div");
  modal.id = "newsDetailModal";
  modal.className = "news-detail-modal";
  const title = notice.title || notice.course || "お知らせ";
  const body = notice.body || notice.title || "本文はありません。";
  const format = notice.format || {};
  const fontSize = ["14px", "16px", "18px"].includes(format.fontSize) ? format.fontSize : "16px";
  const color = /^#[0-9a-f]{6}$/i.test(format.color || "") ? format.color : "";
  const style = `font-size:${fontSize};${color ? `color:${color};` : ""}${format.bold === true ? "font-weight:700;" : ""}${format.underline === true ? "text-decoration:underline;" : ""}`;
  const richBody = type === "system" && notice.bodyHtml
    ? sanitizeRichNewsHtml(notice.bodyHtml)
    : richNewsHtmlFromText(body);
  modal.innerHTML = `<div class="news-detail-backdrop" data-close-news-detail></div><article class="news-detail-dialog" role="dialog" aria-modal="true"><button type="button" class="news-detail-close" data-close-news-detail aria-label="閉じる">×</button><div class="news-detail-type">${type === "system" ? "CareMateからのお知らせ" : type === "course" ? "コースニュース" : "大学からのお知らせ"}</div><h2>${escapeNewsText(title)}</h2><time>${escapeNewsText(newsDatePresentation(notice).label + "：" + newsDatePresentation(notice).text)}</time><div class="news-detail-body" style="${style}">${richBody}</div></article>`;
  document.body.append(modal);
  modal.addEventListener("click", (event) => {
    if (event.target.closest("[data-close-news-detail]")) modal.remove();
  });
}

function rememberNewsNotice(type, notice) {
  newsDetailMap.set(`${type}_${notice.id}`, notice);
}

function setupNewsPagination(container, initialPage = 0) {
  const cards = [...container.querySelectorAll(".news-readable-card")];
  const pageSize = 5;
  if (cards.length <= pageSize) return;
  const pageCount = Math.ceil(cards.length / pageSize);
  const pager = document.createElement("nav");
  pager.className = "news-pagination assignment-pager";
  pager.setAttribute("aria-label", "お知らせのページ");
  let page = initialPage;
  const render = () => {
    cards.forEach((card, index) => {
      card.hidden = Math.floor(index / pageSize) !== page;
    });
    const first = Math.floor(page / 3) * 3;
    pager.innerHTML = `<button type="button" data-news-page="${page}" ${page === 0 ? "disabled" : ""} aria-label="前のページ">‹</button>`
      + Array.from({length: Math.min(3, pageCount - first)}, (_, offset) => {
        const index = first + offset;
        return `<button type="button" ${index === page ? 'aria-current="page"' : ''} data-news-page="${index + 1}">${index + 1}</button>`;
      }).join("")
      + `<button type="button" data-news-page="${page + 2}" ${page === pageCount - 1 ? "disabled" : ""} aria-label="次のページ">›</button>`;
  };
  pager.addEventListener("click", (event) => {
    const button = event.target.closest("[data-news-page]");
    if (!button || button.disabled) return;
    page = Number(button.dataset.newsPage || 1) - 1;
    render();
  });
  container.append(pager);
  render();
}

async function loadReadNewsIds() {
  if (!studentNumber) {
    return;
  }

  try {
    readNewsIds = await loadOwnerReadNewsIds();
  } catch (error) {
    console.error("お知らせ既読情報取得エラー:", error);

    readNewsIds = new Set();
  }
}

async function markNewsAsRead(type, originalNewsId) {
  if (!studentNumber || !type || !originalNewsId) {
    return false;
  }

  const readId = `${type}_${originalNewsId}`;

  if (readNewsIds.has(readId)) {
    return true;
  }

  try {
    await saveOwnerNewsRead(type, originalNewsId);

    readNewsIds.add(readId);

    return true;
  } catch (error) {
    console.error("既読保存エラー:", error);

    return false;
  }
}

async function markCurrentTabAllAsRead() {
  if (!studentNumber || !markAllReadButton) {
    return;
  }

  let type;
  let targetContainer;
  let targetBadge;
  let newsIds = [];

  try {
    if (universityTab.classList.contains("active")) {
      type = "university";
      targetContainer = newsList;
      targetBadge = universityNewsBadge;

      const department = localStorage.getItem("department") || "";

      const major = localStorage.getItem("major") || "";

      const grade = (localStorage.getItem("grade") || "").replace("年", "");

      if (!grade || (!department && !major)) {
        return;
      }

      let universityQuery;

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

      const snapshot = await getDocs(universityQuery);

      newsIds = snapshot.docs
        .map((newsDoc) => newsDoc.id)
        .filter((newsId) => !readNewsIds.has(`university_${newsId}`));
    } else if (courseTab.classList.contains("active")) {
      type = "course";
      targetContainer = courseNews;
      targetBadge = courseNewsBadge;

      const catalog = await loadOwnerNewsCatalog();
      newsIds = catalog.ids.filter(newsId => !readNewsIds.has(`course_${newsId}`));
    }

    if (newsIds.length === 0) {
      targetBadge.hidden = true;
      targetBadge.textContent = "0";

      alert("未読のお知らせはありません。");
      return;
    }

    const ok = confirm(`${newsIds.length}件のお知らせを全て既読にしますか？`);

    if (!ok) {
      return;
    }

    markAllReadButton.disabled = true;
    markAllReadButton.textContent = "既読処理中...";

    const results = await Promise.all(
      newsIds.map((newsId) => markNewsAsRead(type, newsId)),
    );

    if (results.some((result) => result !== true)) {
      throw new Error("一部のお知らせを既読にできませんでした。");
    }

    targetContainer
      .querySelectorAll(".news-new-label")
      .forEach((label) => label.remove());

    targetContainer
      .querySelectorAll(".news-read-hint")
      .forEach((hint) => hint.remove());

    targetBadge.hidden = true;
    targetBadge.textContent = "0";
  } catch (error) {
    console.error("全て既読エラー:", error);

    alert("全て既読にできませんでした。");
  } finally {
    markAllReadButton.disabled = false;
    markAllReadButton.textContent = "✓ 全て既読";
  }
}

markAllReadButton.onclick = markCurrentTabAllAsRead;

setupTheme(themeButton);

await loadReadNewsIds();

await initializePage([
  setupAdminTab(),
  loadUserName(userName),
  loadProfileImage(topProfileImage),
  loadNews(),
  loadScheduleNotices(),
  loadCourseNews(),
  updateAssignmentNavBadge(),
  updateNewsNavBadge(),
]);

universityTab.onclick = () => {
  universityTab.classList.add("active");

  courseTab.classList.remove("active");

  universityNews.style.display = "block";
  courseNews.style.display = "none";
};

courseTab.onclick = () => {
  courseTab.classList.add("active");

  universityTab.classList.remove("active");

  universityNews.style.display = "none";
  courseNews.style.display = "block";
};

async function loadNews() {
  const department = localStorage.getItem("department") || "";

  const major = localStorage.getItem("major") || "";

  const grade = (localStorage.getItem("grade") || "").replace("年", "");

  if (!grade || (!department && !major)) {
    newsList.innerHTML = "お知らせはありません。";

    setNewsTabBadge(universityNewsBadge, 0);

    return;
  }

  const q = department
    ? query(
        collection(db, "news"),
        where("department", "==", department),
        where("grade", "==", grade),
      )
    : query(
        collection(db, "news"),
        where("major", "==", major),
        where("grade", "==", grade),
      );

  const snapshot = await getDocs(q);

  if (snapshot.empty) {
    newsList.innerHTML = "お知らせはありません。";

    setNewsTabBadge(universityNewsBadge, 0);

    return;
  }

  const notices = snapshot.docs
    .map((newsDoc) => ({
      id: newsDoc.id,
      ...newsDoc.data(),
    }))
    .sort(
      (a, b) =>
        newsDatePresentation(b).timestamp -
        newsDatePresentation(a).timestamp,
    );

  let unreadCount = 0;

  const html = notices
    .map((notice) => {
      rememberNewsNotice("university", notice);
      const dated = newsDatePresentation(notice);

      const readId = `university_${notice.id}`;

      const isUnread = !readNewsIds.has(readId);

      if (isUnread) {
        unreadCount++;
      }

      return `
            <div
                class="card news-card news-readable-card${
                  notice.important === true ? " is-important" : ""
                }"
                data-news-type="university"
                data-news-id="${escapeNewsText(notice.id)}">

                ${isUnread ? `<span class="news-new-label">NEW</span>` : ""}

                <div class="news-date">
                    ${escapeNewsText(dated.label)}：${escapeNewsText(dated.text)}
                </div>

                <h2 class="news-summary">${escapeNewsText(notice.title || notice.subject || "大学からのお知らせ")}</h2>
                <div class="news-link">本文を確認する <span aria-hidden="true">›</span></div>

                <br>

                ${
                  notice.pdf
                    ? `
                            <a
                                href="${notice.pdf}"
                                target="_blank"
                                rel="noopener noreferrer">
                                📄 PDFを見る
                            </a>
                        `
                    : ""
                }

                ${
                  isUnread
                    ? `
                            <div class="news-read-hint">
                                タップで既読
                            </div>
                        `
                    : ""
                }

            </div>
        `;
    })
    .join("");

  newsList.innerHTML = html;
  setupNewsPagination(newsList);

  setNewsTabBadge(universityNewsBadge, unreadCount);
}

newsList.addEventListener("click", async (event) => {
  const card = event.target.closest(".news-readable-card");

  if (!card) {
    return;
  }

  const type = card.dataset.newsType;

  const newsId = card.dataset.newsId;

  const readId = `${type}_${newsId}`;

  showNewsDetail(type, newsId);

  if (readNewsIds.has(readId)) {
    return;
  }

  const saved = await markNewsAsRead(type, newsId);

  if (!saved) {
    return;
  }

  card.querySelector(".news-new-label")?.remove();

  card.querySelector(".news-read-hint")?.remove();

  decreaseNewsTabBadge(universityNewsBadge);

  await updateNewsNavBadge();
});

courseNews.addEventListener("click", async (event) => {
  const card = event.target.closest(".news-readable-card");

  if (!card) {
    return;
  }

  const type = card.dataset.newsType;

  const newsId = card.dataset.newsId;

  const newsUrl = card.dataset.newsUrl;

  const readId = `${type}_${newsId}`;

  showNewsDetail(type, newsId);

  if (!readNewsIds.has(readId)) {
    const saved = await markNewsAsRead(type, newsId);

    if (!saved) {
      return;
    }

    card.querySelector(".news-new-label")?.remove();

    card.querySelector(".news-read-hint")?.remove();

    decreaseNewsTabBadge(courseNewsBadge);

    await updateNewsNavBadge();
  }

  if (newsUrl) {
    window.open(newsUrl, "_blank", "noopener,noreferrer");
  }
});

function parseCourseNewsDate(value) {
  if (!value) {
    return 0;
  }

  const match = String(value).match(
    /^(\d{4})[\/-](\d{1,2})[\/-](\d{1,2})\s+(\d{1,2}):(\d{2})$/,
  );

  if (!match) {
    return 0;
  }

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);

  return new Date(year, month - 1, day, hour, minute).getTime();
}

function getTimestampMilliseconds(timestamp) {
  if (!timestamp) {
    return 0;
  }

  if (typeof timestamp.toMillis === "function") {
    return timestamp.toMillis();
  }

  if (typeof timestamp.toDate === "function") {
    return timestamp.toDate().getTime();
  }

  return 0;
}

function setNewsTabBadge(badge, count) {
  if (!badge) {
    return;
  }

  if (count <= 0) {
    badge.hidden = true;
    badge.textContent = "0";

    return;
  }

  badge.hidden = false;

  badge.textContent = count > 99 ? "99+" : String(count);
}

function decreaseNewsTabBadge(badge) {
  if (!badge || badge.hidden) {
    return;
  }

  const currentCount = Number(badge.textContent);

  if (!Number.isFinite(currentCount) || currentCount <= 1) {
    badge.textContent = "0";
    badge.hidden = true;

    return;
  }

  badge.textContent = String(currentCount - 1);
}

function formatDateTime(date) {
  if (!date) {
    return "";
  }

  return (
    `${date.getFullYear()}/` +
    `${String(date.getMonth() + 1).padStart(2, "0")}/` +
    `${String(date.getDate()).padStart(2, "0")} ` +
    `${String(date.getHours()).padStart(2, "0")}:` +
    `${String(date.getMinutes()).padStart(2, "0")}`
  );
}

function formatCourseNewsDate(value) {
  const timestamp = parseCourseNewsDate(value);

  if (!timestamp) {
    return value || "";
  }

  return formatDateTime(new Date(timestamp));
}

async function loadCourseNews(loadMore = false) {
  if (!studentNumber) return;
  const initialPage = loadMore ? Math.floor(courseLoadedDocs.length / 5) : 0;
  try {
    coursePageState = await loadOwnerCourseNewsPage({
      cursor: loadMore ? coursePageState?.cursor : null,
      catalog: loadMore ? coursePageState?.catalog : null,
      pageSize: 15,
    });
    courseLoadedDocs = loadMore ? [...courseLoadedDocs, ...coursePageState.docs] : coursePageState.docs;
  } catch (error) {
    console.warn("お知らせ読込状態", error?.code || error?.name || "unknown");
    if (!loadMore) courseNews.textContent = "お知らせを読み込めませんでした。時間をおいて再読み込みしてください。";
    else { const button = document.getElementById("loadMoreCourseNews"); if(button) {button.disabled = false; button.textContent = "再試行：過去のお知らせを表示";} }
    return;
  }
  if (!courseLoadedDocs.length) { courseNews.textContent = "コースニュースはありません。"; setNewsTabBadge(courseNewsBadge, 0); return; }
  const notices = courseLoadedDocs.map(row => ({id: row.id, ...row.data()}));

  let unreadCount = 0;

  const html = notices
    .map((notice) => {
      rememberNewsNotice("course", notice);
      const readId = `course_${notice.id}`;

      const isUnread = !readNewsIds.has(readId);

      if (isUnread) {
        unreadCount++;
      }

      return `
            <div
                class="card news-card news-readable-card"
                data-news-type="course"
                data-news-id="${escapeNewsText(notice.id)}"
                data-news-url="${escapeNewsText(notice.url || "")}">

                ${isUnread ? `<span class="news-new-label">NEW</span>` : ""}

                <div class="news-date">
                    ${escapeNewsText(newsDatePresentation(notice).label)}：${escapeNewsText(newsDatePresentation(notice).text)}
                </div>

                <div class="news-title">
                    ${escapeNewsText(notice.course || "コースニュース")}
                </div>

                <h2 class="news-summary">${escapeNewsText(notice.title || "タップして全文を表示")}</h2>

                <div class="news-link">
                    コースニュースを開く <span aria-hidden="true">›</span>
                </div>

                ${
                  isUnread
                    ? `
                            <div class="news-read-hint">
                                タップで既読
                            </div>
                        `
                    : ""
                }

            </div>
        `;
    })
    .join("");

  courseNews.innerHTML = html;
  if (coursePageState.catalog.fromCache) {
    const note = document.createElement("p"); note.className = "news-cache-note";
    note.textContent = "保存済みのお知らせを表示中です。最新情報は接続回復後に再取得します。";
    courseNews.prepend(note);
  }
  setupNewsPagination(courseNews, initialPage);
  if (coursePageState.hasMore) {
    const button = document.createElement("button"); button.id = "loadMoreCourseNews"; button.className = "btn";
    button.textContent = "過去のお知らせをさらに表示";
    button.onclick = () => { button.disabled = true; button.textContent = "読み込み中…"; void loadCourseNews(true); };
    courseNews.append(button);
  }
  const allUnread = coursePageState.catalog.ids.filter(id => !readNewsIds.has(`course_${id}`)).length;
  setNewsTabBadge(courseNewsBadge, allUnread);

}

document.getElementById("profileButton").onclick = () => {
  location.href = "profile.html";
};


const params = new URLSearchParams(location.search);

if (params.get("tab") === "course") {
  courseTab.click();
}

const requestedNewsType = params.has("courseNews")
    ? "course"
    : params.has("universityNews")
      ? "university"
      : "";
const requestedNewsId = params.get("courseNews") || params.get("universityNews") || "";
if (requestedNewsType && requestedNewsId) {
  const tab = requestedNewsType === "course" ? courseTab : universityTab;
  tab?.click();
  if (!newsDetailMap.has(`${requestedNewsType}_${requestedNewsId}`)) {
    try {
      const ref = requestedNewsType === "course" ? doc(db, "courseNews", studentNumber, "news", requestedNewsId) : doc(db, "news", requestedNewsId);
      const snapshot = await getDoc(ref);
      if(snapshot.exists()) rememberNewsNotice(requestedNewsType, {id:snapshot.id, ...snapshot.data()});
    } catch { /* Preserve the list if a stale notification no longer resolves. */ }
  }
  showNewsDetail(requestedNewsType, requestedNewsId);
}

async function loadScheduleNotices() {
 const section = document.getElementById("newsScheduleMetadata");
 try { const snapshot = await getDoc(doc(db, "schedule", "ns_yamate")); if (snapshot.exists()) renderScheduleMetadata(section, snapshot.data(), { grade: localStorage.getItem("grade") }, { individual: true }); }
 catch { if(section) section.textContent = "大学時間割の更新情報を読み込めませんでした。時間をおいて再読み込みしてください。"; }
}
