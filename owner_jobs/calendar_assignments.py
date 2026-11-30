import hashlib
import re
from datetime import datetime
from zoneinfo import ZoneInfo


def assignment_calendar_id(assignment):
    identity = assignment.get("url") or (
        f"{assignment.get('course', '')}|{assignment.get('title', '')}"
    )
    return hashlib.sha256(identity.encode("utf-8")).hexdigest()


def parse_assignment_deadline(value):
    raw = str(value or "").strip()
    match = re.search(
        r"(20\d{2})\D+(\d{1,2})\D+(\d{1,2})(?:\D+(\d{1,2})\s*[:：]\s*(\d{2}))?",
        raw,
    )
    if not match:
        return None
    year, month, day, hour, minute = match.groups()
    try:
        return datetime(
            int(year), int(month), int(day), int(hour or 0), int(minute or 0),
            tzinfo=ZoneInfo("Asia/Tokyo"),
        )
    except ValueError:
        return None


def parse_assignment_start(value):
    return parse_assignment_deadline(value)


def merge_assignment_history(*assignment_groups):
    """Merge old and current lists without losing an assignment that vanished upstream."""
    merged = {}
    for assignments in assignment_groups:
        for assignment in assignments or []:
            merged[assignment_calendar_id(assignment)] = assignment
    return list(merged.values())


def archive_assignments(db, student_number, assignments):
    """Keep deadline history even after manaba removes submitted/expired items."""
    items = (
        db.collection("calendarAssignments")
        .document(student_number)
        .collection("items")
    )
    now = datetime.now(ZoneInfo("Asia/Tokyo"))
    batch = db.batch()
    count = 0
    for assignment in assignments:
        deadline = parse_assignment_deadline(assignment.get("deadline"))
        start = parse_assignment_start(assignment.get("start"))
        data = {
            "source": "manaba",
            "course": str(assignment.get("course") or "科目名なし"),
            "title": str(assignment.get("title") or "課題"),
            "deadlineText": str(assignment.get("deadline") or ""),
            "deadlineAt": deadline,
            "startText": str(assignment.get("start") or ""),
            "startAt": start,
            "published": assignment.get("published") is not False
            and (start is None or start <= now),
            "url": str(assignment.get("url") or ""),
            "lastSeenAt": now,
        }
        # An old "unsubmitted" snapshot must never erase confirmed submission.
        # Missing/deleted assignments keep their archive and last known state.
        if assignment.get("submitted") is True:
            data["submitted"] = True
            data["submissionConfirmed"] = True
            data["submissionPending"] = False
        else:
            data["submissionPending"] = True
        batch.set(items.document(assignment_calendar_id(assignment)), data, merge=True)
        count += 1
        if count == 400:
            batch.commit()
            batch = db.batch()
            count = 0
    if count:
        batch.commit()
