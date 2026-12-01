import unittest
from owner_notification_policy import notification_warnings
from public_job_log import safe_job_lines
class NotificationPolicyTests(unittest.TestCase):
    def test_manual_mail_block_is_visible_and_not_falsely_successful(self):
        rows=[{'name':'sendAttendanceNotifications','success':True},{'name':'checkOwnerActiveMail','success':False,'code':'mail-manual-verification-required'}]
        self.assertEqual(notification_warnings(rows),['activeMail_manual_verification_required'])
        lines=safe_job_lines('Owner-only run completed: attention\n{"status":"attention"}',0)
        self.assertIn('未復旧',lines[-1])
    def test_nonzero_exit_cannot_be_reported_as_attention(self):
        self.assertIn("failed",safe_job_lines('{"status":"attention"}',1)[-1])
    def test_other_failures_are_never_ignored(self):
        for rows in [[],[{'name':'sendAttendanceNotifications','success':False,'code':'mail-manual-verification-required'}],[{'name':'checkOwnerActiveMail','success':False,'code':'mail-auth-rejected'}]]:
            with self.assertRaises(RuntimeError):notification_warnings(rows)
if __name__=='__main__':unittest.main()
