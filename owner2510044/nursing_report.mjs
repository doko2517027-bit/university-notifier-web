import { VITAL_FIELDS, isoToLocalInput, escapeHtml as e, withDerivedVitals } from './nursing_model.mjs?v=3';
import { chart, chartMeasurements, formatVital } from './nursing_charts.mjs?v=3';
const dateText=value=>new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',year:'numeric',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}).format(new Date(value));
export function splitGraphRows(rows,size=16) {
 if(size<2)throw Error('グラフの分割件数が正しくありません。');
 const chunks=[];
 for(let start=0;start<rows.length;start+=size){const from=Math.max(0,start-1);chunks.push(rows.slice(from,start+size));}
 return chunks;
}
function noteHtml(note){
 const fields=note.format==='SOAP'?[['s','S：主観的情報'],['o','O：客観的情報'],['a','A：アセスメント'],['p','P：計画']]:note.format==='DAR'?[['d','D：データ'],['action','A：行動'],['response','R：反応']]:[['body','記録内容']];
 return `<article class="nursing-print-note"><h3>${e(dateText(note.occurredAt))}　${e(note.format||'経時記録')}</h3><p class="nursing-print-meta">記録者：${e(note.author||'未記入')} ／ 第${Number(note.revision)||1}版</p>${fields.filter(([key])=>note[key]).map(([key,label])=>`<div class="nursing-print-note-field"><strong>${label}</strong><p>${e(note[key])}</p></div>`).join('')}</article>`;
}
export function buildNursingReport({patient,entries,appointments},now=new Date()) {
 const measurements=chartMeasurements(entries),notes=entries.filter(row=>row.kind==='note').sort((a,b)=>String(a.occurredAt).localeCompare(String(b.occurredAt)));
 const graphs=VITAL_FIELDS.map(([key,label,unit])=>{
  const values=measurements.map(row=>row[key]).filter(value=>value!==null&&value!==undefined&&Number.isFinite(Number(value))).map(Number);
  if(!values.length)return `<section class="nursing-print-empty-metric"><h3>${label}${unit?`（${unit}）`:''}</h3><p>測定記録なし</p></section>`;
  const min=Math.min(...values),max=Math.max(...values),padding=Math.max((max-min)*.15,key==='temperature'?.2:1),bounds={low:Math.max(0,min-padding),high:max+padding};
  const chunks=splitGraphRows(measurements);
  return `<section class="nursing-print-metric"><h3>${label}${unit?`（${unit}）`:''}・全${values.length}件</h3>${chunks.map((rows,index)=>`<article class="nursing-print-graph" data-metric="${key}" data-segment="${index+1}"><p class="nursing-print-meta">${index+1} / ${chunks.length} 段　${e(dateText(rows[0].occurredAt))} 〜 ${e(dateText(rows.at(-1).occurredAt))}${index?' ／ 前段末尾の1点から継続':''}</p>${chart(rows,key,`${key}-${index}`,{bounds})}</article>`).join('')}</section>`;
 }).join('');
 return `<header class="nursing-print-heading"><p>CareMate ／ 架空事例・学習用</p><h1>看護記録・測定データ</h1><h2>${e(patient.name)}</h2><p>出力日時：${e(dateText(now))}（日本時間）</p><p class="nursing-print-meta">全期間を出力 ／ 看護記録 ${notes.length}件・測定 ${measurements.length}件・予約 ${appointments.length}件。看護記録は各記録の最新版を掲載しています。</p></header>
 <section class="nursing-print-profile"><h2>基本情報</h2><p>${e([patient.state,patient.age!==''&&patient.age!==undefined?`${patient.age}歳`:'',patient.sex,patient.ward].filter(Boolean).join(' ／ '))}</p>${[['reason','主な訴え・目的'],['history','既往歴・経過'],['allergies','アレルギー'],['medications','服薬メモ'],['memo','メモ']].map(([key,label])=>`<div class="nursing-print-note-field"><strong>${label}</strong><p>${e(patient[key]||'未記入')}</p></div>`).join('')}</section>
 <section class="nursing-print-section"><h2>測定値の推移・全項目</h2><p class="nursing-print-meta">1段16記録を目安に折り返し、ページに収まらない段は次ページへ送ります。同じ項目では縦軸を統一しています。未測定は0にせず、線を途切れさせます。</p>${graphs}</section>
 <section class="nursing-print-section"><h2>全期間の測定値一覧</h2>${measurements.length?`<table class="nursing-print-table"><thead><tr><th>日時（日本時間）</th>${VITAL_FIELDS.map(([,label,unit])=>`<th>${label}<small>${unit}</small></th>`).join('')}</tr></thead><tbody>${measurements.map(row=>{const data=withDerivedVitals(row);return `<tr><td>${e(dateText(data.occurredAt))}</td>${VITAL_FIELDS.map(([key])=>`<td>${e(formatVital(key,data[key]))}</td>`).join('')}</tr>${data.memo?`<tr><td colspan="${VITAL_FIELDS.length+1}" class="nursing-print-measurement-memo">測定メモ：${e(data.memo)}</td></tr>`:''}`;}).join('')}</tbody></table>`:'<p>測定記録はありません。</p>'}</section>
 <section class="nursing-print-section"><h2>看護記録・全期間</h2>${notes.length?notes.map(noteHtml).join(''):'<p>看護記録はありません。</p>'}</section>
 <section class="nursing-print-section"><h2>受診予約・全期間</h2>${appointments.length?appointments.map(item=>`<article class="nursing-print-appointment"><h3>${e(dateText(item.occurredAt))}　${e(item.status)}</h3><strong>${e(item.title)}</strong><p>${e(item.department||'')}</p><p>${e(item.memo||'')}</p></article>`).join(''):'<p>予約はありません。</p>'}</section><footer class="nursing-print-footer">CareMate ／ 架空事例の学習用記録</footer>`;
}
export function openNursingReport(data) {
 document.querySelector('#nursingPrintRoot')?.remove();
 const report=document.createElement('div');report.id='nursingPrintRoot';
 report.innerHTML=`<div class="nursing-print-controls"><div><strong>PDF出力プレビュー</strong><p>「PDFとして保存・印刷」を押し、保存先で「PDFとして保存」を選んでください。</p></div><div><button type="button" id="nursingPrintSave">PDFとして保存・印刷</button><button type="button" id="nursingPrintClose">記録に戻る</button></div></div><main class="nursing-print-paper">${buildNursingReport(data)}</main>`;
 const scrollY=window.scrollY,oldTitle=document.title;
 document.body.append(report);document.body.classList.add('nursing-report-open');window.scrollTo(0,0);
 const close=()=>{report.remove();document.body.classList.remove('nursing-report-open');document.title=oldTitle;window.scrollTo(0,scrollY);};
 report.querySelector('#nursingPrintClose').onclick=close;
 report.querySelector('#nursingPrintSave').onclick=async()=>{await document.fonts.ready;document.title=`看護記録_${String(data.patient.name).replace(/[\\/:*?"<>|]/g,'_')}_${isoToLocalInput().slice(0,10)}`;window.print();document.title=oldTitle;};
}
