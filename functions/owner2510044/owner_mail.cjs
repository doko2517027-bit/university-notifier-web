const { legacyNumber } = require('../legacy_scope.cjs');
'use strict';
const crypto = require('node:crypto');
const {session, attrs, safeUrl} = require('./owner_manual.cjs');
function mailRows(html) {
 const rows = [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)];
 const clean = value => value.replace(/<[^>]*>/g,' ').replace(/&nbsp;/g,' ').replace(/\s+/g,' ').trim();
 const items=[];
 for (const row of rows) {
  const cells=[...row[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(m=>clean(m[1])).filter(Boolean);
  if(cells.length<3 || !cells.some(v=>/\d{1,4}[\/年-]\d{1,2}/.test(v)))continue;
  const key=crypto.createHash('sha256').update(cells.join('|')).digest('hex');
  items.push({key});
 }
 return items;
}
async function checkOwnerMail({db,FieldValue,sendToUserDevices}) {
 const ref=db.collection('users').doc(legacyNumber()), user=(await ref.get()).data()||{};
 if(!user.activeMailPasswordEncrypted)return {status:'not-configured'};
 const password=require('./external_auth_check.js').decryptStoredCredential(user.activeMailPasswordEncrypted);
 const load=session('activemail.kagoyamail.jp');
 let page=await load('https://activemail.kagoyamail.jp/');
 const form=[...page.html.matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)].find(m=>/am_authpasswd/.test(m[2]));
 if(!form)throw Error('mail-login-unavailable');
 const payload=new URLSearchParams();
 for(const m of form[2].matchAll(/<input\b([^>]*)>/gi)){const a=attrs(m[1]);if(a.name)payload.set(a.name,a.value||'');}
 payload.set('am_authid',`${legacyNumber()}@sums.ac.jp`);payload.set('am_authpasswd',String(password));
 page=await load(safeUrl(page.url,attrs(form[1]).action||page.url,'activemail.kagoyamail.jp'),{method:'POST',body:payload});
 if(/captcha|challenge-platform/i.test(page.html))throw Error('mail-manual-verification-required');
 if(/name=["']am_authpasswd["']/.test(page.html))throw Error('mail-auth-rejected');
 // Follow only same-host inbox frames, with a hard request bound.
 let items=mailRows(page.html), recognized=/件名/.test(page.html);
 const frames=[...page.html.matchAll(/<(?:frame|iframe)\b([^>]*)>/gi)].map(m=>attrs(m[1]).src).filter(Boolean).slice(0,4);
 for(const src of frames){const frame=await load(safeUrl(page.url,src,'activemail.kagoyamail.jp'));if(/件名/.test(frame.html)){recognized=true;items=mailRows(frame.html);if(items.length)break;}}
 if(!recognized)throw Error('mail-inbox-unavailable');
 const previous=user.activeMailPollIndex;
 const newKeys=items.map(x=>x.key).filter(key=>Array.isArray(previous)&&!previous.includes(key));
 if(newKeys.length&&user.notificationSettings?.activeMail!==false){
  const results=await sendToUserDevices(legacyNumber(),{title:'💌 Active!Mail',body:'新しいメールが届きました',url:'https://doko2517027-bit.github.io/university-notifier-web/owner2510044/activemail.html',tag:'owner-active-mail'});
  if(!results.some(r=>r.result==='sent'))throw Error('mail-notification-undelivered');
 }
 await ref.set({activeMailPollIndex:items.map(x=>x.key),activeMailVerified:true,activeMailLastCheckedAt:FieldValue.serverTimestamp(),...(newKeys.length?{activeMailUnreadCount:FieldValue.increment(newKeys.length)}:{})},{merge:true});
 return {status:'success',newCount:newKeys.length};
}
module.exports={mailRows,checkOwnerMail};
