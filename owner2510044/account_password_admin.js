import {initializePage,setupTheme,studentNumber} from './common.js?owner=20261211-1';
import {callCareMate} from '../backend_client.js?v=20261201-owner1';
setupTheme(document.getElementById("themeButton"));await initializePage();
const form=document.getElementById('accountPasswordForm'),select=document.getElementById('resetAccount'),status=document.getElementById('resetStatus'),save=document.getElementById('resetSave');
document.getElementById('backAccounts').onclick=()=>location.href='users_admin.html';
try{
 const {data}=await callCareMate('adminListCareMateAccounts');
 select.replaceChildren();
 for(const item of data.accounts.filter(item=>item.active&&item.studentNumber!==studentNumber&&(data.currentStudentNumber==='2510044'||item.role!=='admin'))){const option=document.createElement('option');option.value=item.studentNumber;option.textContent=`${item.studentNumber}　${item.name}`;select.append(option);}
 const requested=new URLSearchParams(location.search).get('studentNumber')||'2510058';
 if([...select.options].some(item=>item.value===requested))select.value=requested;
 else if(new URLSearchParams(location.search).has('studentNumber')){select.selectedIndex=-1;save.disabled=true;status.textContent='このアカウントのパスワードを変更する権限がありません。';}
 if(!select.options.length){save.disabled=true;status.textContent='変更できるアカウントはありません。';}
}catch{save.disabled=true;status.textContent='アカウントを読み込めませんでした。画面を開き直してください。';}
form.onsubmit=async event=>{
 event.preventDefault();const password=document.getElementById('resetPassword'),confirm=document.getElementById('resetConfirm');
 if(password.value!==confirm.value){status.textContent='パスワードが一致しません。';return;}
 save.disabled=true;status.textContent='保存しています…';
 try{await callCareMate('adminSetStudentAppPassword',{studentNumber:select.value,password:password.value});password.value='';confirm.value='';status.textContent='保存しました。このパスワードでログインできます。';}
 catch(error){status.textContent=error.message||'保存できませんでした。';}finally{save.disabled=false;}
};
