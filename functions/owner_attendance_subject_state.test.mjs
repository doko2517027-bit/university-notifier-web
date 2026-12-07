import test from 'node:test';
import assert from 'node:assert/strict';
import { attendanceSubjectState } from '../owner2510044/attendance_subject_state.mjs';
import { calculateAttendanceEligibility } from '../owner2510044/attendance_eligibility.mjs';
const base={sessions:Array(15).fill({}),attended:10,pending:0,expectedLectures:15,allSessionsEnded:true,eligibility:calculateAttendanceEligibility(15,5)};
test('finished subject meeting two-thirds is green, including threshold boundary',()=>assert.equal(attendanceSubjectState(base),'completed'));
test('six absences disqualify immediately before or after final lecture',()=>{
 for(const ended of [true,false])assert.equal(attendanceSubjectState({...base,allSessionsEnded:ended,eligibility:calculateAttendanceEligibility(15,6)}),'lost');
});
test('future lectures retain the existing risk/normal appearance',()=>{
 assert.equal(attendanceSubjectState({...base,allSessionsEnded:false}),'at-risk');
 assert.equal(attendanceSubjectState({...base,allSessionsEnded:false,eligibility:calculateAttendanceEligibility(15,0)}),'ongoing');
});
test('unknown attendance, missing schedule and empty subject never become green',()=>{
 for(const change of [{pending:1},{expectedLectures:16},{attended:9},{sessions:[]},{eligibility:null}])assert.notEqual(attendanceSubjectState({...base,...change}),'completed');
});
