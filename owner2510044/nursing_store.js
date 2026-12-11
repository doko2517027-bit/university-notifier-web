import { legacyNumber } from './legacy_identity.js?v=1';
import { db, auth } from './common.js?owner=20261211-1';
import { collection, doc, getDocFromServer, getDocs, query, orderBy, limit, startAfter, where, setDoc, runTransaction, serverTimestamp } from './owner_firestore.js?owner=20261211-1';
import { caseData, noteData, vitalData, appointmentData } from './nursing_model.mjs?v=3';
function owner() {if(auth.currentUser?.uid!=='caremate-2510044')throw Error('看護記録は2510044専用です。');}
const cases=()=>collection(db,'nursingCases');
async function page(ref,cursor=null,filters=[]) {
 owner();const snapshot=await getDocs(query(ref,...filters,orderBy('occurredAt','desc'),...(cursor?[startAfter(cursor)]:[]),limit(50)));
 return {rows:snapshot.docs.map(row=>({id:row.id,...row.data()})),cursor:snapshot.docs.at(-1)||null,more:snapshot.size===50};
}
export function listCases(cursor) {return page(cases(),cursor);}
export function listEntries(id,cursor) {return page(collection(db,'nursingCases',id,'entries'),cursor);}
// Read the complete vital history in bounded pages, without a date cutoff.
export async function listAllVitals(id) {
 owner();const ref=collection(db,'nursingCases',id,'entries');let cursor=null;const rows=[];
 do {
  const snapshot=await getDocs(query(ref,where('kind','==','vitals'),...(cursor?[startAfter(cursor)]:[]),limit(500)));
  rows.push(...snapshot.docs.map(row=>({id:row.id,...row.data()})));
  cursor=snapshot.size===500?snapshot.docs.at(-1):null;
 } while(cursor);
 return rows;
}
// A day-filtered query does not require a composite index: sort the small page locally.
export async function dayAppointments(day) {
 owner();const snap=await getDocs(query(collection(db,'nursingAppointments'),where('day','==',day),limit(100)));
 return {rows:snap.docs.map(row=>({id:row.id,...row.data()})).sort((a,b)=>a.occurredAt.localeCompare(b.occurredAt)),limited:snap.size===100};
}
export async function getCase(id){owner();const snap=await getDocFromServer(doc(db,'nursingCases',id));if(!snap.exists())throw Error('事例が見つかりません。');return {id:snap.id,...snap.data()};}
export async function saveCase(input,id='') {
 owner();const data=caseData(input),ref=id?doc(db,'nursingCases',id):doc(cases());
 if(id)await getCase(id);
 await setDoc(ref,{...data,...(!id?{occurredAt:new Date().toISOString(),createdAt:serverTimestamp()}:{}),updatedAt:serverTimestamp()},{merge:true});
 return ref.id;
}
export async function saveEntry(caseId,input,kind,id='',expectedRevision=0) {
 owner();const data=kind==='note'?noteData(input):vitalData(input);
 const ref=id?doc(db,'nursingCases',caseId,'entries',id):doc(collection(db,'nursingCases',caseId,'entries'));
 const parent=doc(db,'nursingCases',caseId);
 await runTransaction(db,async tx=>{
  if(!(await tx.get(parent)).exists())throw Error('事例が見つかりません。');
  const old=id?await tx.get(ref):null;
  if(id&&(!old.exists()||old.data().kind!==kind))throw Error('記録が見つかりません。');
  if(id&&Number(old.data().revision||1)!==expectedRevision)throw Error('別の画面で変更されています。再読み込みしてから編集してください。');
  const previous=old?.data();
  if(previous)tx.set(doc(collection(db,'nursingCases',caseId,'entries',ref.id,'revisions')),{...previous,correctedAt:serverTimestamp(),legacyOwnerScope:legacyNumber()});
  tx.set(ref,{...data,revision:Number(previous?.revision||0)+1,createdAt:previous?.createdAt||serverTimestamp(),updatedAt:serverTimestamp(),legacyOwnerScope:legacyNumber()});
 });return ref.id;
}
export async function saveAppointment(input,id='') {
 owner();const data=appointmentData(input),parent=await getCase(data.caseId);
 const ref=id?doc(db,'nursingAppointments',id):doc(collection(db,'nursingAppointments'));
 await setDoc(ref,{...data,caseName:parent.name,day:input.occurredAt.slice(0,10),updatedAt:serverTimestamp(),...(!id?{createdAt:serverTimestamp()}: {})},{merge:true});return ref.id;
}
export async function listRevisions(caseId,id){return page(collection(db,'nursingCases',caseId,'entries',id,'revisions'));}

export async function loadNursingExport(id) {
 owner();
 const readAll=async(ref,filters=[])=>{let cursor=null;const rows=[];do{const snap=await getDocs(query(ref,...filters,...(cursor?[startAfter(cursor)]:[]),limit(500)));rows.push(...snap.docs.map(row=>({id:row.id,...row.data()})));cursor=snap.size===500?snap.docs.at(-1):null;}while(cursor);return rows;};
 const [patient,entries,appointments]=await Promise.all([getCase(id),readAll(collection(db,'nursingCases',id,'entries')),readAll(collection(db,'nursingAppointments'),[where('caseId','==',id)])]);
 const chronological=(a,b)=>String(a.occurredAt||'').localeCompare(String(b.occurredAt||''));
 return {patient,entries:entries.sort(chronological),appointments:appointments.sort(chronological)};
}
