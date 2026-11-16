// farmer/js/events.js: page lifecycle: guard -> state -> load -> render -> bind
import { requireRole } from "../../shared/js/auth.js";
import { mountFarmerShell } from "../../shared/js/ui/farmer-shell.js";
import { formatDate, formatPoints } from "../../shared/js/format.js";
import { listEvents } from "../../api/prediction.api.js";

const $ = (id) => document.getElementById(id);
const EMPTY = { OPEN: "No open events right now.", CLOSED: "No closed events.", RESOLVED: "No resolved events yet." };

// 1. STATE
const state = { status: "OPEN", events: [], nextCursor: null, loading: false };
let seq = 0; // ignores stale answers when the farmer switches filters quickly

// Pill: label from bettingOpen (not status): an OPEN event past its closing time is already closed to bets.
// TODO slice 3: move eventPill into shared/js/status.js next to depositPill and orderPill.
function eventPill(e) {
  const pill = document.createElement("span");
  const open = e.status === "OPEN" && e.bettingOpen;
  const resolved = e.status === "RESOLVED";
  pill.className = `pill ${open ? "pill--success" : resolved ? "" : "pill--warning"}`.trim();
  pill.textContent = open ? "Open" : resolved ? "Resolved" : e.status === "CANCELLED" ? "Cancelled" : "Closed";
  return pill; // the pill always carries text
}

// Display only: a countdown label, no money math.
function closesIn(e) {
  const ms = new Date(e.closesAt) - Date.now();
  if (!e.bettingOpen || ms <= 0) return `Closed ${formatDate(e.closesAt)}`;
  const hours = Math.floor(ms / 36e5);
  if (hours < 1) return "Closes in under an hour";
  if (hours < 24) return `Closes in ${hours} hour${hours === 1 ? "" : "s"}`;
  const days = Math.floor(hours / 24);
  return `Closes in ${days} day${days === 1 ? "" : "s"}`;
}

// 2. LOAD
async function loadEvents(reset = true) {
  if (!reset && state.loading) return; // double Load more guard
  const mine = ++seq;
  state.loading = true;
  $("retry-btn").hidden = true;
  $("empty-state").hidden = true;
  $("list-state").textContent = "Loading…";
  if (reset) { state.events = []; state.nextCursor = null; renderEvents(); }
  try {
    const res = await listEvents({ limit: 10, status: state.status, cursor: reset ? undefined : state.nextCursor });
    if (mine !== seq) return; // stale answer
    const seen = new Set(reset ? [] : state.events.map((e) => e.id));
    state.events = reset ? res.events : [...state.events, ...res.events.filter((e) => !seen.has(e.id))];
    state.nextCursor = res.nextCursor;
    $("list-state").textContent = "";
    $("empty-state").textContent = EMPTY[state.status];
    $("empty-state").hidden = state.events.length > 0;
  } catch (err) {
    if (mine !== seq) return;
    $("list-state").textContent = err.message || "Could not load events.";
    $("retry-btn").hidden = false;
  }
  state.loading = false;
  renderEvents();
}

// 3. RENDER (user text only through textContent)
function eventCard(e) {
  const card = document.createElement("a");
  card.className = "card status-card event-card";
  card.href = `event-detail.html?id=${encodeURIComponent(e.id)}`;
  const title = document.createElement("span");
  title.className = "status-card__title";
  title.textContent = e.question;
  const meta = document.createElement("span");
  meta.className = "status-card__meta text-muted";
  meta.textContent = `${closesIn(e)} · Pool ${formatPoints(e.totalPoolPoints)}`;
  card.append(title, eventPill(e), meta);
  return card;
}

function renderEvents() {
  $("event-list").replaceChildren(...state.events.map(eventCard));
  $("more-wrap").hidden = !state.nextCursor;
  document.querySelectorAll(".seg__btn").forEach((b) =>
    b.setAttribute("aria-pressed", String(b.dataset.status === state.status)));
}

// 4. BIND (one delegated listener for the filter)
function bind() {
  $("filter").addEventListener("click", (ev) => {
    const btn = ev.target.closest(".seg__btn");
    if (!btn || btn.dataset.status === state.status) return;
    state.status = btn.dataset.status;
    loadEvents(true);
  });
  $("more-btn").addEventListener("click", () => loadEvents(false));
  $("retry-btn").addEventListener("click", () => loadEvents(state.events.length === 0));
}

function init() {
  if (!requireRole("FARMER")) return;
  mountFarmerShell("events");
  bind();
  loadEvents(true);
}

init();