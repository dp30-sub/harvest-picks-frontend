// moderator/js/deposit-details.js: one deposit: checklist, confirm, reject, low-fund handling.
import { requireRole } from "../../shared/js/auth.js";
import { mountModShell } from "../../shared/js/ui/mod-shell.js";
import { toFieldErrors } from "../../shared/js/http.js";
import { formatPoints, formatQuantity, formatDateTime } from "../../shared/js/format.js";
import { depositPill, shortId } from "../../shared/js/status.js";
import { getDeposit, confirmDeposit, rejectDeposit } from "../../client-api/barter.api.js";

const $ = (id) => document.getElementById(id);
const id = new URLSearchParams(window.location.search).get("id");
const state = { deposit: null, busy: false };

async function load() {
  if (!id) { $("load-state").textContent = "No deposit selected."; return; }
  try {
    state.deposit = await getDeposit(id);
    $("load-state").hidden = true;
    $("content").hidden = false;
  } catch (err) {
    $("load-state").textContent = err.status === 404 ? "Deposit not found." : err.message;
    return;
  }
  render();
}

function render() {
  const d = state.deposit;
  $("d-crop").textContent = d.cropName;
  $("d-qty").textContent = formatQuantity(d.quantity, d.unit);
  $("d-rate").textContent = `${d.pointsPerUnit} AP / ${d.unit}`; // string as received, no math
  $("d-points").textContent = formatPoints(d.estimatedPoints);
  // Moderator screens only get ids, not names (wireframe shows a name: see deviations).
  $("d-initial").textContent = "F";
  $("d-farmer").textContent = `Farmer ${shortId(d.farmerUserId)}`;
  $("d-farmer-id").textContent = `Farmer ID: ${d.farmerUserId}`;
  $("d-id").textContent = shortId(d.id);
  $("d-date").textContent = formatDateTime(d.createdAt);
  $("d-status").replaceChildren(depositPill(d.status, { long: true }));

  const reason = $("d-reason");
  reason.hidden = !(d.status === "REJECTED" && d.rejectionReason);
  reason.textContent = d.rejectionReason ? `Rejected: ${d.rejectionReason}` : "";

  const pending = d.status === "PENDING";
  $("actions").hidden = !pending;               // decided deposits are read-only
  updateButtons();
}

// Confirm needs the two required checks (the photo box is optional). Reject needs a 3 to 200 character reason.
function updateButtons() {
  const pending = state.deposit?.status === "PENDING";
  const allChecked = [...document.querySelectorAll(".check")].every((c) => c.checked);
  const reasonLen = $("reason").value.trim().length;
  $("confirm-btn").disabled = !(pending && allChecked) || state.busy;
  $("reject-btn").disabled = !(pending && reasonLen >= 3 && reasonLen <= 200) || state.busy;
}

function clearMessages() {
  ["fund-warning", "result", "action-error", "reason-error"].forEach((k) => { $(k).hidden = true; });
}

async function run(action) {
  if (state.busy) return;                        // no double submit
  state.busy = true;
  clearMessages();
  updateButtons();
  try {
    state.deposit = await action();
    render();
    $("result").textContent = state.deposit.status === "APPROVED"
      ? `Approved. ${formatPoints(state.deposit.estimatedPoints)} credited to the farmer.`
      : "Deposit rejected. The farmer will see the reason.";
    $("result").hidden = false;
  } catch (err) {
    handleError(err);
  } finally {
    state.busy = false;
    updateButtons();
  }
}

function handleError(err) {
  // Low fund: nothing changed, the deposit stays pending.
  if (err.code === "INSUFFICIENT_FUNDS" && err.details?.accountType === "MODERATOR_FUND") {
    const need = err.details.required != null ? ` ${formatPoints(err.details.required)} needed.` : "";
    $("fund-warning").textContent = `The fund is too low to approve this deposit.${need} Top up the fund, then confirm again.`;
    $("fund-warning").hidden = false;
    return;
  }
  if (err.code === "VALIDATION_ERROR") {
    const msg = toFieldErrors(err.details).reason;
    if (msg) { $("reason-error").textContent = msg; $("reason-error").hidden = false; return; }
  }
  $("action-error").textContent = err.message;
  $("action-error").hidden = false;
  if (err.status === 409) load();                // someone else decided it: refresh the real status
}

function init() {
  if (!requireRole("MODERATOR")) return;
  mountModShell("deposits");
  document.querySelectorAll(".check").forEach((c) => c.addEventListener("change", updateButtons));
  $("reason").addEventListener("input", updateButtons);
  $("confirm-btn").addEventListener("click", () => run(() => confirmDeposit(id)));
  $("reject-btn").addEventListener("click", () => run(() => rejectDeposit(id, $("reason").value.trim())));
  load();
}
init();