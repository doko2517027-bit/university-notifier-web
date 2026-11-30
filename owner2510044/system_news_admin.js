import {
  db,
  studentNumber,
  setupTheme,
  initializePage,
  loadProfileImage,
  loadUserName,
  loadMyRanking,
  setupAdminTab,
  isAdmin,
  showToast,
  updateAssignmentNavBadge,
  updateNewsNavBadge,
} from "./common.js?owner=20261201-4";

import {
  collection,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  getDocs,
  query,
  orderBy,
  onSnapshot,
  serverTimestamp,
} from "./owner_firestore.js?owner=20261201-2";
import { cloudinaryNewsAttachmentUrl, validNewsAttachments } from "./news_attachments.mjs?owner=20261201-2";
import { formatAcademicGrade } from "./grade_display.mjs?owner=20261201-2";
import {
  applyRichNewsCommand,
  getRichNewsEditorHtml,
  getRichNewsEditorText,
  richNewsHtmlFromText,
  sanitizeRichNewsHtml,
  setRichNewsEditorContent,
} from "./news_rich_text.mjs?owner=20261201-2";

/* ========================================
   HTML要素
======================================== */

const userName = document.getElementById("userName");

const themeButton = document.getElementById("themeButton");

const topProfileImage = document.getElementById("topProfileImage");

const backButton = document.getElementById("backButton");

const systemNewsTotalCount = document.getElementById("systemNewsTotalCount");

const systemNewsTodayCount = document.getElementById("systemNewsTodayCount");

const systemNewsPendingCount = document.getElementById(
  "systemNewsPendingCount",
);

const systemNewsTitle = document.getElementById("systemNewsTitle");

const systemNewsBody = document.getElementById("systemNewsBody");
const systemNewsBodyEditor = document.getElementById("systemNewsBodyEditor");
const systemNewsPreviewTitle = document.getElementById("systemNewsPreviewTitle");
const systemNewsPreviewBody = document.getElementById("systemNewsPreviewBody");
const systemNewsAttachments = document.getElementById("systemNewsAttachments");
const systemNewsAttachmentSummary = document.getElementById("systemNewsAttachmentSummary");

async function uploadNewsAttachment(file) {
  const resource = file.type === "application/pdf" ? "raw" : "image";
  const form = new FormData();
  form.append("file", file);
  form.append("upload_preset", "caremate_upload");
  const response = await fetch(`https://api.cloudinary.com/v1_1/vpctonjf/${resource}/upload`, {
    method: "POST",
    body: form,
  });
  const data = await response.json();
  const url = cloudinaryNewsAttachmentUrl(data.secure_url, file.type);
  if (!response.ok || !url || data.resource_type !== resource) {
    throw new Error(data.error?.message || "写真・PDFのアップロードに失敗しました。");
  }
  return {
    name: file.name.slice(0, 160),
    type: file.type,
    size: file.size,
    url,
    publicId: String(data.public_id || ""),
  };
}

const systemNewsTitleCount = document.getElementById("systemNewsTitleCount");

const systemNewsBodyCount = document.getElementById("systemNewsBodyCount");

const sendSystemNewsNotification = document.getElementById(
  "sendSystemNewsNotification",
);

const systemNewsImportant = document.getElementById("systemNewsImportant");

const systemNewsRecipientMode = document.getElementById(
  "systemNewsRecipientMode",
);
const systemNewsRecipientChecklist = document.getElementById(
  "systemNewsRecipientChecklist",
);
const systemNewsRecipientCount = document.getElementById("systemNewsRecipientCount");
const systemNewsGradeTarget = document.getElementById("systemNewsGradeTarget");
const systemNewsGradeSelect = document.getElementById("systemNewsGradeSelect");
const systemNewsIndividualTarget = document.getElementById(
  "systemNewsIndividualTarget",
);

let newsRecipientUsers = [];

function selectedStudentNumbers(container) {
  return [...(container?.querySelectorAll('input[data-student-number]:checked') || [])]
    .map((input) => String(input.dataset.studentNumber || ""))
    .filter((value) => /^\d{7}$/.test(value));
}

function updateRecipientCount(container, counter) {
  if (counter) counter.textContent = `${selectedStudentNumbers(container).length}人選択`;
}

function renderRecipientChecklist(container, counter, users, selected = []) {
  if (!container) return;
  const selectedSet = new Set(selected);
  container.innerHTML = users.length
    ? users.map((user) => {
        const name = escapeHtml(String(user.publicProfile?.name || user.name || "氏名未設定"));
        const grade = escapeHtml(formatAcademicGrade(user.grade));
        return `<label class="system-news-recipient-option">
          <input type="checkbox" data-student-number="${user.id}" ${selectedSet.has(user.id) ? "checked" : ""} />
          <span><strong>${user.id}　${name}</strong><small>${grade}</small></span>
        </label>`;
      }).join("")
    : '<div class="system-news-recipient-empty">登録済み学生がいません</div>';
  updateRecipientCount(container, counter);
}

function updateRecipientControls() {
  const mode = systemNewsRecipientMode?.value || "all";
  if (systemNewsGradeTarget) systemNewsGradeTarget.hidden = mode !== "grade";
  if (systemNewsIndividualTarget) {
    systemNewsIndividualTarget.hidden = !["only", "exclude"].includes(mode);
  }
}

async function loadNewsRecipients() {
  if (!systemNewsRecipientChecklist) return;
  const [userSnapshot, publicSnapshot] = await Promise.all([
    getDocs(collection(db, "users")),
    getDocs(collection(db, "publicUsers")),
  ]);
  const publicUsers = new Map(
    publicSnapshot.docs.map((item) => [item.id, item.data() || {}]),
  );
  newsRecipientUsers = userSnapshot.docs
    .map((item) => ({
      id: item.id,
      ...item.data(),
      publicProfile: publicUsers.get(item.id) || {},
    }))
    .filter((item) => /^\d{7}$/.test(item.id))
    .sort((a, b) => a.id.localeCompare(b.id));
  renderRecipientChecklist(
    systemNewsRecipientChecklist,
    systemNewsRecipientCount,
    newsRecipientUsers,
  );
}

const postSystemNews = document.getElementById("postSystemNews");

const systemNewsSearch = document.getElementById("systemNewsSearch");

const systemNewsSort = document.getElementById("systemNewsSort");

const systemNewsFilteredCount = document.getElementById(
  "systemNewsFilteredCount",
);

const refreshSystemNews = document.getElementById("refreshSystemNews");

const systemNewsList = document.getElementById("systemNewsList");

/* 編集モーダル */

const editSystemNewsModal = document.getElementById("editSystemNewsModal");

const editSystemNewsId = document.getElementById("editSystemNewsId");

const editSystemNewsTitle = document.getElementById("editSystemNewsTitle");

const editSystemNewsBody = document.getElementById("editSystemNewsBody");
const editSystemNewsBodyEditor = document.getElementById("editSystemNewsBodyEditor");
const editSystemNewsPreviewTitle = document.getElementById("editSystemNewsPreviewTitle");
const editSystemNewsPreviewBody = document.getElementById("editSystemNewsPreviewBody");

const editSystemNewsImportant = document.getElementById(
  "editSystemNewsImportant",
);
const editSystemNewsRecipientMode = document.getElementById("editSystemNewsRecipientMode");
const editSystemNewsGradeTarget = document.getElementById("editSystemNewsGradeTarget");
const editSystemNewsGradeSelect = document.getElementById("editSystemNewsGradeSelect");
const editSystemNewsIndividualTarget = document.getElementById("editSystemNewsIndividualTarget");
const editSystemNewsRecipientChecklist = document.getElementById("editSystemNewsRecipientChecklist");
const editSystemNewsRecipientCount = document.getElementById("editSystemNewsRecipientCount");
const editSystemNewsNotification = document.getElementById("editSystemNewsNotification");

function updateEditRecipientControls() {
  const mode = editSystemNewsRecipientMode?.value || "all";
  if (editSystemNewsGradeTarget) editSystemNewsGradeTarget.hidden = mode !== "grade";
  if (editSystemNewsIndividualTarget) {
    editSystemNewsIndividualTarget.hidden = !["only", "exclude"].includes(mode);
  }
}

const cancelSystemNewsEdit = document.getElementById("cancelSystemNewsEdit");

const saveSystemNewsEdit = document.getElementById("saveSystemNewsEdit");

/* 削除モーダル */

const deleteSystemNewsModal = document.getElementById("deleteSystemNewsModal");

const deleteSystemNewsTitle = document.getElementById("deleteSystemNewsTitle");
const deleteSystemNewsAttachmentNote = document.getElementById("deleteSystemNewsAttachmentNote");

const cancelSystemNewsDelete = document.getElementById(
  "cancelSystemNewsDelete",
);

const confirmSystemNewsDelete = document.getElementById(
  "confirmSystemNewsDelete",
);

/* ========================================
   状態
======================================== */

let systemNewsItems = [];

let selectedDeleteId = "";

let selectedDeleteCollection = "systemNews";

let stopSystemNewsListener = null;

let stopTargetedSystemNewsListener = null;

const richEditorSelections = new Map();

function saveRichEditorSelection(editor) {
  const selection = editor?.ownerDocument?.getSelection?.();
  if (!editor || !selection?.rangeCount) return;
  const range = selection.getRangeAt(0);
  if (editor.contains(range.commonAncestorContainer)) {
    richEditorSelections.set(editor.id, range.cloneRange());
  }
}

function restoreRichEditorSelection(editor) {
  const range = richEditorSelections.get(editor?.id);
  const selection = editor?.ownerDocument?.getSelection?.();
  if (!editor || !range || !selection) return;
  selection.removeAllRanges();
  selection.addRange(range);
}

function updateRichNewsPreview(editor, hiddenInput, titleInput, previewTitle, previewBody) {
  if (!editor) return;
  const text = getRichNewsEditorText(editor);
  if (hiddenInput) hiddenInput.value = text;
  if (previewTitle) previewTitle.textContent = titleInput?.value.trim() || "タイトルを入力してください";
  if (previewBody) {
    previewBody.innerHTML = getRichNewsEditorHtml(editor) || "本文を入力すると、ここに学生側の表示が出ます。";
  }
}

function setupRichNewsEditors() {
  const editorConfigs = [
    {
      editor: systemNewsBodyEditor,
      hiddenInput: systemNewsBody,
      titleInput: systemNewsTitle,
      previewTitle: systemNewsPreviewTitle,
      previewBody: systemNewsPreviewBody,
    },
    {
      editor: editSystemNewsBodyEditor,
      hiddenInput: editSystemNewsBody,
      titleInput: editSystemNewsTitle,
      previewTitle: editSystemNewsPreviewTitle,
      previewBody: editSystemNewsPreviewBody,
    },
  ];

  editorConfigs.forEach((config) => {
    const { editor, titleInput } = config;
    if (!editor) return;
    editor.addEventListener("input", () => {
      updateRichNewsPreview(...Object.values(config));
      updatePostForm();
    });
    editor.addEventListener("keyup", () => saveRichEditorSelection(editor));
    editor.addEventListener("mouseup", () => saveRichEditorSelection(editor));
    titleInput?.addEventListener("input", () => updateRichNewsPreview(...Object.values(config)));
    updateRichNewsPreview(...Object.values(config));
  });

  document.querySelectorAll("[data-rich-toolbar]").forEach((toolbar) => {
    const editor = document.getElementById(toolbar.dataset.editorId || "");
    if (!editor) return;
    toolbar.addEventListener("pointerdown", () => saveRichEditorSelection(editor));
    toolbar.addEventListener("mousedown", (event) => {
      if (event.target.closest("button[data-rich-command]")) event.preventDefault();
    });
    const applyControl = (control) => {
      const command = control.dataset.richCommand;
      if (!command) return;
      restoreRichEditorSelection(editor);
      applyRichNewsCommand(editor, command, "value" in control ? control.value : null);
      saveRichEditorSelection(editor);
      const config = editorConfigs.find((item) => item.editor === editor);
      if (config) updateRichNewsPreview(...Object.values(config));
      updatePostForm();
    };
    toolbar.addEventListener("click", (event) => {
      const button = event.target.closest("button[data-rich-command]");
      if (button) applyControl(button);
    });
    toolbar.addEventListener("change", (event) => {
      const control = event.target.closest("select[data-rich-command], input[data-rich-command]");
      if (control) applyControl(control);
    });
  });
}

/* ========================================
   初期化
======================================== */

setupTheme(themeButton);

const admin = await isAdmin();

if (!admin) {
  alert("管理者のみアクセスできます。");

  location.href = "index.html";

  throw new Error("管理者権限がありません。");
}

await initializePage([
  setupAdminTab(),
  loadUserName(userName),
  loadMyRanking(),
  loadProfileImage(topProfileImage),
  updateAssignmentNavBadge(),
  updateNewsNavBadge(),
]);

await loadNewsRecipients().catch((error) =>
  console.error("お知らせ対象学生取得エラー:", error),
);

setupEvents();

setupRichNewsEditors();

updateRecipientControls();

updatePostForm();

startSystemNewsListener();

/* ========================================
   Firestore監視
======================================== */

function startSystemNewsListener() {
  if (stopSystemNewsListener) {
    stopSystemNewsListener();
  }

  if (stopTargetedSystemNewsListener) {
    stopTargetedSystemNewsListener();
  }

  const updateNewsItems = () => {
    systemNewsItems = [...globalSystemNewsItems, ...targetedSystemNewsItems];

    renderSystemNews();
  };

  let globalSystemNewsItems = [];

  let targetedSystemNewsItems = [];

  const newsQuery = query(
    collection(db, "systemNews"),
    orderBy("createdAt", "desc"),
  );

  stopSystemNewsListener = onSnapshot(
    newsQuery,
    (snapshot) => {
      globalSystemNewsItems = snapshot.docs.map((newsDocument) => ({
        id: newsDocument.id,

        sourceCollection: "systemNews",

        ...newsDocument.data(),
      }));

      updateNewsItems();
    },
    (error) => {
      console.error("CareMateお知らせ取得エラー:", error);

      if (systemNewsList) {
        systemNewsList.innerHTML = `
                        <div class="system-news-loading">
                            お知らせの取得に失敗しました。
                        </div>
                    `;
      }
    },
  );

  const targetedNewsQuery = query(
    collection(db, "targetedSystemNews"),
    orderBy("createdAt", "desc"),
  );

  stopTargetedSystemNewsListener = onSnapshot(
    targetedNewsQuery,
    (snapshot) => {
      targetedSystemNewsItems = snapshot.docs.map((newsDocument) => ({
        id: newsDocument.id,

        sourceCollection: "targetedSystemNews",

        ...newsDocument.data(),
      }));

      updateNewsItems();
    },
    (error) => {
      console.error("指定先お知らせ取得エラー:", error);
    },
  );
}

/* ========================================
   イベント
======================================== */

function setupEvents() {
  if (backButton) {
    backButton.onclick = () => {
      location.href = "admin.html";
    };
  }

  [systemNewsTitle].filter(Boolean).forEach((input) => {
    input.addEventListener("input", updatePostForm);
  });
  systemNewsAttachments?.addEventListener("change", () => {
    const files = [...systemNewsAttachments.files];
    systemNewsAttachmentSummary.textContent = files.length
      ? `${files.length}件を添付：${files.map((file) => file.name).join("、")}`
      : "";
  });
  systemNewsRecipientMode?.addEventListener("change", updateRecipientControls);
  systemNewsRecipientChecklist?.addEventListener("change", () => {
    updateRecipientCount(systemNewsRecipientChecklist, systemNewsRecipientCount);
  });
  editSystemNewsRecipientMode?.addEventListener("change", updateEditRecipientControls);
  editSystemNewsRecipientChecklist?.addEventListener("change", () => {
    updateRecipientCount(editSystemNewsRecipientChecklist, editSystemNewsRecipientCount);
  });

  if (postSystemNews) {
    postSystemNews.onclick = postNews;
  }

  if (systemNewsSearch) {
    systemNewsSearch.addEventListener("input", renderSystemNews);
  }

  if (systemNewsSort) {
    systemNewsSort.addEventListener("change", renderSystemNews);
  }

  if (refreshSystemNews) {
    refreshSystemNews.onclick = refreshNewsList;
  }

  if (systemNewsList) {
    systemNewsList.addEventListener("click", (event) => {
      const editButton = event.target.closest(".edit-system-news");

      if (editButton) {
        openEditModal(editButton.dataset.id, editButton.dataset.source);

        return;
      }

      const deleteButton = event.target.closest(".delete-system-news");

      if (deleteButton) {
        openDeleteModal(deleteButton.dataset.id, deleteButton.dataset.source);
      }
    });
  }

  if (cancelSystemNewsEdit) {
    cancelSystemNewsEdit.onclick = () => {
      closeModal(editSystemNewsModal);
    };
  }

  if (saveSystemNewsEdit) {
    saveSystemNewsEdit.onclick = saveEditedNews;
  }

  if (cancelSystemNewsDelete) {
    cancelSystemNewsDelete.onclick = () => {
      closeModal(deleteSystemNewsModal);
    };
  }

  if (confirmSystemNewsDelete) {
    confirmSystemNewsDelete.onclick = deleteSelectedNews;
  }

  [editSystemNewsModal, deleteSystemNewsModal]
    .filter(Boolean)
    .forEach((modal) => {
      modal.addEventListener("click", (event) => {
        if (event.target === modal) {
          closeModal(modal);
        }
      });
    });
}

/* ========================================
   新規投稿
======================================== */

function updatePostForm() {
  const titleLength = systemNewsTitle?.value.length || 0;

  const bodyText = getRichNewsEditorText(systemNewsBodyEditor);
  const bodyLength = bodyText.length;

  if (systemNewsTitleCount) {
    systemNewsTitleCount.textContent = String(titleLength);
  }

  if (systemNewsBodyCount) {
    systemNewsBodyCount.textContent = String(bodyLength);
  }

  if (postSystemNews) {
    postSystemNews.disabled =
      !systemNewsTitle?.value.trim() || !bodyText || bodyLength > 5000;
  }
}

async function postNews() {
  if (!postSystemNews) {
    return;
  }

  const title = systemNewsTitle?.value.trim() || "";

  const body = getRichNewsEditorText(systemNewsBodyEditor);
  const bodyHtml = getRichNewsEditorHtml(systemNewsBodyEditor);

  if (!title || !body || body.length > 5000) {
    alert("タイトルと本文を入力してください。");

    return;
  }

  const files = [...(systemNewsAttachments?.files || [])];
  if (!validNewsAttachments(files)) {
    alert("写真・PDFは4件まで、各5MB以下のJPEG・PNG・WebP・PDFを選んでください。");
    return;
  }

  const shouldNotify = sendSystemNewsNotification?.checked !== false;

  const recipients = [...new Set(selectedStudentNumbers(systemNewsRecipientChecklist))];
  const recipientMode = systemNewsRecipientMode?.value || "all";
  const targetGrades = [
    ...new Set(
      [...(systemNewsGradeSelect?.selectedOptions || [])].map(
        (option) => option.value,
      ),
    ),
  ];
  if (recipients.some((value) => !/^\d{7}$/.test(value))) {
    alert("学籍番号は7桁の数字で入力してください。");
    return;
  }
  if (recipientMode === "grade" && targetGrades.length === 0) {
    alert("表示・通知する学年を選んでください。");
    return;
  }
  if (recipientMode === "only" && recipients.length === 0) {
    alert("表示・通知する学生を選んでください。");
    return;
  }

  postSystemNews.disabled = true;

  postSystemNews.textContent = "投稿中...";

  const sourceCollection = recipientMode === "all"
    ? "systemNews"
    : "targetedSystemNews";
  const newsRef = doc(collection(db, sourceCollection));
  try {
    const attachments = [];
    for (const file of files) {
      attachments.push(await uploadNewsAttachment(file));
    }
    await setDoc(newsRef, {
        title,
        body,
        bodyHtml,
        attachments,

        author: studentNumber || "",

        createdAt: serverTimestamp(),

        updatedAt: null,

        updatedBy: null,

        important: systemNewsImportant?.checked === true,
        format: { richText: true, version: 1 },

        /*
                既存通知処理との互換性を維持
                */

        notifyTarget: shouldNotify
          ? sourceCollection === "targetedSystemNews"
            ? "selectedUsers"
            : "allUsers"
          : "none",

        notificationRequested: shouldNotify,

        notificationSentAt: shouldNotify ? null : serverTimestamp(),
        audienceMode: recipientMode,
        targetStudentNumbers: recipientMode === "only" ? recipients : [],
        excludedStudentNumbers: recipientMode === "exclude" ? recipients : [],
        targetGrades: recipientMode === "grade" ? targetGrades : [],
      });

    if (systemNewsTitle) {
      systemNewsTitle.value = "";
    }

    if (systemNewsBody) {
      systemNewsBody.value = "";
    }
    if (systemNewsBodyEditor) systemNewsBodyEditor.innerHTML = "";
    if (systemNewsAttachments) systemNewsAttachments.value = "";
    if (systemNewsAttachmentSummary) systemNewsAttachmentSummary.textContent = "";

    if (systemNewsImportant) {
      systemNewsImportant.checked = false;
    }
    updateRichNewsPreview(
      systemNewsBodyEditor,
      systemNewsBody,
      systemNewsTitle,
      systemNewsPreviewTitle,
      systemNewsPreviewBody,
    );

    if (sendSystemNewsNotification) {
      sendSystemNewsNotification.checked = true;
    }
    systemNewsRecipientChecklist
      ?.querySelectorAll('input[data-student-number]')
      .forEach((input) => { input.checked = false; });
    updateRecipientCount(systemNewsRecipientChecklist, systemNewsRecipientCount);

    updatePostForm();

    showToast("お知らせを投稿しました");
  } catch (error) {
    console.error("お知らせ投稿エラー:", error);
    alert("お知らせの投稿に失敗しました。再投稿前に添付ファイルの状態を確認してください。");
  } finally {
    postSystemNews.textContent = "お知らせを投稿する";

    updatePostForm();
  }
}

/* ========================================
   一覧表示
======================================== */

function renderSystemNews() {
  updateSummary();

  if (!systemNewsList) {
    return;
  }

  const keyword = String(systemNewsSearch?.value || "")
    .trim()
    .toLowerCase();

  let filteredItems = systemNewsItems.filter((news) => {
    if (!keyword) {
      return true;
    }

    const searchTarget =
      `${news.title || ""} ` + `${news.body || ""}`.toLowerCase();

    return searchTarget.includes(keyword);
  });

  const oldestFirst = systemNewsSort?.value === "oldest";

  filteredItems = [...filteredItems].sort((newsA, newsB) => {
    // 重要なお知らせは日付順より優先して先頭へ固定する。
    const importantDifference =
      Number(newsB.important === true) - Number(newsA.important === true);

    if (importantDifference !== 0) {
      return importantDifference;
    }

    const timeDifference =
      getTimestampMilliseconds(newsA.createdAt) -
      getTimestampMilliseconds(newsB.createdAt);

    return oldestFirst ? timeDifference : -timeDifference;
  });

  if (systemNewsFilteredCount) {
    systemNewsFilteredCount.textContent = `${filteredItems.length}件を表示`;
  }

  if (filteredItems.length === 0) {
    systemNewsList.innerHTML = `
            <div class="system-news-loading">
                条件に一致するお知らせはありません。
            </div>
        `;

    return;
  }

  systemNewsList.innerHTML = filteredItems.map(createSystemNewsHtml).join("");
}

function createSystemNewsHtml(news) {
  const createdDate = formatDate(news.createdAt);

  const updatedDate = formatDate(news.updatedAt);

  const notificationText =
    news.notifyTarget === "none" || news.notificationRequested === false
      ? "🔕 通知なし"
      : "🔔 即時通知";

  const selectedRecipients = Array.isArray(news.targetStudentNumbers)
    ? news.targetStudentNumbers
    : [];

  const excludedRecipients = Array.isArray(news.excludedStudentNumbers)
    ? news.excludedStudentNumbers
    : [];

  const targetGrades = Array.isArray(news.targetGrades)
    ? news.targetGrades
    : [];

  const recipientText =
    news.sourceCollection !== "targetedSystemNews"
      ? "全員"
      : targetGrades.length
        ? `学年：${targetGrades.map((grade) => formatAcademicGrade(grade, "")).join("、")}`
        : selectedRecipients.length
        ? `指定：${selectedRecipients.join("、")}`
        : excludedRecipients.length
          ? `除外：${excludedRecipients.join("、")}`
          : "全員";

  return `
        <article
            class="
                system-news-item
                ${news.important ? "is-important" : ""}
            ">

            <div class="system-news-item-heading">

                <div>

                    ${
                      news.important
                        ? `
                                <span class="system-news-important-badge">
                                    📌 重要
                                </span>
                            `
                        : ""
                    }

                    <h3>
                        ${escapeHtml(news.title || "タイトルなし")}
                    </h3>

                </div>

                <span class="system-news-notification-status">

                    ${notificationText}

                </span>

            </div>


            <div class="system-news-item-body">

                ${sanitizeRichNewsHtml(news.bodyHtml || richNewsHtmlFromText(news.body || ""))}

            </div>

            ${Array.isArray(news.attachments) && news.attachments.length
              ? `<div class="system-news-attachment-summary">添付：${news.attachments.map((item) => {
                  const url = cloudinaryNewsAttachmentUrl(item.url, item.type);
                  return url
                    ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(item.name || "ファイル")}</a>`
                    : escapeHtml(item.name || "ファイル");
                }).join("、")}</div>`
              : ""}


            <div class="system-news-item-meta">

                <span>
                    投稿日：
                    ${escapeHtml(createdDate)}
                </span>

                ${
                  news.updatedAt
                    ? `
                            <span>
                                更新日：
                                ${escapeHtml(updatedDate)}
                            </span>
                        `
                    : ""
                }

                <span>
                    投稿者：
                    ${escapeHtml(news.author || "-")}
                </span>

                <span>
                    表示・通知対象：
                    ${escapeHtml(recipientText)}
                </span>

            </div>


            <div class="system-news-item-actions">

                <button
                    type="button"
                    class="btn edit-system-news"
                    data-id="${escapeHtml(news.id)}"
                    data-source="${escapeHtml(news.sourceCollection || "systemNews")}">

                    編集

                </button>

                <button
                    type="button"
                    class="btn btn-danger delete-system-news"
                    data-id="${escapeHtml(news.id)}"
                    data-source="${escapeHtml(news.sourceCollection || "systemNews")}">

                    削除

                </button>

            </div>

        </article>
    `;
}

/* ========================================
   件数表示
======================================== */

function updateSummary() {
  const today = new Date();

  let todayCount = 0;

  systemNewsItems.forEach((news) => {
    const date = timestampToDate(news.createdAt);

    if (
      date &&
      date.getFullYear() === today.getFullYear() &&
      date.getMonth() === today.getMonth() &&
      date.getDate() === today.getDate()
    ) {
      todayCount += 1;
    }
  });

  setText(systemNewsTotalCount, `${systemNewsItems.length}件`);

  setText(systemNewsTodayCount, `${todayCount}件`);
}

/* ========================================
   編集
======================================== */

function openEditModal(newsId, sourceCollection = "systemNews") {
  const news = systemNewsItems.find(
    (item) =>
      item.id === newsId &&
      (item.sourceCollection || "systemNews") === sourceCollection,
  );

  if (!news) {
    alert("お知らせが見つかりません。");

    return;
  }

  if (editSystemNewsId) {
    editSystemNewsId.value = `${news.sourceCollection || "systemNews"}:${news.id}`;
  }

  if (editSystemNewsTitle) {
    editSystemNewsTitle.value = news.title || "";
  }

  if (editSystemNewsBody) {
    editSystemNewsBody.value = news.body || "";
  }
  setRichNewsEditorContent(editSystemNewsBodyEditor, news.bodyHtml, news.body || "");

  if (editSystemNewsImportant) {
    editSystemNewsImportant.checked = news.important === true;
  }
  const audienceMode = sourceCollection === "systemNews"
    ? "all"
    : String(news.audienceMode || (
        Array.isArray(news.targetGrades) && news.targetGrades.length
          ? "grade"
          : Array.isArray(news.targetStudentNumbers) && news.targetStudentNumbers.length
            ? "only"
            : "exclude"
      ));
  if (editSystemNewsRecipientMode) editSystemNewsRecipientMode.value = audienceMode;
  if (editSystemNewsGradeSelect) {
    const selectedGrades = new Set((news.targetGrades || []).map(String));
    [...editSystemNewsGradeSelect.options].forEach((option) => {
      option.selected = selectedGrades.has(option.value);
    });
  }
  const selectedStudents = audienceMode === "exclude"
    ? news.excludedStudentNumbers || []
    : news.targetStudentNumbers || [];
  renderRecipientChecklist(
    editSystemNewsRecipientChecklist,
    editSystemNewsRecipientCount,
    newsRecipientUsers,
    selectedStudents,
  );
  if (editSystemNewsNotification) editSystemNewsNotification.checked = false;
  updateEditRecipientControls();
  updateRichNewsPreview(
    editSystemNewsBodyEditor,
    editSystemNewsBody,
    editSystemNewsTitle,
    editSystemNewsPreviewTitle,
    editSystemNewsPreviewBody,
  );

  openModal(editSystemNewsModal);

  editSystemNewsTitle?.focus();
}

async function saveEditedNews() {
  const newsKey = editSystemNewsId?.value.trim() || "";

  const [sourceCollection = "systemNews", newsId = ""] = newsKey.split(":");

  const title = editSystemNewsTitle?.value.trim() || "";

  const body = getRichNewsEditorText(editSystemNewsBodyEditor);
  const bodyHtml = getRichNewsEditorHtml(editSystemNewsBodyEditor);

  if (!newsId) {
    return;
  }

  if (!title || !body || body.length > 5000) {
    alert("タイトルと本文を入力してください。");

    return;
  }

  const recipientMode = editSystemNewsRecipientMode?.value || "all";
  const recipients = [...new Set(selectedStudentNumbers(editSystemNewsRecipientChecklist))];
  const targetGrades = [...new Set(
    [...(editSystemNewsGradeSelect?.selectedOptions || [])].map((option) => option.value),
  )];
  if (recipientMode === "grade" && targetGrades.length === 0) {
    alert("表示する学年を選んでください。");
    return;
  }
  if (recipientMode === "only" && recipients.length === 0) {
    alert("表示する学生を選んでください。");
    return;
  }
  const shouldNotify = editSystemNewsNotification?.checked === true;
  const destinationCollection = recipientMode === "all"
    ? "systemNews"
    : "targetedSystemNews";
  const currentNews = systemNewsItems.find(
    (item) => item.id === newsId && (item.sourceCollection || "systemNews") === sourceCollection,
  );

  if (saveSystemNewsEdit) {
    saveSystemNewsEdit.disabled = true;

    saveSystemNewsEdit.textContent = "保存中...";
  }

  try {
    const editNotificationRequestedAt = shouldNotify ? serverTimestamp() : null;
    const updatedNews = {
      ...(currentNews || {}),
      title,
      body,
      bodyHtml,
      important: editSystemNewsImportant?.checked === true,
      format: { richText: true, version: 1 },
      updatedAt: serverTimestamp(),
      updatedBy: studentNumber || "",
      audienceMode: recipientMode,
      targetStudentNumbers: recipientMode === "only" ? recipients : [],
      excludedStudentNumbers: recipientMode === "exclude" ? recipients : [],
      targetGrades: recipientMode === "grade" ? targetGrades : [],
      notifyTarget: shouldNotify
        ? destinationCollection === "systemNews" ? "allUsers" : "selectedUsers"
        : "none",
      notificationRequested: shouldNotify,
      notificationSentAt: shouldNotify ? null : currentNews?.notificationSentAt || null,
      notificationResults: shouldNotify ? [] : currentNews?.notificationResults || [],
      editNotificationRequestedAt,
    };
    delete updatedNews.id;
    delete updatedNews.sourceCollection;

    if (destinationCollection === sourceCollection) {
      await updateDoc(doc(db, sourceCollection, newsId), updatedNews);
    } else {
      await setDoc(doc(db, destinationCollection, newsId), updatedNews);
      await deleteDoc(doc(db, sourceCollection, newsId));
    }

    closeModal(editSystemNewsModal);

    showToast("お知らせを更新しました");
  } catch (error) {
    console.error("お知らせ更新エラー:", error);

    alert("お知らせの更新に失敗しました。");
  } finally {
    if (saveSystemNewsEdit) {
      saveSystemNewsEdit.disabled = false;

      saveSystemNewsEdit.textContent = "変更を保存";
    }
  }
}

/* ========================================
   削除
======================================== */

function openDeleteModal(newsId, sourceCollection = "systemNews") {
  const news = systemNewsItems.find(
    (item) =>
      item.id === newsId &&
      (item.sourceCollection || "systemNews") === sourceCollection,
  );

  if (!news) {
    alert("お知らせが見つかりません。");

    return;
  }

  selectedDeleteId = news.id;

  selectedDeleteCollection = news.sourceCollection || "systemNews";

  setText(deleteSystemNewsTitle, news.title || "タイトルなし");
  if (deleteSystemNewsAttachmentNote) {
    deleteSystemNewsAttachmentNote.hidden = !Array.isArray(news.attachments) || !news.attachments.length;
  }

  openModal(deleteSystemNewsModal);
}

async function deleteSelectedNews() {
  if (!selectedDeleteId) {
    return;
  }

  if (confirmSystemNewsDelete) {
    confirmSystemNewsDelete.disabled = true;

    confirmSystemNewsDelete.textContent = "削除中...";
  }

  try {
    await deleteDoc(doc(db, selectedDeleteCollection, selectedDeleteId));

    closeModal(deleteSystemNewsModal);

    selectedDeleteId = "";

    selectedDeleteCollection = "systemNews";

    showToast("お知らせを削除しました");
  } catch (error) {
    console.error("お知らせ削除エラー:", error);

    alert("お知らせの削除に失敗しました。");
  } finally {
    if (confirmSystemNewsDelete) {
      confirmSystemNewsDelete.disabled = false;

      confirmSystemNewsDelete.textContent = "削除する";
    }
  }
}

/* ========================================
   手動更新
======================================== */

async function refreshNewsList() {
  if (!refreshSystemNews) {
    return;
  }

  refreshSystemNews.disabled = true;

  refreshSystemNews.textContent = "更新中...";

  try {
    const [globalSnapshot, targetedSnapshot] = await Promise.all([
      getDocs(
        query(collection(db, "systemNews"), orderBy("createdAt", "desc")),
      ),
      getDocs(
        query(
          collection(db, "targetedSystemNews"),
          orderBy("createdAt", "desc"),
        ),
      ),
    ]);

    systemNewsItems = [
      ...globalSnapshot.docs.map((newsDocument) => ({
        id: newsDocument.id,
        sourceCollection: "systemNews",
        ...newsDocument.data(),
      })),
      ...targetedSnapshot.docs.map((newsDocument) => ({
        id: newsDocument.id,
        sourceCollection: "targetedSystemNews",
        ...newsDocument.data(),
      })),
    ];

    renderSystemNews();

    showToast("お知らせを更新しました");
  } catch (error) {
    console.error("お知らせ更新エラー:", error);

    alert("お知らせの更新に失敗しました。");
  } finally {
    refreshSystemNews.disabled = false;

    refreshSystemNews.textContent = "↻ 更新";
  }
}

/* ========================================
   共通処理
======================================== */

function timestampToDate(value) {
  if (!value) {
    return null;
  }

  try {
    if (typeof value.toDate === "function") {
      return value.toDate();
    }

    const date = new Date(value);

    return Number.isNaN(date.getTime()) ? null : date;
  } catch {
    return null;
  }
}

function getTimestampMilliseconds(value) {
  const date = timestampToDate(value);

  return date ? date.getTime() : 0;
}

function formatDate(value) {
  const date = timestampToDate(value);

  if (!date) {
    return "日時未設定";
  }

  return date.toLocaleString("ja-JP");
}

function setText(element, value) {
  if (!element) {
    return;
  }

  element.textContent = String(value ?? "");
}

function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function openModal(modal) {
  if (!modal) {
    return;
  }

  modal.hidden = false;

  document.body.classList.add("admin-modal-open");
}

function closeModal(modal) {
  if (!modal) {
    return;
  }

  modal.hidden = true;

  if (editSystemNewsModal?.hidden && deleteSystemNewsModal?.hidden) {
    document.body.classList.remove("admin-modal-open");
  }
}

window.addEventListener("beforeunload", () => {
  if (stopSystemNewsListener) {
    stopSystemNewsListener();
  }
});
