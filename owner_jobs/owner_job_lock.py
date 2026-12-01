"""One shared lease prevents GitHub manual and Render jobs duplicating a run."""
from datetime import datetime, timedelta
from uuid import uuid4
from zoneinfo import ZoneInfo
from firebase_admin import firestore

PATH = 'legacyCareMate/2510044/system/ownerRefreshLease'

class OwnerJobBusy(RuntimeError):
    pass


def acquire_owner_lease(db):
    holder = uuid4().hex
    now = datetime.now(ZoneInfo('Asia/Tokyo'))
    ref = db.document(PATH)
    @firestore.transactional
    def claim(transaction):
        snapshot = ref.get(transaction=transaction, retry=None, timeout=10)
        data = snapshot.to_dict() or {}
        expiry = data.get('expiresAt')
        if isinstance(expiry, datetime) and expiry > now:
            return False
        transaction.set(ref, {'holder':holder,'expiresAt':now + timedelta(minutes=6),'legacyOwnerScope':'2510044'})
        return True
    if not claim(db.transaction(max_attempts=1)):
        raise OwnerJobBusy('2510044の更新がすでに実行中です。完了後に再実行してください。')
    return holder


def release_owner_lease(db, holder):
    ref = db.document(PATH)
    @firestore.transactional
    def release(transaction):
        snapshot = ref.get(transaction=transaction, retry=None, timeout=5)
        if (snapshot.to_dict() or {}).get('holder') == holder:
            transaction.update(ref, {'expiresAt': datetime.now(ZoneInfo('Asia/Tokyo')), 'holder':''})
    release(db.transaction(max_attempts=1))
