import { db, studentNumber } from "./common.js?owner=20261201-13";
import { doc, setDoc, serverTimestamp } from "./owner_firestore.js?owner=20261201-13";
export async function recordCorrectAnswer({type, subjectId, unitId, questionId}) {
  const day = new Intl.DateTimeFormat("en-CA", {timeZone:"Asia/Tokyo"}).format(new Date());
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${day}|${type}|${subjectId}|${unitId}|${questionId}`));
  const id = [...new Uint8Array(hash)].map(v => v.toString(16).padStart(2,"0")).join("").slice(0,32);
  await setDoc(doc(db,"users",studentNumber,"solvedQuestions",id), {day,type,subjectId,unitId,questionId,correctAt:serverTimestamp()});
}

export function localDateKey(date = new Date()) { return new Intl.DateTimeFormat("en-CA", {timeZone:"Asia/Tokyo"}).format(date); }
