// predictions.js: "My predictions" (wireframe 12 row). Same pattern as orders.js.
import { requireRole } from "../../shared/js/auth.js";
import { mountFarmerShell } from "../../shared/js/ui/farmer-shell.js";
import { formatDateTime, formatPoints } from "../../shared/js/format.js";
import { betPill } from "../../shared/js/status.js";
import { listMyBets } from "../../client-api/prediction.api.js";

const $ = (id) => document.getElementById(id);
const state = { predictions: [], nextCursor: null, loadingMore: false, initialPainted: false };

function textEl(tag, className, text) {
  const n = document.createElement(tag);
  n.className = className;
  n.textContent = text; // server text: textContent only
  return n;
}

function formatTicketNo(prediction) {
  const raw = String(prediction?.id || "");
  const digits = raw.replace(/\D/g, "").slice(-4).padStart(4, "0");
  return `HP-${digits}`;
}

function openTicketModal(prediction) {
  const modal = $("ticket-modal");
  if (!modal) return;

  $("tk-no").textContent = formatTicketNo(prediction);
  $("tk-event").textContent = prediction.question || "—";
  $("tk-pick").textContent = prediction.optionLabel || prediction.optionId || "—";
  $("tk-stake").textContent = formatPoints(prediction.stakePoints);

  const isWon = prediction.status === "WON";
  const isLost = prediction.status === "LOST";
  const isRefunded = prediction.status === "REFUNDED";
  const payoutVal = isWon
    ? (prediction.payoutPoints ?? prediction.potentialPayoutPoints ?? 0)
    : isRefunded
      ? (prediction.payoutPoints ?? prediction.stakePoints ?? 0)
      : (prediction.potentialPayoutPoints ?? 0);

  $("tk-payout-label").textContent = isWon ? "Payout" : isRefunded ? "Refunded" : "Potential payout";
  $("tk-payout").textContent = formatPoints(payoutVal);
  $("tk-date").textContent = prediction.createdAt ? formatDateTime(prediction.createdAt) : "—";

  const banner = $("ticket-outcome");
  if (isWon) {
    const netGain = Math.max(0, Number(payoutVal) - Number(prediction.stakePoints || 0));
    banner.className = "alert banner--success";
    banner.textContent = `You won +${formatPoints(netGain)}`;
    banner.hidden = false;
  } else if (isLost) {
    banner.className = "alert banner--error";
    banner.textContent = `You lost −${formatPoints(prediction.stakePoints)}`;
    banner.hidden = false;
  } else if (isRefunded) {
    banner.className = "alert alert--warning";
    banner.textContent = `Stake refunded (${formatPoints(prediction.stakePoints)})`;
    banner.hidden = false;
  } else {
    banner.textContent = "";
    banner.hidden = true;
  }

  if (typeof modal.showModal === "function") {
    if (!modal.open) modal.showModal();
  } else {
    modal.setAttribute("open", "");
  }
}

function closeTicketModal() {
  const modal = $("ticket-modal");
  if (!modal) return;
  if (typeof modal.close === "function" && modal.open) modal.close();
  else modal.removeAttribute("open");
}

function predictionCard(p, index, animate = false) {
  const card = document.createElement("button");
  card.type = "button";
  card.className = `card status-card card--interactive tap-card${animate ? " enter-fade" : ""}`;
  if (animate) {
    card.style.animationDelay = `${Math.min(index, 7) * 25}ms`;
  }
  card.style.width = "100%";
  card.style.textAlign = "left";
  card.style.font = "inherit";
  card.style.color = "inherit";
  card.append(
    textEl("span", "status-card__title", `${formatTicketNo(p)} · ${p.question}`),
    betPill(p.status), // the pill always carries text
    textEl("span", "status-card__meta text-muted", `${p.optionLabel} · Stake ${formatPoints(p.stakePoints)}`),
    // LOCKED values from the prediction itself. Never the event's current odds.
    textEl("span", "status-card__meta text-muted", `Locked odds ${p.lockedMultiplier}x · Potential ${formatPoints(p.potentialPayoutPoints)}`),
    textEl("span", "status-card__meta text-muted", formatDateTime(p.createdAt))
  );
  card.addEventListener("click", () => openTicketModal(p));
  return card;
}

function renderPredictions({ animate = false } = {}) {
  const shouldAnimate = animate || !state.initialPainted;
  if (state.predictions.length > 0) {
    state.initialPainted = true;
  }
  $("prediction-list").replaceChildren(
    ...state.predictions.map((p, i) => predictionCard(p, i, shouldAnimate)),
  );
  $("more-wrap").hidden = !state.nextCursor;
}

async function loadPredictions(reset = true) {
  if (state.loadingMore) return;
  state.loadingMore = true;
  $("retry-btn").hidden = true;
  $("empty-state").hidden = true;
  $("list-state").textContent = "Loading…";
  try {
    const res = await listMyBets({ limit: 10, cursor: reset ? undefined : state.nextCursor });
    const rows = res?.bets ?? res?.predictions ?? [];
    // skip rows already shown (a new prediction shifts the cursor and repeats a row)
    const seen = new Set(reset ? [] : state.predictions.map((p) => p.id));
    state.predictions = reset ? rows : [...state.predictions, ...rows.filter((p) => !seen.has(p.id))];
    state.nextCursor = res.nextCursor;
    $("list-state").textContent = "";
    $("empty-state").hidden = state.predictions.length > 0;
  } catch (err) {
    $("list-state").textContent = err.message || "Could not load predictions.";
    $("retry-btn").hidden = false;
  }
  state.loadingMore = false;
  renderPredictions({ animate: reset });
}

function bind() {
  $("more-btn").addEventListener("click", () => loadPredictions(false));
  $("retry-btn").addEventListener("click", () => loadPredictions(state.predictions.length === 0));
  $("ticket-x")?.addEventListener("click", closeTicketModal);
  $("ticket-close")?.addEventListener("click", closeTicketModal);
  $("ticket-modal")?.addEventListener("click", (ev) => {
    if (ev.target === $("ticket-modal")) closeTicketModal();
  });
}

function init() {
  if (!requireRole("FARMER")) return;
  mountFarmerShell("profile");
  bind();
  loadPredictions(true);
}

init();