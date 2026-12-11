const { legacyNumber } = require('../legacy_scope.cjs');
"use strict";
const firestore = require("firebase-admin/firestore");
const authSdk = require("firebase-admin/auth");
const realtime = require("firebase-admin/database");
const PREFIX = () => `legacyCareMate/${legacyNumber()}/`;
const OWNER_UID = () => `caremate-${legacyNumber()}`;
function pathFor(path) {
  const value = String(path).replace(/^\/+/, "");
  return value.startsWith(PREFIX()) ? value : PREFIX() + value;
}
function getFirestore() {
  const db = firestore.getFirestore();
  return new Proxy(db, {
    get(target, property) {
      if (property === "doc" || property === "collection") return path => target[property](pathFor(path));
      if (property === "collectionGroup") return name =>
        target.collectionGroup(name).where("legacyOwnerScope", "==", legacyNumber());
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
function getAuth() {
  const auth = authSdk.getAuth();
  const assertOwner = uid => { if (uid !== OWNER_UID()) throw new Error("2510044専用の操作です。"); };
  return new Proxy(auth, {
    get(target, property) {
      if (["getUser", "updateUser", "deleteUser", "setCustomUserClaims", "revokeRefreshTokens", "createCustomToken"].includes(property)) {
        return (uid, ...args) => { assertOwner(uid); return target[property](uid, ...args); };
      }
      if (property === "getUserByEmail") return async email => {
        const user = await target.getUserByEmail(email); assertOwner(user.uid); return user;
      };
      if (property === "listUsers") return async () => ({ users: [await target.getUser(OWNER_UID())] });
      if (["createUser", "importUsers", "deleteUsers"].includes(property)) return () => {
        throw new Error("この復元環境は2510044専用です。");
      };
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
function getDatabase() {
  const db = realtime.getDatabase();
  return new Proxy(db, {
    get(target, property) {
      if (property === "ref") return path => target.ref(pathFor(path || ""));
      const value = Reflect.get(target, property, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}
module.exports = { ...firestore, getFirestore, getAuth, getDatabase };
