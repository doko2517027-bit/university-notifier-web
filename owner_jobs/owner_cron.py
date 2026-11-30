"""Update and notify the isolated 2510044 application only."""
import base64
import hashlib
import json
import os
import tempfile
import time
from datetime import datetime
from pathlib import Path
from urllib.parse import urljoin, urlparse
from zoneinfo import ZoneInfo

import firebase_admin
import requests
from bs4 import BeautifulSoup
from firebase_admin import auth, credentials, firestore

OWNER = "2510044"
ROOT = "legacyCareMate/2510044"
JST = ZoneInfo("Asia/Tokyo")
WEB_KEY = "AIzaSyAEtS2NGZKqHFh29kmR9OjEpshbC1yvjFY"
TIMEOUT = (8, 30)


def public_vapid_key(private_key):
    from cryptography.hazmat.primitives.asymmetric import ec
    raw = base64.urlsafe_b64decode(private_key + "=" * (-len(private_key) % 4))
    key = ec.derive_private_key(int.from_bytes(raw, "big"), ec.SECP256R1())
    numbers = key.public_key().public_numbers()
    return base64.urlsafe_b64encode(
        b"\x04" + numbers.x.to_bytes(32, "big") + numbers.y.to_bytes(32, "big")
    ).decode().rstrip("=")


def sync_document(db, source_path):
    source = db.document(source_path).get()
    if not source.exists:
        return
    target = db.document(f"{ROOT}/{source_path}")
    current = target.get()
    data = {**source.to_dict(), "legacyOwnerScope": OWNER}
    if current.to_dict() != data:
        target.set(data)


def update_schedule(db):
    from schedule_parser import extract_schedule, merge_schedule_archive
    current = db.document(f"{ROOT}/schedule/ns_yamate").get().to_dict() or {}
    url = "https://sums.ac.jp/students/html/sums/pdf/syllabus/syllabus_ft01.pdf"
    if urlparse(url).hostname not in {"sums.ac.jp", "www.sums.ac.jp"} or not url.startswith("https://"):
        raise ValueError("Unexpected timetable source")
    response = requests.get(url, timeout=TIMEOUT)
    response.raise_for_status()
    if not response.content.startswith(b"%PDF"):
        raise ValueError("The university timetable response is not a PDF")
    digest = hashlib.sha256(response.content).hexdigest()
    if current.get("sourcePdfHash") == digest and current.get("parserVersion") == "20261201-13":
        return
    with tempfile.TemporaryDirectory() as temp:
        path = Path(temp) / "schedule.pdf"
        path.write_bytes(response.content)
        parsed = extract_schedule(str(path))
    if not parsed.get("allDays") or not any(day.get("schedules") for day in parsed["allDays"]):
        raise ValueError("Empty timetable; existing data is retained")
    parsed = merge_schedule_archive(current, parsed)
    db.document(f"{ROOT}/schedule/ns_yamate").set({
        **parsed, "parserVersion": "20261201-13", "sourcePdfHash": digest, "sourcePdfUrl": url,
        "scheduleFetchedAt": datetime.now(JST).isoformat(), "legacyOwnerScope": OWNER,
    }, merge=True)


def sync_course_news(db):
    # Query just course news and fetch its mirrors in one round trip.
    from google.cloud.firestore_v1.base_query import FieldFilter
    rows = list(db.collection(f"manabaActivity/{OWNER}/items").where(filter=FieldFilter("category", "==", "course_news")).stream())
    if not rows:
        return
    refs = [db.document(f"{ROOT}/courseNews/{OWNER}/news/{row.id}") for row in rows]
    mirrors = {snap.id: snap for snap in db.get_all(refs)}
    for row, target in zip(rows, refs):
        item = row.to_dict() or {}
        data = {**item, "course": item.get("courseName", item.get("course", "")), "posted": item.get("sourceUpdatedAt") or item.get("dateText") or item.get("postedAt") or item.get("posted") or "", "legacyOwnerScope": OWNER}
        current = mirrors.get(row.id)
        if current and current.exists and all(current.to_dict().get(key) == value for key, value in data.items()):
            continue
        if not current or not current.exists:
            data["createdAt"] = firestore.SERVER_TIMESTAMP
        target.set(data, merge=True)


def run_notifications():
    custom_token = auth.create_custom_token(f"caremate-{OWNER}", {"studentNumber": OWNER, "admin": True})
    response = requests.post(
        f"https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key={WEB_KEY}",
        json={"token": custom_token.decode(), "returnSecureToken": True}, timeout=TIMEOUT,
    )
    response.raise_for_status()
    private_key = os.getenv("VAPID_PRIVATE_KEY", "")
    payload = {}
    if private_key:
        payload["pushCredentials"] = {
            "privateKey": private_key,
            "publicKey": os.getenv("VAPID_PUBLIC_KEY") or public_vapid_key(private_key),
        }
    result = requests.post(
        "https://caremate-auth.onrender.com/api/runLegacyCareMateNotifications",
        headers={"Origin": "https://doko2517027-bit.github.io", "Authorization": "Bearer " + response.json()["idToken"]},
        json={"data": payload}, timeout=(8, 65),
    )
    result.raise_for_status()
    if not all(row["success"] for row in result.json().get("data", {}).get("results", [])):
        raise RuntimeError("Some restored notification jobs failed")


def check_manaba(db):
    import manaba_check
    reference = db.document("users/2510044")
    manaba_check.check_student(reference.get())
    sync_document(db, "assignments/2510044")
    # Only status flags are mirrored. The credential remains in its existing server-only store.
    user = reference.get().to_dict() or {}
    fields = {key: value for key, value in user.items() if key.startswith("manaba") and key != "manabaPasswordEncrypted"}
    db.document(f"{ROOT}/users/2510044").set(fields, merge=True)


def main():
    now = datetime.now(JST)
    within_schedule = 7 <= now.hour < 22 or (now.hour == 22 and now.minute == 0)
    account = json.loads(os.environ["FIREBASE_CREDENTIALS"])
    if account.get("project_id") != "universitynotifier-67517":
        raise ValueError("Unexpected project")
    if not firebase_admin._apps:
        firebase_admin.initialize_app(credentials.Certificate(account))
    db = firestore.client()
    access = db.document(f"access/caremate-{OWNER}").get().to_dict() or {}
    if access.get("active") is not True:
        return
    manual_ref = db.document(f"{ROOT}/system/ownerManualRun")
    @firestore.transactional
    def claim_manual(transaction):
        snapshot = manual_ref.get(transaction=transaction)
        data = snapshot.to_dict() or {}
        expires = data.get("expiresAt")
        if data.get("studentNumber") == OWNER and data.get("pending") is True and expires and expires > now:
            transaction.update(manual_ref, {"pending": False, "startedAt": firestore.SERVER_TIMESTAMP})
            return True
        return False
    manual = claim_manual(db.transaction())
    if not within_schedule and not manual:
        print("Outside scheduled hours; no authorized manual run pending", flush=True)
        return
    if not within_schedule:
        os.environ["OWNER_SUPPRESS_NOTIFICATIONS"] = "1"
    app_ref = db.document(f"{ROOT}/system/app")
    app_ref.set({"lastCronStartedAt": firestore.SERVER_TIMESTAMP, "renderStatus": "running"}, merge=True)
    os.environ.setdefault("CARE_CRON_DEADLINE_EPOCH", str(time.time() + 105))
    errors = []
    if manual or within_schedule:
        for name, task in [
            ("manaba", lambda: check_manaba(db)),
            ("schedule", lambda: update_schedule(db)),
            ("assignments", lambda: sync_document(db, f"assignments/{OWNER}")),
            ("news", lambda: sync_course_news(db)),
        ]:
            try:
                started = time.monotonic()
                print(f"Starting owner-only {name}", flush=True)
                task()
                print(f"Finished {name}: {time.monotonic() - started:.1f}s", flush=True)
            except Exception as error:
                errors.append(name)
                print(f"{name} failed: {type(error).__name__}", flush=True)
    try:
        if within_schedule:
            run_notifications()
    except Exception as error:
        errors.append("notifications")
        print(f"notifications failed: {type(error).__name__}", flush=True)
    db.document(f"{ROOT}/system/ownerCronHealth").set({
        "updatedAt": firestore.SERVER_TIMESTAMP, "failures": errors, "studentNumber": OWNER,
    }, merge=True)
    health = {"renderStatus": "failed" if errors else "success"}
    if errors:
        health.update({"lastCronErrorAt": firestore.SERVER_TIMESTAMP, "lastCronError": ", ".join(errors)})
    else:
        health.update({"lastCronAt": firestore.SERVER_TIMESTAMP, "lastScheduleCheckAt": firestore.SERVER_TIMESTAMP, "lastAssignmentCheckAt": firestore.SERVER_TIMESTAMP})
    app_ref.set(health, merge=True)
    print("Owner-only run completed: " + (", ".join(errors) if errors else "success"), flush=True)
    if errors:
        raise RuntimeError("Failed jobs: " + ", ".join(errors))


if __name__ == "__main__":
    main()
