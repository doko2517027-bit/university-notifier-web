"""Update and notify the isolated 2510044 application only."""
import argparse
import sys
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
READ_OPTIONS = {"retry": None, "timeout": 10}
from owner_quota_policy import is_quota_error, next_quota_retry, public_failure
from owner_job_lock import acquire_owner_lease, release_owner_lease, OwnerJobBusy


def public_vapid_key(private_key):
    from cryptography.hazmat.primitives.asymmetric import ec
    raw = base64.urlsafe_b64decode(private_key + "=" * (-len(private_key) % 4))
    key = ec.derive_private_key(int.from_bytes(raw, "big"), ec.SECP256R1())
    numbers = key.public_key().public_numbers()
    return base64.urlsafe_b64encode(
        b"\x04" + numbers.x.to_bytes(32, "big") + numbers.y.to_bytes(32, "big")
    ).decode().rstrip("=")


def sync_document(db, source_path):
    source = db.document(source_path).get(**READ_OPTIONS)
    if not source.exists:
        return
    target = db.document(f"{ROOT}/{source_path}")
    current = target.get(**READ_OPTIONS)
    data = {**source.to_dict(), "legacyOwnerScope": OWNER}
    if current.to_dict() != data:
        target.set(data, retry=None, timeout=10)


def update_schedule(db):
    from schedule_parser import extract_schedule, merge_schedule_archive
    current = db.document(f"{ROOT}/schedule/ns_yamate").get(**READ_OPTIONS).to_dict() or {}
    url = "https://sums.ac.jp/students/html/sums/pdf/syllabus/syllabus_ft01.pdf"
    if urlparse(url).hostname not in {"sums.ac.jp", "www.sums.ac.jp"} or not url.startswith("https://"):
        raise ValueError("Unexpected timetable source")
    response = requests.get(url, timeout=TIMEOUT)
    response.raise_for_status()
    if not response.content.startswith(b"%PDF"):
        raise ValueError("The university timetable response is not a PDF")
    digest = hashlib.sha256(response.content).hexdigest()
    if current.get("sourcePdfHash") == digest and current.get("parserVersion") == "20261207-2":
        db.document(f"{ROOT}/schedule/ns_yamate").set({"sourceCheckedAt": datetime.now(JST).isoformat()}, merge=True)
        from owner_schedule_notify import notify_schedule_changes
        notify_schedule_changes(db, {}, current)
        return
    with tempfile.TemporaryDirectory() as temp:
        path = Path(temp) / "schedule.pdf"
        path.write_bytes(response.content)
        parsed = extract_schedule(str(path))
    if not parsed.get("allDays") or not any(day.get("schedules") for day in parsed["allDays"]):
        raise ValueError("Empty timetable; existing data is retained")
    parsed = merge_schedule_archive(current, parsed)
    db.document(f"{ROOT}/schedule/ns_yamate").set({
        **parsed, "parserVersion": "20261207-2", "sourcePdfHash": digest, "sourcePdfUrl": url,
        "scheduleFetchedAt": datetime.now(JST).isoformat(), "sourceCheckedAt": datetime.now(JST).isoformat(), "legacyOwnerScope": OWNER,
    }, merge=True)
    from owner_schedule_notify import notify_schedule_changes
    notify_schedule_changes(db, current, parsed)


def sync_course_news(db):
    from owner_news_sync import sync_course_news_incremental
    counts = sync_course_news_incremental(db)
    print("News mirror reads/writes: " + json.dumps(counts), flush=True)
    return counts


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
    results = result.json().get("data", {}).get("results", [])
    for row in results:
        print("Owner notification job: " + str(row.get("name")) + " / " + ("success" if row.get("success") else str(row.get("code", "failed"))), flush=True)
    from owner_notification_policy import notification_warnings
    return notification_warnings(results)


def check_manaba(db):
    import manaba_check
    reference = db.document("users/2510044")
    snapshot = reference.get(**READ_OPTIONS)
    if not snapshot.exists:
        raise RuntimeError("Owner profile is unavailable; existing data is retained")
    # A just-completed root updater has already checked all features. Reuse it.
    activity = db.document(f"manabaActivity/{OWNER}").get(**READ_OPTIONS).to_dict() or {}
    completed_at = activity.get("updatedAt")
    fresh = isinstance(completed_at, datetime) and 0 <= (datetime.now(JST) - completed_at).total_seconds() < 15 * 60
    if fresh and (snapshot.to_dict() or {}).get("manabaVerified") is True:
        print("Recent completed Manaba check found; reusing its saved results", flush=True)
        user = snapshot.to_dict() or {}
    else:
        result = manaba_check.check_student(snapshot)
        if not isinstance(result, dict) or result.get("status") != "success":
            raise RuntimeError("manabaの取得を完了できませんでした：" + str((result or {}).get("status", "unknown")))
        user = reference.get(**READ_OPTIONS).to_dict() or {}
    # Credentials remain in their existing server-only store.
    fields = {key: value for key, value in user.items() if key.startswith("manaba") and key != "manabaPasswordEncrypted"}
    db.document(f"{ROOT}/users/2510044").set(fields, merge=True, retry=None, timeout=10)


def record_failure(db, error):
    status = "busy" if isinstance(error, OwnerJobBusy) else "blocked_quota" if is_quota_error(error) else "failed"
    data = {"status": status, "studentNumber": OWNER,
            "updatedAt": firestore.SERVER_TIMESTAMP, "message": public_failure(error)}
    if is_quota_error(error):
        data["retryAfter"] = next_quota_retry()
    # Recording an error must not trigger extra reads, erase data, or fake success.
    if db is not None and not isinstance(error, OwnerJobBusy):
        try:
            db.document(f"{ROOT}/system/ownerCronHealth").set(data, merge=True, retry=None, timeout=5)
            db.document(f"{ROOT}/system/app").set({"renderStatus": status, "lastCronError": data["message"], "lastCronErrorAt": firestore.SERVER_TIMESTAMP, "quotaRetryAfter": data.get("retryAfter", firestore.DELETE_FIELD)}, merge=True, retry=None, timeout=5)
        except Exception:
            pass
    print(json.dumps({"status": status, "message": data["message"],
                      "retryAfterJST": data.get("retryAfter").isoformat() if data.get("retryAfter") else None}, ensure_ascii=False), flush=True)
    summary = os.getenv("GITHUB_STEP_SUMMARY")
    if summary:
        with open(summary, "a", encoding="utf-8") as handle:
            handle.write(f"## 2510044専用更新：{status}\n\n{data['message']}\n")
            if data.get("retryAfter"):
                handle.write(f"\n再試行の目安（日本時間）：{data['retryAfter'].strftime('%Y/%m/%d %H:%M')}\n")


def main(mode="all", manual=False):

    now = datetime.now(JST)
    within_schedule = 7 <= now.hour < 22 or (now.hour == 22 and now.minute == 0)
    account = json.loads(os.environ["FIREBASE_CREDENTIALS"])
    if account.get("project_id") != "universitynotifier-67517":
        raise ValueError("Unexpected project")
    if not firebase_admin._apps:
        firebase_admin.initialize_app(credentials.Certificate(account))
    db = firestore.client()
    access = db.document(f"access/caremate-{OWNER}").get(**READ_OPTIONS).to_dict() or {}
    if access.get("active") is not True:
        raise PermissionError("2510044の利用許可が無効です。更新していません。")
    requested_manual = manual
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
    manual = requested_manual or (not within_schedule and claim_manual(db.transaction()))
    if not within_schedule and not manual:
        print("Outside scheduled hours; no authorized manual run pending", flush=True)
        return
    if not within_schedule:
        os.environ["OWNER_SUPPRESS_NOTIFICATIONS"] = "1"
    if mode == "diagnose":
        source = db.document(f"manabaActivity/{OWNER}").get(**READ_OPTIONS).to_dict() or {}
        print(json.dumps({"status": "success", "owner": OWNER, "active": True, "indexedItems": len(source.get("itemIndex", {}))}), flush=True)
        return
    holder = acquire_owner_lease(db)
    try:
        return execute_jobs(db, mode, within_schedule, manual)
    finally:
        try:
            release_owner_lease(db, holder)
        except Exception:
            # The lease expires automatically even if connectivity is lost.
            print("更新ロックは有効期限後に自動解除されます。", flush=True)


def execute_jobs(db, mode, within_schedule, manual):
    app_ref = db.document(f"{ROOT}/system/app")
    app_ref.set({"lastCronStartedAt": firestore.SERVER_TIMESTAMP, "renderStatus": "running"}, merge=True)
    os.environ.setdefault("CARE_CRON_DEADLINE_EPOCH", str(time.time() + 105))
    errors = []
    warnings = []
    if not within_schedule:
        # A night-time data refresh must not erase a known mail verification block.
        periodic = db.document(f"{ROOT}/system/periodicHealth").get(**READ_OPTIONS).to_dict() or {}
        if any(row.get("name") == "checkOwnerActiveMail" and row.get("code") == "mail-manual-verification-required"
               for row in periodic.get("results", [])):
            warnings = ["activeMail_manual_verification_required"]
    if manual or within_schedule:
        tasks = [
            ("manaba", lambda: check_manaba(db)),
            ("schedule", lambda: update_schedule(db)),
            ("assignments", lambda: sync_document(db, f"assignments/{OWNER}")),
            ("news", lambda: sync_course_news(db)),
        ]
        if mode == "timetable":
            tasks = [("schedule", lambda: update_schedule(db))]
        for name, task in tasks:
            try:
                started = time.monotonic()
                print(f"Starting owner-only {name}", flush=True)
                task()
                print(f"Finished {name}: {time.monotonic() - started:.1f}s", flush=True)
            except Exception as error:
                if is_quota_error(error):
                    raise
                errors.append(name)
                print(f"{name} failed: {type(error).__name__}", flush=True)
    try:
        if within_schedule and mode == "all":
            warnings = run_notifications() or []
    except Exception as error:
        if is_quota_error(error):
            raise
        errors.append("notifications")
        print(f"notifications failed: {type(error).__name__}", flush=True)
    db.document(f"{ROOT}/system/ownerCronHealth").set({
        "updatedAt": firestore.SERVER_TIMESTAMP, "failures": errors, "studentNumber": OWNER,
        "status": "failed" if errors else "attention" if warnings else "success", "mode": mode,
        "warnings": warnings,
        "retryAfter": firestore.DELETE_FIELD,
    }, merge=True)
    health = {"renderStatus": "failed" if errors else "attention" if warnings else "success", "notificationWarnings": warnings}
    if errors:
        health.update({"lastCronErrorAt": firestore.SERVER_TIMESTAMP, "lastCronError": ", ".join(errors)})
    else:
        health.update({"lastCronAt": firestore.SERVER_TIMESTAMP, "lastScheduleCheckAt": firestore.SERVER_TIMESTAMP})
        health["quotaRetryAfter"] = firestore.DELETE_FIELD
        health["lastCronError"] = firestore.DELETE_FIELD
        health["lastCronErrorAt"] = firestore.DELETE_FIELD
        if mode == "all":
            health["lastAssignmentCheckAt"] = firestore.SERVER_TIMESTAMP
    app_ref.set(health, merge=True)
    print("Owner-only run completed: " + (", ".join(errors) if errors else "attention" if warnings else "success"), flush=True)
    if warnings and not errors:
        print(json.dumps({"status": "attention", "warnings": warnings}), flush=True)
    if errors:
        raise RuntimeError("Failed jobs: " + ", ".join(errors))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="2510044専用の取得・通知処理")
    parser.add_argument("--manual", action="store_true", help="明示的な手動実行。利用許可の検証は維持します。")
    parser.add_argument("--mode", choices=["all", "timetable", "diagnose"], default="all")
    arguments = parser.parse_args()
    try:
        main(mode=arguments.mode, manual=arguments.manual)
    except Exception as error:
        database = firestore.client() if firebase_admin._apps else None
        record_failure(database, error)
        sys.exit(75 if is_quota_error(error) or isinstance(error, OwnerJobBusy) else 1)
