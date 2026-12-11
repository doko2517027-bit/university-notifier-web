import { auth } from '../auth_core.js?v=20261107-1';
export function legacyNumber() {
 const number = auth.currentUser?.uid?.replace(/^caremate-/, '');
 if (!['2510044','2510058'].includes(number) || auth.currentUser.uid !== `caremate-${number}`) throw Error('ログインし直してください。');
 return number;
}
