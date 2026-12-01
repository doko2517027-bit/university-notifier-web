const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {attendanceNotificationType:type}=require('./owner2510044/attendance_policy.js');
const {mailRows}=require('./owner2510044/owner_mail.cjs');
test('30-minute owner schedule catches each arrival and departure once per dispatch window',()=>{
 for(const [start,end] of [[540,630],[640,730],[780,870],[880,970],[980,1070]]) {
  const ticks=Array.from({length:48},(_,i)=>i*30);
  assert.equal(ticks.filter(t=>type(t,start,end)==='arrival').length,1);
  assert.equal(ticks.filter(t=>type(t,start,end)==='departure').length,1);
 }
 assert.equal(type(1000,540,630),'');
});
test('mail polling stores fingerprints and ignores table decoration',()=>{
 assert.deepEqual(mailRows('<table><tr><td>件名</td><td>差出人</td><td>日時</td></tr></table>'),[]);
 const rows=mailRows('<tr><td>件名の例</td><td>差出人</td><td>2026/12/01 10:00</td></tr>');
 assert.equal(rows.length,1);assert.match(rows[0].key,/^[a-f0-9]{64}$/);assert.deepEqual(Object.keys(rows[0]),['key']);
});
test('timetable notices live inside the university pane rather than the course pane',()=>{
 const html=fs.readFileSync(new URL('../owner2510044/news.html','file://'+__filename),'utf8');
 assert.match(html,/<div id="universityNews">\s*<section id="newsScheduleMetadata"/);
 const js=fs.readFileSync(new URL('../owner2510044/news.js','file://'+__filename),'utf8');
 assert.match(js,/individual: true/);
});
