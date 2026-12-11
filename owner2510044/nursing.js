import { openNursingReport } from "./nursing_report.mjs?v=1";
import { formatVital, renderVitalCharts, setupVitalCharts } from "./nursing_charts.mjs?v=3";
import { initializePage, setupTheme, studentNumber } from './common.js?owner=20261211-1';
import { CASE_STATES, NOTE_FORMATS, APPOINTMENT_STATES, VITAL_FIELDS, calculateBMI, withDerivedVitals, escapeHtml as e, isoToLocalInput } from './nursing_model.mjs?v=3';
import { listCases, listEntries, getCase, saveCase, saveEntry, listAllVitals, loadNursingExport, dayAppointments, saveAppointment, listRevisions } from './nursing_store.js?v=5';
const root=document.querySelector('#nursingRoot'),dialog=document.querySelector('#nursingDialog'),body=document.querySelector('#nursingDialogBody'),status=document.querySelector('#nursingStatus');
const graphState={primary:"temperature"};
let allVitals=[],vitalsCaseId="";
let cases=[],caseCursor=null,casesMore=false,selected=null,entries=[],entryCursor=null,entriesMore=false,section='notes',appointmentDay=isoToLocalInput().slice(0,10),viewToken=0,busy=false;
const dateText=value=>new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',year:'numeric',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}).format(new Date(value));
const options=(items,value)=>items.map(item=>`<option ${item===value?'selected':''}>${e(item)}</option>`).join('');
const field=(label,name,value='',type='text',required=false)=>`<label>${label}<input name="${name}" type="${type}" value="${e(value)}" ${required?'required':''} maxlength="${type==='text'?100:500}" autocomplete="off"></label>`;
const area=(label,name,value='',max=4000)=>`<label>${label}<textarea name="${name}" rows="4" maxlength="${max}">${e(value)}</textarea></label>`;
const select=(label,name,items,value)=>`<label>${label}<select name="${name}">${options(items,value)}</select></label>`;
function message(text,error=false){status.textContent=text;status.classList.toggle('error',error);}
function button(label,id,primary=false){return `<button id="${id}" class="nursing-button ${primary?'primary':''}" type="button">${label}</button>`;}
function openDialog(title,html,onSubmit){
 document.querySelector('#nursingDialogTitle').textContent=title;body.innerHTML=html;
 if(onSubmit){const form=body.querySelector('form');form.addEventListener('submit',async event=>{
  event.preventDefault();if(busy)return;busy=true;const submit=form.querySelector('[type=submit]');submit.disabled=true;form.querySelector('[role=alert]').textContent='';
  try{await onSubmit(Object.fromEntries(new FormData(form)));dialog.close();message('保存しました。');}
  catch(error){form.querySelector('[role=alert]').textContent=error.message||'保存できませんでした。';}
  finally{busy=false;submit.disabled=false;}
 });}
 dialog.showModal();
}
const form=(contents)=>`<form class="nursing-form">${contents}<p class="nursing-form-error" role="alert"></p><button class="nursing-button primary" type="submit">内容を保存</button></form>`;
document.querySelector('#closeNursingDialog').onclick=()=>{if(!busy)dialog.close();};
dialog.addEventListener('cancel',event=>{if(busy)event.preventDefault();});
function caseForm(item={}){
 openDialog(item.id?'基本情報を編集':'事例を新規登録',form(`${field('事例名・名前','name',item.name,'text',true)}<div class="nursing-fields">${field('年齢（任意）','age',item.age,'number')}${field('性別など（任意）','sex',item.sex)}${select('区分','state',CASE_STATES,item.state||'外来')}${field('病棟・病室など（任意）','ward',item.ward)}</div>${area('主な訴え・入院目的','reason',item.reason,2000)}${area('既往歴・経過','history',item.history)}${area('アレルギー','allergies',item.allergies,2000)}${area('服薬メモ','medications',item.medications)}${area('その他のメモ','memo',item.memo)}<label class="nursing-check"><input type="checkbox" required><span>架空事例であることと、保存内容を確認しました。</span></label>`),async data=>{
  const id=await saveCase(data,item.id);selected=await getCase(id);await refreshCases();await showCase(id);
 });
}
async function refreshCases(more=false){const data=await listCases(more?caseCursor:null);cases=more?[...cases,...data.rows]:data.rows;caseCursor=data.cursor;casesMore=data.more;}
function renderCases(){
 viewToken++;selected=null;root.innerHTML=`<div class="nursing-toolbar"><h3>事例一覧</h3><div class="nursing-actions">${button('受診予約一覧','allAppointments')}${button('事例を登録','newCase',true)}</div></div><input id="caseSearch" class="nursing-filter" type="search" placeholder="読み込んだ事例を検索" aria-label="事例を検索"><div id="caseList" class="nursing-grid"></div>${casesMore?button('さらに50件読み込む','moreCases'):''}`;
 const paint=()=>{const term=root.querySelector('#caseSearch').value.trim().toLowerCase(),rows=cases.filter(item=>[item.name,item.ward,item.state].some(v=>String(v||'').toLowerCase().includes(term)));
 root.querySelector('#caseList').innerHTML=rows.length?rows.map(item=>`<button class="nursing-card nursing-case" data-case="${e(item.id)}"><span class="nursing-chip">${e(item.state)}</span><h3>${e(item.name)}</h3><small>${e([item.age!==''?`${item.age}歳`:'',item.sex,item.ward].filter(Boolean).join('・'))}</small><span>記録を開く →</span></button>`).join(''):'<p class="nursing-empty">事例はありません。「事例を登録」から追加できます。</p>';root.querySelectorAll('[data-case]').forEach(b=>b.onclick=()=>safe(()=>showCase(b.dataset.case)));};
 root.querySelector('#caseSearch').oninput=paint;paint();root.querySelector('#newCase').onclick=()=>caseForm();root.querySelector('#allAppointments').onclick=()=>safe(showAppointments);
 root.querySelector('#moreCases')?.addEventListener('click',()=>safe(async()=>{await refreshCases(true);renderCases();}));
}
async function showCase(id,more=false){
 const token=++viewToken;message('');if(!more)root.innerHTML='<p class="nursing-empty">記録を読み込み中…</p>';
 const [item,page,vitalRows]=await Promise.all([getCase(id),listEntries(id,more?entryCursor:null),section==='vitals'&&!more?listAllVitals(id):Promise.resolve(null)]);if(token!==viewToken)return;
 if(vitalRows){allVitals=vitalRows;vitalsCaseId=id;}else if(vitalsCaseId!==id){allVitals=[];vitalsCaseId='';}
 selected=item;entries=more?[...entries,...page.rows]:page.rows;entryCursor=page.cursor;entriesMore=page.more;renderCase();
}
function noteHtml(item){const keys=item.format==='SOAP'?[['s','S：主観的情報'],['o','O：客観的情報'],['a','A：アセスメント'],['p','P：計画']]:item.format==='DAR'?[['d','D：データ'],['action','A：行動'],['response','R：反応']]:[['body','記録内容']];return keys.filter(([k])=>item[k]).map(([key,title])=>`<h4>${title}</h4><div class="nursing-detail">${e(item[key])}</div>`).join('');}
function vitalHtml(item){item=withDerivedVitals(item);return `<div class="nursing-vitals">${VITAL_FIELDS.filter(([k])=>item[k]!==null&&item[k]!==undefined).map(([k,label,unit])=>`<span><small>${label}</small><strong>${e(formatVital(k,item[k]))} ${unit}</strong></span>`).join('')}</div>${item.memo?`<p class="nursing-detail">${e(item.memo)}</p>`:''}`;}
function renderCase(){
 const item=selected;root.innerHTML=`${button('← 事例一覧','caseBack')}<section class="nursing-card"><div class="nursing-toolbar"><div><span class="nursing-chip">${e(item.state)}</span><h3>${e(item.name)}</h3><p>${e([item.age!==''?`${item.age}歳`:'',item.sex,item.ward].filter(Boolean).join('・'))}</p></div><div class="nursing-actions">${button('PDF出力','exportNursing')}${button('基本情報を編集','editCase')}</div></div><details><summary>基本情報・服薬・メモ</summary>${[['reason','主な訴え・目的'],['history','既往歴・経過'],['allergies','アレルギー'],['medications','服薬メモ'],['memo','メモ']].map(([k,label])=>`<h4>${label}</h4><p class="nursing-detail">${e(item[k]||'未記入')}</p>`).join('')}</details></section><div class="nursing-tabs">${button('看護記録','notesTab')}${button('測定値','vitalsTab')}${button('受診予約','appointmentsTab')}</div><div id="caseSection"></div>`;
 root.querySelector('#exportNursing').onclick=async event=>{
  const button=event.currentTarget,caseId=selected.id;button.disabled=true;message('PDF出力用に全履歴を読み込んでいます…');
  try{const data=await loadNursingExport(caseId);message('');openNursingReport(data);}catch(error){message(error.message||'PDF出力用のデータを取得できませんでした。',true);}finally{button.disabled=false;}
 };
 root.querySelector('#caseBack').onclick=renderCases;root.querySelector('#editCase').onclick=()=>caseForm(item);
 for(const key of ['notes','vitals','appointments']){root.querySelector(`#${key}Tab`).classList.toggle('active',section===key);root.querySelector(`#${key}Tab`).onclick=()=>{section=key;if(key==='vitals')safe(()=>showCase(selected.id));else renderCase();};}
 const pane=root.querySelector('#caseSection');
 if(section==='appointments'){pane.innerHTML=`<p>この事例の予約を登録できます。予約一覧では日付を切り替えて確認できます。</p>${button('受診予約を登録','newAppointment',true)} ${button('受診予約一覧へ','openAppointments')}`;pane.querySelector('#newAppointment').onclick=()=>appointmentForm();pane.querySelector('#openAppointments').onclick=()=>safe(showAppointments);return;}
 const rows=entries.filter(row=>row.kind===(section==='notes'?'note':'vitals'));
 pane.innerHTML=`${section==='vitals'?'<div id="vitalCharts"></div>':''}<div class="nursing-toolbar"><h3>${section==='notes'?'看護記録':'測定値'} <small>読み込み済み${rows.length}件</small></h3>${button(section==='notes'?'記録を追加':'測定値を追加','newEntry',true)}</div>${rows.length?rows.map(row=>`<article class="nursing-card"><div class="nursing-toolbar"><strong>${dateText(row.occurredAt)}</strong><div class="nursing-actions"><button class="nursing-button" data-edit="${e(row.id)}">訂正</button>${row.revision>1?`<button class="nursing-button" data-history="${e(row.id)}">訂正履歴</button>`:''}</div></div><p class="nursing-meta">${e(row.kind==='note'?`${row.format}・記録者：${row.author}`:'測定値')}・第${row.revision||1}版</p>${row.kind==='note'?noteHtml(row):vitalHtml(row)}</article>`).join(''):'<p class="nursing-empty">まだ記録がありません。</p>'}${entriesMore?button('過去の記録をさらに50件読み込む','moreEntries'):''}`;
 if(section==='vitals'){
  const charts=pane.querySelector('#vitalCharts');
  const paintCharts=()=>{charts.innerHTML=renderVitalCharts(allVitals,graphState);setupVitalCharts(charts,graphState,paintCharts);};paintCharts();
 }
 pane.querySelector('#newEntry').onclick=()=>entryForm();pane.querySelectorAll('[data-edit]').forEach(b=>b.onclick=()=>entryForm(entries.find(row=>row.id===b.dataset.edit)));
 pane.querySelectorAll('[data-history]').forEach(b=>b.onclick=()=>safe(()=>showHistory(b.dataset.history)));
 pane.querySelector('#moreEntries')?.addEventListener('click',()=>safe(()=>showCase(selected.id,true)));
}
function entryForm(item={}){
 item={...item};
 const kind=item.kind||(section==='vitals'?'vitals':'note');let currentFormat=item.format||'SOAP';
 const common=field('記録日時（日本時間）','occurredAt',isoToLocalInput(item.occurredAt),'datetime-local',true);
 const noteFields=format=>format==='SOAP'?area('S：主観的情報','s',item.s,5000)+area('O：客観的情報','o',item.o,5000)+area('A：アセスメント','a',item.a,5000)+area('P：計画','p',item.p,5000):format==='DAR'?area('D：データ','d',item.d,5000)+area('A：行動','action',item.action,5000)+area('R：反応','response',item.response,5000):area('記録内容','body',item.body,5000);
 const contents=kind==='note'?`${field('記録者','author',item.author||studentNumber,'text',true)}${select('形式','format',NOTE_FORMATS,currentFormat)}<div id="noteFields" class="nursing-form">${noteFields(currentFormat)}</div>`:`<div class="nursing-fields">${VITAL_FIELDS.filter(([k])=>k!=='bmi').map(([k,label,unit])=>`<label>${label}（${unit}）<input name="${k}" type="number" min="0" step="${k==='temperature'?'0.1':'any'}" value="${e(item[k]===null||item[k]===undefined?'':formatVital(k,item[k]))}"></label>`).join('')}</div><p class="nursing-bmi-output">BMI：<output id="bmiPreview" aria-live="polite">—</output><small>体重（kg）÷ 身長（m）の2乗</small></p>${area('測定時の様子・メモ','memo',item.memo,2000)}`;
 openDialog(item.id?'記録を訂正（以前の内容は履歴に保存）':kind==='note'?'看護記録を追加':'測定値を追加',form(common+contents),async data=>{await saveEntry(selected.id,data,kind,item.id,Number(item.revision||1));await showCase(selected.id);});
 if(kind==='vitals'){
  const updateBMI=()=>{const value=calculateBMI(body.querySelector('[name=height]').value,body.querySelector('[name=weight]').value);body.querySelector('#bmiPreview').textContent=value===null?'身長・体重を入力してください':formatVital('bmi',value);};
  body.querySelector('[name=height]').addEventListener('input',updateBMI);body.querySelector('[name=weight]').addEventListener('input',updateBMI);updateBMI();
 }
 if(kind==='note')body.querySelector('[name=format]').onchange=event=>{
  body.querySelectorAll('#noteFields textarea').forEach(node=>{item[node.name]=node.value;});currentFormat=event.target.value;body.querySelector('#noteFields').innerHTML=noteFields(currentFormat);
 };
}
async function showHistory(id){const data=await listRevisions(selected.id,id);openDialog('訂正前の記録',data.rows.map(row=>`<article class="nursing-card"><strong>第${row.revision||1}版・${dateText(row.occurredAt)}</strong>${row.kind==='note'?noteHtml(row):vitalHtml(row)}</article>`).join('')||'<p>訂正履歴はありません。</p>');}
function appointmentForm(item={}){
 const selectedId=item.caseId||selected?.id||cases[0]?.id;
 if(!selectedId){message('先に事例を登録してください。',true);return;}
 const available=new Map(cases.map(c=>[c.id,c.name]));if(selected)available.set(selected.id,selected.name);if(item.caseId)available.set(item.caseId,item.caseName);
 openDialog(item.id?'予約を編集':'受診予約を登録',form(`<label>事例<select name="caseId">${[...available].map(([id,name])=>`<option value="${e(id)}" ${id===selectedId?'selected':''}>${e(name)}</option>`).join('')}</select></label>${field('予約日時（日本時間）','occurredAt',isoToLocalInput(item.occurredAt||`${appointmentDay}T09:00:00+09:00`),'datetime-local',true)}${field('診療科・訪問先など','department',item.department)}${field('予約内容','title',item.title,'text',true)}${select('状況','status',APPOINTMENT_STATES,item.status||'予約')}${area('メモ','memo',item.memo,2000)}`),async data=>{await saveAppointment(data,item.id);appointmentDay=data.occurredAt.slice(0,10);await showAppointments();});
}
async function showAppointments(){
 const token=++viewToken;root.innerHTML='<p class="nursing-empty">予約を読み込み中…</p>';const data=await dayAppointments(appointmentDay);if(token!==viewToken)return;
 root.innerHTML=`<div class="nursing-toolbar">${button('← 事例一覧','appointmentBack')}<h3>受診予約</h3>${button('予約を登録','newAppointment',true)}</div><label class="nursing-inline">表示日<input id="appointmentDay" class="nursing-filter" type="date" value="${appointmentDay}"></label>${data.limited?'<p>件数が多いため先頭100件を表示しています。</p>':''}${data.rows.length?data.rows.map(item=>`<article class="nursing-card"><div class="nursing-toolbar"><h3>${dateText(item.occurredAt)}</h3><button class="nursing-button" data-appointment="${e(item.id)}">編集・状況変更</button></div><p><span class="nursing-chip">${e(item.status)}</span>${e(item.caseName)}</p><strong>${e(item.title)}</strong><p>${e(item.department)}</p><p class="nursing-detail">${e(item.memo)}</p></article>`).join(''):'<p class="nursing-empty">この日の予約はありません。</p>'}`;
 root.querySelector('#appointmentBack').onclick=renderCases;root.querySelector('#newAppointment').onclick=()=>appointmentForm();root.querySelector('#appointmentDay').onchange=event=>{if(event.target.value){appointmentDay=event.target.value;safe(showAppointments);}};
 root.querySelectorAll('[data-appointment]').forEach(b=>b.onclick=()=>appointmentForm(data.rows.find(item=>item.id===b.dataset.appointment)));
}
async function safe(work){try{await work();}catch(error){message(error.message||'読み込みできませんでした。もう一度お試しください。',true);}}
setupTheme(document.querySelector('#themeButton'));
await initializePage();
if(localStorage.getItem('ownerNursingSimulationAcknowledged')!=='1'){
 openDialog('利用前の確認',form('<p>この機能は架空事例で記録を練習するためのものです。診療・服薬の判断を行う機能や、医療機関の正式な電子カルテではありません。</p><label class="nursing-check"><input type="checkbox" required><span>実在者の個人情報を入力せず、架空事例として利用します。</span></label>'),async()=>{localStorage.setItem('ownerNursingSimulationAcknowledged','1');await refreshCases();renderCases();});
 root.innerHTML='<p class="nursing-empty">利用前の確認後、事例を登録できます。</p>';
 dialog.addEventListener('close',()=>{if(localStorage.getItem('ownerNursingSimulationAcknowledged')!=='1')location.href='index.html';},{once:true});
}else await safe(async()=>{await refreshCases();renderCases();});
