import test from 'node:test';
import assert from 'node:assert/strict';
import {caseData,noteData,vitalData,appointmentData,localInputToIso,isoToLocalInput,escapeHtml} from '../owner2510044/nursing_model.mjs';
test('free-form names are preserved without bypassing required fields',()=>{
 assert.equal(caseData({name:'架空 太郎',state:'入院中',age:'0',memo:'任意の事例'}).name,'架空 太郎');
 assert.throws(()=>caseData({name:' ',state:'入院中'}));
 assert.throws(()=>caseData({name:'A',state:'入院中',age:'-1'}));
});
test('Japan date/time conversion is independent of device timezone and rejects invalid dates',()=>{
 assert.equal(localInputToIso('2026-12-08T09:00'),'2026-12-08T00:00:00.000Z');
 assert.equal(isoToLocalInput('2026-12-08T00:00:00Z'),'2026-12-08T09:00');
 assert.throws(()=>localInputToIso('2026-02-30T09:00'));
 assert.throws(()=>localInputToIso('2026-12-08T25:00'));
});
test('SOAP, DAR and free notes preserve authored content and refuse empty submissions',()=>{
 const base={occurredAt:'2026-12-08T09:00',author:'記録者'};
 assert.equal(noteData({...base,format:'SOAP',s:'主観',o:'客観',a:'評価',p:'計画'}).p,'計画');
 assert.equal(noteData({...base,format:'DAR',d:'観察',action:'実施',response:'反応'}).action,'実施');
 assert.equal(noteData({...base,format:'経時記録',body:'記録'}).body,'記録');
 assert.throws(()=>noteData({...base,format:'SOAP'}));
});
test('missing vital is distinct from zero and nonnumeric entries are rejected',()=>{
 const base={occurredAt:'2026-12-08T09:00'};
 const value=vitalData({...base,temperature:'36.5',pulse:'0'});
 assert.equal(value.temperature,36.5);assert.equal(value.pulse,0);assert.equal(value.systolic,null);
 assert.throws(()=>vitalData({...base,temperature:'abc'}));
 assert.throws(()=>vitalData({...base,spo2:'101'}));
 assert.throws(()=>vitalData(base));
});
test('appointments require a case, a time and a title; cancel remains a recorded status',()=>{
 const data=appointmentData({caseId:'case',occurredAt:'2026-12-08T09:00',title:'診察',status:'取消'});
 assert.equal(data.status,'取消');assert.throws(()=>appointmentData({...data,caseId:''}));
});
test('stored text is escaped before rendering, including script and attribute payloads',()=>{
 assert.equal(escapeHtml('<img onerror="x">'),'&lt;img onerror=&quot;x&quot;&gt;');
});
