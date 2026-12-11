import { legacyNumber } from './legacy_identity.js?v=1';
import * as sdk from "https://www.gstatic.com/firebasejs/12.2.1/firebase-database.js";
export * from "https://www.gstatic.com/firebasejs/12.2.1/firebase-database.js";
export function ref(db, path = "") {
  const normalized = String(path).replace(/^\/+/, "");
  if (normalized.startsWith(".info/")) return sdk.ref(db, normalized);
  return sdk.ref(db, `legacyCareMate/${legacyNumber()}` + (normalized ? "/" + normalized : ""));
}
