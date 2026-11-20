// moderator/js/events.js: events list with a status filter and Load more.
import { requireRole } from "../../shared/js/auth.js";
import { mountModShell } from "../../shared/js/ui/mod-shell.js";
import { formatPoints, formatDateTime } from "../../shared/js/format.js";
import { listEvents } from "../../api/prediction.api.js";

const $ = (id) => document.getElementById(id);
const state = { events: [], nextCursor: null, status: "ALL", loading: false };

// Label comes from status AND bettingOpen: an OPEN event past its closing time still needs a moderator to close it.
function statusPill(e) {
  let label = "Open";
  let tone = "pill--success";
  if (e.status === "OPEN" && !e.bettingOpen) [label, tone] = ["Past closing time", "pill--warning"];
  else if (e.status === "CLOSED") [label, tone] = ["Closed", "pill--warning"];
  else if (e.status === "RESOLVED") [label, tone] = ["Resolved", "pill--success"];
  else if (e.status === "CANCELLED") [label, tone] = ["Cancelled", "pill--error"];

  const pill = document.createElement("span");
  pill.className = `pill ${tone}`;
  pill.textContent = label;
  return pill;
}

function row(e) {
  const item = document.createElement("a");
  item.className = "ev-row";
  item.href = `event-details.html?id=${encodeURIComponent(e.id)}`; // page is built in slice 3

  const main = document.createElement("div");
  const title = document.createElement("span");
  title.className = "ev-row__title";
  title.textContent = e.question;

  const meta = document.createElement("span");
  meta.className = "muted";
  meta.textContent = `Closes ${formatDateTime(e.closesAt)} · Pool ${formatPoints(e.totalPoolPoints)} · ${e.options.length} options`;
  main.append(title, meta);

  item.append(main, statusPill(e));
  return item;
}

function render() {
  $("ev-list").replaceChildren(...state.events.map(row));
  $("ev-more").hidden = !state.nextCursor;
}

async function load(reset = true) {
  if (state.loading) return; // guards double clicks and a double Load more
  state.loading = true;
  $("ev-state").textContent = "Loading…";
  try {
    const res = await listEvents({
      limit: 10,
      status: state.status,
      cursor: reset ? undefined : state.nextCursor,
    });
    const seen = new Set(reset ? [] : state.events.map((e) => e.id));
    const fresh = res.events.filter((e) => !seen.has(e.id));
    state.events = reset ? fresh : [...state.events, ...fresh];
    state.nextCursor = res.nextCursor;
    $("ev-state").textContent = state.events.length ? "" : "No events found.";
  } catch (err) {
    $("ev-state").textContent = err.message || "Could not load events.";
  }
  state.loading = false;
  render();
}

function init() {
  if (!requireRole("MODERATOR")) return;
  mountModShell("events");
  $("status-filter").addEventListener("change", (e) => {
    state.status = e.target.value;
    load(true);
  });
  $("ev-more").addEventListener("click", () => load(false));
  load(true);
}

init();