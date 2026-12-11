const THREE_DAYS=3*24*60*60*1000;
export function assignmentTime(value,endOfDay=true){
 if(!value)return 0;
 if(typeof value.toMillis==='function')return value.toMillis();
 if(typeof value.toDate==='function')return value.toDate().getTime();
 if(Number.isFinite(value.seconds))return value.seconds*1000;
 if(value instanceof Date)return value.getTime();
 if(typeof value==='number')return value<10000000000?value*1000:value;
 const raw=String(value).trim();
 if(/[TZ]|[+-]\d\d:\d\d$/.test(raw)){const n=Date.parse(raw);if(Number.isFinite(n))return n;}
 const m=raw.match(/(20\d{2})\D+(\d{1,2})\D+(\d{1,2})/);if(!m)return 0;
 const time=raw.slice((m.index||0)+m[0].length).match(/(\d{1,2})\s*[:：]\s*(\d{2})/);
 const clock=time?`${time[1].padStart(2,'0')}:${time[2]}`:endOfDay?'23:59':'00:00';
 return Date.parse(`${m[1]}-${m[2].padStart(2,'0')}-${m[3].padStart(2,'0')}T${clock}:00+09:00`)||0;
}
export function assignmentDueMillis(item){return assignmentTime(item.deadline||item.deadlineText||item.due||item.limit)||assignmentTime(item.deadlineAt);}
export function assignmentIsSubmitted(item){
 return item.submitted===true||item.submissionConfirmed===true||Boolean(item.submissionConfirmedAt)||item.isSubmitted===true||item.completed===true||['submitted','completed','done','提出済','提出済み'].includes(String(item.submissionStatus||item.status||'').toLowerCase());
}
export function shouldShowAssignment(item,now=Date.now()){
 if(!assignmentIsSubmitted(item))return true;
 const basis=assignmentDueMillis(item)||assignmentTime(item.submittedAt||item.submissionConfirmedAt||item.completedAt||item.lastSeenAt||item.updatedAt);
 return !basis||now<=basis+THREE_DAYS;
}
function identity(item){
 const raw=item.url||item.link;
 if(raw){try{const url=new URL(String(raw),'https://sums.manaba.jp/ct/');const last=url.pathname.split('/').at(-1);const match=last.match(/^(course_\d+_(?:report|query|survey|project)_\d+)(?:_|$)/);return match?match[1]:url.href;}catch{return String(raw);}}
 return `${item.course||item.courseName||item.subject||''}|${item.title||item.name||''}`;
}
export function mergeAssignmentRecords(current=[],archive=[]){
 const merged=new Map();
 for(const row of [...archive,...current]){
  const key=identity(row),old=merged.get(key)||{};const value={...old,...row};
  if(assignmentIsSubmitted(old)||assignmentIsSubmitted(row)){value.submitted=true;value.submissionConfirmed=true;}
  merged.set(key,value);
 }
 return [...merged.values()];
}
