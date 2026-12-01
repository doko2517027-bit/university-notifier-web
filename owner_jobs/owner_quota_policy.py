"""Fail promptly and truthfully when Firestore's free daily allowance is exhausted."""
from datetime import datetime, timedelta, time
from zoneinfo import ZoneInfo
from google.api_core.exceptions import ResourceExhausted
from owner_job_lock import OwnerJobBusy

JST = ZoneInfo('Asia/Tokyo')
PACIFIC = ZoneInfo('America/Los_Angeles')


def is_quota_error(error):
    return isinstance(error, ResourceExhausted)


def next_quota_retry(now=None):
    current = (now or datetime.now(JST)).astimezone(PACIFIC)
    today_retry = datetime.combine(current.date(), time.min, PACIFIC) + timedelta(minutes=5)
    if current < today_retry:
        return today_retry.astimezone(JST)
    midnight = datetime.combine(current.date() + timedelta(days=1), time.min, PACIFIC)
    # Firebase says "around" midnight Pacific; leave five minutes for recovery.
    return (midnight + timedelta(minutes=5)).astimezone(JST)


def public_failure(error):
    if isinstance(error, PermissionError):
        return "2510044の利用許可を確認できませんでした。更新していません。"
    if isinstance(error, OwnerJobBusy):
        return str(error)
    if is_quota_error(error):
        return 'Firestoreの無料読み取り枠が上限に達しています。取得・通知は未完了です。枠のリセット後に再実行してください。'
    return f'処理を完了できませんでした（{type(error).__name__}）。保存済みデータは削除していません。'
