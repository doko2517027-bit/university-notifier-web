import unittest
from types import SimpleNamespace
from schedule_parser import timetable_metadata, extract_subject_blocks, merge_schedule_archive, _merge_split_lecture_rows, get_schedule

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
    def test_makeup_for_cancelled_lecture_is_retained(self):
        for note in ['(11/24(火)5限休講の補講）', '休講分の補講', '休講の補\n講']:
            with self.subTest(note=note):
                blocks=extract_subject_blocks(note+'病態学Ⅲ')
                self.assertEqual([b['subject'] for b in blocks], ['病態学Ⅲ'])
        row=['看護 山手','２年','４限','必','(11/24(火)5限休講の補講）病態学Ⅲ','山手','講義室３・４','★辻正富']
        parsed=get_schedule([[],[],row],3,'12月15日(火)')
        self.assertEqual(parsed[0]['period'],'４限')
        self.assertEqual(parsed[0]['room'],'講義室３・４')

    def test_cancelled_lecture_and_cancelled_makeup_are_excluded(self):
        for note in ['休講', '補講を休講', '補講の休講']:
            with self.subTest(note=note):
                self.assertEqual(extract_subject_blocks(note+'病態学Ⅲ'), [])

    def test_social_welfare_line_wrap_keeps_class(self):
        blocks=extract_subject_blocks('(10/13(火）4限より移 動）社会福祉論 (Aクラ ス)')
        self.assertTrue(any('A' in block['classGroup'] for block in blocks))

class SplitLectureRowsTests(unittest.TestCase):
    def test_changed_subject_fragment_retains_original_period_and_room(self):
        # Original text was struck out and cleaned; replacement cell became a
        # separate table row without department, year or period.
        parent=['看護 山手','２年','１限','必','','山手','講義室３・４','教員']
        child=[None,None,None,None,'（12/8(火)3限より変更）成人看護方法論Ⅰ',None,None,None]
        following=['看護 山手','２年','２限','必','病態学Ⅲ','山手','講義室３・４','教員']
        def row(cells): return SimpleNamespace(cells=cells)
        table=SimpleNamespace(rows=[row([(0,0,10,40)]*8),row([None]*4+[(40,12,70,40)]+[None]*3),row([(0,40,10,80)]*8)])
        merged=_merge_split_lecture_rows([parent,child,following],table)
        self.assertEqual(len(merged),2)
        parsed=get_schedule([[],[]]+merged,3,'12月8日(火)')
        adult=[item for item in parsed if item['subject']=='成人看護方法論Ⅰ']
        self.assertEqual(len(adult),1)
        self.assertEqual(adult[0]['period'],'１限')
        self.assertEqual(adult[0]['room'],'講義室３・４')
        self.assertEqual(parsed[-1]['period'],'２限')

    def test_uncontained_fragment_is_not_attached_to_another_day_or_period(self):
        rows=[['看護','２年','１限','必','旧'],[None,None,None,None,'新']]
        table=SimpleNamespace(rows=[SimpleNamespace(cells=[(0,0,50,20)]*5),SimpleNamespace(cells=[None]*4+[(10,20,50,40)])])
        self.assertEqual(len(_merge_split_lecture_rows(rows,table)),2)
        self.assertEqual(rows[0][4],'旧')

if __name__=='__main__': unittest.main()
