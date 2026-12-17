import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { japanDate } from '../owner2510044/timetable_date.mjs';
const source=fs.readFileSync(new URL('../owner2510044/attendance.js',import.meta.url),'utf8');
function fn(name){const match=source.match(new RegExp('function '+name+'\\([^]*?\\n\\}', 'm'));assert.ok(match,name);return match[0];}
function context(){const ctx={normalizeText:v=>String(v||'').normalize('NFKC').trim(),normalizeSubjectIdentity:v=>String(v||'').normalize('NFKC').trim(),normalizePeriod:v=>Number(String(v||'').normalize('NFKC').match(/\d+/)?.[0]||0),japanDate};vm.createContext(ctx);for(const name of ['localDateKey','normalizeDate','resolveAttendanceScheduleDate','normalizeAttendanceScheduleRows','extractLectures'])vm.runInContext(fn(name),ctx);return ctx;}
const term={academicYear:2026};
test('December 15 makeup remains in attendance on December 15 period 4',()=>{
 const ctx=context();const data={allDays:[{date:'2026-12-15',schedules:[{subject:'病態学Ⅲ',day:'12月15日(火)',period:'４限',startTime:'14:40',endTime:'16:10'}]}]};
 const rows=ctx.extractLectures(data,'2026-12-15','ns_yamate',term);
 assert.equal(rows.length,1);assert.equal(rows[0].date,'2026-12-15');assert.equal(rows[0].period,4);assert.equal(rows[0].startTime,'14:40');assert.equal(ctx.extractLectures(data,'2026-12-17','ns_yamate',term).length,0);
});
test('attendance uses authoritative calendar dates and excludes stale compatibility rows',()=>{
 const ctx=context();const data={allDays:[{date:'2026-12-15',schedules:[{subject:'病態学Ⅲ',day:'11月24日(火)',period:'４限'}]}],days:[{date:'2026-11-24',schedules:[{subject:'病態学Ⅲ',period:5}]}]};
 const rows=ctx.normalizeAttendanceScheduleRows(data,'ns_yamate',term);assert.equal(rows.length,1);assert.equal(rows[0].date,'2026-12-15');
});
test('undated compatibility today data cannot be attached to an arbitrary day',()=>{
 const ctx=context();assert.equal(ctx.extractLectures({today:[{subject:'病態学Ⅲ',period:4}]},'2026-12-17','ns_yamate',term).length,0);
 assert.equal(ctx.extractLectures({today:[{subject:'病態学Ⅲ',period:4,day:'12月15日(火)'}]},'2026-12-15','ns_yamate',term).length,1);
});
test('attendance calendar switches at midnight Japan time',()=>{
 const ctx=context();assert.equal(ctx.localDateKey('2026-12-16T14:59:59Z'),'2026-12-16');assert.equal(ctx.localDateKey('2026-12-16T15:00:00Z'),'2026-12-17');
});
