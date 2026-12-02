import { requireRole } from "../../shared/js/auth.js";
import { mountFarmerShell } from "../../shared/js/ui/farmer-shell.js";
import { getPassbook } from "../../client-api/ledger.api.js";
import { listMyDeposits, listMyOrders } from "../../client-api/barter.api.js";
import { listEvents, listMyBets } from "../../client-api/prediction.api.js";
import { formatPoints, formatQuantity, formatDate } from "../../shared/js/format.js";
import { depositPill, eventPill, betPill, orderPill } from "../../shared/js/status.js";

const $ = (id) => document.getElementById(id);
const MIN_RETRY_MS = 250;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const state = {
  balance: { status: "loading", value: null, entries: [] },
  deposit: { status: "loading", item: null, message: "" },
  event: { status: "loading", item: null, message: "" },
  prediction: { status: "loading", item: null, message: "" },
  order: { status: "loading", item: null, message: "" },
};

function closesIn(e) {
  const ms = new Date(e.closesAt) - Date.now();
  if (!e.bettingOpen || ms <= 0) return `Closed ${formatDate(e.closesAt)}`;
  const hours = Math.floor(ms / 36e5);
  if (hours < 1) return "Closes in under an hour";
  if (hours < 24) return `Closes in ${hours} hour${hours === 1 ? "" : "s"}`;
  const days = Math.floor(hours / 24);
  return `Closes in ${days} day${days === 1 ? "" : "s"}`;
}

function orderSummary(o) {
  const items = Array.isArray(o.items) ? o.items : [];
  if (!items.length) return `Order #${o.id}`;
  const first = items[0];
  const name = first.itemName || first.name || "Item";
  const head = `${name} × ${first.quantity}`;
  return items.length > 1 ? `${head} +${items.length - 1} more` : head;
}

function syncDashboardError() {
  const statuses = [
    state.balance.status,
    state.deposit.status,
    state.event.status,
    state.prediction.status,
    state.order.status,
  ];
  const anyFailed = statuses.some((s) => s === "error");
  const allFailed = statuses.every((s) => s === "error");

  if ($("dash-error")) {
    $("dash-error").hidden = !anyFailed;
  }
  if ($("dash-error-sub")) {
    $("dash-error-sub").textContent = allFailed
      ? "Couldn't load your dashboard right now. Your points and orders are safe."
      : "Some dashboard items couldn't be loaded.";
  }
}

function setAllLoading() {
  state.balance = { status: "loading", value: null, entries: [] };
  state.deposit = { status: "loading", item: null, message: "" };
  state.event = { status: "loading", item: null, message: "" };
  state.prediction = { status: "loading", item: null, message: "" };
  state.order = { status: "loading", item: null, message: "" };

  if ($("dash-error")) $("dash-error").hidden = true;

  renderBalance();
  renderRecentActivity();
  renderDeposit();
  renderEvent();
  renderPrediction();
  renderOrder();
}

async function loadBalance({ forceLoading = false } = {}) {
  const silent = !forceLoading && state.balance.status === "ready";
  if (!silent) {
    state.balance = { status: "loading", value: null, entries: [] };
    renderBalance();
    renderRecentActivity();
  }
  try {
    const res = await getPassbook({ limit: 3 });
    state.balance = {
      status: "ready",
      value: res?.balance ?? null,
      entries: Array.isArray(res?.entries) ? res.entries.slice(0, 3) : [],
    };
  } catch {
    if (!silent) state.balance = { status: "error", value: null, entries: [] };
  }
  renderBalance();
  renderRecentActivity();
}

async function loadDeposit({ forceLoading = false } = {}) {
  const silent = !forceLoading && ["ready", "empty"].includes(state.deposit.status);
  if (!silent) {
    state.deposit = { status: "loading", item: null, message: "" };
    renderDeposit();
  }
  try {
    const { deposits } = await listMyDeposits({ limit: 1 });
    state.deposit = {
      status: deposits.length ? "ready" : "empty",
      item: deposits[0] ?? null,
      message: "",
    };
  } catch (err) {
    if (!silent) state.deposit = { status: "error", item: null, message: err.message };
  }
  renderDeposit();
}

async function loadEvent({ forceLoading = false } = {}) {
  const silent = !forceLoading && ["ready", "empty"].includes(state.event.status);
  if (!silent) {
    state.event = { status: "loading", item: null, message: "" };
    renderEvent();
  }
  try {
    const { events } = await listEvents({ limit: 1, status: "OPEN" });
    state.event = {
      status: events.length ? "ready" : "empty",
      item: events[0] ?? null,
      message: "",
    };
  } catch (err) {
    if (!silent) state.event = { status: "error", item: null, message: err.message };
  }
  renderEvent();
}

async function loadPrediction({ forceLoading = false } = {}) {
  const silent = !forceLoading && ["ready", "empty"].includes(state.prediction.status);
  if (!silent) {
    state.prediction = { status: "loading", item: null, message: "" };
    renderPrediction();
  }
  try {
    const { bets } = await listMyBets({ limit: 1, status: "ACTIVE" });
    state.prediction = {
      status: bets.length ? "ready" : "empty",
      item: bets[0] ?? null,
      message: "",
    };
  } catch (err) {
    if (!silent) state.prediction = { status: "error", item: null, message: err.message };
  }
  renderPrediction();
}

async function loadOrder({ forceLoading = false } = {}) {
  const silent = !forceLoading && ["ready", "empty"].includes(state.order.status);
  if (!silent) {
    state.order = { status: "loading", item: null, message: "" };
    renderOrder();
  }
  try {
    const { orders } = await listMyOrders({ limit: 1 });
    state.order = {
      status: orders.length ? "ready" : "empty",
      item: orders[0] ?? null,
      message: "",
    };
  } catch (err) {
    if (!silent) state.order = { status: "error", item: null, message: err.message };
  }
  renderOrder();
}

const loadAll = async ({ showLoading = false } = {}) => {
  const btn = $("dash-retry");
  if (showLoading) {
    setAllLoading();
  }
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Retrying…";
  }
  try {
    const tasks = Promise.allSettled([
      loadBalance({ forceLoading: showLoading }),
      loadDeposit({ forceLoading: showLoading }),
      loadEvent({ forceLoading: showLoading }),
      loadPrediction({ forceLoading: showLoading }),
      loadOrder({ forceLoading: showLoading }),
    ]);
    if (showLoading) {
      await Promise.all([tasks, sleep(MIN_RETRY_MS)]);
    } else {
      await tasks;
    }
  } finally {
    syncDashboardError();
    if (btn) {
      btn.disabled = false;
      btn.textContent = "Try again";
    }
  }
};

function renderBalance() {
  const { status, value } = state.balance;
  const el = $("balance");
  if (el) {
    el.textContent = status === "ready" ? formatPoints(value) : "—";
    if (status === "ready") {
      el.classList.remove("enter-fade");
      void el.offsetWidth;
      el.classList.add("enter-fade");
    }
  }
  if ($("balance-note")) {
    $("balance-note").hidden = status !== "error";
  }
}

function loadingText() {
  const p = document.createElement("p");
  p.className = "text-muted";
  p.textContent = "Loading…";
  return p;
}

function renderRecentActivity() {
  const slot = $("activity-slot");
  if (!slot) return;
  const { status, entries } = state.balance;

  if (status === "loading") {
    slot.replaceChildren(loadingText());
    return;
  }

  if (status === "error") {
    slot.replaceChildren(stateBox("Could not load recent activity.", { isError: true }));
    return;
  }

  if (!entries.length) {
    const box = stateBox("No recent activity yet.");
    const link = document.createElement("a");
    link.className = "btn btn--outline tap-pill";
    link.href = "passbook.html";
    link.textContent = "View all";
    box.append(link);
    slot.replaceChildren(box);
    return;
  }

  const ul = document.createElement("ul");
  ul.className = "card ledger enter-fade";

  for (const entry of entries) {
    const li = document.createElement("li");
    li.className = "ledger__row";

    const desc = document.createElement("span");
    desc.className = "ledger__desc";
    desc.textContent = entry.description || entry.type || "Entry";

    const isIn = entry.direction === "IN";
    const amt = document.createElement("span");
    amt.className = `ledger__amount ${isIn ? "ledger__amount--in" : "ledger__amount--out"}`;
    amt.textContent = `${isIn ? "+" : "−"}${formatPoints(entry.amount)}`;

    const meta = document.createElement("span");
    meta.className = "ledger__meta";
    meta.textContent = entry.date ? formatDate(entry.date) : "";

    const after = document.createElement("span");
    after.className = "ledger__after";
    after.textContent = entry.balanceAfter != null ? `Bal ${formatPoints(entry.balanceAfter)}` : "";

    li.append(desc, amt, meta, after);
    ul.append(li);
  }

  slot.replaceChildren(ul);
}

function stateBox(text, { isError = false } = {}) {
  const box = document.createElement("div");
  box.className = `card state enter-fade${isError ? " state--error" : ""}`;
  const p = document.createElement("p");
  p.textContent = text;
  box.append(p);
  return box;
}

function renderSlot(slotId, slice, { errorFallback, emptyText, emptyLink, renderCard }) {
  const slot = $(slotId);
  if (!slot) return;
  const { status, item, message } = slice;

  if (status === "loading") {
    slot.replaceChildren(loadingText());
  } else if (status === "error") {
    slot.replaceChildren(stateBox(message || errorFallback, { isError: true }));
  } else if (status === "empty") {
    const box = stateBox(emptyText);
    const link = document.createElement("a");
    link.className = "btn btn--outline tap-pill";
    link.href = emptyLink.href;
    link.textContent = emptyLink.label;
    box.append(link);
    slot.replaceChildren(box);
  } else {
    slot.replaceChildren(renderCard(item));
  }
}

function depositCard(d) {
  const card = document.createElement("a");
  card.className = "card status-card dash-link-card tap-card enter-fade";
  card.href = "passbook.html";
  const title = document.createElement("span");
  title.className = "status-card__title";
  title.textContent = `${d.cropName} · ${formatQuantity(d.quantity, d.unit)}`;
  const meta = document.createElement("span");
  meta.className = "status-card__meta text-muted";
  meta.textContent = `Submitted ${formatDate(d.createdAt)}`;
  card.append(title, depositPill(d.status), meta);
  if (d.status === "REJECTED" && d.rejectionReason) {
    const why = document.createElement("span");
    why.className = "status-card__meta text-muted";
    why.textContent = `Reason: ${d.rejectionReason}`;
    card.append(why);
  }
  return card;
}

function eventCard(e) {
  const card = document.createElement("a");
  card.className = "card status-card dash-link-card tap-card enter-fade";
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

function predictionCard(b) {
  const card = document.createElement("a");
  card.className = "card status-card dash-link-card tap-card enter-fade";
  card.href = "predictions.html";
  const title = document.createElement("span");
  title.className = "status-card__title";
  title.textContent = b.question;
  const meta = document.createElement("span");
  meta.className = "status-card__meta text-muted";
  meta.textContent = `${b.optionLabel} · Stake ${formatPoints(b.stakePoints)} · Potential ${formatPoints(b.potentialPayoutPoints)}`;
  card.append(title, betPill(b.status), meta);
  return card;
}

function orderCard(o) {
  const card = document.createElement("a");
  card.className = "card status-card dash-link-card tap-card enter-fade";
  card.href = "orders.html";
  const title = document.createElement("span");
  title.className = "status-card__title";
  title.textContent = orderSummary(o);
  const meta = document.createElement("span");
  meta.className = "status-card__meta text-muted";
  const parts = [];
  if (o.totalPoints != null) parts.push(formatPoints(o.totalPoints));
  if (o.createdAt) parts.push(`Ordered ${formatDate(o.createdAt)}`);
  meta.textContent = parts.join(" · ");
  card.append(title, orderPill(o.status), meta);
  return card;
}

function renderDeposit() {
  renderSlot("status-slot", state.deposit, {
    errorFallback: "Could not load your latest deposit.",
    emptyText: "No deposits yet.",
    emptyLink: { href: "deposit.html", label: "Deposit crops" },
    renderCard: depositCard,
  });
}

function renderEvent() {
  renderSlot("event-slot", state.event, {
    errorFallback: "Could not load current event.",
    emptyText: "No open events right now.",
    emptyLink: { href: "events.html", label: "Browse events" },
    renderCard: eventCard,
  });
}

function renderPrediction() {
  renderSlot("prediction-slot", state.prediction, {
    errorFallback: "Could not load your active prediction.",
    emptyText: "No active predictions.",
    emptyLink: { href: "events.html", label: "Make a prediction" },
    renderCard: predictionCard,
  });
}

function renderOrder() {
  renderSlot("order-slot", state.order, {
    errorFallback: "Could not load your latest order.",
    emptyText: "No orders yet.",
    emptyLink: { href: "shop.html", label: "Browse shop" },
    renderCard: orderCard,
  });
}

function bind() {
  if ($("dash-retry")) {
    $("dash-retry").addEventListener("click", () => loadAll({ showLoading: true }));
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") loadAll();
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) loadAll();
  });
}

function init() {
  const user = requireRole("FARMER");
  if (!user) return;
  mountFarmerShell("home");
  if ($("welcome")) $("welcome").textContent = `Welcome back, ${user.name}`;
  bind();
  loadAll();
}

init();