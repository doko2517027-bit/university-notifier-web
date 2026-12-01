import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const source=fs.readFileSync(new URL('../owner2510044/attendance.js',import.meta.url),'utf8');
const fn=source.slice(source.indexOf('function createSubjectSessionRows('),source.indexOf('\nfunction isFutureAttendanceSession('));
const ctx={normalizeDate:x=>x,normalizePeriod:Number,createSessionKey:(d,p)=>`${d}|${p}`,resolveResult:r=>({status:r.status||'pending'}),choosePreferredAttendanceRecord:(a,b)=>b};
vm.createContext(ctx);vm.runInContext(fn,ctx);
test('attendance-only missing day counts once and retains unmarked state',()=>{
 const record={date:'2026-11-16',period:2,subject:'プロフェッショナル論Ⅰ',attendanceOnlyLecture:true,status:'pending'};
 const rows=ctx.createSubjectSessionRows([record],[]);
 assert.equal(rows.length,1);assert.equal(rows[0].lecture,record);assert.equal(rows[0].result.status,'pending');
 assert.equal(ctx.createSubjectSessionRows([record],[record]).length,1);
 assert.equal(ctx.createSubjectSessionRows([{...record,attendanceOnlyLecture:false}],[])[0].lecture,null);
});
