export function ownerReadErrorMessage(error) {
  const code=String(error?.code||'');
  if(code==='8'||/resource-exhausted/.test(code))return '保存先の利用上限に達しています。データは削除されていません。時間をおいて再読み込みしてください。';
  if(/permission-denied|unauthenticated/.test(code))return 'このデータの利用権限を確認できませんでした。';
  return '通信に時間がかかっているため読み込みを終了しました。入力や記録を消さず、再読み込みできます。';
}
export function createOwnerReadPolicy({timeoutMs=8000,backoffMs=60000,now=Date.now,getBlocked=()=>0,setBlocked=()=>{}}={}) {
 let blockedUntil=0;
 function clear(){blockedUntil=0;setBlocked(0);}
 async function read(operation){
  if(Math.max(blockedUntil,getBlocked())>now())throw Object.assign(new Error(ownerReadErrorMessage({code:'resource-exhausted'})),{code:'resource-exhausted'});
  let timer;
  const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Object.assign(new Error('読み込みがタイムアウトしました。'),{code:'deadline-exceeded'})),timeoutMs);});
  try{return await Promise.race([Promise.resolve().then(operation),timeout]);}
  catch(error){if(String(error?.code)==='8'||/resource-exhausted/.test(error?.code||'')){blockedUntil=now()+backoffMs;setBlocked(blockedUntil);}throw error;}
  finally{clearTimeout(timer);}
 }
 return {read,clear};
}
