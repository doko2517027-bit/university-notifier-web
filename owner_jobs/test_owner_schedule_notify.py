import unittest
from owner_schedule_notify import new_schedule_notices

class ScheduleNoticeTests(unittest.TestCase):
    def test_only_new_current_owner_changes_are_notified(self):
        old={'subject':'既存','updatedDate':'2026-12-01','department':'NS','grade':'2'}
        new={'subject':'新規','updatedDate':'2026-12-01','department':'NS','grade':'２'}
        past={**new,'subject':'過去','updatedDate':'2026-11-30'}
        other={**new,'subject':'他学年','grade':'3'}
        changes=new_schedule_notices({'changeNotices':[old]}, {'changeNotices':[old,new,past,other]}, '2026-12-01')
        self.assertEqual([row['subject'] for _,row in changes], ['新規'])
    def test_identical_source_never_repeats(self):
        row={'subject':'同じ','updatedDate':'2026-12-01','department':'NS','grade':'2'}
        self.assertEqual(new_schedule_notices({'changeNotices':[row]},{'changeNotices':[row]},'2026-12-01'),[])

if __name__=='__main__':unittest.main()
