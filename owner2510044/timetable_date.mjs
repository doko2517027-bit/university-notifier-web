// Date-only arithmetic keeps labels independent of device timezone and scrape time.
export function japanDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const get = type => parts.find(part => part.type === type).value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}
export function timetableRelativeTitle(date, now = new Date()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) return '講義予定';
  const delta = (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${japanDate(now)}T00:00:00Z`)) / 86400000;
  return delta === 0 ? '今日' : delta === 1 ? '明日' : delta === 2 ? '明後日' : delta > 2 ? '講義予定' : '';
}

export function ensureTimetableDay(days, date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '') || !Number.isFinite(Date.parse(`${date}T00:00:00Z`))) return -1;
  let index = days.findIndex(day => day.date === date);
  if (index >= 0) return index;
  days.push({date, title: '講義予定', label: '', schedules: []});
  days.sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
  return days.findIndex(day => day.date === date);
}
