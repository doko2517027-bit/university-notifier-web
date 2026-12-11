import { legacyNumber } from './legacy_identity.js?v=1';
import { createOwnerReadPolicy } from "./owner_read_policy.mjs?v=20261201-10";
const readBackoffKey = "caremate:2510044:readBackoffUntil";
const ownerReads = createOwnerReadPolicy({
  getBlocked: () => { try { return Number(sessionStorage.getItem(readBackoffKey) || 0); } catch { return 0; } },
  setBlocked: value => { try { if (value) sessionStorage.setItem(readBackoffKey, String(value)); else sessionStorage.removeItem(readBackoffKey); } catch {} },
});
// Optional optimization metadata must not block ordinary document reads.
const ownerMetadataReads = createOwnerReadPolicy({ timeoutMs: 8000, backoffMs: 60000 });
export const getOptimizationDoc = reference => ownerMetadataReads.read(() => sdk.getDoc(reference));
export const resetOwnerReadBackoff = () => ownerReads.clear();
export const getDoc = reference => ownerReads.read(() => sdk.getDoc(reference));
export const getDocFromServer = reference => ownerReads.read(() => sdk.getDocFromServer(reference));
export const getDocs = reference => ownerReads.read(() => sdk.getDocs(reference));
import * as sdk from "https://www.gstatic.com/firebasejs/12.2.1/firebase-firestore.js";
export * from "https://www.gstatic.com/firebasejs/12.2.1/firebase-firestore.js";
const prefix = () => ["legacyCareMate", legacyNumber()];
function argsFor(args) {
  return args[0]?.type === "firestore" && args.length > 1
    ? [args[0], ...prefix(), ...args.slice(1)] : args;
}
export const doc = (...args) => sdk.doc(...argsFor(args));
export const collection = (...args) => sdk.collection(...argsFor(args));
export const collectionGroup = (db, name) =>
  sdk.query(sdk.collectionGroup(db, name), sdk.where("legacyOwnerScope", "==", legacyNumber()));
const mark = value => ({ ...value, legacyOwnerScope: legacyNumber() });
export const setDoc = (ref, data, ...args) => sdk.setDoc(ref, mark(data), ...args);
export const addDoc = (ref, data) => sdk.addDoc(ref, mark(data));
export function writeBatch(db) {
  const batch = sdk.writeBatch(db);
  const set = batch.set.bind(batch);
  batch.set = (ref, data, ...args) => set(ref, mark(data), ...args);
  return batch;
}
export function runTransaction(db, callback, options) {
  return sdk.runTransaction(db, transaction => {
    const set = transaction.set.bind(transaction);
    transaction.set = (ref, data, ...args) => set(ref, mark(data), ...args);
    return callback(transaction);
  }, options);
}
