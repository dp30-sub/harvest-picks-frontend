// moderator/js/event-details.js: Moderator Event Details (Slice 3).
import { requireRole } from "../../shared/js/auth.js";
import { mountModShell } from "../../shared/js/ui/mod-shell.js";
import { formatPoints, formatDate, formatDateTime } from "../../shared/js/format.js";
import {
  getEvent,
  closeEvent,
  resolveEvent,
  cancelEvent,
  listEventBets,
} from "../../client-api/prediction.api.js";

const $ = (id) => document.getElementById(id);

const state = {
  eventId: new URLSearchParams(window.location.search).get("id") || "",
  event: null,
  selectedOptionId: null,
  choosingWinner: false,
  settlement: null,
  busy: false,
  bets: [],
  allBetsCache: [],
  betsStatus: "ALL",
  betsNextCursor: null,
  betsLoading: false,
};

let pendingAction = null;

function setBanner(type, msg) {
  const el = $("action-banner");
  if (!el) return;
  if (!msg) {
    el.textContent = "";
    el.hidden = true;
    el.className = "banner";
    return;
  }
  el.className = `banner banner--${type}`;
  el.textContent = msg;
  el.hidden = false;
}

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

function betPayoutAmount(b) {
  if (b.payoutPoints != null) return Number(b.payoutPoints) || 0;
  if (b.potentialPayoutPoints != null) return Number(b.potentialPayoutPoints) || 0;
  return Math.floor((Number(b.stakePoints) || 0) * (Number(b.lockedMultiplier) || 1));
}

function deriveSettlementFromBets(ev, betsList) {
  if (!ev || ev.status !== "RESOLVED") return null;

  let winners = 0;
  let losers = 0;
  let refunded = 0;
  let pointsPaidOut = 0;
  let pointsReturnedToFund = 0;

  for (const b of betsList) {
    const stake = Number(b.stakePoints) || 0;
    if (b.status === "WON") {
      winners += 1;
      pointsPaidOut += betPayoutAmount(b);
    } else if (b.status === "LOST") {
      losers += 1;
      pointsReturnedToFund += stake;
    } else if (b.status === "REFUNDED") {
      refunded += 1;
    }
  }

  let noWinnerPolicyApplied = null;
  if (betsList.length > 0 && winners === 0) {
    noWinnerPolicyApplied = ev.noWinnerPolicy || (refunded > 0 ? "REFUND_ALL" : "FUND_TAKES_POOL");
  }

  return {
    winners,
    losers,
    refunded,
    pointsPaidOut,
    pointsReturnedToFund,
    noWinnerPolicyApplied,
  };
}

function resolveSettlementData() {
  const e = state.event;
  if (!e || e.status !== "RESOLVED") return null;

  const raw = state.settlement || e.settlement || null;
  const derived = deriveSettlementFromBets(e, state.allBetsCache);

  if (!raw) return derived;
  if (!derived) return raw;

  return {
    winners: raw.winners ?? derived.winners,
    losers: raw.losers ?? derived.losers,
    refunded: raw.refunded ?? derived.refunded,
    pointsPaidOut:
      Number(raw.pointsPaidOut) > 0 ? Number(raw.pointsPaidOut) : derived.pointsPaidOut,
    pointsReturnedToFund:
      Number(raw.pointsReturnedToFund) > 0
        ? Number(raw.pointsReturnedToFund)
        : derived.pointsReturnedToFund,
    noWinnerPolicyApplied: raw.noWinnerPolicyApplied ?? derived.noWinnerPolicyApplied,
  };
}

function openConfirmModal({
  title,
  detailLabel = "",
  detailValue = "",
  warning,
  confirmLabel,
  danger = false,
  onConfirm,
}) {
  const modal = $("confirm-modal");
  if (!modal) {
    if (typeof onConfirm === "function") onConfirm();
    return;
  }

  $("confirm-modal-title").textContent = title;
  $("confirm-modal-event").textContent = state.event?.question || "—";

  const hasDetail = Boolean(detailLabel && detailValue);
  const detailRow = $("confirm-modal-detail-row");
  if (detailRow) detailRow.hidden = !hasDetail;
  if (hasDetail) {
    $("confirm-modal-detail-label").textContent = detailLabel;
    $("confirm-modal-detail").textContent = detailValue;
  }

  $("confirm-modal-warning").textContent = warning;

  const proceedBtn = $("confirm-modal-proceed");
  proceedBtn.textContent = confirmLabel;
  proceedBtn.className = danger ? "btn btn--primary evd-danger-fill" : "btn btn--primary";

  pendingAction = onConfirm;
  if (typeof modal.showModal === "function") {
    modal.showModal();
  } else {
    modal.setAttribute("open", "");
  }
}

function closeConfirmModal() {
  pendingAction = null;
  const modal = $("confirm-modal");
  if (!modal) return;
  if (typeof modal.close === "function" && modal.open) {
    modal.close();
  } else {
    modal.removeAttribute("open");
  }
}

function renderSummary() {
  const e = state.event;
  $("ev-question").textContent = e.question;
  $("ev-status-pill").replaceChildren(statusPill(e));

  const desc = $("ev-description");
  desc.textContent = e.description || "";
  desc.hidden = !e.description;

  const parts = [];
  if (e.createdAt) parts.push(`Created ${formatDate(e.createdAt)}`);
  if (e.closesAt) parts.push(`Closes ${formatDateTime(e.closesAt)}`);
  $("ev-meta").textContent = parts.join(" · ");

  $("ev-pool-meta").textContent = `Total pool ${formatPoints(e.totalPoolPoints)} · ${e.options.length} options`;

  const cancelNote = $("ev-cancel-reason");
  if (e.status === "CANCELLED" && e.cancelReason) {
    cancelNote.textContent = `Cancellation reason: ${e.cancelReason}`;
    cancelNote.hidden = false;
  } else {
    cancelNote.hidden = true;
  }
}

function renderOptions() {
  const e = state.event;
  const totalPool = Number(e.totalPoolPoints) || 0;
  const canPick = e.status === "CLOSED" && !state.busy;

  $("pool-hint").textContent =
    e.status === "CLOSED"
      ? "Tap an option card below to select the winner, then click Resolve event."
      : e.status === "OPEN"
        ? "Close betting first before resolving a winning option."
        : "";

  const rows = e.options.map((opt) => {
    const pool = Number(opt.poolPoints ?? (Number(opt.seedPoints || 0) + Number(opt.stakedPoints || 0)));
    const pct = totalPool > 0 ? Math.round((pool / totalPool) * 100) : 0;
    const isWinner = e.status === "RESOLVED" && e.winningOptionId === opt.id;
    const isSelected = state.selectedOptionId === opt.id;

    const row = document.createElement("label");
    row.className = `evd-opt-row ${canPick ? "evd-opt-row--selectable" : "evd-opt-row--locked"}`;
    if (isSelected && !isWinner) row.classList.add("evd-opt-row--selected");
    if (isWinner) row.classList.add("evd-opt-row--winner");

    const radio = document.createElement("input");
    radio.type = "radio";
    radio.name = "winningOption";
    radio.className = "evd-opt-radio";
    radio.value = opt.id;
    radio.checked = isWinner || isSelected;
    radio.disabled = !canPick;
    radio.addEventListener("change", () => {
      state.selectedOptionId = opt.id;
      state.choosingWinner = true;
      renderOptions();
      renderManagement();
    });

    const labelBox = document.createElement("span");
    labelBox.className = "evd-opt-label";
    labelBox.textContent = opt.label;
    if (isWinner) {
      const tag = document.createElement("span");
      tag.className = "evd-opt-winner-tag";
      tag.textContent = "Winner";
      labelBox.append(tag);
    }

    const ap = document.createElement("span");
    ap.className = "evd-opt-ap";
    ap.textContent = formatPoints(pool);

    const track = document.createElement("div");
    track.className = "evd-bar-track";
    const fill = document.createElement("div");
    fill.className = "evd-bar-fill";
    fill.style.width = `${Math.max(0, Math.min(100, pct))}%`;
    track.append(fill);

    const pctEl = document.createElement("span");
    pctEl.className = "evd-opt-pct";
    pctEl.textContent = `${pct}%`;

    row.append(radio, labelBox, ap, track, pctEl);
    return row;
  });

  $("options-pool").replaceChildren(...rows);
}

function renderSettlement() {
  const card = $("settlement-card");
  if (!card) return;
  const s = resolveSettlementData();
  if (!s) {
    card.hidden = true;
    return;
  }

  const items = [
    ["Winners", String(s.winners ?? 0)],
    ["Losers", String(s.losers ?? 0)],
    ["Refunded", String(s.refunded ?? 0)],
    ["Points paid out", formatPoints(s.pointsPaidOut ?? 0)],
    ["Returned to fund", formatPoints(s.pointsReturnedToFund ?? 0)],
  ];

  const nodes = items.map(([label, val]) => {
    const box = document.createElement("div");
    box.className = "evd-stat";
    const dt = document.createElement("dt");
    dt.textContent = label;
    const dd = document.createElement("dd");
    dd.textContent = val;
    box.append(dt, dd);
    return box;
  });

  $("settlement-grid").replaceChildren(...nodes);

  const policyNote = $("settlement-policy-note");
  if (s.noWinnerPolicyApplied) {
    policyNote.textContent = `No-winner policy applied: ${s.noWinnerPolicyApplied}`;
    policyNote.hidden = false;
  } else {
    policyNote.hidden = true;
  }

  card.hidden = false;
}

function renderManagement() {
  const e = state.event;
  const terminal = e.status === "RESOLVED" || e.status === "CANCELLED";

  $("close-btn").hidden = e.status !== "OPEN";
  $("close-btn").disabled = state.busy;

  $("choose-btn").hidden = terminal;
  $("choose-btn").disabled = state.busy || e.status !== "CLOSED";

  $("resolve-btn").hidden = terminal;
  $("resolve-btn").disabled = state.busy || e.status !== "CLOSED" || !state.selectedOptionId;

  $("cancel-toggle-btn").hidden = terminal;
  $("cancel-toggle-btn").disabled = state.busy;

  if (terminal) {
    $("cancel-form").hidden = true;
    $("mgmt-note").textContent =
      e.status === "RESOLVED"
        ? "This event has been resolved and settled."
        : "This event has been cancelled and all bets were refunded.";
  } else if (e.status === "OPEN") {
    $("mgmt-note").textContent =
      "Close betting first before choosing a winning option and resolving payouts.";
  } else {
    $("mgmt-note").textContent =
      "Note: once resolved, points are distributed to winners and this can't be undone.";
  }
}

function renderBets() {
  const tbody = $("bets-tbody");
  const rows = state.bets.map((b) => {
    const tr = document.createElement("tr");

    const cells = [
      b.farmerUserId || "—",
      b.optionLabel || b.optionId || "—",
      formatPoints(b.stakePoints),
      b.lockedMultiplier ? `${b.lockedMultiplier}x` : "—",
      b.backingPoints != null ? formatPoints(b.backingPoints) : "—",
      b.status || "—",
    ];

    cells.forEach((text) => {
      const td = document.createElement("td");
      td.textContent = text;
      tr.append(td);
    });
    return tr;
  });

  tbody.replaceChildren(...rows);
  $("bets-table-wrap").hidden = state.bets.length === 0;
  $("bets-more-wrap").hidden = !state.betsNextCursor;
}

async function syncAllBetsForSettlement() {
  if (!state.eventId) return;
  try {
    const all = [];
    let cursor;
    do {
      const res = await listEventBets(state.eventId, { limit: 100, status: "ALL", cursor });
      all.push(...(res.bets || []));
      cursor = res.nextCursor ?? null;
    } while (cursor);
    state.allBetsCache = all;
    if (state.event) renderSettlement();
  } catch {
    // Non-blocking fallback
  }
}

async function loadBets(reset = true) {
  if (!state.eventId || state.betsLoading) return;
  state.betsLoading = true;
  $("bets-state").textContent = "Loading bets…";

  try {
    const res = await listEventBets(state.eventId, {
      limit: 10,
      status: state.betsStatus,
      cursor: reset ? undefined : state.betsNextCursor,
    });
    const seen = new Set(reset ? [] : state.bets.map((b) => b.id));
    const fresh = (res.bets || []).filter((b) => !seen.has(b.id));
    state.bets = reset ? fresh : [...state.bets, ...fresh];
    state.betsNextCursor = res.nextCursor ?? null;

    if (state.betsStatus === "ALL" && !state.betsNextCursor) {
      state.allBetsCache = [...state.bets];
    }

    $("bets-state").textContent = state.bets.length ? "" : "No bets placed on this event yet.";
  } catch (err) {
    $("bets-state").textContent = err?.message || "Could not load bets.";
  }

  state.betsLoading = false;
  renderBets();
  if (state.event?.status === "RESOLVED") renderSettlement();
}

async function loadEvent() {
  if (!state.eventId) {
    $("page-state").textContent = "Missing event ID in URL.";
    return;
  }

  $("page-retry").hidden = true;
  $("page-state").textContent = "Loading event details…";

  try {
    const ev = await getEvent(state.eventId);
    state.event = ev;
    if (ev.settlement) state.settlement = ev.settlement;
    if (ev.winningOptionId) state.selectedOptionId = ev.winningOptionId;
    $("page-state").textContent = "";
    $("event-detail-wrap").hidden = false;

    renderSummary();
    renderOptions();
    renderSettlement();
    renderManagement();

    if (ev.status === "RESOLVED") {
      await syncAllBetsForSettlement();
    }
  } catch (err) {
    $("page-state").textContent = err?.message || "Could not load event details.";
    $("page-retry").hidden = false;
  }
}

function handleCloseEvent() {
  if (state.busy || !state.event || state.event.status !== "OPEN") return;

  openConfirmModal({
    title: "Close betting for this event?",
    warning: "Farmers will no longer be able to place predictions once betting is closed.",
    confirmLabel: "Close betting",
    onConfirm: async () => {
      state.busy = true;
      setBanner(null, "");
      renderManagement();

      try {
        const updated = await closeEvent(state.eventId);
        state.event = updated?.id ? updated : await getEvent(state.eventId);
        setBanner("success", "Betting closed. Tap a winning option card to resolve this event.");
      } catch (err) {
        setBanner(
          "error",
          err?.code === "CONFLICT"
            ? "Event is already closed or resolved."
            : err?.message || "Could not close event."
        );
      }

      state.busy = false;
      renderSummary();
      renderOptions();
      renderManagement();
    },
  });
}

function handleResolveEvent() {
  if (state.busy || !state.event || state.event.status !== "CLOSED" || !state.selectedOptionId) return;

  const chosen = state.event.options.find((o) => o.id === state.selectedOptionId);
  openConfirmModal({
    title: "Resolve event & distribute points?",
    detailLabel: "Winning option",
    detailValue: chosen?.label || state.selectedOptionId,
    warning: "Points will be distributed immediately to winners. This action cannot be undone.",
    confirmLabel: "Resolve event",
    onConfirm: async () => {
      state.busy = true;
      setBanner(null, "");
      renderManagement();

      try {
        const res = await resolveEvent(state.eventId, state.selectedOptionId);
        state.settlement = res?.settlement ?? null;
        state.event = res?.event?.id ? res.event : await getEvent(state.eventId);
        setBanner("success", "Event resolved and payouts settled.");
        await Promise.all([loadBets(true), syncAllBetsForSettlement()]);
      } catch (err) {
        const msg =
          err?.code === "CONFLICT"
            ? "This event is already resolved."
            : err?.message || "Could not resolve event.";
        setBanner("error", msg);
      }

      state.busy = false;
      renderSummary();
      renderOptions();
      renderSettlement();
      renderManagement();
    },
  });
}

function handleCancelSubmit(e) {
  e.preventDefault();
  if (state.busy || !state.event) return;

  const reason = $("cancel-reason-input").value.trim();
  const errEl = $("err-cancel-reason");
  if (reason.length < 3 || reason.length > 200) {
    errEl.textContent = "Cancellation reason must be between 3 and 200 characters.";
    errEl.hidden = false;
    return;
  }
  errEl.textContent = "";
  errEl.hidden = true;

  openConfirmModal({
    title: "Cancel event & refund bets?",
    detailLabel: "Reason",
    detailValue: reason,
    warning: "All active predictions on this event will be refunded. This action cannot be undone.",
    confirmLabel: "Cancel event",
    danger: true,
    onConfirm: async () => {
      state.busy = true;
      setBanner(null, "");
      renderManagement();

      try {
        const res = await cancelEvent(state.eventId, reason);
        state.event = res?.event?.id ? res.event : await getEvent(state.eventId);
        $("cancel-form").hidden = true;
        setBanner("success", "Event cancelled and all bets refunded.");
        await loadBets(true);
      } catch (err) {
        const msg =
          err?.code === "CONFLICT"
            ? "This event is already resolved or cancelled."
            : err?.message || "Could not cancel event.";
        setBanner("error", msg);
      }

      state.busy = false;
      renderSummary();
      renderOptions();
      renderManagement();
    },
  });
}

function bind() {
  $("page-retry-btn")?.addEventListener("click", () => {
    loadEvent();
    loadBets(true);
  });

  $("close-btn")?.addEventListener("click", handleCloseEvent);

  $("choose-btn")?.addEventListener("click", () => {
    if (!state.event || state.event.status !== "CLOSED") return;
    state.choosingWinner = true;
    $("pool-card")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    const firstRadio = document.querySelector(".evd-opt-radio");
    if (firstRadio) firstRadio.focus();
  });

  $("resolve-btn")?.addEventListener("click", handleResolveEvent);

  $("cancel-toggle-btn")?.addEventListener("click", () => {
    const form = $("cancel-form");
    if (!form) return;
    form.hidden = !form.hidden;
    if (!form.hidden) $("cancel-reason-input")?.focus();
  });

  $("cancel-abort-btn")?.addEventListener("click", () => {
    const form = $("cancel-form");
    if (form) form.hidden = true;
    const errEl = $("err-cancel-reason");
    if (errEl) {
      errEl.textContent = "";
      errEl.hidden = true;
    }
  });

  $("cancel-form")?.addEventListener("submit", handleCancelSubmit);

  $("confirm-modal-proceed")?.addEventListener("click", async () => {
    const fn = pendingAction;
    closeConfirmModal();
    if (typeof fn === "function") await fn();
  });

  $("confirm-modal-cancel")?.addEventListener("click", closeConfirmModal);
  $("confirm-modal")?.addEventListener("click", (e) => {
    if (e.target === $("confirm-modal")) closeConfirmModal();
  });

  $("bets-status-filter")?.addEventListener("change", (e) => {
    state.betsStatus = e.target.value;
    loadBets(true);
  });

  $("bets-more-btn")?.addEventListener("click", () => loadBets(false));
}

function init() {
  if (!requireRole("MODERATOR")) return;
  mountModShell("events");
  bind();
  loadEvent();
  loadBets(true);
}

init();