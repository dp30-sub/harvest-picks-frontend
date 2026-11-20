// farmer/js/deposit.js: page lifecycle: guard -> state -> load -> render -> bind
import { requireRole } from "../../shared/js/auth.js";
import { newIdempotencyKey, toFieldErrors } from "../../shared/js/http.js";
import { mountFarmerShell } from "../../shared/js/ui/farmer-shell.js";
import { formatPoints, formatQuantity, formatDate } from "../../shared/js/format.js";
import { depositPill } from "../../shared/js/status.js";
import { listCrops } from "../../api/products.api.js";
import { estimateDeposit, submitDeposit, listMyDeposits } from "../../api/barter.api.js";

const $ = (id) => document.getElementById(id);
const QTY_RE = /^[1-9]\d{0,8}$/; // whole number, no leading zero, at most 9 digits

// 1. STATE: single source of truth for the page
const state = {
  crops: [], cropId: "", quantity: "",
  estimate: null,          // server answer, never calculated here
  deposits: [], nextCursor: null, loadingMore: false,
  key: null,               // Idempotency-Key, made when the sheet opens
  submitting: false,
};
let estimateTimer;
let estimateSeq = 0;       // ignores stale responses when the farmer types fast

// 2. LOAD
async function loadCrops() {
  try {
    state.crops = (await listCrops()).crops;
  } catch {
    $("crop").replaceChildren(new Option("Could not load crops", ""));
    return;
  }
  renderCrops();
}

async function loadDeposits(reset = true) {
  if (state.loadingMore) return;
  state.loadingMore = true;
  $("list-state").textContent = "Loading…";
  try {
    const res = await listMyDeposits({ cursor: reset ? undefined : state.nextCursor });
    // FIX B: skip rows already shown (a new deposit shifts the cursor and repeats a row)
    const seen = new Set(reset ? [] : state.deposits.map((d) => d.id));
    state.deposits = reset ? res.deposits : [...state.deposits, ...res.deposits.filter((d) => !seen.has(d.id))];
    state.nextCursor = res.nextCursor;
    $("list-state").textContent = state.deposits.length ? "" : "No deposits yet.";
  } catch (err) {
    $("list-state").textContent = err.message || "Could not load deposits.";
  }
  state.loadingMore = false;
  renderDeposits();
}

// 3. RENDER (user text only through textContent)
function renderCrops() {
  const sel = $("crop");
  sel.replaceChildren(new Option("Select a crop", ""));
  state.crops.forEach((c) => sel.add(new Option(c.name, c.id)));
  sel.disabled = false;
}

function renderEstimate(msg = "") {
  const e = state.estimate;
  $("estimate").textContent = e ? formatPoints(e.estimatedPoints) : "—";
  // "1 kg = 2 AP": both parts arrive from the server as strings, shown as received
  $("rate").textContent = e ? `1 ${e.unit} = ${e.pointsPerUnit} AP` : "";
  const note = msg || (e && !e.meetsMinimum ? "Too small: a deposit must be worth at least 1 point." : "");
  $("estimate-msg").textContent = note;
  $("estimate-msg").hidden = !note;
  $("review-btn").disabled = !(e && e.meetsMinimum);
}

function depositCard(d) {
  const card = document.createElement("div");
  card.className = "card status-card";
  const title = document.createElement("span");
  title.className = "status-card__title";
  title.textContent = `${d.cropName} · ${formatQuantity(d.quantity, d.unit)}`;
  const meta = document.createElement("span");
  meta.className = "status-card__meta text-muted";
  meta.textContent = formatDate(d.createdAt);
  card.append(title, depositPill(d.status), meta); // the pill always carries text
  if (d.status === "REJECTED" && d.rejectionReason) {
    const why = document.createElement("span");
    why.className = "status-card__meta text-muted";
    why.textContent = `Reason: ${d.rejectionReason}`;
    card.append(why);
  }
  return card;
}

function renderDeposits() {
  $("deposit-list").replaceChildren(...state.deposits.map(depositCard));
  $("more-wrap").hidden = !state.nextCursor;
}

// 4. LIVE ESTIMATE (debounced)
function scheduleEstimate() {
  clearTimeout(estimateTimer);
  estimateSeq++;            // FIX A: any request already in flight is now stale
  state.estimate = null;
  const q = state.quantity.trim();
  const err = $("qty-error");
  if (q && !QTY_RE.test(q)) {
    err.textContent = "Enter a whole number, like 25.";
    err.hidden = false;
    $("qty").classList.add("field__input--error");
    return renderEstimate();
  }
  err.hidden = true;
  $("qty").classList.remove("field__input--error");
  if (!state.cropId || !q || Number(q) <= 0) return renderEstimate();
  renderEstimate("Calculating…");
  const mine = ++estimateSeq;
  estimateTimer = setTimeout(async () => {
    try {
      const e = await estimateDeposit(state.cropId, q);
      if (mine !== estimateSeq) return; // stale answer
      state.estimate = e;
      renderEstimate();
    } catch (e) {
      if (mine !== estimateSeq) return;
      renderEstimate(e.message || "Could not estimate.");
    }
  }, 400);
}

// 5. REVIEW SHEET + SUBMIT
function openReview() {
  state.key = newIdempotencyKey(); // new action, new key. A retry inside this sheet reuses it.
  const crop = state.crops.find((c) => c.id === state.cropId);
  $("m-crop").textContent = crop.name;
  $("m-qty").textContent = formatQuantity(state.quantity.trim(), crop.unit);
  $("m-points").textContent = formatPoints(state.estimate.estimatedPoints);
  $("m-error").hidden = true;
  $("review-modal").showModal();
}

async function confirmSubmit() {
  if (state.submitting) return; // double-click guard
  state.submitting = true;
  $("m-confirm").disabled = true;
  $("m-edit").disabled = true;  // FIX D: no closing the sheet mid-request
  $("m-confirm").textContent = "Submitting…";
  try {
    const { deposit } = await submitDeposit({ cropId: state.cropId, quantity: state.quantity.trim() }, state.key);
    state.deposits.unshift(deposit); // PENDING: no points move until a moderator confirms
    $("list-state").textContent = "";
    renderDeposits();
    $("review-modal").close();
    resetForm();
  } catch (err) {
    const m = $("m-error");
    // err.code for logic, err.message for the farmer. RETRY_LATER was already retried once by http.js.
    // FIX C: details can be missing, so default to an empty list
    const field = err.code === "VALIDATION_ERROR" ? toFieldErrors(err.details ?? []).quantity : null;
    m.textContent = field ?? (err.code === "RETRY_LATER" ? "The server is busy. Please press Confirm again." : err.message);
    m.hidden = false;
  } finally {
    state.submitting = false;
    $("m-confirm").disabled = false;
    $("m-edit").disabled = false; // FIX D
    $("m-confirm").textContent = "Confirm deposit";
  }
}

function resetForm() {
  state.cropId = ""; state.quantity = ""; state.estimate = null;
  $("crop").value = ""; $("qty").value = ""; $("unit").textContent = "kg";
  renderEstimate();
}

// 6. BIND
function bind() {
  $("crop").addEventListener("change", (e) => {
    state.cropId = e.target.value;
    const crop = state.crops.find((c) => c.id === state.cropId);
    $("unit").textContent = crop ? crop.unit : "kg";
    scheduleEstimate();
  });
  $("qty").addEventListener("input", (e) => {
    const raw = e.target.value;
    const clean = raw.replace(/\D/g, "").replace(/^0+/, ""); // digits only, no leading zeros
    const stripped = raw.replace(/^0+(?=\d)/, "") !== clean;  // true if a non-digit was removed
    if (clean !== raw) e.target.value = clean;
    state.quantity = clean;
    scheduleEstimate();                                       // this hides the error when the value is valid...
    if (stripped) {                                           // ...so the notice is shown after it
      $("qty-error").textContent = "Whole numbers only.";
      $("qty-error").hidden = false;
      }
  });
  $("review-btn").addEventListener("click", openReview);
  $("m-edit").addEventListener("click", () => $("review-modal").close());
  $("m-confirm").addEventListener("click", confirmSubmit);
  $("more-btn").addEventListener("click", () => loadDeposits(false));
  $("review-modal").addEventListener("cancel", (e) => e.preventDefault()); // Esc must not close it
}

function init() {
  if (!requireRole("FARMER")) return;
  mountFarmerShell("home"); // wireframes 04 and 05 keep Home active
  bind();
  renderEstimate();
  Promise.allSettled([loadCrops(), loadDeposits(true)]);
}

init();