import unittest
from types import SimpleNamespace
from schedule_parser import timetable_metadata, extract_subject_blocks, merge_schedule_archive

class Page:
    def get_text(self):
        return '時間割表修正履歴\n2026/11/27\n講義日 2027/1/26'
    def find_tables(self):
        return SimpleNamespace(tables=[SimpleNamespace(extract=lambda:[['修正日']*12,['11月25日','2','NS','補講追加','12/15','火','4','病態学Ⅲ','山手','講義室3・4','担当','11/24休講分の補講']])])

class ScheduleMetadataTests(unittest.TestCase):
    def test_revision_is_not_a_future_lecture_date(self):
        page=Page()
        # Real revision stamp is in the header; lecture dates appear later.
        page.get_text=lambda:'時間割表修正履歴\n2026/11/27\n'+(' '*260)+'2027/1/26'
        data=timetable_metadata([page])
        self.assertEqual(data['academicYear'],2026)
        self.assertEqual(data['sourceUpdatedAt'],'2026-11-27')
        self.assertEqual(data['changeNotices'][0]['subject'],'病態学Ⅲ')
        self.assertEqual(data['changeNotices'][0]['updatedDate'],'2026-11-25')
    def test_archive_preserves_history_without_restoring_cancelled_rows(self):
        old={'allDays':[{'date':'2026-09-21','schedules':[{'subject':'old'}]},{'date':'2026-12-01','schedules':[{'subject':'cancelled'}]}], 'changeNotices':[{'updatedDate':'2026-10-01','subject':'past'}]}
        new={'allDays':[{'date':'2026-12-01','schedules':[{'subject':'replacement'}]}], 'changeNotices':[{'updatedDate':'2026-11-27','subject':'new'}]}
        merged=merge_schedule_archive(old,new)
        self.assertEqual(len(merged['allDays']),2)
        self.assertEqual(merged['allDays'][1]['schedules'][0]['subject'],'replacement')
        self.assertEqual(len(merged['changeNotices']),2)
    def test_social_welfare_line_wrap_keeps_class(self):
        blocks=extract_subject_blocks('(10/13(火）4限より移 動）社会福祉論 (Aクラ ス)')
        self.assertTrue(any('A' in block['classGroup'] for block in blocks))

if __name__=='__main__': unittest.main()
