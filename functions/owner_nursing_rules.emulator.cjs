const fs=require('node:fs'),path=require('node:path');
const {initializeTestEnvironment,assertSucceeds,assertFails}=require('@firebase/rules-unit-testing');
const {doc,setDoc,getDoc,getDocs,collection}=require('firebase/firestore');
(async()=>{
 const env=await initializeTestEnvironment({projectId:'demo-owner-nursing',firestore:{rules:fs.readFileSync(path.join(__dirname,'../firestore.rules'),'utf8')}});
 try {
  await env.withSecurityRulesDisabled(async context=>{
   await setDoc(doc(context.firestore(),'access/caremate-2510044'),{active:true});
   for(const sub of ['nursingCases/sample','nursingCases/sample/entries/note','nursingCases/sample/entries/note/revisions/old','nursingAppointments/appointment'])await setDoc(doc(context.firestore(),'legacyCareMate/2510044/'+sub),{name:'架空事例',legacyOwnerScope:'2510044'});
  });
  const owner=env.authenticatedContext('caremate-2510044',{studentNumber:'2510044'}).firestore();
  const others=[env.unauthenticatedContext().firestore(),env.authenticatedContext('caremate-2510147',{studentNumber:'2510147'}).firestore(),env.authenticatedContext('study-owner',{studyApp:true,studentNumber:'2510044',admin:true}).firestore()];
  for(const sub of ['nursingCases/sample','nursingCases/sample/entries/note','nursingCases/sample/entries/note/revisions/old','nursingAppointments/appointment']){
   await assertSucceeds(getDoc(doc(owner,'legacyCareMate/2510044/'+sub)));
   for(const db of others){await assertFails(getDoc(doc(db,'legacyCareMate/2510044/'+sub)));await assertFails(setDoc(doc(db,'legacyCareMate/2510044/'+sub),{name:'forged'}));}
  }
  await assertSucceeds(getDocs(collection(owner,'legacyCareMate/2510044/nursingCases')));
  // Exercise the actual store implementation against Firestore, not a UI mock.
  const sdk=require('firebase/firestore');
  const model=await import('../owner2510044/nursing_model.mjs');
  const args=(items)=>items[0]===owner?[owner,'legacyCareMate','2510044',...items.slice(1)]:items;
  const api={...sdk,doc:(...items)=>sdk.doc(...args(items)),collection:(...items)=>sdk.collection(...args(items))};
  const source=fs.readFileSync(path.join(__dirname,'../owner2510044/nursing_store.js'),'utf8').replace(/^import .*;$/gm,'').replace(/export /g,'');
  const create=new Function('api','model','identity', `const {collection,doc,getDocFromServer,getDocs,query,orderBy,limit,startAfter,where,setDoc,runTransaction,serverTimestamp}=api;const {caseData,noteData,vitalData,appointmentData}=model;const {db,auth}=identity;${source};return {saveCase,saveEntry,listCases,listEntries,saveAppointment,dayAppointments,listRevisions,listAllVitals,loadNursingExport};`);
  const store=create(api,model,{db:owner,auth:{currentUser:{uid:'caremate-2510044'}}});
  const id=await store.saveCase({name:'架空の保存テスト',state:'入院中'});
  const note={format:'SOAP',author:'架空記録者',occurredAt:'2026-12-08T09:00',s:'初版の内容'};
  const entry=await store.saveEntry(id,note,'note');
  await store.saveEntry(id,{...note,s:'訂正版の内容'},'note',entry,1);
  const assert=require('node:assert/strict');
  assert.equal((await store.listEntries(id)).rows[0].s,'訂正版の内容');
  assert.equal((await store.listRevisions(id,entry)).rows[0].s,'初版の内容');
  await assert.rejects(store.saveEntry(id,note,'note',entry,1),/別の画面/);
  await store.saveEntry(id,{occurredAt:'2026-12-08T09:05',temperature:'36.5'},'vitals');
  const appointment=await store.saveAppointment({caseId:id,occurredAt:'2026-12-08T10:00',title:'架空受診',status:'予約'});
  await store.saveAppointment({caseId:id,occurredAt:'2026-12-08T10:00',title:'架空受診',status:'取消'},appointment);
  assert.equal((await store.dayAppointments('2026-12-08')).rows[0].status,'取消');
  assert.equal((await store.listCases()).rows.some(row=>row.id===id),true);
  for(let offset=0;offset<505;offset+=450){const batch=sdk.writeBatch(owner);for(let i=offset;i<Math.min(offset+450,505);i++)batch.set(api.doc(owner,'nursingCases',id,'entries','history-'+i),{kind:'vitals',occurredAt:new Date(Date.UTC(2025,0,1+i)).toISOString(),height:170,weight:60});await batch.commit();}
  assert.equal((await store.listEntries(id)).rows.length,50);
  assert.equal((await store.listAllVitals(id)).length,506);
  const report=await store.loadNursingExport(id);assert.equal(report.entries.length,507);assert.equal(report.appointments.length,1);assert.equal(report.patient.id,id);
  console.log('Nursing store: case, note, revision conflict, vitals and appointment integration passed');
  await env.withSecurityRulesDisabled(ctx=>setDoc(doc(ctx.firestore(),'access/caremate-2510044'),{active:false}));
  await assertFails(getDoc(doc(owner,'legacyCareMate/2510044/nursingCases/sample')));
  console.log('Nursing records: owner-only, Univ isolation and revoked-access tests passed');
 }finally{await env.cleanup();}
})().catch(error=>{console.error(error);process.exitCode=1;});
