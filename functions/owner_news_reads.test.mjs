import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {newsDatePresentation} from '../owner2510044/news_date_policy.mjs';
const common=fs.readFileSync(new URL('../owner2510044/common.js',import.meta.url),'utf8');
const helpers=common.slice(common.indexOf('let ownerNewsReadCache ='),common.indexOf('export async function updateNewsNavBadge()')).replaceAll('export ','');
function store({ready=true,metadataError=null,cached=true}={}) {
 const news=Array.from({length:167},(_,n)=>({id:String(n),data:()=>({title:`news${n}`,sourceUpdatedAt:`2026/11/${String(30-Math.floor(n/24)).padStart(2,'0')} ${String(23-n%24).padStart(2,'0')}:00`})}));
 const calls={documents:0,queries:0,returned:0,commits:0};let rejectCommit=false;
 const marker={ids:{course_0:true},initialized:true};
 const ctx={db:{},studentNumber:'2510044',Date,Set,Object,newsDatePresentation,doc:(_db,...p)=>p.join('/'),collection:(_db,...p)=>p.join('/'),orderBy:(...p)=>({order:p}),limit:n=>({limit:n}),startAfter:c=>({cursor:c}),query:(ref,...clauses)=>({ref,clauses}),serverTimestamp:()=> 'server-time',
 getOptimizationDoc:async path=>{calls.documents++;if(metadataError)throw metadataError;return {exists:()=>true,data:()=>path.includes('newsReadIndex')?marker:{newsIdsReady:ready,sortReady:ready,newsIds:news.map(x=>x.id)}};},
 getDocs:async q=>{calls.queries++;let rows=news;if(typeof q!=='string'){const cursor=q.clauses.find(c=>c.cursor)?.cursor;const length=q.clauses.find(c=>c.limit)?.limit||news.length;const offset=cursor?news.findIndex(row=>row.id===cursor.id)+1:0;rows=news.slice(offset,offset+length);}calls.returned+=rows.length;return {docs:rows};},
 getDocsFromCache:async()=>({docs:cached?news:[]}),setDoc:async()=>{},writeBatch:()=>({set:()=>{},commit:async()=>{if(rejectCommit)throw Error('offline');calls.commits++;}})};
 ctx.getDoc=ctx.getOptimizationDoc;vm.createContext(ctx);vm.runInContext(helpers,ctx);return {ctx,calls,setFail:value=>rejectCommit=value};
}
test('ready news lists load 15 docs, older pages remain accessible, metadata is shared',async()=>{
 const {ctx,calls}=store();
 const first=await ctx.loadOwnerCourseNewsPage();assert.equal(first.docs.length,15);assert.equal(first.catalog.ids.length,167);
 const second=await ctx.loadOwnerCourseNewsPage({cursor:first.cursor,catalog:first.catalog});assert.equal(second.docs[0].id,'15');assert.equal(calls.documents,1);assert.equal(calls.returned,30);
 const home=await ctx.loadOwnerCourseNewsPage({pageSize:3});assert.equal(home.docs.length,3);assert.equal(calls.documents,1);
});
test('legacy history stays available until sort migration is complete',async()=>{
 const {ctx,calls}=store({ready:false});const first=await ctx.loadOwnerCourseNewsPage();const next=await ctx.loadOwnerCourseNewsPage({cursor:first.cursor,catalog:first.catalog});
 assert.equal(first.docs.length,15);assert.equal(next.docs.length,15);assert.equal(first.catalog.ids.length,167);assert.equal(calls.queries,1);
});
test('a failed read-marker write never marks the message read locally',async()=>{
 const {ctx,calls,setFail}=store();const ids=await ctx.loadOwnerReadNewsIds();assert.equal(ids.size,1);setFail(true);
 await assert.rejects(ctx.saveOwnerNewsRead('course','1'));assert.equal(ids.size,1);setFail(false);await ctx.saveOwnerNewsRead('course','1');assert.equal(ids.has('course_1'),true);assert.equal(calls.commits,1);
});

test('quota errors retain already-saved news without extra server queries',async()=>{
 const {ctx,calls}=store({metadataError:{code:'resource-exhausted'}});
 const page=await ctx.loadOwnerCourseNewsPage();assert.equal(page.docs.length,15);assert.equal(page.catalog.fromCache,true);assert.equal(calls.queries,0);
});
test('permission errors never use an offline fallback',async()=>{
 const {ctx}=store({metadataError:{code:'permission-denied'}});
 await assert.rejects(ctx.loadOwnerCourseNewsPage(),e=>e.code==='permission-denied');
});

test('unavailable optimization metadata does not prevent an ordinary legacy read',async()=>{
 const {ctx,calls}=store({metadataError:{code:'resource-exhausted'},cached:false});
 const page=await ctx.loadOwnerCourseNewsPage();assert.equal(page.docs.length,15);assert.equal(calls.queries,1);
});

test('news list state is initialized before the initial page load',()=>{
 const source=fs.readFileSync(new URL('../owner2510044/news.js',import.meta.url),'utf8');
 assert.ok(source.indexOf('let coursePageState = null;') < source.indexOf('await initializePage('));
 assert.ok(source.indexOf('let courseLoadedDocs = [];') < source.indexOf('await initializePage('));
});
