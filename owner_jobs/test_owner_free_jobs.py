import unittest
from datetime import datetime
from zoneinfo import ZoneInfo
from unittest.mock import MagicMock
from google.api_core.exceptions import ResourceExhausted
from owner_quota_policy import is_quota_error, next_quota_retry
from public_job_log import safe_job_lines
from owner_news_sync import changed_item_ids, sync_course_news_incremental, news_sort_time

class FreeJobTests(unittest.TestCase):
    def test_unchanged_index_needs_no_item_reads(self):
        source={str(n):{'fingerprint':str(n)} for n in range(1000)}
        self.assertEqual(changed_item_ids(source,{str(n):str(n) for n in range(1000)}),[])
        db=MagicMock()
        db.document.return_value.get.return_value.to_dict.side_effect=[{'itemIndex':source},{'fingerprints':{str(n):str(n) for n in range(1000)},'initialized':True,'sortReady':True}]
        result=sync_course_news_incremental(db)
        self.assertEqual(result['metadataReads'],2)
        self.assertEqual(result['itemReads'],0)
        db.get_all.assert_not_called()
        db.batch.assert_not_called()
    def test_only_changes_are_fetched_and_scoped(self):
        db=MagicMock()
        db.document.return_value.get.return_value.to_dict.side_effect=[{'itemIndex':{'old':{'fingerprint':'same'},'new':{'fingerprint':'changed'}}},{'fingerprints':{'old':'same'},'initialized':True,'sortReady':True}]
        row=MagicMock();row.id='new';row.exists=True;row.to_dict.return_value={'category':'course_news','title':'new','sourceUpdatedAt':'2026/12/01 09:00'}
        db.get_all.return_value=[row]
        result=sync_course_news_incremental(db)
        self.assertEqual(result['itemReads'],1)
        self.assertEqual(result['newsWrites'],1)
        self.assertEqual(db.get_all.call_count,1)
        paths=[call.args[0] for call in db.document.call_args_list]
        self.assertTrue(all('2510044' in path for path in paths))
        db.batch.return_value.commit.assert_called_once()
    def test_failed_write_does_not_advance_checkpoint(self):
        db=MagicMock()
        db.document.return_value.get.return_value.to_dict.side_effect=[{'itemIndex':{'new':{'fingerprint':'changed'}}},{'fingerprints':{},'initialized':True,'sortReady':True}]
        row=MagicMock();row.id='new';row.exists=True;row.to_dict.return_value={'category':'course_news'}
        db.get_all.return_value=[row]
        db.batch.return_value.commit.side_effect=ResourceExhausted('Quota exceeded')
        with self.assertRaises(ResourceExhausted):sync_course_news_incremental(db)
        db.document.return_value.set.assert_not_called()
    def test_free_quota_failure_and_winter_reset(self):
        self.assertTrue(is_quota_error(ResourceExhausted('Quota exceeded')))
        self.assertFalse(is_quota_error(ValueError('Other error')))
        now=datetime(2026,12,1,9,tzinfo=ZoneInfo('Asia/Tokyo'))
        self.assertEqual(next_quota_retry(now).isoformat(),'2026-12-01T17:05:00+09:00')
    def test_updated_date_takes_priority_over_ingestion_time(self):
        stamp=news_sort_time({'sourceUpdatedAt':'2026/11/08 19:44','createdAt':datetime(2026,12,1,tzinfo=ZoneInfo('Asia/Tokyo'))})
        self.assertEqual(stamp.isoformat(),'2026-11-08T19:44:00+09:00')
    def test_midnight_propagation_delay_does_not_defer_for_an_extra_day(self):
        now=datetime(2026,12,1,17,2,tzinfo=ZoneInfo('Asia/Tokyo'))
        self.assertEqual(next_quota_retry(now).isoformat(),'2026-12-01T17:05:00+09:00')
    def test_public_logs_never_publish_academic_content_or_raw_errors(self):
        raw='Starting owner-only manaba\nPRIVATE course title\nSECRET-credential-value\nOwner-only run completed: success'
        output='\n'.join(safe_job_lines(raw,0))
        self.assertNotIn('PRIVATE',output)
        self.assertNotIn('SECRET',output)
        self.assertIn('success',output)
    def test_summer_reset_respects_daylight_saving(self):
        now=datetime(2026,8,1,9,tzinfo=ZoneInfo('Asia/Tokyo'))
        self.assertEqual(next_quota_retry(now).hour,16)

if __name__=='__main__':unittest.main()
