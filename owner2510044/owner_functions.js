import { callCareMate } from "../backend_client.js?v=20261030-1";
export { getFunctions } from "https://www.gstatic.com/firebasejs/12.2.1/firebase-functions.js";
export const httpsCallable = (_functions, name) => data =>
  callCareMate(name === "authenticateCareMate" ? "authenticateLegacyCareMate" :
    "owner" + name[0].toUpperCase() + name.slice(1), data || {});
