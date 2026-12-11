"use strict";
const crypto = require("node:crypto");
const { legacyNumber } = require("../legacy_scope.cjs");
function text(value) { return String(value || "").replace(/<[^>]*>/g," ").replace(/&nbsp;|&#160;/g," ").replace(/&amp;/g,"&").replace(/&quot;/g,'"').replace(/&#39;/g,"'").replace(/&lt;/g,"<").replace(/&gt;/g,">").replace(/\s+/g," ").trim(); }
function attrs(tag) { return Object.fromEntries([...String(tag).matchAll(/([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)].map(m => [m[1].toLowerCase(),m[2]??m[3]??m[4]])); }
function links(html) { return [...html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)].map(m => ({...attrs(m[1]),text:text(m[2])})); }
function safeUrl(base, target, host) { const url=new URL(String(target||"").replaceAll("&amp;","&"),base);if(url.protocol!=="https:"||url.hostname!==host||url.username||url.password)throw Error("外部サイトへの移動を拒否しました。");return url.href; }
function session(host) {
 const cookies=new Map();
 return async function load(url, init={}) {
  for(let hop=0;hop<8;hop++) {
   url=safeUrl(`https://${host}/`,url,host);
   const response=await fetch(url,{...init,redirect:"manual",signal:AbortSignal.timeout(15000),headers:{...init.headers,...(cookies.size?{Cookie:[...cookies].map(([k,v])=>`${k}=${v}`).join("; ")}:{})}});
   for(const value of response.headers.getSetCookie()){const [part]=value.split(";");const i=part.indexOf("=");if(i>0)cookies.set(part.slice(0,i),part.slice(i+1));}
   if(response.status>=300&&response.status<400&&response.headers.get("location")){url=safeUrl(url,response.headers.get("location"),host);if(response.status!==307&&response.status!==308)init={};continue;}
   if(!response.ok)throw Error("接続先から正常な応答がありませんでした。");
   const html=await response.text();if(html.length>6*1024*1024)throw Error("応答サイズが上限を超えました。");return {url,html};
  }
  throw Error("接続先の転送回数が上限を超えました。");
 };
}
async function manabaSession({id,password,progress=async()=>{}}) {
 const load=session("sums.manaba.jp");const initial=await load("https://sums.manaba.jp/ct/login");
 const form=/<form\b([^>]*)>([\s\S]*?)<\/form>/i.exec(initial.html);if(!form)throw Error("manabaのログインフォームを確認できませんでした。");
 const payload=new URLSearchParams();for(const m of form[2].matchAll(/<input\b([^>]*)>/gi)){const a=attrs(m[1]);if(a.name)payload.set(a.name,a.value||"");}
 payload.set("userid",id);payload.set("password",password);await progress(45,"manabaで認証しています");
 const page=await load(safeUrl(initial.url,attrs(form[1]).action||initial.url,"sums.manaba.jp"),{method:"POST",body:payload});
 if(/<input\b[^>]*name=["']password["']/i.test(page.html)||/\/ct\/login(?:\?|$)/.test(page.url))return {verified:false,load,page};
 // Require a known authenticated-page link instead of assuming any redirect succeeded.
 const verified=links(page.html).some(a=>a.text.includes("未提出課題一覧")||/home_summary|home_course|logout/.test(a.href||""));
 return {verified,load,page};
}
function parseAssignments(html) {
 const tables=[...html.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/gi)];let found=false;const items=[];
 for(const table of tables)for(const row of table[1].matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)){
  const cols=[...row[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(m=>m[1]);if(cols.length<5)continue;
  const title=links(cols[1])[0],course=links(cols[2])[0];if(!title||!course||!/course_(?:report|survey|query|quiz|test)/.test(title.href||""))continue;
  found=true;items.push({submitted:false,type:text(cols[0]),title:title.text,url:safeUrl("https://sums.manaba.jp/ct/",title.href,"sums.manaba.jp"),course:course.text.replace(/^.*?\)\s*/,""),courseUrl:safeUrl("https://sums.manaba.jp/ct/",course.href,"sums.manaba.jp"),start:text(cols[3]),deadline:text(cols[4])});
 }
 if(!found&&!/未提出課題|課題はありません|該当.*ありません|レポート|アンケート|小テスト/.test(text(html)))throw Error("課題一覧の形式を確認できませんでした。既存データを保持します。");
 return items;
}
function createOwnerManual({db,FieldValue,HttpsError,manabaRef}) {
 let running=null;
 async function credentials() {
 const ROOT=`legacyCareMate/${legacyNumber()}`;
  const [user,credential]=await Promise.all([db.doc(`users/${legacyNumber()}`).get(),manabaRef(legacyNumber()).get()]);const account=user.data()||{};const password=credential.data()?.password;
  if(!account.manabaId||!password)return null;return {id:String(account.manabaId),password:String(password)};
 }
 async function verify(request) {
 const ROOT=`legacyCareMate/${legacyNumber()}`;
  if(request.data?.studentNumber!==legacyNumber()||!['manaba','activeMail'].includes(request.data?.service)||!/^[a-zA-Z0-9_-]{20,100}$/.test(request.data?.requestId||""))throw new HttpsError("invalid-argument","認証対象を確認してください。");
  const ref=db.doc(`${ROOT}/externalAuthChecks/${request.data.requestId}`);
  const progress=async(value,message)=>ref.set({status:"running",progress:value,message,updatedAt:FieldValue.serverTimestamp()},{merge:true});
  await progress(10,"認証情報を確認しています");
  try {
   let result;
   if(request.data.service==='manaba'){
    const config=await credentials();if(!config)result={configured:false,verified:false,message:"manabaパスワードを登録してください。"};
    else {const check=await manabaSession({...config,progress});result={configured:true,verified:check.verified,message:check.verified?"manaba認証に成功しました。":"manabaのIDまたはパスワードを確認してください。"};}
   }else{
    const user=(await db.doc(`${ROOT}/users/${legacyNumber()}`).get()).data()||{};
    if(!user.activeMailPasswordEncrypted)result={configured:false,verified:false,message:"Active!Mailパスワードを登録してください。"};
    else {
     const {decryptStoredCredential}=require('./external_auth_check.js');const load=session("activemail.kagoyamail.jp");const page=await load("https://activemail.kagoyamail.jp/");const form=[...page.html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)].find(m=>/am_authpasswd/.test(m[2]));
     if(!form)throw Error("Active!Mailのログイン画面を確認できませんでした。");
     const payload=new URLSearchParams();for(const m of form[2].matchAll(/<input\b([^>]*)>/gi)){const a=attrs(m[1]);if(a.name)payload.set(a.name,a.value||"");}
     payload.set("am_authid",`${legacyNumber()}@sums.ac.jp`);payload.set("am_authpasswd",String(decryptStoredCredential(user.activeMailPasswordEncrypted)));await progress(60,"Active!Mailで認証しています");
     const response=await load(safeUrl(page.url,attrs(form[1]).action||page.url,"activemail.kagoyamail.jp"),{method:"POST",body:payload});const verified=!/name=["']am_authpasswd["']/.test(response.html)&&/<(?:frame|iframe)\b|ログアウト|logout/i.test(response.html);const challenge = !verified && /am_captcha|challenge-platform|captcha/i.test(response.html);result={configured:true,verified,requiresManualVerification:challenge,message:verified?"Active!Mail認証に成功しました。":challenge?"Active!Mail側で画像認証・ブラウザー確認が必要なため、自動確認できません。Active!Mailを直接開いて確認してください。":"Active!Mailのパスワードを確認してください。"};
    }
   }
   const service=request.data.service;const flags={[`${service}Verified`]:result.verified,[`${service}LastCheckedAt`]:FieldValue.serverTimestamp(),[`${service}VerificationError`]:result.verified?null:result.configured?'invalid_credentials':'not_configured'};
   if (result.requiresManualVerification) await db.doc(`${ROOT}/users/${legacyNumber()}`).set({activeMailVerified:null,activeMailLastCheckedAt:FieldValue.serverTimestamp(),activeMailVerificationError:"manual_verification_required"},{merge:true});
   else await db.doc(`${ROOT}/users/${legacyNumber()}`).set(flags,{merge:true});if(service==='manaba')await db.doc(`users/${legacyNumber()}`).set(flags,{merge:true});
   await ref.set({...result,status:result.requiresManualVerification?'manual-required':result.configured?(result.verified?'success':'failed'):'not-configured',progress:100,completedAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp()},{merge:true});return result;
  }catch(error){await ref.set({status:"error",progress:100,message:"認証先への接続に失敗しました。時間をおいて再実行してください。",completedAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp()},{merge:true});throw new HttpsError("unavailable","認証先への接続に失敗しました。時間をおいて再実行してください。");}
 }
 async function refresh(request) {
 const ROOT=`legacyCareMate/${legacyNumber()}`;
  if(request.data?.studentNumber!==legacyNumber())throw new HttpsError("permission-denied","2510044専用です。");
  if(running)throw new HttpsError("resource-exhausted","この学生は更新中です。完了をお待ちください。");
  const ref=db.doc(`${ROOT}/studentUpdateChecks/${legacyNumber()}`);const requestId=crypto.randomUUID();
  const progress=async(value,message)=>ref.set({requestId,status:"running",progress:value,message,requestedAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp()},{merge:true});
  running=requestId;
  try {
   await progress(10,"manabaの接続を確認しています");const config=await credentials();if(!config)throw new HttpsError("failed-precondition","manabaパスワードを登録してください。");
   const check=await manabaSession({...config,progress});if(!check.verified)throw new HttpsError("failed-precondition","manabaの認証に失敗しました。パスワードを確認してください。");
   await progress(65,"最新の課題一覧を取得しています");const link=links(check.page.html).find(a=>a.text.includes("未提出課題一覧"));if(!link)throw Error('assignment-page-missing');
   const page=await check.load(safeUrl(check.page.url,link.href,"sums.manaba.jp"));const assignments=parseAssignments(page.html);
   await db.doc(`${ROOT}/assignments/${legacyNumber()}`).set({assignments,updatedAt:FieldValue.serverTimestamp(),legacyOwnerScope:legacyNumber()},{merge:true});
   await db.doc(`${ROOT}/users/${legacyNumber()}`).set({manabaVerified:true,manabaLastCheckedAt:FieldValue.serverTimestamp()},{merge:true});
   await db.doc(`${ROOT}/system/app`).set({lastAssignmentCheckAt:FieldValue.serverTimestamp()},{merge:true});
   await ref.set({status:"success",progress:100,message:`課題${assignments.length}件を更新しました。時間割・ニュースは次の定期実行で更新されます。`,completedAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp()},{merge:true});return {requestId,status:"success",progress:100};
  }catch(error){await ref.set({status:"failed",progress:100,message:error instanceof HttpsError?error.message:"更新に失敗しました。既存データは保持しています。",completedAt:FieldValue.serverTimestamp(),updatedAt:FieldValue.serverTimestamp()},{merge:true});throw error instanceof HttpsError?error:new HttpsError("unavailable","更新に失敗しました。時間をおいて再実行してください。");}
  finally{running=null;}
 }
 return {verify,refresh};
}
module.exports={createOwnerManual,parseAssignments,safeUrl,manabaSession,session,attrs};
