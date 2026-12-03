import test from 'node:test';
import assert from 'node:assert/strict';
import { japanDate, timetableRelativeTitle } from '../owner2510044/timetable_date.mjs';
test('Japan midnight changes dates even on devices in other timezones', () => {
 assert.equal(japanDate(new Date('2026-12-02T14:59:59Z')), '2026-12-02');
 assert.equal(japanDate(new Date('2026-12-02T15:00:00Z')), '2026-12-03');
});
test('relative labels use actual date rather than stored scraper titles', () => {
 const now = new Date('2026-12-03T03:00:00Z');
 for (const [date, label] of [['2026-12-02',''],['2026-12-03','今日'],['2026-12-04','明日'],['2026-12-05','あさって'],['2026-12-06','講義予定']]) assert.equal(timetableRelativeTitle(date,now), label);
});
test('year and leap month boundaries', () => {
 assert.equal(timetableRelativeTitle('2027-01-01',new Date('2026-12-31T03:00Z')), '明日');
 assert.equal(timetableRelativeTitle('2028-03-01',new Date('2028-02-28T03:00Z')), 'あさって');
 assert.equal(timetableRelativeTitle('2026-12-03',new Date('2026-12-03T15:00Z')), '');
});
