export function scheduleTime(value) {
 const date = value?.toDate?.() || new Date(String(value || ''));
 return Number.isNaN(date.getTime()) ? '未取得' : new Intl.DateTimeFormat('ja-JP', {timeZone:'Asia/Tokyo',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'}).format(date);
}
export function renderScheduleMetadata(container, data, user = {}, { individual = false } = {}) {
 if (!container || !data) return;
 container.replaceChildren();container.className = 'schedule-metadata card setting-card';
 const heading = document.createElement('strong');heading.textContent = '大学時間割・変更のお知らせ';container.append(heading);
 const info = document.createElement('p');info.textContent = `大学PDF更新日：${data.sourceUpdatedAt || '不明'} ／ CareMate取得：${scheduleTime(data.scheduleFetchedAt)} ／ 最新PDF確認：${scheduleTime(data.sourceCheckedAt || data.scheduleFetchedAt)}（日本時間）`;container.append(info);
 const link = document.createElement('a');link.textContent = '大学公式の時間割PDFを開く';
 try {const url = new URL(data.sourcePdfUrl);if(url.protocol === 'https:' && ['sums.ac.jp','www.sums.ac.jp'].includes(url.hostname)){link.href=url.href;link.target='_blank';link.rel='noopener noreferrer';container.append(link);}} catch {}
 const grade = String(user.grade || '').normalize('NFKC').replace(/年/g,'');
 const changes = (data.changeNotices || []).filter(row => (!row.department || /NS|看護/.test(row.department)) && (!grade || !row.grade || String(row.grade).normalize('NFKC') === grade)).sort((a,b)=>String(b.updatedDate).localeCompare(String(a.updatedDate)));
 const details = document.createElement(individual ? 'section' : 'details'),summary=document.createElement('summary');summary.textContent=`時間割変更のお知らせ（${changes.length}件）`;details.append(summary);
 const list=document.createElement('div');list.className=individual ? 'schedule-change-list schedule-change-individual' : 'schedule-change-list';
 for(const row of changes){const card=document.createElement('article');const title=document.createElement('strong');title.textContent=[row.updatedDate,row.subject,row.changeType].filter(Boolean).join(' ・ ');const body=document.createElement('p');body.textContent=[row.lectureDate && `対象：${row.lectureDate} ${row.period || ''}限`,row.description,[row.building,row.room,row.teacher].filter(Boolean).join(' ')].filter(Boolean).join('／');card.append(title,body);list.append(card);}
 if(individual){details.className='schedule-change-notices';container.className='schedule-metadata';}
 if(!changes.length)list.textContent='このPDFの修正履歴に、対象の変更は掲載されていません。';details.append(list);container.append(details);
}
