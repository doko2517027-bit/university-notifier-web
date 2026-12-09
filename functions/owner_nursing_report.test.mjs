import test from 'node:test';
import assert from 'node:assert/strict';
import {buildNursingReport,splitGraphRows} from '../owner2510044/nursing_report.mjs';
const vitals=Array.from({length:49},(_,i)=>({id:'v'+i,kind:'vitals',occurredAt:new Date(Date.UTC(2025,0,1+i)).toISOString(),temperature:36+i/100,pulse:60+i,respiration:18,systolic:110,diastolic:70,spo2:98,height:170,weight:60+i/10}));
test('long graphs wrap without losing points, with one boundary point repeated',()=>{
 const chunks=splitGraphRows(vitals);assert.deepEqual(chunks.map(rows=>rows.length),[16,17,17,2]);
 assert.equal(new Set(chunks.flat().map(row=>row.id)).size,49);
 for(let i=1;i<chunks.length;i++)assert.equal(chunks[i][0].id,chunks[i-1].at(-1).id);
 assert.throws(()=>splitGraphRows(vitals,1));
});
test('PDF includes all nine metric graphs, old dates, full records and appointments',()=>{
 const html=buildNursingReport({patient:{name:'架空事例'},entries:[...vitals,{kind:'note',occurredAt:'2024-01-01T00:00:00Z',format:'SOAP',s:'過去の記録',author:'記録者'}],appointments:[{occurredAt:'2024-01-02T00:00:00Z',title:'過去の予約',status:'来院済'}]},new Date('2026-12-09T00:00:00Z'));
 assert.equal((html.match(/class="nursing-print-graph"/g)||[]).length,36);
 assert.match(html,/過去の記録/);assert.match(html,/過去の予約/);assert.match(html,/2024/);assert.match(html,/data-metric="bmi"/);assert.match(html,/20\.8/);
 assert.doesNotMatch(html,/NaN|Infinity|chartPrimary|chartSecondary/);
});
test('report escapes names, notes and reservation text',()=>{
 const html=buildNursingReport({patient:{name:'<script>bad</script>'},entries:[],appointments:[]});
 assert.doesNotMatch(html,/<script>/);assert.match(html,/&lt;script&gt;/);assert.match(html,/測定記録なし/);
});
