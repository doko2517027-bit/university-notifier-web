export const CASE_STATES = Object.freeze(['外来','入院中','退院・終了']);
export const NOTE_FORMATS = Object.freeze(['SOAP','経時記録','DAR']);
export const APPOINTMENT_STATES = Object.freeze(['予約','来院済','取消']);
export const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const text = (value, max) => String(value ?? '').trim().slice(0,max);
function required(value,label,max=100) { const result=text(value,max); if(!result)throw Error(`${label}を入力してください。`);return result; }
function choice(value,choices,label) {if(!choices.includes(value))throw Error(`${label}を選択してください。`);return value;}
export function localInputToIso(value) {
 if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(String(value)))throw Error('記録日時を入力してください。');
 const date = new Date(`${value}:00+09:00`);
 if(!Number.isFinite(date.getTime()))throw Error('日時が正しくありません。');
 const actual = new Date(date.getTime()+9*3600000).toISOString().slice(0,16);
 if(actual!==value)throw Error('存在する日時を入力してください。');
 return date.toISOString();
}
export function isoToLocalInput(value=new Date().toISOString()) {
 const date=new Date(value); if(!Number.isFinite(date.getTime()))return '';
 return new Date(date.getTime()+9*3600000).toISOString().slice(0,16);
}
export function caseData(input) {
 const age=text(input.age,3);
 if(age && (!/^\d{1,3}$/.test(age)||Number(age)>150))throw Error('年齢は0〜150の整数で入力してください。');
 return {name:required(input.name,'事例名・名前'),age,sex:text(input.sex,30),state:choice(input.state,CASE_STATES,'区分'),ward:text(input.ward,100),reason:text(input.reason,2000),history:text(input.history,4000),allergies:text(input.allergies,2000),medications:text(input.medications,4000),memo:text(input.memo,4000),purpose:'simulation'};
}
export function noteData(input) {
 const format=choice(input.format,NOTE_FORMATS,'記録形式');
 const result={kind:'note',occurredAt:localInputToIso(input.occurredAt),format,author:required(input.author,'記録者',100)};
 for(const key of ['s','o','a','p','d','action','response','body'])result[key]=text(input[key],5000);
 const fields=format==='SOAP'?['s','o','a','p']:format==='DAR'?['d','action','response']:['body'];
 if(!fields.some(key=>result[key]))throw Error('記録内容を入力してください。');
 if(fields.reduce((sum,key)=>sum+result[key].length,0)>12000)throw Error('記録内容は合計12,000文字以内にしてください。');
 return result;
}
export const VITAL_FIELDS=Object.freeze([['temperature','体温','℃'],['pulse','脈拍','回/分'],['respiration','呼吸数','回/分'],['systolic','収縮期血圧','mmHg'],['diastolic','拡張期血圧','mmHg'],['spo2','SpO₂','%'],['height','身長','cm'],['weight','体重','kg'],['bmi','BMI','']]);
export function calculateBMI(heightCm,weightKg) {
 const height=Number(heightCm),weight=Number(weightKg);
 if(!Number.isFinite(height)||!Number.isFinite(weight)||height<=0||weight<=0)return null;
 const bmi=weight/((height/100)**2);
 return Number.isFinite(bmi)?bmi:null;
}
export function withDerivedVitals(row) {return {...row,bmi:calculateBMI(row.height,row.weight)};}
export function vitalData(input) {
 const result={kind:'vitals',occurredAt:localInputToIso(input.occurredAt),memo:text(input.memo,2000)};
 let count=0;
 for(const [key,label] of VITAL_FIELDS.filter(([key])=>key!=='bmi')){const raw=String(input[key]??'').trim();if(!raw){result[key]=null;continue;}const value=Number(raw);if(!Number.isFinite(value)||value<0)throw Error(`${label}は0以上の数値で入力してください。`);if(key==='spo2'&&value>100)throw Error('SpO₂は0〜100で入力してください。');if(key==='height'&&value===0)throw Error('身長は0より大きい数値で入力してください。');result[key]=value;count++;}
 if(!count)throw Error('測定値を1つ以上入力してください。');result.bmi=calculateBMI(result.height,result.weight);return result;
}
export function appointmentData(input) {
 return {caseId:required(input.caseId,'事例',100),occurredAt:localInputToIso(input.occurredAt),department:text(input.department,100),title:required(input.title,'予約内容',200),memo:text(input.memo,2000),status:choice(input.status,APPOINTMENT_STATES,'予約状況')};
}
