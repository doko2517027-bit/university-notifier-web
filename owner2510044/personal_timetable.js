import { setupTheme, initializePage, loadProfileImage, db, studentNumber } from './common.js?owner=20261201-16';
import { loadPersonalTimetableData } from './personal_timetable_data.js?owner=20261201-16';
import { filterSelectedClassEntries, effectiveClassSelections, buildClassSelectionTargets, classSelectionOptions, selectionsForClassTarget, getSelectedClassForLecture } from './class_selection.js?owner=20261201-16';
import { doc, getDoc, setDoc } from './owner_firestore.js?owner=20261201-16';
import { renderScheduleMetadata } from './schedule_meta_ui.mjs?v=20261201-13';
const list=document.getElementById('personalTimetableList'),count=document.getElementById('timetableCourseCount'),dateSelect=document.getElementById('timetableDate');
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[c]));
let currentUser={},result=null,targets=[];
setupTheme(document.getElementById('themeButton'));
document.getElementById('backButton').onclick=()=>history.back();
document.getElementById('profileButton').onclick=()=>location.href='profile.html';
async function chooseGroup(key,group){
 const target=targets.find(item=>item.key===key);if(!target)return;
 const buttons=[...list.querySelectorAll('[data-group]')];buttons.forEach(b=>b.disabled=true);
 try {
  const patch=selectionsForClassTarget(target,group);
  await setDoc(doc(db,'users',studentNumber),{classSelections:patch,classSelectionUpdatedAt:new Date().toISOString()},{merge:true});
  currentUser.classSelections={...(currentUser.classSelections||{}),...patch};render();
 }catch{alert('クラスを保存できませんでした。保存先への接続回復後に再試行してください。');buttons.forEach(b=>b.disabled=false);}
}
function render(){
 const selections=effectiveClassSelections(currentUser),visible=filterSelectedClassEntries(result.entries,selections);
 count.textContent=`履修登録 ${result.enrolled.length}科目・本人の大学時間割 ${visible.length}コマ`;
 const dates=[...new Set(result.entries.map(entry=>entry.date))].sort();
 const shown=dates.filter(date=>!dateSelect.value||date===dateSelect.value);
 list.innerHTML=shown.map(date=>{
  const choices=targets.filter(t=>t.date===date).map(t=>{
   const fixed=t.subject.normalize('NFKC').replace(/\s/g,'')==='社会福祉論';
   const selected=getSelectedClassForLecture(selections,{subject:t.subject,date,period:t.periods[0]?.period});
   return `<div class="card setting-card timetable-class-choice"><strong>${esc(t.subject)}</strong><p>${fixed?'Bクラス固定':`この日のクラス：${esc(selected==='__NONE__'?'クラスなし':selected?selected+'クラス':'未選択')}`}</p>${fixed?'':classSelectionOptions(t).map(o=>`<button type="button" class="btn ${selected===o.value?'btn-primary':''}" data-class-target="${esc(t.key)}" data-group="${esc(o.value)}">${esc(o.label)}</button>`).join('')}</div>`;
  }).join('');
  const entries=visible.filter(e=>e.date===date);
  return `<section class="personal-timetable-day"><h2>${esc(date)}</h2>${choices}${entries.length?entries.map(e=>`<article class="card personal-timetable-lesson"><div class="lesson-period">${esc(e.period||'-')}限</div><div><h3>${esc(e.subject)} ${e.classGroup?`<span class="lesson-class-group">${esc(e.classGroup)}</span>`:''}</h3><p>${esc([e.building,e.room].filter(Boolean).join(' ')||'教室未設定')}${e.teacher?`<br>${esc(e.teacher)}`:''}</p><small>${esc(e.startTime)}〜${esc(e.endTime)}</small></div></article>`).join(''):'<p class="card setting-card">選択したクラスの講義はありません。</p>'}</section>`;
 }).join('')||'<div class="card setting-card">対象の時間割はありません。履修科目と選択日を確認してください。</div>';
 for(const button of list.querySelectorAll('[data-group]'))button.onclick=()=>chooseGroup(button.dataset.classTarget,button.dataset.group);
}
async function load(){
 try{
  currentUser=(await getDoc(doc(db,'users',studentNumber))).data()||{};
  result=await loadPersonalTimetableData({userData:currentUser,includeCommonEvents:true});
  targets=buildClassSelectionTargets(result.entries);
  renderScheduleMetadata(document.getElementById('timetableMetadata'),result.scheduleData,currentUser);
  const dates=[...new Set(result.entries.map(e=>e.date))].sort(),previous=dateSelect.value;
  const option = (label, value) => { const node = document.createElement('option'); node.textContent = label; node.value = value; return node; };
  dateSelect.replaceChildren(option('すべての日程',''),...dates.map(date=>option(date,date)));
  dateSelect.value=previous||dates.find(date=>date>=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Tokyo'}).format(new Date()))||dates.at(-1)||'';
  render();
 }catch{count.textContent='読み込みできませんでした';list.innerHTML='<div class="card setting-card"><p>保存先に接続できませんでした。記録は変更していません。</p><button id="timetableRetry" class="btn">再読み込み</button></div>';document.getElementById('timetableRetry').onclick=()=>load();}
}
dateSelect.onchange=render;
await initializePage([loadProfileImage(document.getElementById('topProfileImage')),load()]);
