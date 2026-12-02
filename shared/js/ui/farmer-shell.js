// farmer-shell.js: farmer header (brand + initials avatar) and bottom tab bar (wireframes 03, 04, 06).
// Page needs: <header id="app-header" class="farmer-header"></header> and <nav id="tabbar" class="tabbar"></nav>
import { getUser, redirectToLogin } from "../auth.js";
import { getPassbook } from "../../../client-api/ledger.api.js";

const svg = (body) =>
  `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const ICON = {
  home: svg('<path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M9 22V12h6v10"/>'),
  basket: svg('<path d="M2 11h20"/><path d="m5 11 4-7"/><path d="m19 11-4-7"/><path d="m3.5 11 1.6 7.4a2 2 0 0 0 2 1.6h9.8a2 2 0 0 0 2-1.6l1.7-7.4"/>'),
  trend: svg('<polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/>'),
  leaf: svg('<path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.5 19 2c1 2 2 4.2 2 8 0 5.5-4.8 10-10 10Z"/><path d="M2 21c0-3 1.9-5.4 5-6 3-.5 6-2 7-5"/>'),
};
const TABS = [
  ["home", "Home", "dashboard.html", ICON.home],
  ["shop", "Shop", "shop.html", ICON.basket],
  ["events", "Events", "events.html", ICON.trend],
];

// "Juan Dela Cruz" -> JD, "maria" -> MA
export function initialsOf(name = "") {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "?";
  return (words.length > 1 ? words[0][0] + words[1][0] : words[0].slice(0, 2)).toUpperCase();
}

async function refreshBalance(pill) {
  if (!pill) return;
  try {
    const { balance } = await getPassbook({ limit: 1 });
    const text = `${Number(balance).toLocaleString("en-US")} AP`;
    pill.textContent = text;
    pill.setAttribute("aria-label", `Balance ${text}. Open passbook`);
  } catch {
    pill.textContent = "— AP"; // never block the page over a header badge
  }
}

export function mountFarmerShell(active) {
  const user = getUser();

  const brand = document.createElement("a");
  brand.className = "farmer-brand";
  brand.href = "dashboard.html";
  brand.setAttribute("aria-label", "Harvest Picks home");
  brand.innerHTML = `${ICON.leaf}<span>Harvest Picks</span>`; // static markup, no user data

  // Desktop nav: hidden under 768px by CSS. The tab bar below serves phones.
  const nav = document.createElement("nav");
  nav.className = "farmer-nav";
  nav.setAttribute("aria-label", "Main navigation");
  TABS.forEach(([key, label, href]) => {
    const link = document.createElement("a");
    link.className = "farmer-nav__link" + (key === active ? " farmer-nav__link--active" : "");
    link.href = href;
    link.textContent = label;
    if (key === active) link.setAttribute("aria-current", "page");
    nav.append(link);
  });

  const avatar = document.createElement("a");
  avatar.className = "farmer-avatar";
  avatar.href = "profile.html";
  avatar.setAttribute("aria-label", "Profile");
  avatar.textContent = initialsOf(user?.name);
  
  const pill = document.createElement("a");
  pill.className = "balance-pill";
  pill.href = "passbook.html";
  pill.textContent = "… AP";

  const end = document.createElement("div");
  end.className = "farmer-header__end";
  end.append(pill, avatar);
  document.getElementById("app-header").replaceChildren(brand, nav, end);

  refreshBalance(pill);
  // Pages call document.dispatchEvent(new Event("hp:balance-stale")) after a purchase or bet.
  if (!window.__hpBalanceBound) {
    window.__hpBalanceBound = true;
    document.addEventListener("hp:balance-stale", () =>
      refreshBalance(document.querySelector(".balance-pill")));
  }

  const bar = document.getElementById("tabbar");
  bar.setAttribute("aria-label", "Main navigation");
  // innerHTML is safe here: only the static TABS table above goes in, no user data.
  bar.innerHTML = TABS.map(([key, label, href, icon]) =>
    `<a class="tabbar__item" href="${href}"${key === active ? ' aria-current="page"' : ""}>${icon}<span>${label}</span></a>`
  ).join("");

  // Back button after logout: bfcache restores the page without re-running scripts.
  // Add the listener once, even if mountFarmerShell runs again (profile rename calls it).
  if (!window.__hpPageshowBound) {
    window.__hpPageshowBound = true;
    window.addEventListener("pageshow", (event) => {
      if (event.persisted && !getUser()) redirectToLogin("FARMER");
    });
  }
}