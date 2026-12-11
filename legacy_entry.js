import { auth, authPersistenceReady } from './auth_core.js?v=20261107-1';
import { signInWithCustomToken } from 'https://www.gstatic.com/firebasejs/12.2.1/firebase-auth.js';
import { callCareMate, warmCareMateBackend } from './backend_client.js?v=20261201-owner1';
const status=document.getElementById('authStatus');
const login=document.getElementById('loginForm');
const register=document.getElementById('registerForm');
const loading=document.getElementById('loadingOverlay');
const invalid='学籍番号またはパスワードが間違っています。';
let busy=false;
function message(value){status.textContent=value;status.classList.toggle('error',Boolean(value));}
function setBusy(value,text='ログイン中…'){busy=value;loading.hidden=!value;document.getElementById('loadingMessage').textContent=text;login.querySelector('button[type="submit"]').disabled=value;}
function view(registration){if(busy)return;login.hidden=registration;register.hidden=!registration;document.getElementById('showLogin').classList.toggle('active',!registration);document.getElementById('showRegister').classList.toggle('active',registration);document.getElementById('showLogin').setAttribute('aria-selected',String(!registration));document.getElementById('showRegister').setAttribute('aria-selected',String(registration));message('');}
document.getElementById('showLogin').onclick=()=>view(false);
document.getElementById('showRegister').onclick=()=>view(true);
register.onsubmit=event=>{event.preventDefault();message('現在、新規登録は受け付けていません。');};
document.getElementById('toggleAdminRegistration').onclick=()=>message('現在、新規登録は受け付けていません。');
document.getElementById('forgotPassword').onclick=()=>message('この画面ではパスワードの再設定を受け付けていません。');
async function enterOldCareMate(verifiedAccess=null){
  const user=auth.currentUser;
  const number=user?.uid?.replace(/^caremate-/, '');
  if(!/^\d{7}$/.test(number||'')||user?.uid!==`caremate-${number}`)throw new Error(invalid);
  const token=await user.getIdTokenResult();
  if(token.claims.studentNumber!==number||token.claims.studyApp===true)throw new Error(invalid);
  const restored=['2510044','2510058'].includes(number);
  if(!restored&&!verifiedAccess){verifiedAccess=(await callCareMate('checkCareMateAccess')).data;}
  if(verifiedAccess?.active===false)throw new Error(invalid);
  localStorage.setItem('caremateExperienceMode',(verifiedAccess?.assignmentAccess??token.claims.assignmentAccess)===false?'study-only':'assignments');
  // Opening the UI needs no profile reads. Firestore rules and each protected
  // server operation still validate the allow-list when accessing actual data.
  for(const [key,value] of Object.entries({studentNumber:number,registered:'true',loggedIn:'true',migrated:'true'}))localStorage.setItem(key,value);
  location.replace(restored?'owner2510044/index.html':'home.html');
}

login.onsubmit=async event=>{
  event.preventDefault();if(busy)return;
  const studentNumber=document.getElementById('loginStudentNumber').value.trim();
  const password=document.getElementById('loginPassword');
  if(!/^\d{7}$/.test(studentNumber)||!password.value){message(invalid);return;}
  message('');setBusy(true);
  try{
    const {data}=await callCareMate('authenticateLegacyCareMate',{studentNumber,password:password.value});
    if(typeof data?.token!=='string')throw new Error('認証情報を確認できませんでした。');
    await authPersistenceReady;
    await signInWithCustomToken(auth,data.token);
    password.value='';
    document.getElementById('loadingMessage').textContent='利用権限を確認しています…';
    await enterOldCareMate(data);
  }catch(error){
    const code=String(error?.code||'');
    message(/unauthenticated|permission-denied|invalid-argument|invalid-custom-token/.test(code)?invalid:/resource-exhausted/.test(code)?'ログイン試行が多いため、しばらくしてからお試しください。':/unavailable/.test(code)&&/利用上限/.test(error.message)?error.message:'ログインできませんでした。通信状態を確認し、もう一度お試しください。');
  }finally{setBusy(false);}
};
// Only the old CareMate UID can restore a session; a CMU session is never used here.
void (async()=>{
  await authPersistenceReady;await auth.authStateReady();
  if(/^caremate-\d{7}$/.test(auth.currentUser?.uid||'')){
    setBusy(true,'利用権限を確認しています…');
    try{await enterOldCareMate();}catch{message('ログイン情報を確認できませんでした。もう一度ログインしてください。');}finally{setBusy(false);}
  }
})().catch(()=>message('通信状態を確認してログインしてください。'));
void warmCareMateBackend().catch(()=>{});
if('serviceWorker' in navigator)void navigator.serviceWorker.register('sw.js?v=20261212-entry1').catch(()=>{});
