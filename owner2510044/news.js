import {
  db,
  studentNumber,
  setupTheme,
  initializePage,
  loadProfileImage,
  loadUserName,
  loadMyRanking,
  setupAdminTab,
  syncTargetedSystemNewsInbox,
  updateAssignmentNavBadge,
  updateNewsNavBadge,
} from "./common.js?owner=20261201-2";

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
} from "./owner_firestore.js?owner=20261201-2";
import { cloudinaryNewsAttachmentUrl } from "./news_attachments.mjs?owner=20261201-2";
import { richNewsHtmlFromText, sanitizeRichNewsHtml } from "./news_rich_text.mjs?owner=20261201-2";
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
const systemTab = document.getElementById("systemTab");
const systemNews = document.getElementById("systemNews");
const universityNews = document.getElementById("universityNews");
const courseNews = document.getElementById("courseNews");
const topProfileImage = document.getElementById("topProfileImage");
const universityNewsBadge = document.getElementById("universityNewsBadge");
const courseNewsBadge = document.getElementById("courseNewsBadge");
const systemNewsBadge = document.getElementById("systemNewsBadge");
const markAllReadButton = document.getElementById("markAllReadButton");

let readNewsIds = new Set();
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
  modal.innerHTML = `<div class="news-detail-backdrop" data-close-news-detail></div><article class="news-detail-dialog" role="dialog" aria-modal="true"><button type="button" class="news-detail-close" data-close-news-detail aria-label="閉じる">×</button><div class="news-detail-type">${type === "system" ? "CareMateからのお知らせ" : type === "course" ? "コースニュース" : "大学からのお知らせ"}</div><h2>${escapeNewsText(title)}</h2><time>${escapeNewsText(formatDateTime(notice.createdAt?.toDate?.() || notice.postedAt?.toDate?.() || notice.posted || notice.date || null))}</time><div class="news-detail-body" style="${style}">${richBody}</div></article>`;
  document.body.append(modal);
  modal.addEventListener("click", (event) => {
    if (event.target.closest("[data-close-news-detail]")) modal.remove();
  });
}

function rememberNewsNotice(type, notice) {
  newsDetailMap.set(`${type}_${notice.id}`, notice);
}

function setupNewsPagination(container) {
  const cards = [...container.querySelectorAll(".news-readable-card")];
  const pageSize = 5;
  if (cards.length <= pageSize) return;
  const pageCount = Math.ceil(cards.length / pageSize);
  const pager = document.createElement("nav");
  pager.className = "news-pagination";
  let page = 0;
  const render = () => {
    cards.forEach((card, index) => {
      card.hidden = Math.floor(index / pageSize) !== page;
    });
    pager.innerHTML = Array.from({ length: pageCount }, (_, index) => `<button type="button" class="${index === page ? "is-active" : ""}" data-news-page="${index + 1}">${index + 1}</button>`).join("");
  };
  pager.addEventListener("click", (event) => {
    const button = event.target.closest("[data-news-page]");
    if (!button) return;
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
    const snapshot = await getDocs(
      collection(db, "users", studentNumber, "readNews"),
    );

    readNewsIds = new Set(snapshot.docs.map((readDoc) => readDoc.id));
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
    await setDoc(doc(db, "users", studentNumber, "readNews", readId), {
      type,
      newsId: originalNewsId,
      studentNumber,
      readAt: serverTimestamp(),
    });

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

      const snapshot = await getDocs(
        collection(db, "courseNews", studentNumber, "news"),
      );

      newsIds = snapshot.docs
        .map((newsDoc) => newsDoc.id)
        .filter((newsId) => !readNewsIds.has(`course_${newsId}`));
    } else {
      type = "system";
      targetContainer = systemNews;
      targetBadge = systemNewsBadge;

      const snapshot = await getDocs(collection(db, "systemNews"));

      newsIds = snapshot.docs
        .map((newsDoc) => newsDoc.id)
        .filter((newsId) => !readNewsIds.has(`system_${newsId}`));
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
  loadMyRanking(),
  loadProfileImage(topProfileImage),
  loadNews(),
  loadCourseNews(),
  loadSystemNews(),
  updateAssignmentNavBadge(),
  updateNewsNavBadge(),
]);

universityTab.onclick = () => {
  universityTab.classList.add("active");

  courseTab.classList.remove("active");
  systemTab.classList.remove("active");

  universityNews.style.display = "block";
  courseNews.style.display = "none";
  systemNews.style.display = "none";
};

courseTab.onclick = () => {
  courseTab.classList.add("active");

  universityTab.classList.remove("active");
  systemTab.classList.remove("active");

  universityNews.style.display = "none";
  courseNews.style.display = "block";
  systemNews.style.display = "none";
};

systemTab.onclick = () => {
  systemTab.classList.add("active");

  universityTab.classList.remove("active");
  courseTab.classList.remove("active");

  universityNews.style.display = "none";
  courseNews.style.display = "none";
  systemNews.style.display = "block";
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
        getTimestampMilliseconds(b.postedAt) -
        getTimestampMilliseconds(a.postedAt),
    );

  let unreadCount = 0;

  const html = notices
    .map((notice) => {
      rememberNewsNotice("university", notice);
      const posted = notice.postedAt?.toDate?.() || null;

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
                data-news-id="${notice.id}">

                ${isUnread ? `<span class="news-new-label">NEW</span>` : ""}

                <div class="news-date">
                    ${formatDateTime(posted)}
                </div>

                <div class="news-summary">タップして本文を表示</div>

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

async function loadCourseNews() {
  if (!studentNumber) {
    courseNews.innerHTML = "コースニュースはありません。";

    setNewsTabBadge(courseNewsBadge, 0);

    return;
  }

  const q = query(
    collection(db, "courseNews", studentNumber, "news"),
    orderBy("createdAt", "desc"),
  );

  const snapshot = await getDocs(q);

  if (snapshot.empty) {
    courseNews.innerHTML = "コースニュースはありません。";

    setNewsTabBadge(courseNewsBadge, 0);

    return;
  }

  const notices = snapshot.docs
    .map((newsDoc) => ({
      id: newsDoc.id,
      ...newsDoc.data(),
    }))
    .sort(
      (a, b) => parseCourseNewsDate(b.posted) - parseCourseNewsDate(a.posted),
    );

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
                data-news-id="${notice.id}"
                data-news-url="${notice.url || ""}">

                ${isUnread ? `<span class="news-new-label">NEW</span>` : ""}

                <div class="news-date">
                    ${formatCourseNewsDate(notice.posted)}
                </div>

                <div class="news-title">
                    📘 ${notice.course || ""}
                </div>

                <div class="news-summary">${escapeNewsText(notice.title || "タップして全文を表示")}</div>

                <div class="news-link">
                    🗞️ コースニュースを開く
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
  setupNewsPagination(courseNews);

  setNewsTabBadge(courseNewsBadge, unreadCount);
}

document.getElementById("profileButton").onclick = () => {
  location.href = "profile.html";
};

async function loadSystemNews() {
  if (!studentNumber) {
    systemNews.innerHTML = "manaba認証後に表示されます。";

    setNewsTabBadge(systemNewsBadge, 0);

    return;
  }

  await syncTargetedSystemNewsInbox();

  const q = query(collection(db, "systemNews"), orderBy("createdAt", "desc"));

  const [snapshot, targetedSnapshot] = await Promise.all([
    getDocs(q),
    getDocs(collection(db, "users", studentNumber, "targetedSystemNews")),
  ]);

  if (snapshot.empty && targetedSnapshot.empty) {
    systemNews.innerHTML = "CareMateからのお知らせはありません。";

    setNewsTabBadge(systemNewsBadge, 0);

    return;
  }

  let unreadCount = 0;

  const notices = [...snapshot.docs, ...targetedSnapshot.docs]
    .map((newsDoc) => ({
      id: newsDoc.id,
      ...newsDoc.data(),
    }))
    .sort((noticeA, noticeB) => {
      const importantDifference =
        Number(noticeB.important === true) - Number(noticeA.important === true);

      if (importantDifference !== 0) {
        return importantDifference;
      }

      return (
        getTimestampMilliseconds(noticeB.createdAt) -
        getTimestampMilliseconds(noticeA.createdAt)
      );
    });

  const html = notices
    .map((notice) => {
      rememberNewsNotice("system", notice);
      const created = notice.createdAt?.toDate?.() || null;

      const readId = `system_${notice.id}`;

      const isUnread = !readNewsIds.has(readId);

      if (isUnread) {
        unreadCount++;
      }

      const attachments = (Array.isArray(notice.attachments) ? notice.attachments : [])
        .filter((item) => item &&
          ["image/jpeg", "image/png", "image/webp", "application/pdf"].includes(item.type));
      const attachmentHtml = attachments.map((item) => {
        const url = cloudinaryNewsAttachmentUrl(item.url, item.type);
        if (!url) return "";
        const name = escapeNewsText(item.name || "添付ファイル");
        const href = escapeNewsText(url);
        return item.type === "application/pdf"
          ? `<a class="btn system-news-attachment-button" href="${href}" target="_blank" rel="noopener noreferrer">📄 PDFを見る：${name}</a>`
          : `<a class="system-news-photo-link" href="${href}" target="_blank" rel="noopener noreferrer"><img src="${href}" alt="${name}" loading="lazy"><span>${name}</span></a>`;
      }).join("");

      return `
            <div
                class="card news-card news-readable-card${
                  notice.important === true ? " is-important" : ""
                }"
                data-news-type="system"
                data-news-id="${notice.id}">

                ${isUnread ? `<span class="news-new-label">NEW</span>` : ""}

                <div class="news-title">
                    💙 ${escapeNewsText(notice.title)}
                    ${
                      notice.important === true
                        ? `<span class="news-important-badge">📌 重要</span>`
                        : ""
                    }
                </div>

                <div class="news-summary">タップして本文を表示</div>

                ${attachmentHtml ? `<div class="system-news-attachments">${attachmentHtml}</div>` : ""}

                <div class="news-date">
                    ${formatDateTime(created)}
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

  systemNews.innerHTML = html;
  setupNewsPagination(systemNews);

  setNewsTabBadge(systemNewsBadge, unreadCount);
}

systemNews.addEventListener("click", async (event) => {
  if (event.target.closest(".system-news-attachments a")) {
    return;
  }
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

  decreaseNewsTabBadge(systemNewsBadge);

  await updateNewsNavBadge();
});

const params = new URLSearchParams(location.search);

if (params.get("tab") === "course") {
  courseTab.click();
}

const requestedNewsType = params.has("systemNews")
  ? "system"
  : params.has("courseNews")
    ? "course"
    : params.has("universityNews")
      ? "university"
      : "";
const requestedNewsId = params.get("systemNews") || params.get("courseNews") || params.get("universityNews") || "";
if (requestedNewsType && requestedNewsId) {
  const tab = requestedNewsType === "system" ? systemTab : requestedNewsType === "course" ? courseTab : universityTab;
  tab?.click();
  setTimeout(() => showNewsDetail(requestedNewsType, requestedNewsId), 500);
}
