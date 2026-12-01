"""Mirror changed Manaba news only; never re-read the complete history each run."""
from datetime import datetime
import re
from zoneinfo import ZoneInfo

OWNER = '2510044'
ROOT = f'legacyCareMate/{OWNER}'
READ_OPTIONS = {'retry': None, 'timeout': 10}


def news_sort_time(item):
    for key in ('sourceUpdatedAt', 'posted', 'dateText', 'postedAt', 'date', 'firstSeenAt', 'createdAt', 'lastSeenAt'):
        value = item.get(key)
        if isinstance(value, datetime):
            return value if value.tzinfo else value.replace(tzinfo=ZoneInfo('Asia/Tokyo'))
        if isinstance(value, str):
            match = re.search(r'(20\d{2})[/-](\d{1,2})[/-](\d{1,2})(?:[ T]+(\d{1,2}):(\d{2}))?', value)
            if match:
                year, month, day, hour, minute = match.groups()
                try:
                    return datetime(int(year), int(month), int(day), int(hour or 0), int(minute or 0), tzinfo=ZoneInfo('Asia/Tokyo'))
                except ValueError:
                    pass
    return datetime(1970, 1, 1, tzinfo=ZoneInfo('Asia/Tokyo'))


def migrate_news_sort(db, index_ref, state):
    if state.get('sortReady'):
        return 0
    query = db.collection(f'{ROOT}/courseNews/{OWNER}/news').order_by('__name__').limit(100)
    cursor = state.get('sortCursor')
    if cursor:
        query = query.start_after({'__name__': db.document(f'{ROOT}/courseNews/{OWNER}/news/{cursor}')})
    rows = list(query.stream(**READ_OPTIONS))
    if rows:
        batch = db.batch()
        for row in rows:
            batch.set(row.reference, {'sourceSortAt': news_sort_time(row.to_dict() or {})}, merge=True)
        batch.commit(retry=None, timeout=10)
    ids = sorted(set(state.get('newsIds', [])) | {row.id for row in rows})
    index_ref.set({'sortCursor': rows[-1].id if rows else cursor or '', 'sortReady': len(rows) < 100, 'newsIds': ids, 'newsIdsReady': len(rows) < 100}, merge=True, **READ_OPTIONS)
    return len(rows)


def changed_item_ids(source_index, mirrored_index):
    return [key for key, item in source_index.items()
            if isinstance(item, dict) and item.get('fingerprint')
            and mirrored_index.get(key) != item['fingerprint']]


def sync_course_news_incremental(db):
    meta = db.document(f'manabaActivity/{OWNER}').get(**READ_OPTIONS).to_dict() or {}
    index_ref = db.document(f'{ROOT}/system/courseNewsMirrorIndex')
    state = index_ref.get(**READ_OPTIONS).to_dict() or {}
    source_index = meta.get('itemIndex')
    if not isinstance(source_index, dict):
        raise RuntimeError('Manaba update index is not ready; existing news is retained')
    mirrored = state.get('fingerprints', {})
    if not isinstance(mirrored, dict):
        mirrored = {}
    changed = changed_item_ids(source_index, mirrored)
    if not changed:
        migrated = migrate_news_sort(db, index_ref, state)
        return {'metadataReads': 2, 'itemReads': migrated, 'newsWrites': 0}
    counts = {'metadataReads': 2, 'itemReads': 0, 'newsWrites': 0}
    next_index = dict(mirrored)
    news_ids = set(state.get('newsIds', []))
    now = datetime.now(ZoneInfo('Asia/Tokyo'))
    for offset in range(0, len(changed), 100):
        keys = changed[offset:offset + 100]
        refs = [db.document(f'manabaActivity/{OWNER}/items/{key}') for key in keys]
        rows = list(db.get_all(refs, **READ_OPTIONS))
        counts['itemReads'] += len(rows)
        news = [row for row in rows if row.exists and (row.to_dict() or {}).get('category') == 'course_news']
        # On the first mirror migration only, preserve existing createdAt values.
        initial = not state.get('initialized')
        existing = {}
        if initial and news:
            targets = [db.document(f'{ROOT}/courseNews/{OWNER}/news/{row.id}') for row in news]
            existing = {row.id: row for row in db.get_all(targets, **READ_OPTIONS)}
            counts['itemReads'] += len(existing)
        batch = db.batch()
        writes = 0
        for row in rows:
            item = row.to_dict() or {}
            if not row.exists:
                # Do not remove archived news or advance a missing item checkpoint.
                continue
            if item.get('category') == 'course_news':
                news_ids.add(row.id)
                data = {**item, 'course': item.get('courseName') or item.get('course') or '',
                        'posted': item.get('sourceUpdatedAt') or item.get('dateText') or item.get('postedAt') or item.get('posted') or '',
                        'legacyOwnerScope': OWNER, 'sourceSortAt': news_sort_time(item)}
                target_existed = existing.get(row.id)
                if row.id not in mirrored and not (target_existed and target_existed.exists):
                    data['createdAt'] = item.get('firstSeenAt') or now
                batch.set(db.document(f'{ROOT}/courseNews/{OWNER}/news/{row.id}'), data, merge=True)
                counts['newsWrites'] += 1
                writes += 1
            next_index[row.id] = source_index[row.id]['fingerprint']
        # The checkpoint advances only after the actual mirror writes succeed.
        if writes:
            batch.commit(retry=None, timeout=10)
    next_state = {**state, 'fingerprints': next_index, 'initialized': True, 'newsIds': sorted(news_ids),
                  'updatedAt': now, 'legacyOwnerScope': OWNER}
    index_ref.set(next_state, merge=True, **READ_OPTIONS)
    counts['itemReads'] += migrate_news_sort(db, index_ref, next_state)
    return counts

