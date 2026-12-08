import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateBMI } from '../owner2510044/nursing_model.mjs';
import { formatVital, chartMeasurements, seriesSegments, renderVitalCharts } from '../owner2510044/nursing_charts.mjs';
const row=(day,value,pulse=70)=>({id:String(day),kind:'vitals',occurredAt:`2026-12-${String(day).padStart(2,'0')}T00:00:00Z`,temperature:value,pulse});
test('temperature always has exactly one decimal, without changing the stored record',()=>{
 const original=row(1,36);assert.equal(formatVital('temperature',original.temperature),'36.0');
 assert.equal(formatVital('temperature',36.58),'36.6');assert.equal(original.temperature,36);
 assert.equal(formatVital('temperature',null),'—');assert.equal(formatVital('pulse',0),'0');
});
test('time series is chronological and does not mutate records or include nursing notes',()=>{
 const rows=[row(8,37),row(1,36),{kind:'note',occurredAt:'2026-12-02T00:00:00Z'}],copy=JSON.stringify(rows);
 assert.deepEqual(chartMeasurements(rows).map(item=>item.id),['1','8']);assert.equal(JSON.stringify(rows),copy);
});
test('all historic measurements remain visible without a date cutoff',()=>{
 assert.deepEqual(chartMeasurements([row(1,36),row(3,37),row(10,36.5)],'7').map(item=>item.id),['1','3','10']);
});
test('missing values break the line and are not plotted as zero',()=>{
 const segments=seriesSegments([row(1,36),row(2,null),row(3,37)],'temperature');
 assert.deepEqual(segments.map(segment=>segment.length),[1,1]);
 assert.equal(seriesSegments([row(1,0)],'temperature')[0][0].value,0);
});
test('one metric is displayed without comparison or date-range controls',()=>{
 const html=renderVitalCharts([row(1,36),row(2,37)],{primary:'temperature'});
 assert.equal((html.match(/<svg /g)||[]).length,1);assert.match(html,/36\.0/);
 assert.doesNotMatch(html,/chartSecondary|chartRange|上下に比較|NaN|Infinity/);
});
test('BMI uses height in centimeters and is displayed to one decimal',()=>{
 assert.equal(formatVital('bmi',calculateBMI(170,60)),'20.8');
 assert.equal(formatVital('bmi',calculateBMI(160,64)),'25.0');
 for(const [height,weight] of [[0,60],[170,0],['',60],[170,null]])assert.equal(calculateBMI(height,weight),null);
 const html=renderVitalCharts([{...row(1,36),height:170,weight:60}],{primary:'bmi'});
 assert.match(html,/20\.8/);assert.doesNotMatch(html,/BMI（）|NaN|Infinity/);
});
test('empty data shows a useful hint and unsafe record IDs are escaped',()=>{
 assert.match(renderVitalCharts([],{primary:'temperature',secondary:'',range:'all'}),/測定値を保存/);
 const html=renderVitalCharts([{...row(1,36),id:'"><script>alert(1)</script>'}],{primary:'temperature',secondary:'',range:'all'});
 assert.doesNotMatch(html,/<script>/);
});
