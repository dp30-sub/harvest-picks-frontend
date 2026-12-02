// moderator/js/dashboard.js: fund dashboard, simulated top-up, auto-topup review, and fund ledger.
import { requireRole } from "../../shared/js/auth.js";
import { mountModShell } from "../../shared/js/ui/mod-shell.js";
import { formatPoints, formatDateTime } from "../../shared/js/format.js";
import { shortId } from "../../shared/js/status.js";
import {
  getFund,
  listFundHistory,
  listTopups,
  createTopup,
  confirmTopup,
} from "../../client-api/ledger.api.js";
import { listDeposits } from "../../client-api/barter.api.js";
import { listEvents } from "../../client-api/prediction.api.js";

const $ = (id) => document.getElementById(id);
const MAX_TOPUP = 1_000_000_000_000;

const newKey = () =>
  crypto.randomUUID?.() ?? `hp-${Date.now()}-${Math.random().toString(16).slice(2)}`;

const state = {
  fund: null,
  topups: [],
  entries: [],
  nextCursor: null,
  historyLoading: false,
  topupKey: newKey(),
  topupBusy: false,
  confirmingIds: new Set(),
};

function renderFund() {
  const f = state.fund;
  if (!f) return;
  $("kpi-fund").textContent = formatPoints(f.balance);
  $("kpi-threshold").textContent = `Low alert below ${formatPoints(f.lowBalanceLevel)}`;
  const banner = $("low-banner");
  if (f.isLow) {
    banner.textContent = `Fund balance is low (below ${formatPoints(f.lowBalanceLevel)}). Add a simulated top-up to keep approving crop deposits.`;
    banner.hidden = false;
  } else {
    banner.hidden = true;
  }
}

function renderTopups() {
  const pendingCount = state.topups.filter(
    (t) => t.triggerType === "AUTO_SHORTFALL" && t.status === "PENDING_REVIEW",
  ).length;
  $("kpi-reviews").textContent = String(pendingCount);
  $("topups-meta").textContent = state.topups.length
    ? `${state.topups.length} shown`
    : "";

  if (!state.topups.length) {
    $("topups-list").replaceChildren();
    $("topups-state").textContent = "No top-ups recorded yet.";
    return;
  }

  $("topups-state").textContent = "";
  $("topups-list").replaceChildren(
    ...state.topups.map((t) => {
      const row = document.createElement("div");
      row.className = "topup-item";

      const info = document.createElement("div");
      info.className = "topup-item__info";
      const amount = document.createElement("strong");
      amount.textContent = `+${formatPoints(t.amount)}`;
      const meta = document.createElement("span");
      meta.className = "muted";
      const kind = t.triggerType === "AUTO_SHORTFALL" ? "Auto shortfall" : "Manual top-up";
      meta.textContent = `${kind} · ${formatDateTime(t.createdAt)}`;
      info.append(amount, meta);

      const right = document.createElement("div");
      right.className = "topup-item__actions";

      const needsReview =
        t.triggerType === "AUTO_SHORTFALL" && t.status === "PENDING_REVIEW";
      if (needsReview) {
        const badge = document.createElement("span");
        badge.className = "pill pill--warning";
        badge.textContent = "Needs review";

        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "btn btn--ghost btn--sm";
        const busy = state.confirmingIds.has(t.id);
        btn.disabled = busy;
        btn.textContent = busy ? "Confirming…" : "Confirm";
        btn.addEventListener("click", () => handleConfirmTopup(t.id));
        right.append(badge, btn);
      } else {
        const badge = document.createElement("span");
        badge.className = `pill ${t.status === "DISPUTED" ? "pill--error" : "pill--success"}`;
        badge.textContent =
          t.status === "CONFIRMED" ? "Reviewed" : t.status === "DISPUTED" ? "Disputed" : "Completed";
        right.append(badge);
      }

      row.append(info, right);
      return row;
    }),
  );
}

function td(content, title) {
  const cell = document.createElement("td");
  if (content instanceof Node) cell.append(content);
  else cell.textContent = content;
  if (title) cell.title = title;
  return cell;
}

function renderHistory() {
  $("history-rows").replaceChildren(
    ...state.entries.map((e) => {
      const tr = document.createElement("tr");
      const isIn = e.direction === "IN";
      const amt = document.createElement("span");
      amt.className = isIn ? "amt--in" : "amt--out";
      amt.textContent = `${isIn ? "+" : "−"}${formatPoints(e.amount)}`;

      const actor = e.createdByUserId == null ? "System" : shortId(e.createdByUserId);
      const actorTitle = e.createdByUserId == null ? "System" : e.createdByUserId;

      tr.append(
        td(formatDateTime(e.date)),
        td(e.type),
        td(e.description),
        td(amt),
        td(formatPoints(e.balanceAfter)),
        td(actor, actorTitle),
      );
      return tr;
    }),
  );
  $("history-more").hidden = !state.nextCursor;
}

async function loadFund() {
  try {
    state.fund = await getFund();
    renderFund();
  } catch (err) {
    $("kpi-fund").textContent = "—";
    $("kpi-threshold").textContent = err.message || "Could not load fund.";
  }
}

async function loadCounts() {
  const [depRes, evRes] = await Promise.allSettled([
    listDeposits({ status: "PENDING", limit: 100 }),
    listEvents({ status: "OPEN", limit: 100 }),
  ]);
  if (depRes.status === "fulfilled") {
    const n = depRes.value.deposits.length;
    $("kpi-deposits").textContent = `${n}${depRes.value.nextCursor ? "+" : ""}`;
  } else {
    $("kpi-deposits").textContent = "—";
  }
  if (evRes.status === "fulfilled") {
    const n = evRes.value.events.length;
    $("kpi-events").textContent = `${n}${evRes.value.nextCursor ? "+" : ""}`;
  } else {
    $("kpi-events").textContent = "—";
  }
}

async function loadTopups() {
  $("topups-state").textContent = "Loading…";
  try {
    const res = await listTopups({ status: "ALL", limit: 50 });
    state.topups = res.topups ?? [];
    renderTopups();
  } catch (err) {
    $("topups-state").textContent = err.message || "Could not load top-ups.";
  }
}

async function loadHistory(reset = true) {
  if (state.historyLoading) return;
  state.historyLoading = true;
  $("history-state").textContent = "Loading…";
  try {
    const res = await listFundHistory({
      limit: 10,
      cursor: reset ? undefined : state.nextCursor,
    });
    state.entries = reset ? res.entries : [...state.entries, ...res.entries];
    state.nextCursor = res.nextCursor;
    const n = state.entries.length;
    $("history-state").textContent = n
      ? `Showing ${n} entr${n === 1 ? "y" : "ies"}${state.nextCursor ? " (more available)" : ""}`
      : "No ledger entries yet.";
  } catch (err) {
    $("history-state").textContent = err.message || "Could not load fund history.";
  }
  state.historyLoading = false;
  renderHistory();
}

const loadAll = () =>
  Promise.allSettled([loadFund(), loadCounts(), loadTopups(), loadHistory(true)]);

function showTopupBanner(kind, text) {
  const box = $("topup-status");
  box.className = `banner banner--${kind}`;
  box.textContent = text;
  box.hidden = false;
}

function validateAmount(raw) {
  const trimmed = String(raw ?? "").trim();
  if (!trimmed || !/^\d+$/.test(trimmed)) {
    return "Enter a whole number of at least 1 AP.";
  }
  const num = Number(trimmed);
  if (!Number.isSafeInteger(num) || num < 1 || num > MAX_TOPUP) {
    return "Amount must be a whole number between 1 and 1,000,000,000,000 AP.";
  }
  return "";
}

async function handleTopupSubmit(e) {
  e.preventDefault();
  if (state.topupBusy) return;

  const raw = $("topup-amount").value;
  const errMsg = validateAmount(raw);
  const errEl = $("topup-error");
  if (errMsg) {
    errEl.textContent = errMsg;
    errEl.hidden = false;
    return;
  }
  errEl.hidden = true;
  $("topup-status").hidden = true;

  state.topupBusy = true;
  const btn = $("topup-btn");
  btn.disabled = true;
  btn.textContent = "Adding…";

  try {
    const amount = Number(raw);
    const res = await createTopup(amount, state.topupKey);
    const credited = res?.topup?.amount ?? amount;
    $("topup-amount").value = "";
    state.topupKey = newKey();
    showTopupBanner(
      "success",
      res?.replayed
        ? `Top-up of ${formatPoints(credited)} already recorded (replayed).`
        : `Added ${formatPoints(credited)} to the moderator fund.`,
    );
    await Promise.allSettled([loadFund(), loadTopups(), loadHistory(true)]);
  } catch (err) {
    showTopupBanner("error", err.message || "Top-up failed. You can safely retry.");
  } finally {
    state.topupBusy = false;
    btn.disabled = false;
    btn.textContent = "Add points";
  }
}

async function handleConfirmTopup(id) {
  if (state.confirmingIds.has(id)) return;
  state.confirmingIds.add(id);
  renderTopups();
  try {
    await confirmTopup(id);
    await Promise.allSettled([loadFund(), loadTopups()]);
  } catch (err) {
    $("topups-state").textContent = err.message || "Could not confirm top-up.";
  } finally {
    state.confirmingIds.delete(id);
    renderTopups();
  }
}

function bind() {
  $("refresh-btn").addEventListener("click", loadAll);
  $("topup-amount").addEventListener("input", () => {
    state.topupKey = newKey();
    $("topup-error").hidden = true;
  });
  document.querySelectorAll("[data-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      $("topup-amount").value = btn.dataset.preset;
      state.topupKey = newKey();
      $("topup-error").hidden = true;
      $("topup-amount").focus();
    });
  });
  $("topup-form").addEventListener("submit", handleTopupSubmit);
  $("history-more").addEventListener("click", () => loadHistory(false));
}

function init() {
  if (!requireRole("MODERATOR")) return;
  mountModShell("dashboard");
  bind();
  loadAll();
}

init();