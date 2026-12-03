// farmer/js/cart-page.js: page lifecycle: guard -> state -> load -> render -> bind
import { requireRole } from "../../shared/js/auth.js";
import { mountFarmerShell } from "../../shared/js/ui/farmer-shell.js";
import { formatPoints } from "../../shared/js/format.js";
import { resolveItemImage, FALLBACK_ASSET } from "../../shared/js/item-media.js";
import { listItems } from "../../client-api/products.api.js";
import { getPassbook } from "../../client-api/ledger.api.js";
import { newIdempotencyKey } from "../../shared/js/http.js";
import { checkout } from "../../client-api/barter.api.js";
import {
  getCart,
  getSelectedCart,
  addToCart,
  setLineSelected,
  setAllSelected,
  setQuantity,
  removeLine,
  removeLinesById,
  clearCart,
  estimateTotal,
  toRequestItems,
} from "./cart.js";

const $ = (id) => document.getElementById(id);
const ORDER_LABEL = { PENDING_DELIVERY: "For delivery", DELIVERED: "Delivered" };
const MAX_QTY = 1000000;

const state = {
  stock: new Map(),
  stockKnown: false,
  balance: null,
  lastRemoved: null,
  key: null,      // Idempotency-Key, made when the sheet opens
  items: [],      // snapshot of the body sent. A retry must send the SAME body with the SAME key.
  submitting: false,
  initialPainted: false,
};

function setNotice(text, { isError = false, undoLines = null } = {}) {
  const noticeEl = $("cart-notice");
  if (!noticeEl) return;
  noticeEl.classList.toggle("cart-notice--error", isError);
  if (!text) {
    noticeEl.replaceChildren();
    return;
  }

  const msg = document.createElement("span");
  msg.textContent = text;

  if (Array.isArray(undoLines) && undoLines.length) {
    state.lastRemoved = undoLines;
    const undoBtn = document.createElement("button");
    undoBtn.type = "button";
    undoBtn.className = "cart-notice__undo tap-pill";
    undoBtn.dataset.action = "undo";
    undoBtn.textContent = "Undo";
    noticeEl.replaceChildren(msg, undoBtn);
  } else {
    state.lastRemoved = null;
    noticeEl.replaceChildren(msg);
  }
}

function undoRemove() {
  const snapshots = state.lastRemoved;
  if (!Array.isArray(snapshots) || !snapshots.length) return;
  state.lastRemoved = null;
  for (const snap of snapshots) {
    const stockItem = state.stock.get(snap.itemId);
    const maxAllowed = stockItem && Number(stockItem.stockQuantity) > 0
      ? Math.min(snap.quantity, Number(stockItem.stockQuantity))
      : snap.quantity;
    addToCart(
      {
        id: snap.itemId,
        name: snap.name,
        pricePoints: snap.pricePoints,
        stockQuantity: stockItem ? Number(stockItem.stockQuantity) : snap.quantity,
      },
      maxAllowed,
      { selected: snap.selected !== false },
    );
  }
  setNotice(
    snapshots.length === 1
      ? `Restored ${snapshots[0].name}.`
      : `Restored ${snapshots.length} items.`,
  );
  render({ animate: true });
}

// 2. LOAD
async function load() {
  const [itemsRes, passbookRes] = await Promise.allSettled([
    listItems(),
    getPassbook({ limit: 1 }),
  ]);

  if (itemsRes.status === "fulfilled") {
    const rawItems = Array.isArray(itemsRes.value) ? itemsRes.value : itemsRes.value?.items;
    state.stock = new Map((rawItems || []).map((i) => [i.id, i]));
    state.stockKnown = true;
    clampToStock();
  } else {
    setNotice("Could not check stock. You can still order; the server will confirm.");
  }

  if (passbookRes.status === "fulfilled") {
    const bal = passbookRes.value?.balancePoints ?? passbookRes.value?.balance;
    if (typeof bal === "number" && Number.isFinite(bal)) {
      state.balance = bal;
    }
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
  if (changed.length) {
    setNotice(`Quantity lowered to what is in stock: ${changed.join(", ")}.`);
  }
}

// Returns "" when the line is fine, otherwise a message. Only checks when stock is known.
function problemOf(line) {
  if (!state.stockKnown) return "";
  const item = state.stock.get(line.itemId);
  if (!item) return "No longer available. Remove it to continue.";
  if (item.inStock === false || Number(item.stockQuantity) < 1) {
    return "Out of stock. Remove it to continue.";
  }
  return "";
}

function maxQtyForLine(id) {
  const item = state.stock.get(id);
  if (item && Number(item.stockQuantity) > 0) {
    return Math.min(Number(item.stockQuantity), MAX_QTY);
  }
  return MAX_QTY;
}

// 3. RENDER (item names come from the server: textContent only)
function textEl(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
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

function qtyInputEl(line, maxAllowed, disabled = false) {
  const input = document.createElement("input");
  input.type = "number";
  input.inputMode = "numeric";
  input.className = "stepper__qty stepper__input";
  input.min = "1";
  input.max = String(maxAllowed);
  input.step = "1";
  input.value = String(line.quantity);
  input.dataset.action = "qty-input";
  input.dataset.id = line.itemId;
  input.setAttribute("aria-label", `Quantity for ${line.name}`);
  input.disabled = disabled;
  return input;
}

function initialFor(name) {
  const ch = String(name ?? "").trim().charAt(0).toUpperCase();
  return ch || "•";
}

function buildLineThumb(line, stockItem) {
  const thumb = document.createElement("div");
  thumb.className = "cart-line__thumb";
  thumb.setAttribute("aria-hidden", "true");

  const src = resolveItemImage(stockItem || { id: line.itemId, name: line.name });
  const isUploadedPhoto = typeof src === "string" && src.startsWith("data:");
  if (isUploadedPhoto) thumb.classList.add("cart-line__thumb--photo");

  const img = document.createElement("img");
  img.className = "cart-line__img";
  img.src = src || FALLBACK_ASSET;
  img.alt = "";
  img.addEventListener("error", () => {
    thumb.classList.remove("cart-line__thumb--photo");
    if (!img.src.endsWith("fallback.svg")) {
      img.src = FALLBACK_ASSET;
    } else {
      thumb.replaceChildren(initialFor(line.name));
    }
  });

  thumb.append(img);
  return thumb;
}

function lineCard(line, index, animate = false) {
  const item = state.stock.get(line.itemId);
  const problem = problemOf(line);
  const maxAllowed = maxQtyForLine(line.itemId);
  const atMax = item ? line.quantity >= Number(item.stockQuantity) : false;
  const isSelected = Boolean(line.selected) && !problem;

  const card = document.createElement("div");
  card.className = `card cart-line${isSelected ? " cart-line--selected" : ""}${animate ? " enter-fade" : ""}`;
  card.dataset.id = line.itemId;
  if (animate) {
    card.style.animationDelay = `${Math.min(index, 6) * 25}ms`;
  }

  const checkWrap = document.createElement("div");
  checkWrap.className = "cart-line__check";
  const checkLabel = document.createElement("label");
  checkLabel.className = "cart-check";
  const cb = document.createElement("input");
  cb.type = "checkbox";
  cb.className = "cart-check__input";
  cb.checked = isSelected;
  cb.disabled = Boolean(problem);
  cb.dataset.action = "toggle-select";
  cb.dataset.id = line.itemId;
  cb.setAttribute("aria-label", `Select ${line.name}`);
  const box = document.createElement("span");
  box.className = "cart-check__box";
  box.setAttribute("aria-hidden", "true");
  checkLabel.append(cb, box);
  checkWrap.append(checkLabel);

  const thumb = buildLineThumb(line, item);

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

  const sub = textEl("p", "cart-line__sub", formatPoints(line.pricePoints * line.quantity));
  top.append(info, sub);
  body.append(top);

  if (problem) {
    body.append(textEl("p", "alert alert--error", problem));
  } else if (atMax) {
    body.append(textEl("p", "cart-line__hint", "Maximum in stock."));
  }

  const stepper = document.createElement("div");
  stepper.className = "stepper";
  stepper.append(
    actionBtn("stepper__btn tap-pill", "dec", line.itemId, `Decrease ${line.name}`, "−", Boolean(problem)),
    qtyInputEl(line, maxAllowed, Boolean(problem)),
    actionBtn("stepper__btn tap-pill", "inc", line.itemId, `Increase ${line.name}`, "+", Boolean(problem) || atMax),
  );

  const controls = document.createElement("div");
  controls.className = "cart-line__controls";
  controls.append(
    stepper,
    actionBtn("cart-line__remove tap-pill", "remove", line.itemId, `Remove ${line.name}`, "Remove"),
  );
  body.append(controls);

  card.append(checkWrap, thumb, body);
  return card;
}

function syncSelectAll(lines) {
  const selectAllCb = $("select-all-cb");
  const countEl = $("cart-selected-count");
  if (!selectAllCb) return;

  const eligible = lines.filter((l) => !problemOf(l));
  const selectedEligible = eligible.filter((l) => l.selected);

  selectAllCb.disabled = eligible.length === 0;
  selectAllCb.checked = eligible.length > 0 && selectedEligible.length === eligible.length;
  selectAllCb.indeterminate =
    selectedEligible.length > 0 && selectedEligible.length < eligible.length;

  if (countEl) {
    countEl.textContent = `${selectedEligible.length} of ${lines.length} selected`;
  }
}

function updateSummary() {
  const selectedLines = getSelectedCart().filter((l) => !problemOf(l));
  const hasProblem = selectedLines.some(problemOf);
  const selectedQty = selectedLines.reduce((sum, l) => sum + l.quantity, 0);
  const subtotal = estimateTotal(selectedLines);

  if ($("cart-selected-summary")) {
    $("cart-selected-summary").textContent =
      `${selectedQty} ${selectedQty === 1 ? "item" : "items"} (${selectedLines.length} ${selectedLines.length === 1 ? "line" : "lines"})`;
  }

  $("cart-subtotal").textContent = formatPoints(subtotal);

  const balanceKnown = typeof state.balance === "number" && Number.isFinite(state.balance);
  const afterVal = $("cart-after");
  const warnEl = $("cart-balance-warn");

  if ($("cart-balance")) {
    $("cart-balance").textContent = balanceKnown ? formatPoints(state.balance) : "—";
  }

  let insufficient = false;
  if (afterVal) {
    afterVal.classList.remove("cart-summary__after-val--low");
    if (balanceKnown) {
      const remaining = state.balance - subtotal;
      insufficient = remaining < 0;
      afterVal.textContent = formatPoints(remaining);
      if (insufficient) {
        afterVal.classList.add("cart-summary__after-val--low");
      }
    } else {
      afterVal.textContent = "—";
    }
  }

  if (warnEl) {
    if (insufficient) {
      warnEl.textContent = `Not enough AgriPoints for this selection (need ${formatPoints(subtotal - state.balance)} more).`;
      warnEl.hidden = false;
    } else {
      warnEl.textContent = "";
      warnEl.hidden = true;
    }
  }

  const checkoutBtn = $("checkout-btn");
  checkoutBtn.textContent = selectedLines.length
    ? `Review order (${selectedQty})`
    : "Select items to review";
  checkoutBtn.disabled = hasProblem || selectedLines.length === 0 || insufficient;
}

function render({ animate = false } = {}) {
  const shouldAnimate = animate || !state.initialPainted;
  state.initialPainted = true;

  const lines = getCart();
  const hasLines = lines.length > 0;
  $("cart-empty").hidden = hasLines;
  $("cart-footer").hidden = !hasLines;
  if ($("cart-select-bar")) $("cart-select-bar").hidden = !hasLines;
  if ($("clear-cart-btn")) $("clear-cart-btn").hidden = !hasLines;

  $("cart-lines").replaceChildren(...lines.map((l, i) => lineCard(l, i, shouldAnimate)));
  syncSelectAll(lines);

  if (!hasLines) return;
  updateSummary();
}

// 4. BIND
function onLineInput(e) {
  const input = e.target.closest('input[data-action="qty-input"]');
  if (!input) return;
  const id = input.dataset.id;
  const line = getCart().find((l) => l.itemId === id);
  if (!line || problemOf(line)) return;

  const raw = input.value.trim();
  if (raw === "") return;

  const maxAllowed = maxQtyForLine(id);
  let parsed = Math.floor(Number(raw));
  if (!Number.isFinite(parsed) || parsed < 1) {
    parsed = 1;
  } else if (parsed > maxAllowed) {
    parsed = maxAllowed;
    input.value = String(maxAllowed);
    setNotice(`Maximum in stock for ${line.name} is ${maxAllowed}.`);
  } else {
    setNotice("");
  }

  setQuantity(id, parsed);

  const card = input.closest(".cart-line");
  if (card) {
    const subEl = card.querySelector(".cart-line__sub");
    if (subEl) subEl.textContent = formatPoints(line.pricePoints * parsed);
    const incBtn = card.querySelector('button[data-action="inc"]');
    if (incBtn) incBtn.disabled = parsed >= maxAllowed;
  }
  updateSummary();
}

function onLineClick(e) {
  const cb = e.target.closest('input[type="checkbox"][data-action="toggle-select"]');
  if (cb) {
    const id = cb.dataset.id;
    const line = getCart().find((l) => l.itemId === id);
    if (!line || problemOf(line)) return render();
    setLineSelected(id, cb.checked);
    return render();
  }

  const input = e.target.closest('input[data-action="qty-input"]');
  if (input && e.type === "change") {
    const id = input.dataset.id;
    const line = getCart().find((l) => l.itemId === id);
    if (!line || problemOf(line)) return render();
    const maxAllowed = maxQtyForLine(id);
    const parsed = Math.floor(Number(input.value));
    const clamped = Number.isFinite(parsed) ? Math.min(Math.max(parsed, 1), maxAllowed) : 1;
    if (Number.isFinite(parsed) && parsed > maxAllowed) {
      setNotice(`Maximum in stock for ${line.name} is ${maxAllowed}.`);
    } else {
      setNotice("");
    }
    setQuantity(id, clamped);
    return render();
  }

  const btn = e.target.closest("button[data-action]");
  if (!btn) return;
  const id = btn.dataset.id;
  const line = getCart().find((l) => l.itemId === id);
  if (!line) return;

  if (btn.dataset.action === "inc") {
    const stockItem = state.stock.get(id);
    if (stockItem && line.quantity >= Number(stockItem.stockQuantity)) return;
    setQuantity(id, line.quantity + 1);
    setNotice("");
  } else if (btn.dataset.action === "dec") {
    if (line.quantity <= 1) {
      removeAndNotify([line]);
      return;
    }
    setQuantity(id, line.quantity - 1);
    setNotice("");
  } else if (btn.dataset.action === "remove") {
    removeAndNotify([line]);
    return;
  }
  render();
}

function removeAndNotify(targetLines) {
  if (!targetLines.length) return;
  const snapshots = targetLines.map((l) => ({ ...l }));
  const card = targetLines.length === 1
    ? $("cart-lines")?.querySelector(`.cart-line[data-id="${CSS.escape(targetLines[0].itemId)}"]`)
    : null;

  const commit = () => {
    if (targetLines.length === 1) {
      removeLine(targetLines[0].itemId);
      setNotice(`Removed ${snapshots[0].name}.`, { undoLines: snapshots });
    } else {
      clearCart();
      setNotice(`Cleared ${snapshots.length} items from your cart.`, { undoLines: snapshots });
    }
    render();
  };

  if (card) {
    card.classList.add("is-removing");
    setTimeout(commit, 150);
  } else {
    commit();
  }
}

function onClearAll() {
  const lines = getCart();
  if (!lines.length) return;
  removeAndNotify(lines);
}

function onSelectAllChange(e) {
  const eligibleIds = getCart()
    .filter((l) => !problemOf(l))
    .map((l) => l.itemId);
  setAllSelected(e.target.checked, eligibleIds);
  setNotice("");
  render();
}

function openReview() {
  const selectedLines = getSelectedCart().filter((l) => !problemOf(l));
  if (!selectedLines.length) return;

  state.key = newIdempotencyKey();
  state.items = toRequestItems(selectedLines);

  const subtotal = estimateTotal(selectedLines);
  const balanceKnown = typeof state.balance === "number" && Number.isFinite(state.balance);
  const remaining = balanceKnown ? state.balance - subtotal : null;

  const list = $("m-lines");
  if (list) {
    list.replaceChildren(
      ...selectedLines.map((l) => {
        const li = document.createElement("li");
        li.append(
          textEl("span", "", `${l.name} × ${l.quantity}`),
          textEl("span", "", formatPoints(l.pricePoints * l.quantity)),
        );
        return li;
      }),
    );
  }

  $("m-total").textContent = formatPoints(subtotal);
  if ($("m-balance")) {
    $("m-balance").textContent = balanceKnown ? formatPoints(state.balance) : "—";
  }
  if ($("m-after")) {
    $("m-after").textContent = remaining !== null ? formatPoints(remaining) : "—";
    $("m-after").classList.toggle("sheet__after-val--low", remaining !== null && remaining < 0);
  }

  $("m-error").hidden = true;
  $("m-confirm").disabled = false;
  $("m-edit").disabled = false;
  $("review-modal").showModal();
}

// Turns a server error { code, message, details } into text the farmer can act on.
function orderErrorMessage(err) {
  const d = err.details ?? {};
  switch (err.code) {
    case "OUT_OF_STOCK":
      return `${d.name ?? "An item"}: only ${d.available ?? 0} left (you asked for ${d.requested}). Go back and lower the quantity.`;
    case "INSUFFICIENT_FUNDS":
      return d.available !== undefined
        ? `Not enough AgriPoints. You need ${formatPoints(d.required)} and have ${formatPoints(d.available)}.`
        : err.message;
    case "ITEM_UNAVAILABLE":
    case "ITEM_NOT_FOUND":
      return "An item in your cart is no longer available. Go back and remove it.";
    case "CONFLICT":
      return "This order was already sent with different contents. Close this sheet and review again.";
    default:
      return err.message || "Could not place the order.";
  }
}

async function confirmOrder() {
  if (state.submitting) return;
  state.submitting = true;
  $("m-confirm").disabled = true;
  $("m-edit").disabled = true;
  $("m-error").hidden = true;

  try {
    // checkout(items, key): two positional arguments. Response: { order, deliveryToken, replayed }
    const res = await checkout(state.items, state.key);
    removeLinesById(state.items.map((i) => i.itemId)); // only what was actually sent
    $("review-modal").close();
    showDone(res.order ?? res, res.deliveryToken);
  } catch (err) {
    $("m-error").textContent = orderErrorMessage(err);
    $("m-error").hidden = false;
    $("m-confirm").disabled = false;
    $("m-edit").disabled = false;
  } finally {
    state.submitting = false;
  }
}

// The delivery code comes only from the checkout response (deliveryToken). It is never stored.
function showDone(order, token) {
  $("cart-view").hidden = true;
  $("done-view").hidden = false;
  $("done-code").textContent = token ?? order.pickupCode ?? order.deliveryCode ?? order.code ?? "";
  $("done-total").textContent = formatPoints(order.totalPoints);
  $("done-status").textContent = ORDER_LABEL[order.status] ?? order.status;
}

async function copyCode() {
  const code = $("done-code").textContent;
  try {
    await navigator.clipboard.writeText(code);
    $("copy-msg").textContent = "Copied.";
  } catch {
    $("copy-msg").textContent = "Long-press or select the code above to copy.";
  }
}

function bind() {
  $("cart-lines").addEventListener("click", onLineClick);
  $("cart-lines").addEventListener("change", onLineClick);
  $("cart-lines").addEventListener("input", onLineInput);
  $("cart-lines").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target.matches('input[data-action="qty-input"]')) {
      e.preventDefault();
      e.target.blur();
    }
  });
  $("select-all-cb")?.addEventListener("change", onSelectAllChange);
  $("clear-cart-btn")?.addEventListener("click", onClearAll);
  $("cart-notice")?.addEventListener("click", (e) => {
    if (e.target.closest('button[data-action="undo"]')) undoRemove();
  });
  $("checkout-btn").addEventListener("click", openReview);
  $("m-edit").addEventListener("click", () => $("review-modal").close());
  $("m-confirm").addEventListener("click", confirmOrder);
  $("copy-btn").addEventListener("click", copyCode);
  $("review-modal").addEventListener("cancel", (e) => e.preventDefault()); // Esc must not close it
  window.addEventListener("pageshow", () => render());
  window.addEventListener("storage", () => render());
}

function init() {
  if (!requireRole("FARMER")) return;
  mountFarmerShell("shop");
  bind();
  render(); // paint from sessionStorage immediately, then refine with stock & balance
  load();
}

init();