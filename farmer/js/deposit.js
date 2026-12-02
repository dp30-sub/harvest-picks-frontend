// farmer/js/deposit.js
import { requireRole } from "../../shared/js/auth.js";
import { mountFarmerShell } from "../../shared/js/ui/farmer-shell.js";
import { formatPoints, formatQuantity, formatRate, formatDate, formatDateTime } from "../../shared/js/format.js";
import { depositPill, shortId } from "../../shared/js/status.js";
import { newIdempotencyKey } from "../../shared/js/http.js";
import { listCrops } from "../../client-api/products.api.js";
import { estimateDeposit, submitDeposit, listMyDeposits } from "../../client-api/barter.api.js";

const $ = (id) => document.getElementById(id);
const ESTIMATE_DEBOUNCE_MS = 200;

function setText(id, text) {
  const el = $(id);
  if (el) el.textContent = text;
}

const state = {
  crops: [],
  selectedCrop: null,
  estimate: null,
  deposits: [],
  nextCursor: null,
  loadingMore: false,
  submitKey: null,
  submitting: false,
  estimateTimer: null,
  estimateSeq: 0,
  initialPainted: false,
};

function closeCropMenu() {
  const trigger = $("crop-trigger");
  const menu = $("crop-menu");
  if (!trigger || !menu) return;
  menu.hidden = true;
  trigger.setAttribute("aria-expanded", "false");
}

function selectCropById(id) {
  state.selectedCrop = state.crops.find((c) => String(c.id) === String(id)) || null;
  setText("crop-value", state.selectedCrop ? state.selectedCrop.name : "Select a crop…");
  document.querySelectorAll("#crop-menu .crop-select__opt").forEach((el) => {
    el.setAttribute("aria-selected", String(el.dataset.id === String(id)));
  });
  closeCropMenu();
  resetSubmitKey();
  syncUnit();
  scheduleEstimate();
}

function renderCrops() {
  const trigger = $("crop-trigger");
  const menu = $("crop-menu");
  if (!trigger || !menu) return;

  menu.replaceChildren();
  if (!state.crops.length) {
    setText("crop-value", "No crops available");
    trigger.disabled = true;
    return;
  }

  setText("crop-value", state.selectedCrop ? state.selectedCrop.name : "Select a crop…");
  for (const crop of state.crops) {
    const li = document.createElement("li");
    li.className = "crop-select__opt";
    li.role = "option";
    li.dataset.id = String(crop.id);
    li.setAttribute("aria-selected", String(state.selectedCrop?.id === crop.id));
    li.textContent = crop.name;
    li.addEventListener("click", () => selectCropById(crop.id));
    menu.append(li);
  }
  trigger.disabled = false;
}

function syncUnit() {
  const crop = state.selectedCrop;
  setText("unit", crop?.unit || "kg");
}

function setEstimateState({ amount = "—", rate = "", message = "", canReview = false }) {
  setText("estimate", amount);
  setText("rate", rate);
  const msgEl = $("estimate-msg");
  if (msgEl) {
    msgEl.textContent = message;
    msgEl.hidden = !message;
  }
  const btn = $("review-btn");
  if (btn) btn.disabled = !canReview;
}

function setQtyError(message = "") {
  const errEl = $("qty-error");
  if (!errEl) return;
  errEl.textContent = message;
  errEl.hidden = !message;
}

function resetSubmitKey() {
  state.submitKey = null;
}

async function runEstimate(crop, qty, rateText, seq) {
  setEstimateState({ amount: "…", rate: rateText, canReview: false });

  try {
    const est = await estimateDeposit(crop.id, qty);
    if (seq !== state.estimateSeq) return;
    state.estimate = est;

    const estRate =
      est.pointsPerUnit != null
        ? `${formatPoints(est.pointsPerUnit)} / ${est.unit || crop.unit || "kg"}`
        : rateText;

    if (est.meetsMinimum === false) {
      setEstimateState({
        amount: formatPoints(est.estimatedPoints ?? 0),
        rate: estRate,
        message: "Too small, this is worth less than 1 point",
        canReview: false,
      });
      return;
    }

    setEstimateState({
      amount: formatPoints(est.estimatedPoints ?? 0),
      rate: estRate,
      canReview: true,
    });
  } catch (err) {
    if (seq !== state.estimateSeq) return;
    state.estimate = null;
    setEstimateState({
      rate: rateText,
      message: err.message || "Could not estimate points.",
      canReview: false,
    });
  }
}

function scheduleEstimate() {
  clearTimeout(state.estimateTimer);
  const seq = ++state.estimateSeq;
  const crop = state.selectedCrop;
  const rawQty = $("qty")?.value?.trim() ?? "";
  state.estimate = null;

  if (!crop) {
    setQtyError("");
    setEstimateState({ canReview: false });
    return;
  }

  const rateText =
    crop.pointsPerUnit != null
      ? `${formatPoints(crop.pointsPerUnit)} / ${crop.unit || "kg"}`
      : "";

  if (!rawQty) {
    setQtyError("");
    setEstimateState({ rate: rateText, canReview: false });
    return;
  }

  const qty = Number(rawQty);
  if (!/^[1-9]\d*$/.test(rawQty) || !Number.isInteger(qty) || qty < 1) {
    setQtyError("Enter a whole number of at least 1.");
    setEstimateState({ rate: rateText, canReview: false });
    return;
  }

  setQtyError("");
  state.estimateTimer = setTimeout(() => {
    runEstimate(crop, qty, rateText, seq);
  }, ESTIMATE_DEBOUNCE_MS);
}

function openReceiptModal(d, { justSubmitted = false } = {}) {
  const modal = $("receipt-modal");
  if (!d || !modal) return;

  const statusSlot = $("r-status");
  if (statusSlot) statusSlot.replaceChildren(depositPill(d.status));

  const banner = $("r-banner");
  if (banner) {
    banner.textContent = justSubmitted ? "Deposit submitted for moderator review." : "";
    banner.hidden = !justSubmitted;
  }

  const idEl = $("r-id");
  if (idEl) {
    idEl.textContent = shortId(d.id);
    idEl.title = d.id;
  }

  setText("r-crop", d.cropName);
  setText("r-qty", formatQuantity(d.quantity, d.unit));

  const hasRate = d.pointsPerUnit != null;
  if ($("r-rate-label")) $("r-rate-label").hidden = !hasRate;
  if ($("r-rate")) {
    $("r-rate").hidden = !hasRate;
    $("r-rate").textContent = hasRate ? formatRate(d.pointsPerUnit, d.unit) : "";
  }

  setText("r-points-label", d.status === "APPROVED" ? "Credited" : "Estimated");
  setText("r-points", formatPoints(d.estimatedPoints ?? 0));
  setText("r-submitted", d.createdAt ? formatDateTime(d.createdAt) : "—");

  const hasReviewed = Boolean(d.reviewedAt);
  if ($("r-reviewed-label")) $("r-reviewed-label").hidden = !hasReviewed;
  if ($("r-reviewed")) {
    $("r-reviewed").hidden = !hasReviewed;
    $("r-reviewed").textContent = hasReviewed ? formatDateTime(d.reviewedAt) : "";
  }

  const hasReason = d.status === "REJECTED" && Boolean(d.rejectionReason);
  if ($("r-reason-label")) $("r-reason-label").hidden = !hasReason;
  if ($("r-reason")) {
    $("r-reason").hidden = !hasReason;
    $("r-reason").textContent = hasReason ? d.rejectionReason : "";
  }

  const note =
    d.status === "APPROVED"
      ? "Verified by a moderator. AgriPoints have been credited to your passbook."
      : d.status === "REJECTED"
        ? "This deposit was rejected. No AgriPoints were credited."
        : "Keep this receipt for your reference. AgriPoints are credited after moderator verification.";
  setText("r-note", note);

  modal.showModal();
}

function depositItemCard(d, index, animate = false) {
  const card = document.createElement("div");
  card.className = `card status-card status-card--clickable${animate ? " enter-fade" : ""}`;
  card.tabIndex = 0;
  card.setAttribute("role", "button");
  card.setAttribute("aria-label", `View receipt for ${d.cropName} deposit`);
  if (animate) {
    card.style.animationDelay = `${Math.min(index, 7) * 25}ms`;
  }

  const title = document.createElement("span");
  title.className = "status-card__title";
  title.textContent = `${d.cropName} · ${formatQuantity(d.quantity, d.unit)}`;

  const meta = document.createElement("span");
  meta.className = "status-card__meta text-muted";
  meta.textContent = `Submitted ${formatDate(d.createdAt)} · View receipt`;

  card.append(title, depositPill(d.status), meta);

  if (d.status === "REJECTED" && d.rejectionReason) {
    const why = document.createElement("span");
    why.className = "status-card__meta text-muted";
    why.textContent = `Reason: ${d.rejectionReason}`;
    card.append(why);
  }

  card.addEventListener("click", () => openReceiptModal(d));
  card.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openReceiptModal(d);
    }
  });

  return card;
}

function renderDeposits({ animate = false } = {}) {
  const shouldAnimate = animate || !state.initialPainted;
  if (state.deposits.length > 0) {
    state.initialPainted = true;
  }
  const list = $("deposit-list");
  if (list) {
    list.replaceChildren(
      ...state.deposits.map((d, i) => depositItemCard(d, i, shouldAnimate)),
    );
  }
  const moreWrap = $("more-wrap");
  if (moreWrap) moreWrap.hidden = !state.nextCursor;
}

async function loadCrops() {
  try {
    const res = await listCrops();
    const list = Array.isArray(res) ? res : res?.crops || res?.items || [];
    state.crops = list.filter((c) => c.isVisible !== false && c.isActive !== false);
    renderCrops();
  } catch (err) {
    const trigger = $("crop-trigger");
    if (trigger) {
      setText("crop-value", "Could not load crops");
      trigger.disabled = true;
    }
    setEstimateState({
      message: err.message || "Could not load crops.",
      canReview: false,
    });
  }
}

async function loadDeposits(reset = true) {
  if (state.loadingMore) return;
  state.loadingMore = true;
  setText("list-state", "Loading…");

  try {
    const res = await listMyDeposits({
      limit: 10,
      cursor: reset ? undefined : state.nextCursor,
    });
    const incoming = res?.deposits || [];
    const seen = new Set(reset ? [] : state.deposits.map((d) => d.id));
    state.deposits = reset
      ? incoming
      : [...state.deposits, ...incoming.filter((d) => !seen.has(d.id))];
    state.nextCursor = res?.nextCursor ?? null;
    setText("list-state", state.deposits.length ? "" : "No deposits yet.");
  } catch (err) {
    setText("list-state", err.message || "Could not load your deposits.");
  } finally {
    state.loadingMore = false;
    renderDeposits({ animate: reset });
  }
}

function openReviewModal() {
  const modal = $("review-modal");
  if (!state.selectedCrop || !state.estimate || !modal) return;

  if (!state.submitKey) state.submitKey = newIdempotencyKey();
  setText("m-crop", state.estimate.cropName || state.selectedCrop.name);
  setText(
    "m-qty",
    formatQuantity(
      state.estimate.quantity ?? $("qty")?.value,
      state.estimate.unit || state.selectedCrop.unit,
    ),
  );
  setText("m-points", formatPoints(state.estimate.estimatedPoints ?? 0));

  const errEl = $("m-error");
  if (errEl) {
    errEl.textContent = "";
    errEl.hidden = true;
  }
  modal.showModal();
}

async function handleConfirmSubmit() {
  if (state.submitting || !state.selectedCrop || !state.estimate) return;
  state.submitting = true;

  const confirmBtn = $("m-confirm");
  const editBtn = $("m-edit");
  if (confirmBtn) {
    confirmBtn.disabled = true;
    confirmBtn.textContent = "Submitting…";
  }
  if (editBtn) editBtn.disabled = true;

  try {
    const qty = Number(state.estimate.quantity ?? $("qty")?.value);
    const res = await submitDeposit(
      { cropId: state.selectedCrop.id, quantity: qty },
      state.submitKey,
    );
    const created = res?.deposit;
    if (created) {
      state.deposits = [created, ...state.deposits.filter((d) => d.id !== created.id)];
      setText("list-state", "");
      renderDeposits({ animate: true });
    } else {
      await loadDeposits(true);
    }

    resetSubmitKey();
    if ($("qty")) $("qty").value = "";
    state.estimate = null;
    setQtyError("");
    scheduleEstimate();
    $("review-modal")?.close();

    if (created) {
      openReceiptModal(created, { justSubmitted: true });
    }
  } catch (err) {
    const errEl = $("m-error");
    if (errEl) {
      errEl.textContent = err.message || "Could not submit deposit.";
      errEl.hidden = false;
    }
  } finally {
    state.submitting = false;
    if (confirmBtn) {
      confirmBtn.disabled = false;
      confirmBtn.textContent = "Confirm deposit";
    }
    if (editBtn) editBtn.disabled = false;
  }
}

function bind() {
  $("crop-trigger")?.addEventListener("click", () => {
    const trigger = $("crop-trigger");
    const menu = $("crop-menu");
    if (!trigger || !menu || trigger.disabled) return;
    const willOpen = menu.hidden;
    menu.hidden = !willOpen;
    trigger.setAttribute("aria-expanded", String(willOpen));
  });

  document.addEventListener("click", (e) => {
    if (!$("crop-select")?.contains(e.target)) closeCropMenu();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeCropMenu();
  });

  $("qty")?.addEventListener("input", () => {
    resetSubmitKey();
    scheduleEstimate();
  });
  $("review-btn")?.addEventListener("click", openReviewModal);
  $("m-edit")?.addEventListener("click", () => $("review-modal")?.close());
  $("m-confirm")?.addEventListener("click", handleConfirmSubmit);
  $("r-close")?.addEventListener("click", () => $("receipt-modal")?.close());
  $("receipt-modal")?.addEventListener("click", (e) => {
    if (e.target === e.currentTarget) e.currentTarget.close();
  });
  $("more-btn")?.addEventListener("click", () => loadDeposits(false));
  $("review-modal")?.addEventListener("cancel", (e) => {
    if (state.submitting) e.preventDefault();
  });
}

function init() {
  const user = requireRole("FARMER");
  if (!user) return;
  mountFarmerShell("home");
  setText("welcome", `Welcome back, ${user.name}`);
  bind();
  loadCrops();
  loadDeposits(true);
}

init();