// farmer/js/cart-page.js: page lifecycle: guard -> state -> load -> render -> bind
import { requireRole } from "../../shared/js/auth.js";
import { mountFarmerShell } from "../../shared/js/ui/farmer-shell.js";
import { formatPoints } from "../../shared/js/format.js";
import { listItems } from "../../api/products.api.js";
import { newIdempotencyKey } from "../../shared/js/http.js";
import { checkout } from "../../api/barter.api.js";
import { getCart, setQuantity, removeLine, clearCart, estimateTotal, toRequestItems } from "./cart.js";

const $ = (id) => document.getElementById(id);

const ORDER_LABEL = { PENDING_DELIVERY: "For delivery", DELIVERED: "Delivered" };

const state = {
  stock: new Map(),
  stockKnown: false,
  key: null,         // Idempotency-Key, made when the sheet opens
  items: [],         // snapshot of the body sent. A retry must send the SAME body with the SAME key.
  submitting: false,
};

// 2. LOAD
async function load() {
  try {
    const { items } = await listItems(); // farmers only receive visible items
    state.stock = new Map(items.map((i) => [i.id, i]));
    state.stockKnown = true;
    clampToStock();
  } catch {
    $("cart-notice").textContent = "Could not check stock. You can still order; the server will confirm.";
  }
  render();
}

// Lower any line that is above current stock. Tell the farmer; never change silently.
function clampToStock() {
  const changed = [];
  for (const line of getCart()) {
    const item = state.stock.get(line.itemId);
    if (item && item.stockQuantity > 0 && line.quantity > item.stockQuantity) {
      setQuantity(line.itemId, item.stockQuantity);
      changed.push(line.name);
    }
  }
  if (changed.length) $("cart-notice").textContent = `Quantity lowered to what is in stock: ${changed.join(", ")}.`;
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
  b.dataset.action = action; // event delegation reads these two attributes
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

  const card = document.createElement("div");
  card.className = "card cart-line";

  const info = document.createElement("div");
  info.append(
    textEl("p", "cart-line__name", line.name),
    textEl("p", "cart-line__price", `${formatPoints(line.pricePoints)} each`)
  );
  const sub = textEl("p", "cart-line__sub", formatPoints(line.pricePoints * line.quantity)); // display only

  const stepper = document.createElement("div");
  stepper.className = "stepper";
  stepper.append(
    actionBtn("stepper__btn", "dec", line.itemId, `Decrease ${line.name}`, "−", !!problem),
    textEl("span", "stepper__qty", String(line.quantity)),
    actionBtn("stepper__btn", "inc", line.itemId, `Increase ${line.name}`, "+", !!problem || atMax)
  );

  const controls = document.createElement("div");
  controls.className = "cart-line__controls";
  controls.append(stepper, actionBtn("cart-line__remove", "remove", line.itemId, `Remove ${line.name}`, "Remove"));

  card.append(info, sub);
  if (problem) card.append(textEl("p", "alert alert--error", problem));
  else if (atMax) card.append(textEl("p", "cart-line__price", "Maximum in stock."));
  card.append(controls);
  return card;
}

function render() {
  const lines = getCart();
  $("cart-lines").replaceChildren(...lines.map(lineCard));
  $("cart-empty").hidden = lines.length > 0;
  $("cart-footer").hidden = lines.length === 0;
  $("cart-total").textContent = formatPoints(estimateTotal());
  $("checkout-btn").disabled = lines.length === 0 || lines.some((l) => problemOf(l));
}

// 4. ACTIONS (one place changes the cart, then render() redraws)
function onLineClick(e) {
  const btn = e.target.closest("[data-action]");
  if (!btn || btn.disabled) return;
  const line = getCart().find((l) => l.itemId === btn.dataset.id);
  if (!line) return;
  $("cart-notice").textContent = "";
  if (btn.dataset.action === "remove") removeLine(line.itemId);
  if (btn.dataset.action === "dec") setQuantity(line.itemId, line.quantity - 1); // below 1 removes the line
  if (btn.dataset.action === "inc") setQuantity(line.itemId, line.quantity + 1); // inc is disabled at stock
  render();
}


// 5. REVIEW SHEET + CHECKOUT
function openReview() {
  const lines = getCart();
  if (!lines.length || lines.some((l) => problemOf(l))) return;
  state.key = newIdempotencyKey();     // new action, new key
  state.items = toRequestItems();      // ids and quantities only, never prices
  $("m-lines").replaceChildren(...lines.map((l) => {
    const li = document.createElement("li");
    li.append(
      textEl("span", "", `${l.name} × ${l.quantity}`),
      textEl("span", "", formatPoints(l.pricePoints * l.quantity)) // display only
    );
    return li;
  }));
  $("m-total").textContent = formatPoints(estimateTotal());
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
    const res = await checkout(state.items, state.key); // { order, deliveryToken, replayed }. replayed is also success.
    clearCart();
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
    case "OUT_OF_STOCK": // keep the cart, cap that line, close the sheet so the farmer sees it
      if (d.itemId) setQuantity(d.itemId, d.available ?? 0); // 0 removes the line
      $("review-modal").close();
      $("cart-notice").textContent = `${d.name || "An item"}: only ${d.available ?? 0} left. Your cart was updated.`;
      load(); // refresh stock, then render
      break;
    case "ITEM_UNAVAILABLE":
    case "ITEM_NOT_FOUND":
      $("review-modal").close();
      $("cart-notice").textContent = err.message;
      load();
      break;
    case "INSUFFICIENT_FUNDS": // farmer shape: { accountType, required, available }
      fail(d.required != null && d.available != null
        ? `Not enough points. You need ${formatPoints(d.required)} and have ${formatPoints(d.available)}.`
        : err.message);
      break;
    case "RETRY_LATER":
      fail("The server is busy. Please press Place order again."); // same key is reused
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
    $("copy-msg").textContent = "Could not copy. Tap the code to select it."; // user-select: all in cart.css
  }
}

// 6. BIND

function bind() {
  $("cart-lines").addEventListener("click", onLineClick);
  $("checkout-btn").addEventListener("click", openReview);
  $("m-edit").addEventListener("click", () => $("review-modal").close());
  $("m-confirm").addEventListener("click", confirmOrder);
  $("copy-btn").addEventListener("click", copyCode);
  $("review-modal").addEventListener("cancel", (e) => e.preventDefault()); // Esc must not close it
}

function init() {
  if (!requireRole("FARMER")) return;
  mountFarmerShell("shop");
  bind();
  render(); // paint from sessionStorage immediately, then refine with stock
  load();
}

init();