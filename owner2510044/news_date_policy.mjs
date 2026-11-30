function parsed(value) {
 if (value?.toDate) return {date:value.toDate(), dateOnly:false};
 if (value instanceof Date) return {date:value,dateOnly:false};
 if (typeof value?.seconds==='number') return {date:new Date(value.seconds*1000),dateOnly:false};
 const raw=String(value||'').trim();
 const match=raw.match(/^(\d{4})[\/年-](\d{1,2})[\/月-](\d{1,2})日?(?:[ T　]+(?:\([^)]+\)|（[^）]+）)?\s*(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
 if(match){const [,y,m,d,h,min,sec]=match;return {date:new Date(`${y}-${m.padStart(2,'0')}-${d.padStart(2,'0')}T${(h||'00').padStart(2,'0')}:${min||'00'}:${sec||'00'}+09:00`),dateOnly:!h};}
 return {date:new Date(raw),dateOnly:false};
}
export function newsDatePresentation(notice={}) {
 const source=notice.sourceUpdatedAt||notice.posted||notice.dateText||notice.postedAt||notice.date||null;
 const fetched=notice.firstSeenAt||notice.createdAt||notice.lastSeenAt||null;
 const value=source||fetched;
 if(!value)return {label:'更新日時',text:'取得できていません',timestamp:0};
 const result=parsed(value);
 if(Number.isNaN(result.date.getTime()))return {label:source?'更新日時':'取得日時',text:typeof value==='string'?value:'取得できていません',timestamp:0};
 const options={timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit',...(!result.dateOnly?{hour:'2-digit',minute:'2-digit'}:{})};
 return {label:source?'最終更新':'取得日時',text:new Intl.DateTimeFormat('ja-JP',options).format(result.date),timestamp:result.date.getTime()};
}
