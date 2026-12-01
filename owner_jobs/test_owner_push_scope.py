import sys
import types
import unittest
from unittest.mock import MagicMock, patch
try:
    import pywebpush
except ImportError:
    sys.modules['pywebpush'] = types.SimpleNamespace(webpush=MagicMock())
import push

class OwnerPushTests(unittest.TestCase):
    def test_new_owner_devices_and_old_devices_are_deduplicated(self):
        user=MagicMock();user.id='2510044';user.to_dict.return_value={}
        user.reference.path='users/2510044'
        owner=user.reference._client.document.return_value
        owner.path='legacyCareMate/2510044/users/2510044'
        device=MagicMock();device.id='test-device';device.to_dict.return_value={'endpoint':'https://push.example/test'}
        user.reference.collection.return_value.stream.return_value=[device]
        owner.collection.return_value.stream.return_value=[device]
        with patch.object(push,'send_push') as send:
            results=push.send_push_to_user(user,'test','test','https://doko2517027-bit.github.io/university-notifier-web/manaba.html?category=course_news')
        self.assertEqual(send.call_count,1)
        self.assertEqual(results[0]['result'],'sent')
        self.assertIn('/owner2510044/manaba.html',send.call_args.args[-1])
    def test_no_other_student_can_be_a_target(self):
        user=MagicMock();user.id='2510096'
        with self.assertRaises(ValueError):push.send_push_to_user(user,'test','test')
if __name__=='__main__':unittest.main()
