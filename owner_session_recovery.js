import {auth,authPersistenceReady} from './auth_core.js?v=20261107-1';
import {signInWithCustomToken} from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-auth.js';
const field=document.getElementById('recoveryFile'),status=document.getElementById('recoveryStatus');
field.onchange=async()=>{
 const file=field.files?.[0];if(!file)return;
 field.disabled=true;
 try{
  if(file.size>16384)throw Error('復旧ファイルを確認してください。');
  const data=JSON.parse(await file.text());
  if(data.projectId!=='universitynotifier-67517'||data.uid!=='caremate-2510044'||typeof data.customToken!=='string')throw Error('2510044用の復旧ファイルではありません。');
  const payload=JSON.parse(atob(data.customToken.split('.')[1].replace(/-/g,'+').replace(/_/g,'/')));
  if(payload.uid!=='caremate-2510044'||payload.claims?.studentNumber!=='2510044')throw Error('2510044用の復旧ファイルではありません。');
  status.textContent='Firebaseで署名を確認しています…';
  await authPersistenceReady;
  const result=await signInWithCustomToken(auth,data.customToken);
  const verified=await result.user.getIdTokenResult();
  if(result.user.uid!=='caremate-2510044'||verified.claims.studentNumber!=='2510044')throw Error('本人の認証を確認できませんでした。');
  for(const [key,value] of Object.entries({studentNumber:'2510044',loggedIn:'true',registered:'true',migrated:'true'}))localStorage.setItem(key,value);
  field.value='';status.textContent='ログイン状態を復元しました。';location.replace('owner2510044/index.html');
 }catch{status.textContent='復元できませんでした。復旧ファイルと有効期限を確認してください。';field.disabled=false;field.value='';}
};
