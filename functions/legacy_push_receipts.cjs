'use strict';
const crypto=require('node:crypto');
function receiptPolicy(secret,now=Date.now){
 const sign=text=>crypto.createHmac('sha256','CareMate notification receipt\0'+secret).update(text).digest('hex');
 return {
  issue(number){const id=crypto.randomBytes(20).toString('hex'),expires=now()+600000,text=[number,id,expires].join('.');return {id,token:text+'.'+sign(text),expires};},
  verify(token){const [number,id,expires,signature,...extra]=String(token||'').split('.');const text=[number,id,expires].join('.');if(extra.length||!['2510044','2510058'].includes(number)||!/^[a-f0-9]{40}$/.test(id||'')||!/^\d{13}$/.test(expires||'')||Number(expires)<now()||Number(expires)>now()+600000||!/^[a-f0-9]{64}$/.test(signature||'')||!crypto.timingSafeEqual(Buffer.from(signature,'hex'),Buffer.from(sign(text),'hex')))return null;return {number,id};}
 };
}
module.exports={receiptPolicy};
