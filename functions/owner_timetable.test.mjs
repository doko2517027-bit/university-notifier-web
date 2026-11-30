import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { selectedClassForSlot, OWNER_FIXED_CLASSES } from '../owner2510044/class_selection_policy.mjs';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const serverPolicy=require('./owner2510044/attendance_policy.js');
const client=fs.readFileSync(new URL('../owner2510044/class_selection.js',import.meta.url),'utf8');
function fn(source,name){const match=source.match(new RegExp('(?:export )?function '+name+'\\([^]*?\\n\\}', 'm'));assert.ok(match,name);return match[0].replace(/^export /,'');}
const context={selectedClassForSlot,normalizeText:v=>String(v||'').normalize('NFKC').replace(/\s+/g,''),normalizeDate:v=>String(v||'').replaceAll('/','-'),normalizePeriod:v=>String(v||'').normalize('NFKC').match(/\d+/)?.[0]||'',extractClassGroups:v=>String(v||'').normalize('NFKC').match(/[A-Z]/g)||[],CLASS_SELECTION_NONE:'__NONE__',Object};vm.createContext(context);
for(const name of ['getSelectedClassForLecture','createClassSelectionKey','filterSelectedClassEntries','applyClassSelections','selectionsForClassTarget'])vm.runInContext(fn(client,name),context);
test('Social Welfare is always B for this owner, even with a historical A value',()=>{
 const user={classSelections:{'社会福祉論_2026-10-20_5':'A'}};
 const selections=serverPolicy.effectiveClassSelections(user);
 assert.equal(selectedClassForSlot(selections,{subject:'社会福祉論',date:'2026-10-20',period:5}),'B');
 assert.deepEqual(selections.__fixedSubjects,OWNER_FIXED_CLASSES);
 const rows=[{subject:'社会福祉論',date:'2026-10-20',period:3,classGroup:'Bクラス'},{subject:'社会福祉論',date:'2026-10-20',period:5,classGroup:'Aクラス'}];
 assert.equal(context.filterSelectedClassEntries(rows,selections).length,1);
 assert.equal(context.applyClassSelections(rows,selections).length,1);
});
test('daily B hides A-only slots and retains prior and subsequent day selections',()=>{
 const rows=[{subject:'実習',date:'2026-10-20',period:5,classGroup:'Aクラス'},{subject:'実習',date:'2026-10-21',period:1,classGroup:'Aクラス'}];
 const selections={'実習_2026-10-20':'B','実習_2026-10-21':'A'};
 assert.deepEqual(context.filterSelectedClassEntries(rows,selections).map(x=>x.date),['2026-10-21']);
 assert.equal(selectedClassForSlot(selections,{subject:'実習',date:'2026-10-20',period:1}),'B');
});
test('old per-period history remains valid, and NONE never becomes a lecture',()=>{
 assert.equal(selectedClassForSlot({'実習_2026/10/20_5':'A'},{subject:'実習',date:'2026-10-20',period:5}),'A');
 assert.equal(context.filterSelectedClassEntries([{subject:'実習',date:'2026-10-20',period:5,classGroup:'Aクラス'}],{'実習_2026-10-20_5':'__NONE__'}).length,0);
});
test('choosing a day persists both daily and per-period history',()=>{
 const patch=context.selectionsForClassTarget({subject:'実習',date:'2026-10-20',periods:[{key:'実習_2026-10-20_1',options:['A']},{key:'実習_2026-10-20_2',options:['B']}]},'B');
 assert.equal(patch['実習_2026-10-20'],'B');assert.equal(patch['実習_2026-10-20_1'],'__NONE__');assert.equal(patch['実習_2026-10-20_2'],'B');
});
test('future attendance must not recreate an A-only slot after selecting B',()=>{
 const source=fs.readFileSync(new URL('../owner2510044/attendance.js',import.meta.url),'utf8');
 const ctx={buildStudentLectures:()=>({lectures:[]}),normalizeSubjectIdentity:x=>x,normalizePeriod:x=>x,normalizeText:x=>x,resolveSelectedClass:()=> 'B',extractClassGroups:()=>['A'],Set,Map};vm.createContext(ctx);vm.runInContext(fn(source,'buildFutureAttendanceLectures'),ctx);
 assert.equal(ctx.buildFutureAttendanceLectures([{subject:'実習',period:1,classGroup:'Aクラス'}],'2027-01-05','ns_yamate',{}).length,0);
});

test('wrong-class records remain stored but are excluded from attendance display',()=>{
 const source=fs.readFileSync(new URL('../owner2510044/attendance.js',import.meta.url),'utf8');
 const ctx={normalizeDate:x=>x,normalizePeriod:x=>String(x),normalizeSubjectIdentity:x=>x,resolveSelectedClass:()=> 'B',effectiveClassSelections:()=>({}),userData:{},scheduleData:{allDays:[{date:'2026-11-24',schedules:[{subject:'社会福祉論',period:4,classGroup:'Aクラス'}]}]},extractClassGroups:v=>String(v||'').match(/[A-Z]/g)||[],CLASS_SELECTION_NONE:'__NONE__'};
 vm.createContext(ctx);vm.runInContext(fn(source,'recordMatchesSelectedClass'),ctx);
 const record={date:'2026-11-24',subject:'社会福祉論',period:4,status:'absent'};const original=JSON.stringify(record);
 assert.equal(ctx.recordMatchesSelectedClass(record),false);assert.equal(JSON.stringify(record),original);
 assert.equal(ctx.recordMatchesSelectedClass({...record,date:'2026-10-20',classGroup:'Aクラス'}),false);
});
