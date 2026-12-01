"""
CareMate - manaba課題取得

機能:
1. manabaへの自動ログイン
2. 未提出課題の取得
3. Firebaseへの課題情報保存
4. 課題履歴の保存
5. manabaの認証状態管理
6. 複数学生の並列処理

締切リマインダー通知は reminder_check.py で実行する。
"""

from __future__ import annotations

import hashlib
import json
import os
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

import firebase_admin
from dotenv import load_dotenv
from firebase_admin import credentials, firestore

from calendar_assignments import archive_assignments, merge_assignment_history, parse_assignment_start
from cron_batch import iter_user_batch, select_shard
from firestore_utils import fetch_documents
from manaba_http import ManabaHttpPage
from manaba_activity import (
    ALLOWED_CATEGORIES,
    LATEST_DETAIL_CATEGORIES,
    category_for_href,
    is_current_notification,
    latest_detail_items,
    enrich_source_update,
    items_as_assignments,
    merge_collected_items,
    notify_activity_updates,
    parse_course_catalog,
    parse_course_dashboard,
    parse_feature_page,
    parse_link_items,
    save_activity,
    feature_url,
)
from manaba_verification_status import (
    rejected_status_fields,
    verified_status_fields,
)
from push import send_push_to_user
from owner_quota_policy import is_quota_error
from submission_status import read_submission_status, submission_record_urls, submission_identity


# ========================================
# 基本設定
# ========================================

load_dotenv()

JST = ZoneInfo("Asia/Tokyo")

MANABA_LOGIN_URL = "https://sums.manaba.jp/ct/login"

MAX_WORKERS = 8


def now_jst():
    return datetime.now(JST)


# ========================================
# Firebase初期化
# ========================================

def initialize_firebase():
    if not firebase_admin._apps:
        credentials_json = os.environ["FIREBASE_CREDENTIALS"]

        cred = credentials.Certificate(
            json.loads(credentials_json)
        )

        firebase_admin.initialize_app(cred)

    return firestore.client()


db = initialize_firebase()


# ========================================
# 学生情報取得
# ========================================

def load_documents(target_student_number=None):
    """
    Firebaseからmanaba確認対象の学生を取得。
    """

    approved = fetch_documents(
        db.collection("access").where("active", "==", True),
        label="CareMate利用許可",
        timeout_seconds=60,
    )
    student_numbers = sorted({
        access.id.removeprefix("caremate-")
        for access in approved
        if access.id.startswith("caremate-")
        and len(access.id) == len("caremate-") + 7
        and access.id.removeprefix("caremate-").isdigit()
        and access.to_dict().get("experienceMode") != "study-only"
    })
    if target_student_number:
        student_numbers = [number for number in student_numbers
                           if number == target_student_number]
    documents = [db.collection("users").document(number).get()
                 for number in student_numbers]
    return [document for document in documents if document.exists]


# ========================================
# manabaログイン
# ========================================

class ManabaLoginError(Exception):
    """manabaのログイン認証失敗。"""


def login_manaba(page, manaba_id, password):
    """
    manabaに自動ログインする。
    """

    page.goto(
        MANABA_LOGIN_URL,
        wait_until="domcontentloaded",
        timeout=15000,
    )

    page.locator(
        'input[name="userid"]'
    ).fill(manaba_id)

    page.locator(
        'input[name="password"]'
    ).fill(password)

    page.get_by_role(
        "button",
        name="ログイン"
    ).click()

    page.wait_for_load_state("domcontentloaded")

    if "/ct/login" in page.url:
        raise ManabaLoginError(
            "manabaのログインに失敗しました"
        )


# ========================================
# 未提出課題取得
# ========================================

def fetch_assignments(page):
    """
    manabaの未提出課題一覧から課題を取得。
    """

    page.get_by_role(
        "link",
        name="未提出課題一覧"
    ).click()

    tables = page.locator("table")

    if tables.count() < 2:
        raise RuntimeError(
            "未提出課題一覧のテーブルが見つかりません"
        )

    rows = tables.nth(1).locator("tr")

    if rows.count() == 0:
        raise RuntimeError(
            "未提出課題一覧を正しく取得できませんでした"
        )

    assignments = []

    for index in range(1, rows.count()):

        columns = rows.nth(index).locator("td")

        if columns.count() < 5:
            continue

        title_link = columns.nth(1).locator("a")
        course_link = columns.nth(2).locator("a")

        if title_link.count() == 0:
            raise RuntimeError(
                "課題名の取得に失敗しました"
            )

        if course_link.count() == 0:
            raise RuntimeError(
                "科目名の取得に失敗しました"
            )

        title = title_link.inner_text().strip()

        course = course_link.inner_text().strip()

        if ")" in course:
            course = course.split(")", 1)[1].strip()

        assignment = {
            "submitted": False,
            "type": columns.nth(0).inner_text().strip(),
            "title": title,
            "url": title_link.get_attribute("href") or "",
            "course": course,
            "courseUrl": (
                course_link.get_attribute("href") or ""
            ),
            "start": columns.nth(3).inner_text().strip(),
            "deadline": columns.nth(4).inner_text().strip(),
        }

        if category_for_href(assignment["url"]) not in ALLOWED_CATEGORIES:
            continue

        assignments.append(assignment)

    return assignments


# ========================================
# 課題情報保存
# ========================================

def save_assignments(student_number, assignments, user_doc=None):
    """
    取得した課題をFirebaseに保存する。

    保存先:
    assignments/{student_number}

    課題履歴:
    calendarAssignments/{student_number}/items
    """

    assignments_ref = (
        db.collection("assignments")
        .document(student_number)
    )

    snapshot = assignments_ref.get()

    old_data = (
        snapshot.to_dict() or {}
        if snapshot.exists
        else {}
    )

    old_assignments = old_data.get(
        "assignments",
        []
    )

    changed = old_assignments != assignments
    # Legacy entries had no enqueue timestamp and could be resent forever.
    # A failed delivery is retried briefly, but an old backlog is not reported
    # later as a newly-added assignment.
    checked_at = now_jst()
    notification_ready = old_data.get("notificationBaselineVersion") == 2
    pending_notices = []
    for item in old_data.get("pendingNotices", []) if notification_ready else []:
        queued_at = item.get("queuedAt")
        if not isinstance(queued_at, datetime):
            continue
        if queued_at.tzinfo is None:
            queued_at = queued_at.replace(tzinfo=JST)
        if checked_at - queued_at.astimezone(JST) <= timedelta(hours=24):
            pending_notices.append(item)
    old_release_states = old_data.get("releaseStates") or {}
    release_states = {}
    if snapshot.exists and user_doc is not None and notification_ready:
        previous = {(item.get("url"), item.get("title")) for item in old_assignments}
        pending_ids = {(item.get("url"), item.get("title")) for item in pending_notices}
        for item in assignments:
            identity = (item.get("url"), item.get("title"))
            release_key = hashlib.sha256(f"{identity[0]}|{identity[1]}".encode()).hexdigest()
            start = parse_assignment_start(item.get("start"))
            released = start is None or start <= checked_at
            release_states[release_key] = released
            became_published = old_release_states.get(release_key) is False and released
            is_new_and_visible = identity not in previous and released
            dated_item = {
                "start": item.get("start"),
                "dateText": item.get("deadline"),
            }
            if ((is_new_and_visible or became_published)
                    and identity not in pending_ids
                    and is_current_notification(dated_item, checked_at)):
                pending_notices.append({
                    **item,
                    "queuedAt": checked_at,
                    "notificationKind": "published" if became_published else "new",
                })
                pending_ids.add(identity)
    else:
        for item in assignments:
            identity = (item.get("url"), item.get("title"))
            release_key = hashlib.sha256(f"{identity[0]}|{identity[1]}".encode()).hexdigest()
            start = parse_assignment_start(item.get("start"))
            release_states[release_key] = start is None or start <= checked_at

    archive_needed = (
        changed
        or not snapshot.exists
        or not old_data.get(
            "calendarArchiveBackfilled",
            False
        )
    )

    # 過去の課題履歴を保存
    if archive_needed:
        archive_assignments(
            db,
            student_number,
            merge_assignment_history(
                old_assignments,
                assignments,
            )
        )

    # 課題情報に変更がある場合
    release_changed = release_states != old_release_states
    if changed or not snapshot.exists:

        assignments_ref.set({
            "updatedAt": now_jst(),
            "assignments": assignments,
            "calendarArchiveBackfilled": True,
            "pendingNotices": pending_notices,
            "releaseStates": release_states,
            "notificationBaselineVersion": 2,
        })

        print(
            f"{student_number}: 課題情報更新 "
            f"({len(assignments)}件)",
            flush=True
        )

    else:

        if (archive_needed or release_changed
                or not notification_ready
                or pending_notices != old_data.get("pendingNotices", [])):
            assignments_ref.set(
                {
                    "calendarArchiveBackfilled": True,
                    "releaseStates": release_states,
                    "pendingNotices": pending_notices,
                    "notificationBaselineVersion": 2,
                },
                merge=True
            )

        print(
            f"{student_number}: 課題情報に変更なし",
            flush=True
        )

    if notification_ready and user_doc is not None and pending_notices:
        user = user_doc.to_dict() or {}
        remaining = []
        for item in pending_notices:
            if not user.get("notificationSettings", {}).get("assignment", True):
                continue
            start = parse_assignment_start(item.get("start"))
            if start is not None and start > now_jst():
                remaining.append(item)
                continue
            notice_kind = item.get("notificationKind") or "new"
            digest = hashlib.sha256(
                f"{student_number}|{item.get('url')}|{item.get('title')}|{notice_kind}".encode()
            ).hexdigest()
            notice_ref = db.collection("sentAssignmentNotices").document(digest)
            if notice_ref.get().exists:
                continue
            try:
                results = send_push_to_user(
                    user_doc,
                    "課題が公開されました" if notice_kind == "published" else "新しい課題が届きました",
                    f"{item.get('course', '科目名なし')} · {item.get('title', '課題')}",
                    "https://doko2517027-bit.github.io/university-notifier-web/assignments.html",
                )
                if any(result.get("result") == "sent" for result in results):
                    notice_ref.set({"studentNumber": student_number, "title": item.get("title", ""), "sentAt": now_jst()})
                else:
                    remaining.append(item)
            except Exception as error:
                remaining.append(item)
                print(f"{student_number}: 新着通知を再送待ちに保存 ({type(error).__name__})", flush=True)
        assignments_ref.set({"pendingNotices": remaining}, merge=True)


# ========================================
# 学生ごとの課題確認
# ========================================

def refresh_submission_history(page, student_number, assignments, max_items=4, log_days=7, log_pages=3):
    current_ids = {submission_identity(item.get("url")) for item in assignments}
    history = db.collection("calendarAssignments").document(str(student_number)).collection("items")
    # Read only a small pending window instead of the complete archive on every
    # ten-minute run.  This keeps the job inside Firestore's free daily quota.
    # The query already targets pending-only rows.  Reading three times the
    # number we can inspect wasted the free Firestore quota every ten minutes.
    pending_query = history.where("submissionPending", "==", True).limit(max_items)
    pending_documents = list(pending_query.stream())
    for item in pending_documents:
        if item.to_dict().get("submissionConfirmed") is True:
            item.reference.set({"submissionPending": False}, merge=True)
    candidates = [item for item in pending_documents
                  if submission_identity(item.to_dict().get("url")) not in current_ids
                  and item.to_dict().get("submitted") is not True
                  and item.to_dict().get("submissionConfirmed") is not True]
    candidates.sort(key=lambda item: str(item.to_dict().get("submissionCheckedAt") or ""))
    confirmed = 0
    confirmed_ids = set()
    if candidates:
        try:
            log_url = f"https://sums.manaba.jp/ct/home_submitlog?daterange={log_days}"
            for _ in range(log_pages):
                page.goto(log_url, timeout=5000)
                submitted_urls = submission_record_urls(page.soup)
                for item in candidates:
                    path = submission_identity(item.to_dict().get("url"))
                    if path in submitted_urls and item.id not in confirmed_ids:
                        item.reference.set({"submitted": True, "submissionConfirmed": True,
                            "submissionPending": False,
                            "submissionConfirmedAt": now_jst(), "submissionCheckedAt": now_jst(),
                            "submissionStatusSource": "manaba-submission-log"}, merge=True)
                        confirmed_ids.add(item.id)
                        confirmed += 1
                next_link = next((link for link in page.soup.select("a[href]")
                                  if link.get_text(strip=True) == "次へ"
                                  and "home_submitlog" in link["href"]), None)
                if next_link is None or len(confirmed_ids) == len(candidates):
                    break
                log_url = next_link["href"]
        except Exception as error:
            print(f"{student_number}: 提出記録の取得を保留 ({type(error).__name__})", flush=True)
    remaining = [item for item in candidates if item.id not in confirmed_ids]
    for item in remaining[:max_items]:
        try:
            page.goto(item.to_dict().get("url"), timeout=5000)
            status = read_submission_status(page.soup)
            update = {"submissionCheckedAt": now_jst()}
            if status is not None:
                update.update(submitted=status, submissionStatusSource="manaba-explicit")
                if status:
                    update.update(submissionConfirmed=True, submissionPending=False, submissionConfirmedAt=now_jst())
                confirmed += 1
            item.reference.set(update, merge=True)
        except Exception as error:
            item.reference.set({"submissionCheckedAt": now_jst()}, merge=True)
            print(f"{student_number}: 提出状況確認を保留 ({type(error).__name__})", flush=True)
    return {"checked": min(len(remaining), max_items) + len(confirmed_ids), "confirmed": confirmed}


def collect_manaba_activity(page, student_number, user_doc):
    """Collect current items without crawling old Manaba history.

    Every run checks every course's news and content list directly.  The old
    rotating history scan could delay a course-news alert for several hours
    and suppressed the first detailed observation.  Existing saved history is
    retained, but normal hourly runs now only ingest today's dated detail rows
    (or the explicit recovery window) plus a few undated rows from page one.
    """
    root = db.collection("manabaActivity").document(str(student_number))
    meta = root.get().to_dict() or {}
    page.goto("https://sums.manaba.jp/ct/home_course", timeout=10000)
    courses = parse_course_catalog(page.soup)
    items = []

    # The home page includes the latest completed quizzes, surveys and reports.
    page.goto("https://sums.manaba.jp/ct/home", timeout=10000)
    items.extend(parse_link_items(page.soup, submitted=True))

    # Landing pages expose the newest news, thread and content links.
    for course in courses:
        try:
            page.goto(course["url"], timeout=8000)
            items.extend(
                item for item in parse_course_dashboard(page.soup, course)
                if item.get("category") in ALLOWED_CATEGORIES
            )
        except Exception as error:
            print(f"{student_number}: {course['title']}の更新確認を保留 ({type(error).__name__})", flush=True)

    # News and content are not guaranteed to be visible on a course landing
    # page.  Check their first feature page for every course on every run.
    # Do not paginate or rotate through historical pages.
    detailed_pages = 0
    for course in courses:
        for category in LATEST_DETAIL_CATEGORIES:
            try:
                page.goto(feature_url(course, category), timeout=8000)
                detail_items = parse_feature_page(page.soup, course, category)
                for item in detail_items:
                    try:
                        page.goto(item["url"], timeout=8000)
                        enrich_source_update(item, page.soup)
                    except Exception:
                        # One removed article must not discard the course list.
                        continue
                items.extend(latest_detail_items(detail_items))
                detailed_pages += 1
            except Exception as error:
                print(
                    f"{student_number}: {course['title']}の{category}確認を保留 "
                    f"({type(error).__name__})", flush=True,
                )
    items = merge_collected_items(items)
    changed, _, persisted = save_activity(
        db, student_number, items,
        next_cursor=0, baseline_complete=True,
        detailed_course_ids=[],
        existing_meta=meta,
    )
    # Archive only new/changed tasks.  Rewriting every saved task each ten
    # minutes exhausted the free Firestore daily quota.
    history_assignments = items_as_assignments(persisted)
    if history_assignments:
        archive_assignments(db, student_number, history_assignments)
    notifications = notify_activity_updates(
        db, student_number, user_doc, changed, existing_meta=meta,
    )
    print(
        f"{student_number}: manaba情報 {len(items)}件 / "
        f"最新ページ{detailed_pages}件 / 通知{notifications}種類", flush=True,
    )
    return {"items": len(items), "courses": len(courses), "notifications": notifications}


def check_student(document):
    """
    学生1人分のmanaba課題を確認。
    """

    user = document.to_dict() or {}

    student_number = (
        user.get("studentNumber") or document.id
    )

    manaba_id = user.get("manabaId")

    credential = (
        db.collection("systemPrivate").document("manabaCredentials")
        .collection("accounts").document(str(student_number)).get()
    )
    private_password = (credential.to_dict() or {}).get("password") if credential.exists else None

    if not manaba_id:
        print(
            f"{student_number}: manaba ID未設定"
        )
        return {"status": "missing_id"}

    if not private_password:

        document.reference.update({
            "manabaSetupSkipped": True
        })

        print(
            f"{student_number}: manabaパスワード未設定"
        )

        return {"status": "missing_password"}

    password = str(private_password)

    # manaba通信開始
    page = ManabaHttpPage()

    page.set_default_timeout(15000)

    try:

        # ① 自動ログイン
        login_manaba(
            page,
            str(manaba_id),
            password
        )

        print(
            f"{student_number}: manabaログイン成功",
            flush=True
        )

        # ② 認証成功状態を保存
        document.reference.update(
            verified_status_fields(
                now_jst()
            )
        )

        # ③ 未提出課題を取得
        assignments = fetch_assignments(page)

        print(
            f"{student_number}: 未提出課題 "
            f"{len(assignments)}件",
            flush=True
        )

        # ④ Firebaseに保存
        save_assignments(
            student_number,
            assignments,
            document
        )

        # Verify a few historical items each run, without guessing from disappearance.
        # Unknown/deleted pages retain the last confirmed submission state.
        refresh_submission_history(page, student_number, assignments)

        # Other Manaba information is stored separately and never removed when
        # it later disappears upstream.  A failure here does not erase or block
        # the already-saved assignment list.
        activity_ok = True
        try:
            collect_manaba_activity(page, student_number, document)
        except Exception as error:
            if is_quota_error(error):
                raise
            activity_ok = False
            print(
                f"{student_number}: manaba追加情報の取得を保留 "
                f"({type(error).__name__}: {error})", flush=True,
            )

        print(
            f"{student_number}: 課題確認完了",
            flush=True
        )

        return {"status": "success" if activity_ok else "partial"}

    except ManabaLoginError:

        document.reference.update(
            rejected_status_fields(
                now_jst()
            )
        )

        print(
            f"{student_number}: manaba認証失敗",
            flush=True
        )

        return {"status": "invalid_credentials"}

    finally:
        page.close()


# ========================================
# 複数学生の処理
# ========================================

def run_for_documents(documents, cursor_field=None):
    """
    学生一覧を順番に処理する。
    """

    failures = []

    selected = iter_user_batch(
        db, documents, cursor_field, reserve_seconds=40,
        manual_target=cursor_field is None,
    ) if cursor_field else documents

    for document in selected:

        student_number = document.id

        try:
            check_student(document)

        except Exception as error:

            failures.append(student_number)

            print(
                f"{student_number}: 処理エラー "
                f"({type(error).__name__}: {error})",
                flush=True
            )

    if failures:
        raise RuntimeError(
            f"manaba課題取得失敗 "
            f"{len(failures)}件: "
            + ", ".join(failures[:10])
        )


# ========================================
# メイン処理
# ========================================

def main():

    target_student_number = (
        os.getenv("MANABA_STUDENT_NUMBER")
        or os.getenv("manaba_STUDENT_NUMBER")
    )

    documents = load_documents(
        target_student_number
    )

    if not documents:
        print("manaba確認対象なし")
        return

    # 特定の学生のみ確認
    if target_student_number:

        run_for_documents(documents)

        return

    # 並列処理数
    worker_count = max(
        1,
        min(
            MAX_WORKERS,
            int(os.getenv("MANABA_WORKERS", "1")),
            len(documents),
        )
    )

    if worker_count == 1:

        run_for_documents(documents)

        return

    print(
        f"manaba課題確認開始: "
        f"{len(documents)}人 / "
        f"{worker_count}スレッド",
        flush=True
    )

    failures = []

    with ThreadPoolExecutor(
        max_workers=worker_count
    ) as executor:

        futures = {
            executor.submit(
                run_for_documents,
                select_shard(
                    documents,
                    worker_count,
                    index
                ),
                f"manabaCursor{index}",
            ): index

            for index in range(worker_count)
        }

        for future in as_completed(futures):

            index = futures[future]

            try:
                future.result()

                print(
                    f"ワーカー {index + 1}: 完了",
                    flush=True
                )

            except Exception as error:

                failures.append(
                    f"ワーカー {index + 1}: {error}"
                )

                print(
                    f"ワーカー {index + 1}: 失敗",
                    flush=True
                )

    if failures:
        raise RuntimeError(
            "manaba課題取得エラー: "
            + " / ".join(failures)
        )

    print(
        "manaba全学生の課題確認完了",
        flush=True
    )


# ========================================
# 実行
# ========================================

if __name__ == "__main__":
    main()
