import {
  setupTheme,
  initializePage,
  loadProfileImage,
  loadUserName,
  setupAdminTab,
} from "./common.js?owner=20261211-1";
const $ = (id) => document.getElementById(id);
setupTheme($("themeButton"));
await initializePage([
  setupAdminTab(),
  loadUserName($("userName")),
  loadProfileImage($("topProfileImage")),
]);
