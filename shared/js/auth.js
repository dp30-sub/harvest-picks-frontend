// auth.js: session storage and route guards. No network calls here.
const KEY = "hp_session";
const ROOT = new URL("../../", import.meta.url); // repo root, works from any page

const PAGES = {
  FARMER: { login: "farmer/login.html", home: "farmer/dashboard.html" },
  MODERATOR: { login: "moderator/login.html", home: "moderator/deposits.html" }, // TODO: dashboard.html once built
};

export function saveSession({ user, token }) {
  localStorage.setItem(KEY, JSON.stringify({ user, token }));
}

export function getSession() {
  try {
    return JSON.parse(localStorage.getItem(KEY));
  } catch {
    return null;
  }
}

export const getToken = () => getSession()?.token || null;
export const getUser = () => (getToken() ? getSession()?.user ?? null : null);

export function clearSession() {
  localStorage.removeItem(KEY);
}

export function goTo(pagePath) {
  window.location.href = new URL(pagePath, ROOT).href;
}

export function redirectToLogin(role = "FARMER") {
  goTo((PAGES[role] ?? PAGES.FARMER).login);
}

export function redirectHome(role) {
  if (!PAGES[role]) {
    redirectToLogin();
    return;
  }
  goTo(PAGES[role].home);
}

// Call first thing on every protected page. Returns the user or null (after redirecting).
export function requireRole(role) {
  const user = getUser();
  if (!getToken() || !user) {
    clearSession();
    redirectToLogin(role);
    return null;
  }
  if (user.role !== role) {
    redirectHome(user.role); // a farmer opening a moderator page goes to their own home
    return null;
  }
  return user;
}