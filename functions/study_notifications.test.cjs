const test=require('node:test'),assert=require('node:assert/strict');
const {validSubscription,publicationRecipient,createStudyNotifications}=require('./study_notifications.cjs');
const crypto=require('node:crypto');
const subscription={endpoint:'https://fcm.googleapis.com/fcm/send/example',keys:{p256dh:'A'.repeat(87),auth:'A'.repeat(22)}};
test('subscriptions reject private networks and deceptive provider URLs',()=>{
 assert.equal(validSubscription(subscription),true);
 for(const endpoint of ['http://fcm.googleapis.com/x','https://127.0.0.1/x','https://fcm.googleapis.com.evil.test/x','https://fcm.googleapis.com:444/x','https://user@fcm.googleapis.com/x'])assert.equal(validSubscription({...subscription,endpoint}),false);
});
test('publication notifications are admin-only, not staff, author or student',()=>{
 assert.equal(publicationRecipient({active:true,role:'admin'}),true);
 for(const role of ['staff','author','student'])assert.equal(publicationRecipient({active:true,role}),false);
 assert.equal(publicationRecipient({active:false,role:'admin'}),false);
});
function fixture(profile={active:true,role:'admin',studentNumber:'2510044'}){
 const sent=[], paths=[];let rate;
 const device={id:'device',data:()=>({subscription}),ref:{delete:async()=>{}}};
 const db={collection:()=>({doc:uid=>({get:async()=>({data:()=>profile})})}),doc:path=>{
   paths.push(path);
   if(path.includes('/rate/'))return {path};
   return {collection:()=>({doc:uid=>({collection:()=>({limit:()=>({get:async()=>({size:1,docs:[device]})})})})})};},runTransaction:async fn=>fn({get:async()=>({data:()=>rate}),set:(_,data)=>{rate=data;}})};
 const ecdh=crypto.createECDH('prime256v1');ecdh.generateKeys();
 const handlers=createStudyNotifications({db,FieldValue:{serverTimestamp:()=>0},HttpsError:class extends Error{constructor(code,message){super(message);this.code=code;}},env:{VAPID_PRIVATE_KEY:ecdh.getPrivateKey().toString('base64url')},push:{setVapidDetails(){},sendNotification:async(sub,payload)=>sent.push(JSON.parse(payload))}});
 return {handlers,sent,paths};
}
test('test push has no selectable audience and only reads current primary-admin devices',async()=>{
 const {handlers,sent,paths}=fixture();const result=await handlers.test({auth:{uid:'owner-cmu'},data:{studentNumber:'another',all:true}});
 assert.equal(result.studentNumber,'2510044');assert.equal(result.sent,1);assert.equal(sent.length,1);
 assert.equal(paths.includes('systemPrivate/cmuPush'),true);
 await assert.rejects(handlers.test({auth:{uid:'owner-cmu'}}),{code:'resource-exhausted'});
});
test('staff cannot send owner-only test or access another account subscriptions',async()=>{
 const {handlers,sent}=fixture({active:true,role:'staff',studentNumber:'2510000'});
 await assert.rejects(handlers.test({auth:{uid:'staff'}}),{code:'permission-denied'});assert.equal(sent.length,0);
});
