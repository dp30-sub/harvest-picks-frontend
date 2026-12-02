// shared/js/ui/mod-shell.js: moderator sidebar + top bar + slide-out drawer. Static markup, user name via textContent.
import { getUser, clearSession, redirectToLogin } from "../auth.js";

const svg = (body) =>
  `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

const ICON = {
  leaf: svg('<path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.5 19 2c1 2 2 4.2 2 8 0 5.5-4.8 10-10 10Z"/><path d="M2 21c0-3 1.9-5.4 5-6 3-.5 6-2 7-5"/>'),
  dashboard: svg('<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>'),
  basket: svg('<path d="M2 11h20"/><path d="m5 11 4-7"/><path d="m19 11-4-7"/><path d="m3.5 11 1.6 7.4a2 2 0 0 0 2 1.6h9.8a2 2 0 0 0 2-1.6l1.7-7.4"/>'),
  trend: svg('<polyline points="22 7 13.5 15.5 8.5 10.5 2 17"/><polyline points="16 7 22 7 22 13"/>'),
  receipt: svg('<path d="M4 2v20l2-1 2 1 2-1 2 1 2-1 2 1 2-1 2 1V2z"/><path d="M8 8h8M8 12h8M8 16h5"/>'),
  menu: svg('<line x1="4" y1="6" x2="20" y2="6"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="18" x2="20" y2="18"/>'),
  close: svg('<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>'),
};

const NAV = [
  ["dashboard", "Dashboard", "dashboard.html", ICON.dashboard],
  ["deposits", "Crop deposits", "deposits.html", ICON.leaf],
  ["inventory", "Shop inventory", "inventory.html", ICON.basket],
  ["events", "Prediction events", "events.html", ICON.trend],
  ["ledger", "Transaction ledger", "ledger.html", ICON.receipt],
];

// Page needs: <aside id="sidebar" class="mod__side"> and <header id="topbar" class="mod__top">.
export function mountModShell(active) {
  const user = getUser();
  const initial = (user?.name ?? "M").charAt(0).toUpperCase();

  let backdrop = document.getElementById("mod-backdrop");
  if (!backdrop) {
    backdrop = document.createElement("div");
    backdrop.id = "mod-backdrop";
    backdrop.className = "mod__backdrop";
    backdrop.setAttribute("aria-hidden", "true");
    document.body.append(backdrop);
  }

  const side = document.getElementById("sidebar");
  side.innerHTML = `
    <div class="mod__brand-row">
      <a class="mod__brand" href="dashboard.html">
        <span class="mod__brand-badge">${ICON.leaf}</span>
        <span>Harvest Picks</span>
      </a>
      <button type="button" class="mod__drawer-close" id="mod-drawer-close" aria-label="Close navigation menu">
        ${ICON.close}
      </button>
    </div>
    <nav class="mod__nav" aria-label="Moderator navigation">
      ${NAV.map(([key, label, href, icon]) =>
        `<a href="${href}" class="mod__link"${key === active ? ' aria-current="page"' : ""}>${icon}<span>${label}</span></a>`).join("")}
    </nav>
    <div class="mod__user">
      <span class="avatar" data-user-initial></span>
      <div class="mod__user-meta">
        <strong data-user-name></strong>
        <button type="button" class="mod__logout" id="logout-btn">Log out</button>
      </div>
    </div>`;
  side.querySelector("[data-user-initial]").textContent = initial;
  side.querySelector("[data-user-name]").textContent = user?.name ?? "Moderator";

  const top = document.getElementById("topbar");
  top.innerHTML = `
    <div class="mod__top-left">
      <button type="button" class="mod__burger" id="mod-burger" aria-label="Open navigation menu" aria-controls="sidebar" aria-expanded="false">
        ${ICON.menu}
      </button>
      <span class="mod__portal">Moderator Portal</span>
    </div>
    <span class="mod__menu"><span class="avatar avatar--top" data-user-initial></span><span data-user-name></span></span>`;
  top.querySelector("[data-user-initial]").textContent = initial;
  top.querySelector("[data-user-name]").textContent = user?.name ?? "Moderator";

  const burgerBtn = document.getElementById("mod-burger");
  const closeBtn = document.getElementById("mod-drawer-close");

  function setDrawerOpen(open) {
    document.body.classList.toggle("mod--drawer-open", open);
    burgerBtn?.setAttribute("aria-expanded", String(open));
  }

  burgerBtn?.addEventListener("click", () => {
    const isOpen = document.body.classList.contains("mod--drawer-open");
    setDrawerOpen(!isOpen);
  });

  closeBtn?.addEventListener("click", () => setDrawerOpen(false));
  backdrop.addEventListener("click", () => setDrawerOpen(false));

  side.querySelectorAll(".mod__link").forEach((link) => {
    link.addEventListener("click", () => setDrawerOpen(false));
  });

  if (!window.__hpModKeydownBound) {
    window.__hpModKeydownBound = true;
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && document.body.classList.contains("mod--drawer-open")) {
        setDrawerOpen(false);
        document.getElementById("mod-burger")?.focus();
      }
    });
  }

  document.getElementById("logout-btn").addEventListener("click", () => {
    clearSession();
    redirectToLogin("MODERATOR");
  });

  // Back button after logout: bfcache restores the page without re-running scripts.
  if (!window.__hpPageshowBound) {
    window.__hpPageshowBound = true;
    window.addEventListener("pageshow", (event) => {
      if (event.persisted && !getUser()) redirectToLogin("MODERATOR");
    });
  }
}