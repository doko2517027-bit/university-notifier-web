"""Owner-only current timetable changes. No historical notification replay."""
import hashlib
import json
from datetime import datetime
from zoneinfo import ZoneInfo


def new_schedule_notices(previous, current, today=None):
    today = today or datetime.now(ZoneInfo('Asia/Tokyo')).date().isoformat()
    fingerprint = lambda row: hashlib.sha256(json.dumps(row, ensure_ascii=False, sort_keys=True).encode()).hexdigest()
    old = {fingerprint(row) for row in previous.get('changeNotices', [])}
    return [(fingerprint(row), row) for row in current.get('changeNotices', [])
            if fingerprint(row) not in old and row.get('updatedDate', '') == today
            and row.get('department') in ('NS', '看護') and str(row.get('grade', '')).translate(str.maketrans('１２３４','1234')) == '2']


def notify_schedule_changes(db, previous, current):
    from push import send_push_to_user
    changes = new_schedule_notices(previous, current)
    if not changes:
        return 0
    user = db.document('legacyCareMate/2510044/users/2510044').get(retry=None, timeout=10)
    if (user.to_dict() or {}).get('notificationSettings', {}).get('schedule', True) is False:
        return 0
    sent = 0
    for key, row in changes:
        ref = db.document('legacyCareMate/2510044/scheduleChangeDispatches/' + key)
        # Only retry a current notice when a prior attempt did not succeed.
        if ref.get(retry=None, timeout=10).exists:
            continue
        results = send_push_to_user(user, '📅 大学時間割の変更',
                                    ' · '.join(str(row.get(k) or '') for k in ('subject', 'lectureDate', 'description')),
                                    'https://doko2517027-bit.github.io/university-notifier-web/owner2510044/news.html?tab=university')
        if any(result.get('result') == 'sent' for result in results):
            ref.set({'sentAt': datetime.now(ZoneInfo('Asia/Tokyo')), 'legacyOwnerScope': '2510044'}, retry=None, timeout=10)
            sent += 1
        else:
            raise RuntimeError('Schedule change notification was not delivered')
    return sent
