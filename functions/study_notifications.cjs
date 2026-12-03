'use strict';
const crypto = require('node:crypto');
const SITE = 'https://doko2517027-bit.github.io/CareMateUniv/';
function validSubscription(value) {
  try {
    const url = new URL(value?.endpoint);
    const allowed = ['fcm.googleapis.com','updates.push.services.mozilla.com','push.services.mozilla.com','web.push.apple.com','notify.windows.com'];
    return url.protocol === 'https:' && !url.port && !url.username && !url.password
      && allowed.some(host => url.hostname === host || url.hostname.endsWith('.'+host))
      && value.endpoint.length < 2500 && /^[A-Za-z0-9_-]{87}$/.test(value.keys?.p256dh || '')
      && /^[A-Za-z0-9_-]{22}$/.test(value.keys?.auth || '');
  } catch { return false; }
}
function publicationRecipient(profile) { return profile?.active === true && profile.role === 'admin'; }
function createStudyNotifications({ db, FieldValue, HttpsError, push = require('web-push'), env = process.env }) {
  const devices = uid => db.doc('systemPrivate/cmuPush').collection('users').doc(uid).collection('devices');
  async function member(request, admin = false) {
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated','ログインしてください。');
    const profile = (await db.collection('studyAppUsers').doc(uid).get()).data();
    if (!profile || profile.active !== true || (admin && !['admin','staff'].includes(profile.role))) throw new HttpsError('permission-denied','利用権限がありません。');
    return {uid,profile};
  }
  function keys() {
    const privateKey = env.VAPID_PRIVATE_KEY || env.WEB_PUSH_PRIVATE_KEY;
    if (!privateKey) throw new HttpsError('failed-precondition','通知サーバーの設定が完了していません。');
    const ecdh=crypto.createECDH('prime256v1'); ecdh.setPrivateKey(Buffer.from(privateKey,'base64url'));
    const publicKey=ecdh.getPublicKey().toString('base64url');
    push.setVapidDetails('mailto:caremate.app.notice@gmail.com', publicKey, privateKey);
    return { publicKey };
  }
  async function deliver(users,payload) {
    keys(); let sent=0,failed=0,registered=0;
    for (const user of users) {
      const rows=await devices(user.id).limit(5).get();
      registered+=rows.size;
      await Promise.all(rows.docs.map(async row=>{
        const subscription=row.data().subscription;
        if (!validSubscription(subscription)) { failed++; return; }
        try { await push.sendNotification(subscription,JSON.stringify(payload),{TTL:3600,timeout:10000}); sent++; }
        catch(error) { failed++; if ([404,410].includes(error.statusCode)) await row.ref.delete(); }
      }));
    }
    return {sent,failed,registered};
  }
  return {
    config: async request=>{ await member(request); return keys(); },
    register: async request=>{
      const {uid}=await member(request); keys();
      const subscription=request.data?.subscription;
      if (!validSubscription(subscription)) throw new HttpsError('invalid-argument','通知端末の情報が正しくありません。');
      const id=crypto.createHash('sha256').update(subscription.endpoint).digest('hex');
      const ref=devices(uid).doc(id);
      const rows=await devices(uid).get();
      if (!rows.docs.some(row=>row.id===id) && rows.size>=5) throw new HttpsError('resource-exhausted','通知は5台まで登録できます。');
      await ref.set({subscription:{endpoint:subscription.endpoint,keys:subscription.keys},updatedAt:FieldValue.serverTimestamp()});
      return {registered:true};
    },
    sendAnnouncement: async request=>{
      const {uid}=await member(request,true);
      const id=String(request.data?.id || '');
      if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) throw new HttpsError('invalid-argument','お知らせを指定してください。');
      const item=(await db.collection('studyAppAnnouncements').doc(id).get()).data();
      if (!item?.published || item.updatedByUid!==uid || !(item.notificationRevision>0)) throw new HttpsError('permission-denied','このお知らせの通知は送信できません。');
      const receipt=db.doc(`systemPrivate/cmuPush/receipts/${id}-${item.notificationRevision}`);
      const reserved=await db.runTransaction(async tx=>{
        const prior=(await tx.get(receipt)).data();
        if (prior?.complete || Date.now()-Number(prior?.startedAt||0)<120000) return false;
        tx.set(receipt,{startedAt:Date.now(),complete:false}); return true;
      });
      if (!reserved) return {duplicate:true,sent:0};
      try {
        const users=await db.collection('studyAppUsers').where('active','==',true).get();
        const result=await deliver(users.docs,{title:item.title,body:String(item.bodyText||'').slice(0,120),tag:`study-notice-${id}-${item.notificationRevision}`,url:`${SITE}?page=notices&notice=${encodeURIComponent(id)}`});
        await receipt.set({...result,complete:result.failed===0,startedAt:0,sentAt:FieldValue.serverTimestamp()});
        return result;
      } catch(error) { await receipt.set({startedAt:0,complete:false}); throw error; }
    },
    test: async request=>{
      const {uid,profile}=await member(request,true);
      if (profile.studentNumber!=='2510044') throw new HttpsError('permission-denied','主管理者専用です。');
      const rate=db.doc('systemPrivate/cmuPush/rate/ownerTest');
      await db.runTransaction(async tx=>{
        const prior=(await tx.get(rate)).data();
        if(Date.now()-Number(prior?.at||0)<30000) throw new HttpsError('resource-exhausted','30秒後にお試しください。');
        tx.set(rate,{at:Date.now()});
      });
      return {...await deliver([{id:uid}],{title:'CareMateUniv テスト通知',body:'2510044だけへのお知らせ通知テストです。',tag:'cmu-owner-test',url:`${SITE}?page=notices`}),studentNumber:'2510044'};
    },
  };
}
module.exports={createStudyNotifications,validSubscription,publicationRecipient};
