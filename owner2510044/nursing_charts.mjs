import { VITAL_FIELDS, withDerivedVitals, escapeHtml as e } from './nursing_model.mjs?v=3';
const COLORS={temperature:'#d9486b',pulse:'#237ec4',respiration:'#8d5cc7',systolic:'#dd7425',diastolic:'#159f98',spo2:'#397e44',weight:'#9a6b35',height:'#637791',bmi:'#149486'};
export function formatVital(key,value) {
 if(value===null||value===undefined||value===''||!Number.isFinite(Number(value)))return '—';
 return ['temperature','bmi'].includes(key)?Number(value).toFixed(1):String(Number(value));
}
export function chartMeasurements(entries) {
 return entries.filter(row=>row.kind==='vitals'&&Number.isFinite(Date.parse(row.occurredAt))).map(withDerivedVitals).sort((a,b)=>Date.parse(a.occurredAt)-Date.parse(b.occurredAt));
}
export function seriesSegments(rows,key) {
 const segments=[];let current=[];
 for(const row of rows){const raw=row[key];if(raw===null||raw===undefined||raw===''||!Number.isFinite(Number(raw))){if(current.length)segments.push(current);current=[];}else current.push({time:Date.parse(row.occurredAt),value:Number(raw),id:row.id});}
 if(current.length)segments.push(current);return segments;
}
const stamp=value=>new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',year:'numeric',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}).format(new Date(value));
export function chart(rows,key,index,{bounds=null}={}) {
 const [,label,unit]=VITAL_FIELDS.find(([field])=>field===key);
 const groups=seriesSegments(rows,key),points=groups.flat(),color=COLORS[key];
 if(!points.length)return `<section class="nursing-chart-panel"><h4>${label}${unit?`（${unit}）`:''}</h4><p class="nursing-empty">この期間の測定値はありません。</p></section>`;
 const width=640,height=280,left=57,right=20,top=24,bottom=45,pw=width-left-right,ph=height-top-bottom;
 const times=rows.map(row=>Date.parse(row.occurredAt)),minTime=Math.min(...times),maxTime=Math.max(...times);
 const minValue=Math.min(...points.map(p=>p.value)),maxValue=Math.max(...points.map(p=>p.value));
 const padding=Math.max((maxValue-minValue)*.15,key==='temperature'?.2:1);
 const low=bounds?.low ?? Math.max(0,minValue-padding),high=bounds?.high ?? maxValue+padding;
 const x=time=>left+(maxTime===minTime?.5:(time-minTime)/(maxTime-minTime))*pw;
 const y=value=>top+ph-(value-low)/(high-low)*ph;
 const ticks=Array.from({length:4},(_,i)=>{const value=low+(high-low)*i/3,cy=y(value);return `<line x1="${left}" y1="${cy}" x2="${width-right}" y2="${cy}" class="nursing-chart-grid"/><text x="${left-9}" y="${cy+4}" text-anchor="end">${e(['temperature','bmi'].includes(key)?value.toFixed(1):Number(value.toFixed(1)))}</text>`;}).join('');
 const timeTicks=(minTime===maxTime?[minTime]:[minTime,(minTime+maxTime)/2,maxTime]).map((t,i,all)=>`<text class="${all.length===3&&i===1?'nursing-chart-middle-time':''}" x="${x(t)}" y="${height-16}" text-anchor="${all.length===1?'middle':i===0?'start':i===all.length-1?'end':'middle'}">${e(stamp(t))}</text>`).join('');
 return `<section class="nursing-chart-panel"><div class="nursing-toolbar"><h4><span style="color:${color}" aria-hidden="true">●</span> ${label}${unit?`（${unit}）`:''}</h4><span class="nursing-meta">最新 ${formatVital(key,points.at(-1).value)} ${unit}・${points.length}件</span></div><svg class="nursing-chart" viewBox="0 0 ${width} ${height}" role="img" aria-label="${label}の時系列グラフ。最小${formatVital(key,minValue)}、最大${formatVital(key,maxValue)}${unit}">${ticks}${timeTicks}${groups.map(group=>`<polyline points="${group.map(p=>`${x(p.time)},${y(p.value)}`).join(' ')}" fill="none" stroke="${color}" stroke-width="2.8"/>`).join('')}${points.map(p=>`<circle cx="${x(p.time)}" cy="${y(p.value)}" r="5" fill="${color}" tabindex="0" role="button" data-chart-point="${index}" data-point-id="${e(p.id||'')}" data-time="${p.time}" data-value="${p.value}" data-key="${key}" aria-label="${e(stamp(p.time))}、${label} ${formatVital(key,p.value)} ${unit}"><title>${e(stamp(p.time))} ${formatVital(key,p.value)} ${unit}</title></circle>`).join('')}</svg><p class="nursing-chart-detail" id="chartDetail${index}" role="status">点をタップすると日時と測定値を確認できます。</p></section>`;
}
export function renderVitalCharts(entries,state) {
 const rows=chartMeasurements(entries);
 const options=VITAL_FIELDS.map(([key,label,unit])=>`<option value="${key}" ${key===state.primary?'selected':''}>${label}${unit?`（${unit}）`:''}</option>`).join('');
 return `<section class="nursing-card nursing-chart-card"><h3>測定値の推移</h3><p class="nursing-meta">過去の測定記録を含む全期間を表示します。未測定の箇所は0にせず、線を途切れさせます。</p><div class="nursing-chart-controls"><label>表示項目<select id="chartPrimary">${options}</select></label></div><p class="nursing-meta">全期間の測定記録 ${rows.length}件</p>${rows.length?chart(rows,state.primary,0):'<p class="nursing-empty">測定値を保存するとグラフが表示されます。</p>'}</section>`;
}
export function setupVitalCharts(container,state,onChange) {
 container.querySelector('#chartPrimary').onchange=event=>{state.primary=event.target.value;onChange();};
 const show=event=>{const node=event.currentTarget,[,label,unit]=VITAL_FIELDS.find(([key])=>key===node.dataset.key);container.querySelector('#chartDetail'+node.dataset.chartPoint).textContent=`${stamp(Number(node.dataset.time))}　${label}：${formatVital(node.dataset.key,node.dataset.value)} ${unit}`;};
 container.querySelectorAll('[data-chart-point]').forEach(node=>{node.addEventListener('click',show);node.addEventListener('focus',show);node.addEventListener('keydown',event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();show(event);}});});
}
