"""Collect and persist the signed-in student's Manaba activity.

The collector intentionally stores a compact index (title, course, date and
link), not page bodies or attachments.  Items are upserted and never deleted,
so a notice that later disappears from Manaba remains available in CareMate.
"""

from __future__ import annotations

import hashlib
import os
import re
from collections import Counter
from datetime import datetime, timedelta
from urllib.parse import urljoin, urlsplit
from zoneinfo import ZoneInfo

from manaba_http import MANABA_ROOT, safe_manaba_url


JST = ZoneInfo("Asia/Tokyo")
ALLOWED_CATEGORIES = frozenset((
    "course_news", "content", "survey", "quiz", "report",
))
DETAIL_CATEGORIES = (
    "course_news", "content", "survey", "quiz", "report",
)
LATEST_DETAIL_CATEGORIES = ("course_news", "content")
CATEGORY_LABELS = {
    "course_news": "コースニュース",
    "portfolio": "ポートフォリオ",
    "thread": "掲示板",
    "content": "コースコンテンツ",
    "quiz": "小テスト",
    "survey": "アンケート",
    "report": "レポート",
    "project": "プロジェクト",
    "grade": "成績",
    "coaching": "個別指導コレクション",
    "peer_review": "ピアレビュー",
}


def clean_text(value, limit=500):
    return re.sub(r"\s+", " ", str(value or "")).strip()[:limit]


def canonical_path(url):
    path = urlsplit(str(url or "")).path.rsplit("/", 1)[-1]
    return path or str(url or "")


def stable_item_id(item):
    # The title may gain a status label or whitespace change between Manaba
    # renders.  An item URL is the durable identity; including the title made
    # the same historical row look new and caused repeated notifications.
    path = canonical_path(item.get("url"))
    identity = f"{item.get('category', '')}|{path}"
    if not path:
        identity += f"|{clean_text(item.get('course'))}|{clean_text(item.get('title'))}"
    return hashlib.sha256(identity.encode("utf-8")).hexdigest()


def content_fingerprint(item):
    fields = (
        item.get("category"), item.get("course"), item.get("title"),
        item.get("summary"), item.get("dateText"), item.get("start"), item.get("deadline"),
        item.get("published"), item.get("sourceUpdatedAt"),
        bool(item.get("submitted")), item.get("url"),
    )
    return hashlib.sha256("\u241f".join(map(lambda value: str(value or ""), fields)).encode("utf-8")).hexdigest()


def category_for_href(href):
    parsed = urlsplit(str(href or ""))
    if parsed.hostname and parsed.hostname != "sums.manaba.jp":
        return None
    path = canonical_path(href)
    patterns = (
        (r"course_\d+_news_\d+", "course_news"),
        (r"course_\d+_topics_\d+.*", "thread"),
        (r"page_\d+c\d+.*", "content"),
        (r"course_\d+_query_\d+.*", "quiz"),
        (r"course_\d+_survey_\d+.*", "survey"),
        (r"course_\d+_report_\d+.*", "report"),
        (r"course_\d+_project_\d+.*", "project"),
    )
    return next((category for pattern, category in patterns if re.fullmatch(pattern, path)), None)


def extract_date_text(value):
    text = clean_text(value, 1500)
    matches = re.findall(r"20\d{2}[/-]\d{1,2}[/-]\d{1,2}(?:\s+\d{1,2}:\d{2})?", text)
    return matches[-1].replace("/", "-") if matches else ""


def extract_start(value):
    """Extract a task's publication/start time when a row has start and end."""
    text = clean_text(value, 2000)
    matches = re.findall(r"20\d{2}[/-]\d{1,2}[/-]\d{1,2}(?:\s+\d{1,2}:\d{2})?", text)
    if len(matches) < 2:
        return ""
    raw = matches[0].replace("/", "-")
    date, _, time = raw.partition(" ")
    year, month, day = date.split("-")
    return f"{year}-{int(month):02d}-{int(day):02d}{(' ' + time) if time else ''}"


def parse_jst_datetime(value):
    raw = str(value or "").strip()
    for pattern in ("%Y-%m-%d %H:%M", "%Y-%m-%d"):
        try:
            parsed = datetime.strptime(raw, pattern).replace(tzinfo=JST)
            return parsed if pattern.endswith("%M") else parsed.replace(hour=0, minute=0)
        except ValueError:
            continue
    return None


def is_published(item, at=None):
    start = parse_jst_datetime(item.get("start"))
    return start is None or start <= (at or datetime.now(JST))


def activity_notification_kind(old, current):
    if old is None:
        return "new" if current.get("published") is not False else None
    if old.get("published") is False and current.get("published") is True:
        return "published"
    if current.get("sourceUpdatedAt") and current.get("sourceUpdatedAt") != old.get("sourceUpdatedAt"):
        return "updated"
    return None


def enrich_source_update(item, soup):
    text = clean_text(soup.body.get_text(" ", strip=True) if soup.body else "", 100000)
    match = re.search(r"最終更新(?:日時|日)?\s*.{0,100}?(20\d{2}[/-]\d{1,2}[/-]\d{1,2}\s+\d{1,2}:\d{2})", text)
    if match:
        item["sourceUpdatedAt"] = extract_date_text(match.group(1))
    else:
        item["sourceUpdatedAt"] = item.get("dateText", "")
    item["fingerprint"] = content_fingerprint(item)
    return item


def is_current_notification(item, at=None):
    """Return true only for an item inside the active notification window.

    Undated items are decided by the stable-ID/new-item baseline instead.  A
    date that is present is a hard guard.  Normal cron runs only notify items
    dated today or later.  A deliberately started recovery run can widen the
    window (at most seven days) with ``MANABA_BACKFILL_DAYS``.
    """
    now = at or datetime.now(JST)
    raw = item.get("sourceUpdatedAt") or item.get("start") or item.get("dateText")
    dated = parse_jst_datetime(raw)
    try:
        lookback_days = max(0, min(7, int(os.getenv("MANABA_BACKFILL_DAYS", "0"))))
    except ValueError:
        lookback_days = 0
    return dated is None or dated.date() >= now.date() - timedelta(days=lookback_days)


def latest_detail_items(items, at=None, lookback_days=None, undated_limit=6):
    """Keep only the newest rows from a feature page.

    Manaba feature pages can contain years of history.  CareMate already keeps
    saved history in Firestore, so hourly checks must not repeatedly import it.
    Dated news/content is limited to today during normal operation and to the
    explicit recovery window during a backfill.  A small number of undated
    rows is retained because some content pages omit their posted date.
    """
    now = at or datetime.now(JST)
    if lookback_days is None:
        try:
            lookback_days = int(os.getenv("MANABA_BACKFILL_DAYS", "0"))
        except ValueError:
            lookback_days = 0
    lookback_days = max(0, min(7, int(lookback_days)))
    cutoff = now.date() - timedelta(days=lookback_days)
    kept = []
    undated = 0
    for item in items:
        dated = parse_jst_datetime(item.get("sourceUpdatedAt") or item.get("dateText") or item.get("start"))
        if dated is not None and dated.date() < cutoff:
            continue
        if dated is None:
            if undated >= max(0, int(undated_limit)):
                continue
            undated += 1
        kept.append(item)
    return kept


def extract_deadline(value):
    text = clean_text(value, 2000)
    # Manaba list rows normally contain start and deadline in that order.
    matches = re.findall(r"20\d{2}[/-]\d{1,2}[/-]\d{1,2}(?:\s+\d{1,2}:\d{2})?", text)
    if not matches:
        return ""
    raw = matches[-1].replace("/", "-")
    date, _, time = raw.partition(" ")
    year, month, day = date.split("-")
    return f"{year}-{int(month):02d}-{int(day):02d}{(' ' + time) if time else ''}"


def _container_text(link):
    container = link.find_parent("tr") or link.find_parent("li") or link.parent
    return clean_text(container.get_text(" ", strip=True) if container else link.get_text(" ", strip=True), 1800)


def parse_course_catalog(soup):
    courses = []
    seen = set()
    for link in soup.select("a[href]"):
        href = link.get("href", "")
        match = re.fullmatch(r"(?:https://sums\.manaba\.jp/ct/)?course_(\d+)", href)
        if not match or match.group(1) in seen:
            continue
        title = clean_text(link.get_text(" ", strip=True), 180)
        if not title:
            continue
        seen.add(match.group(1))
        courses.append({
            "id": match.group(1),
            "title": title,
            "url": f"https://sums.manaba.jp/ct/course_{match.group(1)}",
        })
    return courses


def parse_link_items(soup, *, default_course="", forced_category=None, submitted=False):
    items = []
    seen = set()
    for link in soup.select("a[href]"):
        href = link.get("href", "")
        category = forced_category or category_for_href(href)
        if not category:
            continue
        title = clean_text(link.get_text(" ", strip=True), 260)
        if not title or title in ("一覧", "すべて表示"):
            continue
        try:
            absolute = safe_manaba_url("https://sums.manaba.jp/ct/", href)
        except ValueError:
            continue
        identity = (category, canonical_path(absolute))
        if identity in seen:
            continue
        seen.add(identity)
        row_text = _container_text(link)
        course_link = (link.find_parent("tr") or link.parent).select_one('a[href^="course_"]:not([href*="_query_"]):not([href*="_survey_"]):not([href*="_report_"]):not([href*="_project_"])') if (link.find_parent("tr") or link.parent) else None
        course = default_course or clean_text(course_link.get_text(" ", strip=True), 180) if course_link else default_course
        status_text = row_text.lower()
        is_submitted = submitted or any(token in status_text for token in ("提出済", "解答済", "受験済"))
        item = {
            "category": category,
            "categoryLabel": CATEGORY_LABELS.get(category, category),
            "course": course or "科目名なし",
            "title": title,
            "summary": row_text if row_text != title else "",
            "url": absolute,
            "dateText": extract_date_text(row_text),
            "start": extract_start(row_text) if category in ("quiz", "survey", "report", "project") else "",
            "deadline": extract_deadline(row_text) if category in ("quiz", "survey", "report", "project") else "",
            "submitted": is_submitted,
        }
        item["published"] = is_published(item)
        item["fingerprint"] = content_fingerprint(item)
        item["id"] = stable_item_id(item)
        items.append(item)
    return items


def parse_course_dashboard(soup, course):
    return parse_link_items(soup, default_course=course.get("title", ""))


def feature_url(course, category):
    suffix = {
        "course_news": "news", "quiz": "query", "survey": "survey",
        "report": "report", "project": "project", "grade": "grade",
        "thread": "topics", "content": "page", "peer_review": "peerreview",
        "coaching": "coursecollection_user",
    }[category]
    return f"https://sums.manaba.jp/ct/course_{course['id']}_{suffix}"


def parse_feature_page(soup, course, category):
    items = parse_link_items(soup, default_course=course.get("title", ""))
    items = [item for item in items if item["category"] == category]
    if items:
        return items
    # Grade, peer review and coaching pages often have no item-specific link.
    # Keep a compact page summary whose fingerprint changes when the page does.
    if category not in ("grade", "peer_review", "coaching"):
        return []
    main = soup.select_one("main, #container, #content, .content") or soup.body
    summary = clean_text(main.get_text(" ", strip=True) if main else "", 1200)
    # The Manaba chrome can contain the current clock and logout guidance.
    # They are not course updates and would otherwise change the fingerprint.
    summary = re.sub(r"20\d{2}-\d{2}-\d{2}\s+\([A-Za-z]{3}\)", "", summary)
    summary = re.sub(r"ログアウト後も[^。]{0,120}。", "", summary)
    summary = clean_text(summary, 1200)
    if not summary:
        return []
    item = {
        "category": category,
        "categoryLabel": CATEGORY_LABELS[category],
        "course": course.get("title", "科目名なし"),
        "title": f"{course.get('title', '科目')}の{CATEGORY_LABELS[category]}",
        "summary": summary,
        "url": feature_url(course, category),
        "dateText": "",
        "start": "",
        "deadline": "",
        "submitted": False,
        "published": True,
    }
    item["fingerprint"] = content_fingerprint(item)
    item["id"] = stable_item_id(item)
    return [item]


def parse_portfolio(soup):
    items = []
    seen = set()
    for link in soup.select("a[href]"):
        href = link.get("href", "")
        title = clean_text(link.get_text(" ", strip=True), 260)
        if not title or not any(token in href for token in ("coursetable", "portfolio", "collection")):
            continue
        if href in ("home_coursetable", "/ct/home_coursetable"):
            continue
        try:
            absolute = safe_manaba_url(MANABA_ROOT, href)
        except ValueError:
            continue
        if absolute in seen:
            continue
        seen.add(absolute)
        row_text = _container_text(link)
        item = {
            "category": "portfolio", "categoryLabel": CATEGORY_LABELS["portfolio"],
            "course": "ポートフォリオ", "title": title,
            "summary": row_text if row_text != title else "", "url": absolute,
            "dateText": extract_date_text(row_text), "start": "", "deadline": "", "submitted": False,
            "published": True,
        }
        item["fingerprint"] = content_fingerprint(item)
        item["id"] = stable_item_id(item)
        items.append(item)
    return items


def items_as_assignments(items):
    assignments = []
    for item in items:
        if item.get("category") not in ("quiz", "survey", "report"):
            continue
        assignments.append({
            "type": item.get("categoryLabel", "課題"),
            "title": item.get("title", "課題"),
            "course": item.get("course", "科目名なし"),
            "url": item.get("url", ""),
            "start": item.get("start", ""),
            "deadline": item.get("deadline", ""),
            "submitted": item.get("submitted") is True,
            "published": item.get("published") is not False,
        })
    return assignments


def merge_collected_items(items):
    """Deduplicate while keeping a real-time observation notification-safe.

    An item may be seen both on a lightweight course landing page and during
    that course's first detailed history import.  The lightweight observation
    wins so a genuinely new visible update is not accidentally suppressed.
    """
    unique = {}
    for item in items:
        if item.get("category") not in ALLOWED_CATEGORIES:
            continue
        current = unique.get(item["id"])
        candidate = dict(item)
        if current and not current.get("_suppressNotification"):
            candidate.pop("_suppressNotification", None)
        unique[item["id"]] = candidate
    return list(unique.values())


def save_activity(
    db, student_number, items, *, next_cursor, baseline_complete,
    detailed_course_ids=None, existing_meta=None,
):
    root = db.collection("manabaActivity").document(str(student_number))
    old_meta = existing_meta if isinstance(existing_meta, dict) else (root.get().to_dict() or {})
    previous = old_meta.get("itemIndex") if isinstance(old_meta.get("itemIndex"), dict) else {}
    # Older releases read every saved item document every ten minutes.  Build
    # the compact index once without treating imported history as new.
    migration_mode = old_meta.get("initialized") is True and old_meta.get("itemIndexVersion") != 1
    notification_ready = old_meta.get("notificationBaselineVersion") == 2
    item_index = dict(previous)
    now = datetime.now(JST)
    batch = db.batch()
    changed = []
    persisted = []
    counts = Counter()
    writes = 0
    for item in items:
        item_id = item["id"]
        old = previous.get(item_id)
        data = {
            key: value for key, value in item.items()
            if key not in ("id", "_suppressNotification")
        }
        counts[item.get("category", "other")] += 1
        if old and old.get("fingerprint") == data.get("fingerprint"):
            continue
        data["lastSeenAt"] = now
        if not old and not migration_mode:
            data["firstSeenAt"] = now
        notification_kind = activity_notification_kind(old, data)
        if notification_ready and old_meta.get("initialized") is True and not migration_mode and not item.get("_suppressNotification"):
            # A changed historic row is not a new notification.  Only a new
            # currently-visible item or a task opening for submissions alerts.
            if notification_kind and is_current_notification(item, now):
                changed.append({**item, "notificationKind": notification_kind})
        item_index[item_id] = {
            "fingerprint": data.get("fingerprint", ""),
            "sourceUpdatedAt": data.get("sourceUpdatedAt", ""),
            "published": data.get("published") is not False,
        }
        persisted.append(item)
        batch.set(root.collection("items").document(item_id), data, merge=True)
        writes += 1
        if writes == 350:
            batch.commit(); batch = db.batch(); writes = 0
    if writes:
        batch.commit()
    root.set({
        "updatedAt": now,
        "initialized": True,
        "detailCursor": int(next_cursor),
        "baselineComplete": bool(old_meta.get("baselineComplete") or baseline_complete),
        "detailedCourseIds": list(dict.fromkeys(detailed_course_ids or []))[-200:],
        "lastScanCounts": dict(counts),
        "itemIndexVersion": 1,
        "itemIndex": item_index,
        # Version 2 uses URL-based stable IDs.  The first run after this
        # migration is a silent baseline so imported history cannot alert.
        "notificationBaselineVersion": 2,
    }, merge=True)
    return changed, old_meta, persisted


def notify_activity_updates(db, student_number, user_doc, changed, *, existing_meta=None):
    root = db.collection("manabaActivity").document(str(student_number))
    saved = existing_meta if isinstance(existing_meta, dict) else (root.get().to_dict() or {})
    if saved.get("notificationBaselineVersion") != 2:
        # Discard legacy queues once.  They contain history discovered during
        # the initial import, not newly posted Manaba information.
        root.set({"pendingNotifications": []}, merge=True)
        return 0
    # Legacy queue rows had no enqueue time and could notify on every run.
    now = datetime.now(JST)
    pending = []
    for item in saved.get("pendingNotifications") or []:
        queued_at = item.get("queuedAt")
        if not isinstance(queued_at, datetime):
            continue
        if queued_at.tzinfo is None:
            queued_at = queued_at.replace(tzinfo=JST)
        # Do not deliver a stale backlog as if it had just been posted.
        if now - queued_at.astimezone(JST) <= timedelta(hours=24):
            pending.append(item)
    by_fingerprint = {item.get("fingerprint"): item for item in pending if item.get("fingerprint")}
    for item in changed:
        by_fingerprint[item.get("fingerprint")] = {
            key: item.get(key) for key in (
                "category", "categoryLabel", "course", "title", "fingerprint", "notificationKind",
            )
        }
        by_fingerprint[item.get("fingerprint")]["queuedAt"] = now
    pending = list(by_fingerprint.values())[-100:]
    if not pending:
        if saved.get("pendingNotifications"):
            root.set({"pendingNotifications": []}, merge=True)
        return 0
    user = user_doc.to_dict() or {}
    if not user.get("notificationSettings", {}).get("assignment", True):
        root.set({"pendingNotifications": []}, merge=True)
        return 0
    # Import here to keep parser tests independent from Web Push dependencies.
    from push import send_push_to_user
    sent = 0
    for category, group in __import__("itertools").groupby(
        sorted(pending, key=lambda item: item.get("category", "")),
        key=lambda item: item.get("category", ""),
    ):
        updates = list(group)
        signature = hashlib.sha256("|".join(sorted(item["fingerprint"] for item in updates)).encode()).hexdigest()
        notice = db.collection("sentManabaActivityNotices").document(f"{student_number}-{category}-{signature}")
        if notice.get().exists:
            continue
        label = CATEGORY_LABELS.get(category, "manaba")
        lead = updates[0]
        body = f"{lead.get('course', 'manaba')} · {lead.get('title', '更新')}"
        if len(updates) > 1:
            body += f" ほか{len(updates) - 1}件"
        published = any(item.get("notificationKind") == "published" for item in updates)
        results = send_push_to_user(
            user_doc, f"{label}が{'公開' if published else '更新'}されました", body,
            f"https://doko2517027-bit.github.io/university-notifier-web/manaba.html?category={category}",
        )
        if any(result.get("result") == "sent" for result in results):
            notice.set({"studentNumber": str(student_number), "category": category, "sentAt": datetime.now(JST)})
            sent += 1
            for item in updates:
                by_fingerprint.pop(item.get("fingerprint"), None)
    root.set({"pendingNotifications": list(by_fingerprint.values())[-100:]}, merge=True)
    return sent
