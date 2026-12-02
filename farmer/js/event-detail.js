// farmer/js/event-detail.js: page lifecycle: guard -> state -> load -> render -> bind
import { requireRole } from "../../shared/js/auth.js";
import { mountFarmerShell } from "../../shared/js/ui/farmer-shell.js";
import { formatDate, formatDateTime, formatPoints } from "../../shared/js/format.js";
import { eventPill } from "../../shared/js/status.js";
import { getEvent, placeBet, listMyBets } from "../../client-api/prediction.api.js";
import { newIdempotencyKey, toFieldErrors } from "../../shared/js/http.js";
import { mountAiBrief } from "./ai-brief.js";

const $ = (id) => document.getElementById(id);
const STAKE_RE = /^\d+$/; // whole points only (format check, not money math)
const eventId = new URLSearchParams(location.search).get("id");

// 1. STATE
const state = {
  event: null,          // server answer, odds are never calculated here
  myPrediction: null,   // existing or newly placed prediction on this event for receipt view
  optionId: "", stake: "",
  loading: true, error: "", canRetry: false, quoteError: "",
  key: null,            // Idempotency-Key, made when the sheet opens
  submitting: false,    // double-click guard
  stale: false,         // set when the server says the event closed: reload it when the sheet closes
};
let quoteTimer;
let quoteSeq = 0;       // ignores stale quotes when the farmer types fast

function formatTicketNo(prediction) {
  const raw = String(prediction?.id || "");
  const digits = raw.replace(/\D/g, "").slice(-4).padStart(4, "0");
  return `HP-${digits}`;
}

// 2. LOAD
async function loadMyEventPrediction() {
  try {
    const res = await listMyBets({ limit: 50, status: "ALL" });
    const rows = res?.bets ?? res?.predictions ?? [];
    const match = rows.find((p) => p.eventId === eventId) ?? null;
    if (match) {
      state.myPrediction = match;
      renderReceiptButton();
    }
  } catch {
    // Non-blocking: receipt button simply stays hidden if predictions list fails
  }
}

async function load() {
  state.loading = true;
  state.error = "";
  renderPage();
  try {
    state.event = await getEvent(eventId);
    loadMyEventPrediction();
  } catch (err) {
    const gone = err.code === "NOT_FOUND" || err.code === "VALIDATION_ERROR" || err.code === "BAD_REQUEST";
    state.error = gone ? "We couldn't find this event." : err.message || "Could not load this event.";
    state.canRetry = !gone;
  }
  state.loading = false;
  renderPage();
}

// Live quote: re-ask the server for the odds at this stake (debounced, stale-guarded)
function scheduleQuote() {
  clearTimeout(quoteTimer);
  const mine = ++quoteSeq;
  state.quoteError = "";
  renderForm();
  if (!state.event.predictionOpen && !state.event.bettingOpen) return;
  const openForPredictions = state.event.bettingOpen;
  if (!openForPredictions || !stakeOk() || Number(state.stake.trim()) === state.event.quotedStake) return;
  quoteTimer = setTimeout(async () => {
    try {
      const ev = await getEvent(eventId, { stake: Number(state.stake.trim()) });
      if (mine !== quoteSeq) return; // stale answer
      state.event = ev;
      renderOptions();
    } catch (err) {
      if (mine !== quoteSeq) return;
      state.quoteError = err.message || "Could not update the odds.";
    }
    renderForm();
  }, 300);
}

// 3. HELPERS (UI hints only: the server enforces every limit)
function stakeError() {
  const s = state.stake.trim();
  if (!s) return "";
  if (!STAKE_RE.test(s) || Number(s) < 1) return "Enter a whole number of points, 1 or more.";
  if (Number(s) > state.event.maxBetPoints) return `The most you can stake is ${formatPoints(state.event.maxBetPoints)}.`;
  return "";
}
const stakeOk = () => state.stake.trim() !== "" && stakeError() === "";

function renderReceiptButton() {
  const btn = $("view-receipt-btn");
  if (!btn) return;
  btn.hidden = !state.myPrediction;
}

function renderQuote(quoteEl, { opt, current, stakeNum }) {
  quoteEl.replaceChildren();
  quoteEl.classList.remove("quote--error");

  if (state.quoteError) {
    quoteEl.classList.add("quote--error");
    const msg = document.createElement("span");
    msg.className = "quote__placeholder";
    msg.textContent = state.quoteError;
    quoteEl.append(msg);
    return;
  }

  if (!opt || !stakeOk()) {
    const msg = document.createElement("span");
    msg.className = "quote__placeholder";
    msg.textContent = "Choose an outcome and enter a stake to see the payout.";
    quoteEl.append(msg);
    return;
  }

  if (!current) {
    const msg = document.createElement("span");
    msg.className = "quote__placeholder";
    msg.textContent = "Updating odds…";
    quoteEl.append(msg);
    return;
  }

  const label = document.createElement("span");
  label.className = "quote__label";
  label.textContent = "Estimated payout";

  const amount = document.createElement("strong");
  amount.className = "quote__amount";
  amount.textContent = formatPoints(opt.potentialPayoutPoints);

  const meta = document.createElement("span");
  meta.className = "quote__meta";
  meta.textContent = `${opt.multiplier}x odds · on ${formatPoints(stakeNum)} stake`;

  quoteEl.append(label, amount, meta);
}

// 4. RENDER (user text only through textContent)
function renderPage() {
  $("state-msg").textContent = state.loading ? "Loading…" : state.error;
  $("retry-btn").hidden = state.loading || !state.error || !state.canRetry;
  const e = state.event;
  $("event-body").hidden = !e;
  if (!e) return;
  $("event-body").classList.add("enter-fade");
  $("q-pill").replaceChildren(eventPill(e));
  $("q-closes").textContent = `${e.bettingOpen ? "Closes" : "Closed"} ${formatDateTime(e.closesAt)}`;
  $("q-text").textContent = e.question;
  $("q-desc").textContent = e.description ?? "";
  $("q-desc").hidden = !e.description;
  $("q-pool").textContent = `Total pool ${formatPoints(e.totalPoolPoints)}`;

  const winOpt = e.winningOptionId ? e.options.find((o) => o.id === e.winningOptionId) : null;
  const banner = $("banner");
  const msg = e.bettingOpen ? "" :
    e.status === "RESOLVED"
      ? `This event is closed. No more predictions.${winOpt ? ` Result: ${winOpt.label}.` : ""}`
      : e.status === "CANCELLED"
        ? "This event was cancelled. Predictions were refunded."
        : "This event is closed. No more predictions.";
  banner.textContent = msg;
  banner.hidden = !msg;

  renderReceiptButton();
  renderOptions();
  renderForm();
}

function optionRow(o) {
  const e = state.event;
  const row = document.createElement("label");
  row.className = `opt${e.bettingOpen ? " tap-card" : " opt--locked"}${o.id === state.optionId ? " opt--selected" : ""}`;
  const input = document.createElement("input");
  input.type = "radio"; input.name = "option"; input.value = o.id;
  input.className = "opt__radio";
  input.checked = o.id === state.optionId;
  input.disabled = !e.bettingOpen;
  const name = document.createElement("span");
  name.className = "opt__label";
  name.textContent = o.label;
  const mult = document.createElement("span");
  mult.className = "opt__mult";
  mult.textContent = `${o.multiplier}x`; // string from the server, shown as received
  const meta = document.createElement("span");
  meta.className = "opt__meta text-muted";
  meta.textContent = e.bettingOpen
    ? `Pays ${formatPoints(o.potentialPayoutPoints)} on a ${formatPoints(e.quotedStake)} stake`
    : `Pool ${formatPoints(o.poolPoints)}`;
  if (e.winningOptionId === o.id) {
    const win = document.createElement("span");
    win.className = "pill pill--success";
    win.textContent = "Winner"; // text, never colour alone
    meta.append(" ", win);
  }
  row.append(input, name, mult, meta);
  return row;
}

function renderOptions() {
  $("options").replaceChildren(...state.event.options.map(optionRow));
}

function renderForm() {
  const e = state.event;
  $("prediction-form").hidden = !e.bettingOpen;
  const err = stakeError();
  $("stake-error").textContent = err;
  $("stake-error").hidden = !err;
  $("stake").classList.toggle("field__input--error", Boolean(err));
  $("max-hint").textContent = `Maximum ${formatPoints(e.maxBetPoints)} per prediction.`;
  const opt = e.options.find((o) => o.id === state.optionId);
  const stakeNum = Number(state.stake.trim());
  const current = stakeOk() && e.quotedStake === stakeNum; // quote matches the typed stake
  renderQuote($("quote"), { opt, current, stakeNum });
  $("review-btn").disabled = !(e.bettingOpen && opt && current);
}

// Selecting an option only toggles classes: rebuilding the radios would drop keyboard focus.
function markSelected() {
  document.querySelectorAll(".opt").forEach((row) =>
    row.classList.toggle("opt--selected", row.querySelector("input").checked));
}

// 6. REVIEW SHEET + PREDICTION TICKET + SUBMIT
function openReview() {
  const e = state.event;
  const opt = e.options.find((o) => o.id === state.optionId);
  state.key = newIdempotencyKey(); // new action, new key. A retry inside this sheet reuses it.
  $("m-event").textContent = e.question;
  $("m-option").textContent = opt.label;
  $("m-stake").textContent = formatPoints(Number(state.stake.trim()));
  $("m-mult").textContent = `${opt.multiplier}x`;               // preview only, may still move
  $("m-payout").textContent = formatPoints(opt.potentialPayoutPoints);
  $("m-error").hidden = true;
  $("m-review").hidden = false;
  $("m-done").hidden = true;
  $("review-modal").showModal();
}

function showDone(prediction) {
  state.myPrediction = { ...prediction, question: prediction.question || state.event?.question || "" };
  renderReceiptButton();

  // FINAL numbers come from the response, never from the preview
  $("d-ticket-no").textContent = formatTicketNo(prediction);
  $("d-event").textContent = state.myPrediction.question || "—";
  $("d-option").textContent = prediction.optionLabel;
  $("d-stake").textContent = formatPoints(prediction.stakePoints);
  $("d-mult").textContent = `${prediction.lockedMultiplier}x`;
  $("d-payout").textContent = formatPoints(prediction.potentialPayoutPoints);
  $("d-date").textContent = formatDate(prediction.createdAt || new Date().toISOString());
  $("m-review").hidden = true;
  $("m-done").hidden = false;
  // reset the form, drop any quote still in flight, then refresh the odds quietly
  clearTimeout(quoteTimer); quoteSeq++;
  state.optionId = ""; state.stake = ""; $("stake").value = "";
  getEvent(eventId).then((ev) => { state.event = ev; renderOptions(); renderForm(); }).catch(() => {});
}

function openTicketModal() {
  const prediction = state.myPrediction;
  const modal = $("ticket-modal");
  if (!prediction || !modal) return;

  $("tk-no").textContent = formatTicketNo(prediction);
  $("tk-event").textContent = prediction.question || state.event?.question || "—";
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
  $("tk-date").textContent = prediction.createdAt ? formatDate(prediction.createdAt) : "—";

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

async function confirmSubmit() {
  if (state.submitting) return;
  state.submitting = true;
  $("m-confirm").disabled = true;
  $("m-edit").disabled = true; // no closing the sheet mid-request
  $("m-confirm").textContent = "Submitting…";
  try {
    const res = await placeBet(eventId, { optionId: state.optionId, stakePoints: Number(state.stake.trim()) }, state.key);
    const created = res?.bet ?? res?.prediction ?? res;
    showDone(created); // a replayed: true answer is success too
  } catch (err) {
    const f = err.code === "VALIDATION_ERROR" ? toFieldErrors(err.details ?? []) : {};
    if (err.code === "EVENT_NOT_OPEN" || err.code === "EVENT_CLOSED") state.stale = true;
    const m = $("m-error");
    m.textContent = f.stakePoints ?? f.optionId ?? (err.code === "RETRY_LATER" ? "The server is busy. Please press Confirm again." : err.message);
    m.hidden = false;
  } finally {
    state.submitting = false;
    $("m-confirm").disabled = false;
    $("m-edit").disabled = false;
    $("m-confirm").textContent = "Confirm prediction";
  }
}

function closeSheet() {
  $("review-modal").close();
  if (state.stale) { state.stale = false; load(); } // the event closed meanwhile: show the real state
}

// 5. BIND
function bind() {
  $("options").addEventListener("change", (ev) => {
    if (ev.target.name !== "option") return;
    state.optionId = ev.target.value;
    markSelected();
    renderForm();
  });
  $("stake").addEventListener("input", (ev) => { state.stake = ev.target.value; scheduleQuote(); });
  $("review-btn").addEventListener("click", openReview);
  $("m-confirm").addEventListener("click", confirmSubmit);
  $("m-edit").addEventListener("click", closeSheet);
  $("done-x")?.addEventListener("click", closeSheet);
  $("done-close")?.addEventListener("click", closeSheet);
  $("review-modal").addEventListener("cancel", (ev) => {
    if (!$("m-done").hidden) return closeSheet();
    ev.preventDefault(); // Esc must not close mid-review
  });
  $("view-receipt-btn")?.addEventListener("click", openTicketModal);
  $("ticket-x")?.addEventListener("click", closeTicketModal);
  $("ticket-close")?.addEventListener("click", closeTicketModal);
  $("ticket-modal")?.addEventListener("click", (ev) => {
    if (ev.target === $("ticket-modal")) closeTicketModal();
  });
  $("retry-btn").addEventListener("click", load);
}

function init() {
  if (!requireRole("FARMER")) return;
  mountFarmerShell("events");
  bind();
  if (!eventId) {
    state.loading = false;
    state.error = "We couldn't find this event.";
    return renderPage();
  }
  // A function, because state.event is still null here: it is read when the farmer clicks Generate.
  mountAiBrief(eventId, () => {
    const e = state.event;
    return e && { question: e.question, description: e.description, options: e.options.map((o) => o.label), closesAt: e.closesAt };
  });
  load();
}

init();