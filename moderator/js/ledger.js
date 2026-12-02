// moderator/js/ledger.js: full fund ledger history, cursor pagination, and top-up audit (confirm/dispute).
import { requireRole } from "../../shared/js/auth.js";
import { mountModShell } from "../../shared/js/ui/mod-shell.js";
import { formatPoints, formatDateTime } from "../../shared/js/format.js";
import { shortId } from "../../shared/js/status.js";
import {
  getFund,
  listFundHistory,
  listTopups,
  confirmTopup,
  disputeTopup,
} from "../../client-api/ledger.api.js";

const $ = (id) => document.getElementById(id);

const state = {
  fund: null,
  entries: [],
  nextCursor: null,
  direction: "ALL",
  dateRange: "ALL",
  historyLoading: false,
  topups: [],
  topupStatus: "ALL",
  topupsLoading: false,
  busyTopupIds: new Set(),
};
function matchesDateRange(isoDate, range) {
  if (range === "ALL") return true;
  const ts = new Date(isoDate).getTime();
  if (!Number.isFinite(ts)) return true;

  const now = new Date();
  if (range === "TODAY") {
    const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    return ts >= startOfDay;
  }
  const days = range === "7D" ? 7 : 30;
  const cutoff = now.getTime() - days * 24 * 60 * 60 * 1000;
  return ts >= cutoff;
}

function matchesEntry(entry) {
  const dirOk = state.direction === "ALL" || entry.direction === state.direction;
  const dateOk = matchesDateRange(entry.date, state.dateRange);
  return dirOk && dateOk;
}


function showBanner(kind, text) {
  const el = $("action-banner");
  el.className = `banner banner--${kind}`;
  el.textContent = text;
  el.hidden = false;
}

function hideBanner() {
  $("action-banner").hidden = true;
}

function td(content, title) {
  const cell = document.createElement("td");
  if (content instanceof Node) cell.append(content);
  else cell.textContent = content;
  if (title) cell.title = title;
  return cell;
}

function renderFund() {
  const f = state.fund;
  if (!f) return;
  $("kpi-fund").textContent = formatPoints(f.balance);
  $("kpi-threshold").textContent = `Low alert below ${formatPoints(f.lowBalanceLevel)}`;
  const banner = $("low-banner");
  if (f.isLow) {
    banner.textContent = `Fund balance is low (below ${formatPoints(f.lowBalanceLevel)}). Top up on the dashboard to avoid deposit or backing shortfalls.`;
    banner.hidden = false;
  } else {
    banner.hidden = true;
  }
}

function renderHistory() {
  let totalIn = 0;
  let totalOut = 0;
  for (const e of state.entries) {
    if (e.direction === "IN") totalIn += Number(e.amount) || 0;
    else totalOut += Number(e.amount) || 0;
  }
  $("kpi-in").textContent = `+${formatPoints(totalIn)}`;
  $("kpi-out").textContent = `−${formatPoints(totalOut)}`;

  const hasFilter = state.direction !== "ALL" || state.dateRange !== "ALL";
  const visible = hasFilter ? state.entries.filter(matchesEntry) : state.entries;

  $("history-rows").replaceChildren(
    ...visible.map((e) => {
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

  const loadedCount = state.entries.length;
  if (!loadedCount) {
    $("history-state").textContent = "No ledger entries recorded yet.";
  } else if (!hasFilter) {
    $("history-state").textContent =
      `Showing ${loadedCount} entr${loadedCount === 1 ? "y" : "ies"}${state.nextCursor ? " (more available)" : ""}`;
  } else if (visible.length === 0) {
    $("history-state").textContent =
      `0 matches in ${loadedCount} loaded entr${loadedCount === 1 ? "y" : "ies"}${state.nextCursor ? " — click Load more to check older entries" : ""}`;
  } else {
    $("history-state").textContent =
      `Showing ${visible.length} of ${loadedCount} loaded entr${loadedCount === 1 ? "y" : "ies"}${state.nextCursor ? " (load more for older entries)" : ""}`;
  }

  $("history-more").hidden = !state.nextCursor;
}

function statusPill(t) {
  const pill = document.createElement("span");
  if (t.status === "PENDING_REVIEW") {
    pill.className = "pill pill--warning";
    pill.textContent = "Needs review";
  } else if (t.status === "DISPUTED") {
    pill.className = "pill pill--error";
    pill.textContent = "Disputed";
  } else if (t.status === "CONFIRMED") {
    pill.className = "pill pill--success";
    pill.textContent = t.triggerType === "AUTO_SHORTFALL" ? "Reviewed" : "Confirmed";
  } else {
    pill.className = "pill pill--success";
    pill.textContent = t.status;
  }
  return pill;
}

function renderTopups() {
  const pendingCount = state.topups.filter(
    (t) => t.triggerType === "AUTO_SHORTFALL" && t.status === "PENDING_REVIEW",
  ).length;
  if (state.topupStatus === "ALL" || state.topupStatus === "PENDING_REVIEW") {
    $("kpi-reviews").textContent = String(pendingCount);
  }

  $("topup-rows").replaceChildren(
    ...state.topups.map((t) => {
      const tr = document.createElement("tr");
      const kind = t.triggerType === "AUTO_SHORTFALL" ? "Auto shortfall" : "Manual top-up";
      const amt = document.createElement("span");
      amt.className = t.status === "DISPUTED" ? "amt--out" : "amt--in";
      amt.textContent = `+${formatPoints(t.amount)}`;

      const actorId = t.reviewedByUserId ?? t.authorizedByUserId;
      const actor = actorId == null ? "System" : shortId(actorId);
      const actorTitle = actorId == null ? "System" : actorId;

      const actionsCell = document.createElement("td");
      if (t.status === "PENDING_REVIEW") {
        const wrap = document.createElement("div");
        wrap.style.display = "flex";
        wrap.style.gap = "6px";
        wrap.style.justifyContent = "flex-end";

        const busy = state.busyTopupIds.has(t.id);

        const confirmBtn = document.createElement("button");
        confirmBtn.type = "button";
        confirmBtn.className = "btn btn--ghost btn--sm";
        confirmBtn.disabled = busy;
        confirmBtn.textContent = busy ? "Working…" : "Confirm";
        confirmBtn.addEventListener("click", () => handleTopupAction(t, "confirm"));

        const disputeBtn = document.createElement("button");
        disputeBtn.type = "button";
        disputeBtn.className = "btn btn--outline btn--sm";
        disputeBtn.disabled = busy;
        disputeBtn.textContent = "Dispute";
        disputeBtn.addEventListener("click", () => handleTopupAction(t, "dispute"));

        wrap.append(confirmBtn, disputeBtn);
        actionsCell.append(wrap);
      } else {
        actionsCell.textContent = "—";
      }

      tr.append(
        td(formatDateTime(t.createdAt)),
        td(kind),
        td(amt),
        td(actor, actorTitle),
        td(statusPill(t)),
        actionsCell,
      );
      return tr;
    }),
  );

  $("topups-state").textContent = state.topups.length
    ? `${state.topups.length} top-up${state.topups.length === 1 ? "" : "s"} shown`
    : "No top-ups match this filter.";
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

async function loadHistory(reset = true) {
  if (state.historyLoading) return;
  state.historyLoading = true;
  $("history-state").textContent = "Loading…";
  try {
    const res = await listFundHistory({
      limit: 20,
      cursor: reset ? undefined : state.nextCursor,
    });
    const seen = new Set(reset ? [] : state.entries.map((e) => e.id));
    const fresh = (res.entries ?? []).filter((e) => !seen.has(e.id));
    state.entries = reset ? fresh : [...state.entries, ...fresh];
    state.nextCursor = res.nextCursor;
  } catch (err) {
    $("history-state").textContent = err.message || "Could not load fund history.";
  }
  state.historyLoading = false;
  renderHistory();
}

async function loadTopups() {
  if (state.topupsLoading) return;
  state.topupsLoading = true;
  $("topups-state").textContent = "Loading…";
  try {
    const res = await listTopups({ status: state.topupStatus, limit: 50 });
    state.topups = res.topups ?? [];
    renderTopups();
  } catch (err) {
    $("topups-state").textContent = err.message || "Could not load top-ups.";
  } finally {
    state.topupsLoading = false;
  }
}

const loadAll = () => {
  hideBanner();
  return Promise.allSettled([loadFund(), loadHistory(true), loadTopups()]);
};

async function handleTopupAction(topup, action) {
  if (state.busyTopupIds.has(topup.id)) return;

  if (action === "dispute") {
    const ok = window.confirm(
      `Dispute this ${formatPoints(topup.amount)} auto-shortfall top-up? This will deduct ${formatPoints(topup.amount)} back out of the moderator fund.`,
    );
    if (!ok) return;
  }

  hideBanner();
  state.busyTopupIds.add(topup.id);
  renderTopups();

  try {
    if (action === "confirm") {
      await confirmTopup(topup.id);
      showBanner("success", `Confirmed ${formatPoints(topup.amount)} top-up. Balance unchanged.`);
    } else {
      await disputeTopup(topup.id);
      showBanner("success", `Disputed ${formatPoints(topup.amount)} top-up and reversed the funds.`);
    }
    await Promise.allSettled([loadFund(), loadTopups(), loadHistory(true)]);
  } catch (err) {
    showBanner("error", err.message || `Could not ${action} top-up.`);
  } finally {
    state.busyTopupIds.delete(topup.id);
    renderTopups();
  }
}

function bind() {
  $("refresh-btn").addEventListener("click", loadAll);
  $("date-filter")?.addEventListener("change", (e) => {
    state.dateRange = e.target.value;
    renderHistory();
  });
  $("topup-status-filter").addEventListener("change", (e) => {
    state.topupStatus = e.target.value;
    loadTopups();
  });
  $("history-more").addEventListener("click", () => loadHistory(false));
  
}

function init() {
  if (!requireRole("MODERATOR")) return;
  mountModShell("ledger");
  bind();
  loadAll();
}

init();