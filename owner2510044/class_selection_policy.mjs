// Date selections never expire. Only this owner's Social Welfare course is fixed.
export const OWNER_FIXED_CLASSES = Object.freeze({ '社会福祉論': 'B' });
const text = value => String(value ?? '').normalize('NFKC').replace(/\s+/g, '');
export function normalizeClassChoice(value) {
 if (value && typeof value === 'object') return normalizeClassChoice(value.classGroup || value.class || value.value);
 if (value === '__NONE__') return value;
 return text(value).toUpperCase().match(/[A-Z]/)?.[0] || '';
}
export function selectedClassForSlot(selections = {}, item = {}) {
 const subject = text(item.scheduleSubject || item.subject || item.name || item.title);
 const fixed = selections.__fixedSubjects || {};
 for (const [name, value] of Object.entries(fixed)) if (text(name) === subject) return normalizeClassChoice(value);
 const date = String(item.date || '').replaceAll('/', '-');
 const period = String(item.period || '').normalize('NFKC').match(/\d+/)?.[0] || '';
 // New daily choices take precedence, while old per-period choices remain valid.
 for (const key of [`${subject}_${date}`, `${subject}_${date}_${period}`, `${subject}_${date}_${period}限`, `${subject}_${date.replaceAll('-', '/')}_${period}`, `${date}_${subject}_${period}`]) {
   if (Object.hasOwn(selections, key)) return normalizeClassChoice(selections[key]);
 }
 return '';
}
