// farmer/js/cart-page.js: page lifecycle: guard -> state -> load -> render -> bind
import { requireRole } from "../../shared/js/auth.js";
import { mountFarmerShell } from "../../shared/js/ui/farmer-shell.js";
import { formatPoints } from "../../shared/js/format.js";
import { listItems } from "../../api/products.api.js";
import { getPassbook } from "../../api/ledger.api.js";
import { newIdempotencyKey } from "../../shared/js/http.js";
import { checkout } from "../../api/barter.api.js";
import {
  getCart,
  getSelectedCart,
  addToCart,
  setLineSelected,
  setAllSelected,
  setQuantity,
  removeLine,
  removeSelectedLines,
  clearCart,
  estimateTotal,
  toRequestItems,
} from "./cart.js";

const $ = (id) => document.getElementById(id);

const ORDER_LABEL = { PENDING_DELIVERY: "For delivery", DELIVERED: "Delivered" };

const state = {
  stock: new Map(),
  stockKnown: false,
  balance: null,
  lastRemoved: null,
  key: null,         // Idempotency-Key, made when the sheet opens
  items: [],         // snapshot of the body sent. A retry must send the SAME body with the SAME key.
  orderedIds: [],    // ids placed in the current checkout so only those lines are cleared
  submitting: false,
};

function setNotice(text, { isError = false, undoLines = null } = {}) {
  const el = $("cart-notice");
  el.classList.toggle("cart-notice--error", isError);
  if (!text) {
    el.replaceChildren();
    return;
  }
  const msg = document.createElement("span");
  msg.textContent = text;
  el.replaceChildren(msg);

  if (Array.isArray(undoLines) && undoLines.length) {
    const undo = document.createElement("button");
    undo.type = "button";
    undo.className = "cart-notice__undo";
    undo.textContent = "Undo";
    undo.addEventListener("click", () => {
      let restoredCount = 0;
      for (const line of undoLines) {
        const stockItem = state.stock.get(line.itemId);
        const restoreItem = stockItem || {
          id: line.itemId,
          name: line.name,
          pricePoints: line.pricePoints,
          stockQuantity: line.quantity,
        };
        const res = addToCart(restoreItem, line.quantity, { selected: line.selected !== false });
        if (res.ok) restoredCount += 1;
      }
      state.lastRemoved = null;

      if (undoLines.length === 1) {
        const single = undoLines[0];
        setNotice(
          restoredCount === 1
            ? `Restored ${single.name} (${single.quantity}) to your cart.`
            : `Could not restore ${single.name}.`,
          { isError: restoredCount !== 1 },
        );
      } else {
        setNotice(
          restoredCount > 0
            ? `Restored ${restoredCount} ${restoredCount === 1 ? "item" : "items"} to your cart.`
            : "Could not restore cleared items.",
          { isError: restoredCount === 0 },
        );
      }
      render();
    });
    el.append(undo);
  }
}

// 2. LOAD
async function load() {
  const [itemsRes, passbookRes] = await Promise.allSettled([
    listItems(),
    getPassbook({ limit: 1 }),
  ]);

  if (itemsRes.status === "fulfilled") {
    const items = Array.isArray(itemsRes.value) ? itemsRes.value : itemsRes.value.items || [];
    state.stock = new Map(items.map((i) => [i.id, i]));
    state.stockKnown = true;
    clampToStock();
  } else {
    setNotice("Could not check stock. You can still order; the server will confirm.", { isError: true });
  }

  if (passbookRes.status === "fulfilled" && passbookRes.value?.balance != null) {
    state.balance = Number(passbookRes.value.balance);
  }

  render();
}

// Lower any line that is above current stock, and uncheck unavailable/out-of-stock lines.
function clampToStock() {
  const changed = [];
  for (const line of getCart()) {
    const item = state.stock.get(line.itemId);
    if (!item || item.stockQuantity < 1) {
      if (line.selected) setLineSelected(line.itemId, false);
      continue;
    }
    if (line.quantity > item.stockQuantity) {
      setQuantity(line.itemId, item.stockQuantity);
      changed.push(line.name);
    }
  }
  if (changed.length) {
    setNotice(`Quantity lowered to what is in stock: ${changed.join(", ")}.`, { isError: true });
  }
}

// Returns "" when the line is fine, otherwise a message. Only checks when stock is known.
function problemOf(line) {
  if (!state.stockKnown) return "";
  const item = state.stock.get(line.itemId);
  if (!item) return "No longer available. Remove it to continue.";
  if (item.stockQuantity < 1) return "Out of stock. Remove it to continue.";
  return "";
}

// 3. RENDER (item names come from the server: textContent only)
function textEl(tag, className, text) {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = text;
  return el;
}

function actionBtn(className, action, id, label, text, disabled = false) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = className;
  b.dataset.action = action;
  b.dataset.id = id;
  b.setAttribute("aria-label", label);
  b.textContent = text;
  b.disabled = disabled;
  return b;
}

function lineCard(line) {
  const item = state.stock.get(line.itemId);
  const problem = problemOf(line);
  const atMax = item ? line.quantity >= item.stockQuantity : false;
  const isSelected = Boolean(line.selected) && !problem;

  const card = document.createElement("div");
  card.className = `card cart-line${isSelected ? " cart-line--selected" : ""}`;
  card.dataset.lineId = line.itemId;

  const checkLabel = document.createElement("label");
  checkLabel.className = "cart-check cart-line__check";
  const cb = document.createElement("input");
  cb.type = "checkbox";
  cb.className = "cart-check__input";
  cb.dataset.selectId = line.itemId;
  cb.checked = isSelected;
  cb.disabled = Boolean(problem);
  cb.setAttribute("aria-label", `Select ${line.name}`);
  const box = textEl("span", "cart-check__box", "");
  box.setAttribute("aria-hidden", "true");
  checkLabel.append(cb, box);

  const body = document.createElement("div");
  body.className = "cart-line__body";

  const top = document.createElement("div");
  top.className = "cart-line__top";

  const info = document.createElement("div");
  info.className = "cart-line__info";
  info.append(
    textEl("p", "cart-line__name", line.name),
    textEl("p", "cart-line__price", `${formatPoints(line.pricePoints)} each`),
  );

  const sub = textEl("span", "cart-line__sub", formatPoints(line.pricePoints * line.quantity));
  top.append(info, sub);

  const stepper = document.createElement("div");
  stepper.className = "stepper";
  stepper.append(
    actionBtn("stepper__btn", "dec", line.itemId, `Decrease ${line.name}`, "−", !!problem),
    textEl("span", "stepper__qty", String(line.quantity)),
    actionBtn("stepper__btn", "inc", line.itemId, `Increase ${line.name}`, "+", !!problem || atMax),
  );

  const controls = document.createElement("div");
  controls.className = "cart-line__controls";
  controls.append(stepper, actionBtn("cart-line__remove", "remove", line.itemId, `Remove ${line.name}`, "Remove"));

  body.append(top);
  if (problem) body.append(textEl("p", "alert alert--error", problem));
  else if (atMax) body.append(textEl("p", "cart-line__hint", "Maximum in stock."));
  body.append(controls);

  card.append(checkLabel, body);
  return card;
}

function renderSummary(selectedLines, subtotal, hasSelectedProblems) {
  const selQty = selectedLines.reduce((sum, l) => sum + l.quantity, 0);
  const noneSelected = selectedLines.length === 0;

  $("cart-selected-summary").textContent = `${selQty} ${selQty === 1 ? "item" : "items"}`;
  $("cart-subtotal").textContent = formatPoints(subtotal);

  const warnEl = $("cart-balance-warn");
  const afterEl = $("cart-after");
  const checkoutBtn = $("checkout-btn");

  checkoutBtn.textContent = noneSelected
    ? "Select items to order"
    : `Review order (${selectedLines.length})`;

  if (state.balance == null) {
    $("cart-balance").textContent = "—";
    afterEl.textContent = "—";
    afterEl.classList.remove("cart-summary__after-val--low");
    warnEl.hidden = true;
    checkoutBtn.disabled = noneSelected || hasSelectedProblems;
    return;
  }

  $("cart-balance").textContent = formatPoints(state.balance);
  const remaining = state.balance - subtotal;
  const insufficient = !noneSelected && remaining < 0;

  afterEl.textContent = noneSelected
    ? formatPoints(state.balance)
    : insufficient
      ? `−${formatPoints(Math.abs(remaining))}`
      : formatPoints(remaining);
  afterEl.classList.toggle("cart-summary__after-val--low", insufficient);

  if (insufficient) {
    warnEl.textContent = `Not enough points. You need ${formatPoints(subtotal)} and have ${formatPoints(state.balance)}.`;
    warnEl.hidden = false;
  } else {
    warnEl.hidden = true;
  }

  checkoutBtn.disabled = noneSelected || hasSelectedProblems || insufficient;
}

function render() {
  const lines = getCart();
  const eligibleLines = lines.filter((l) => !problemOf(l));
  const selectedLines = eligibleLines.filter((l) => l.selected);

  $("clear-cart-btn").hidden = lines.length === 0;
  $("cart-select-bar").hidden = lines.length === 0;
  $("cart-lines").replaceChildren(...lines.map(lineCard));
  $("cart-empty").hidden = lines.length > 0;
  $("cart-footer").hidden = lines.length === 0;

  const selectAllCb = $("select-all-cb");
  selectAllCb.disabled = eligibleLines.length === 0;
  selectAllCb.checked = eligibleLines.length > 0 && selectedLines.length === eligibleLines.length;
  selectAllCb.indeterminate = selectedLines.length > 0 && selectedLines.length < eligibleLines.length;
  $("cart-selected-count").textContent = `${selectedLines.length} of ${lines.length} selected`;

  const subtotal = estimateTotal(selectedLines);
  const hasSelectedProblems = selectedLines.some((l) => problemOf(l));
  renderSummary(selectedLines, subtotal, hasSelectedProblems);
}

// 4. ACTIONS (one place changes the cart, then render() redraws)
function removeWithFeedback(line) {
  const snapshot = { ...line };
  const rowEl = document.querySelector(`[data-line-id="${CSS.escape(line.itemId)}"]`);
  const finishRemove = () => {
    removeLine(snapshot.itemId);
    state.lastRemoved = [snapshot];
    setNotice(`Removed ${snapshot.name} from your cart.`, { undoLines: [snapshot] });
    render();
  };

  if (rowEl) {
    rowEl.classList.add("is-removing");
    setTimeout(finishRemove, 150);
  } else {
    finishRemove();
  }
}

function clearAllWithFeedback() {
  const snapshot = getCart().map((l) => ({ ...l }));
  if (!snapshot.length) return;

  const rows = document.querySelectorAll(".cart-line");
  const finishClear = () => {
    clearCart();
    state.lastRemoved = snapshot;
    const count = snapshot.length;
    setNotice(
      `Cleared ${count} ${count === 1 ? "item" : "items"} from your cart.`,
      { undoLines: snapshot },
    );
    render();
  };

  if (rows.length) {
    rows.forEach((row) => row.classList.add("is-removing"));
    setTimeout(finishClear, 150);
  } else {
    finishClear();
  }
}

function onLineClick(e) {
  const btn = e.target.closest("[data-action]");
  if (!btn || btn.disabled) return;
  const line = getCart().find((l) => l.itemId === btn.dataset.id);
  if (!line) return;

  if (btn.dataset.action === "remove") {
    removeWithFeedback(line);
    return;
  }
  if (btn.dataset.action === "dec") {
    if (line.quantity <= 1) {
      removeWithFeedback(line);
      return;
    }
    const next = line.quantity - 1;
    setQuantity(line.itemId, next);
    setNotice(`Updated ${line.name} to ${next}.`);
  }
  if (btn.dataset.action === "inc") {
    const next = line.quantity + 1;
    setQuantity(line.itemId, next);
    setNotice(`Updated ${line.name} to ${next}.`);
  }
  render();
}

function onLineChange(e) {
  const cb = e.target.closest("input[data-select-id]");
  if (!cb) return;
  setLineSelected(cb.dataset.selectId, cb.checked);
  render();
}

function onSelectAllChange(e) {
  const eligibleIds = getCart()
    .filter((l) => !problemOf(l))
    .map((l) => l.itemId);
  setAllSelected(e.target.checked, eligibleIds);
  render();
}

// 5. REVIEW SHEET + CHECKOUT
function openReview() {
  const selectedLines = getSelectedCart().filter((l) => !problemOf(l));
  if (!selectedLines.length) return;
  const subtotal = estimateTotal(selectedLines);
  if (state.balance != null && state.balance < subtotal) return;

  state.key = newIdempotencyKey();                // new action, new key
  state.items = toRequestItems(selectedLines);    // ids and quantities only, never prices
  state.orderedIds = selectedLines.map((l) => l.itemId);

  $("m-lines").replaceChildren(...selectedLines.map((l) => {
    const li = document.createElement("li");
    li.append(
      textEl("span", "", `${l.name} × ${l.quantity}`),
      textEl("span", "", formatPoints(l.pricePoints * l.quantity)),
    );
    return li;
  }));
  $("m-total").textContent = formatPoints(subtotal);
  $("m-balance").textContent = state.balance != null ? formatPoints(state.balance) : "—";
  $("m-after").textContent = state.balance != null ? formatPoints(state.balance - subtotal) : "—";
  $("m-error").hidden = true;
  $("review-modal").showModal();
}

async function confirmOrder() {
  if (state.submitting) return;        // double-click guard
  state.submitting = true;
  $("m-confirm").disabled = true;
  $("m-edit").disabled = true;         // no closing the sheet mid-request
  $("m-confirm").textContent = "Placing order…";
  try {
    const res = await checkout(state.items, state.key); // { order, deliveryToken, replayed }
    for (const id of state.orderedIds) {
      removeLine(id);
    }
    setNotice("");
    $("review-modal").close();
    showDone(res);
  } catch (err) {
    handleCheckoutError(err);
  } finally {
    state.submitting = false;
    $("m-confirm").disabled = false;
    $("m-edit").disabled = false;
    $("m-confirm").textContent = "Place order";
  }
}

function handleCheckoutError(err) {
  const d = err.details || {};
  const fail = (msg) => { $("m-error").textContent = msg; $("m-error").hidden = false; };
  switch (err.code) {
    case "OUT_OF_STOCK":
      if (d.itemId) setQuantity(d.itemId, d.available ?? 0);
      $("review-modal").close();
      setNotice(`${d.name || "An item"}: only ${d.available ?? 0} left. Your cart was updated.`, { isError: true });
      load();
      break;
    case "ITEM_UNAVAILABLE":
    case "ITEM_NOT_FOUND":
      $("review-modal").close();
      setNotice(err.message, { isError: true });
      load();
      break;
    case "INSUFFICIENT_FUNDS":
      fail(d.required != null && d.available != null
        ? `Not enough points. You need ${formatPoints(d.required)} and have ${formatPoints(d.available)}.`
        : err.message);
      break;
    case "RETRY_LATER":
      fail("The server is busy. Please press Place order again.");
      break;
    default:
      fail(err.message || "Could not place the order.");
  }
}

// Confirmation view: the code lives only in the DOM, never in storage.
function showDone({ order, deliveryToken }) {
  $("cart-view").hidden = true;
  $("done-view").hidden = false;
  $("done-code").textContent = deliveryToken;
  $("done-total").textContent = formatPoints(order.totalPoints); // the authority, not the estimate
  $("done-status").textContent = ORDER_LABEL[order.status] || order.status;
  window.scrollTo(0, 0);
}

async function copyCode() {
  try {
    await navigator.clipboard.writeText($("done-code").textContent);
    $("copy-msg").textContent = "Copied.";
  } catch {
    $("copy-msg").textContent = "Could not copy. Tap the code to select it.";
  }
}

// 6. BIND
function bind() {
  $("clear-cart-btn").addEventListener("click", clearAllWithFeedback);
  $("select-all-cb").addEventListener("change", onSelectAllChange);
  $("cart-lines").addEventListener("click", onLineClick);
  $("cart-lines").addEventListener("change", onLineChange);
  $("checkout-btn").addEventListener("click", openReview);
  $("m-edit").addEventListener("click", () => $("review-modal").close());
  $("m-confirm").addEventListener("click", confirmOrder);
  $("copy-btn").addEventListener("click", copyCode);
  $("review-modal").addEventListener("cancel", (e) => e.preventDefault());
}

function init() {
  if (!requireRole("FARMER")) return;
  mountFarmerShell("shop");
  bind();
  render(); // paint from sessionStorage immediately, then refine with stock + balance
  load();
}

init();