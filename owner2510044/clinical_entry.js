import {
  setupTheme,
  initializePage,
  loadProfileImage,
  loadUserName,
  setupAdminTab,
} from "./common.js?owner=20261201-2";
const $ = (id) => document.getElementById(id);
setupTheme($("themeButton"));
await initializePage([
  setupAdminTab(),
  loadUserName($("userName")),
  loadProfileImage($("topProfileImage")),
]);
