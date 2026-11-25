// Cart store. Lives in sessionStorage so it survives page changes but not a closed tab.
// It keeps name and price only to DISPLAY the cart. Checkout sends itemId + quantity, never prices.
const KEY = "hp_cart";
const MAX_LINES = 50;       // backend limit: 1 to 50 lines
const MAX_QTY = 1000000;    // backend limit per line

function normalizeLine(raw) {
  return {
    itemId: raw.itemId,
    name: raw.name,
    pricePoints: raw.pricePoints,
    quantity: raw.quantity,
    selected: raw.selected !== false,
  };
}

function read() {
  try {
    const lines = JSON.parse(sessionStorage.getItem(KEY));
    return Array.isArray(lines) ? lines.map(normalizeLine) : [];
  } catch {
    return []; // corrupt or blocked storage: act like an empty cart
  }
}

function write(lines) {
  try { sessionStorage.setItem(KEY, JSON.stringify(lines)); } catch { /* storage full or blocked */ }
}

export function getCart() { return read(); }

export function getSelectedCart() {
  return read().filter((l) => l.selected);
}

export function quantityOf(itemId) {
  const line = read().find((l) => l.itemId === itemId);
  return line ? line.quantity : 0;
}

// Returns { ok: true } or { ok: false, reason }. Stock is a UI hint only; the server decides.
export function addToCart(item, qty = 1, { selected = true } = {}) {
  const lines = read();
  const line = lines.find((l) => l.itemId === item.id);
  const next = (line ? line.quantity : 0) + qty;
  if (next > item.stockQuantity) return { ok: false, reason: "stock" };
  if (next > MAX_QTY) return { ok: false, reason: "max" };
  if (line) {
    line.quantity = next;
    line.pricePoints = item.pricePoints; // refresh the displayed price
    if (selected) line.selected = true;
  } else {
    if (lines.length >= MAX_LINES) return { ok: false, reason: "lines" };
    lines.push({
      itemId: item.id,
      name: item.name,
      pricePoints: item.pricePoints,
      quantity: qty,
      selected: selected !== false,
    });
  }
  write(lines);
  return { ok: true };
}

export function setLineSelected(itemId, selected) {
  const lines = read();
  const line = lines.find((l) => l.itemId === itemId);
  if (line) {
    line.selected = Boolean(selected);
    write(lines);
  }
}

export function setAllSelected(selected, eligibleIds = null) {
  const flag = Boolean(selected);
  const allowed = eligibleIds ? new Set(eligibleIds) : null;
  const lines = read().map((line) => {
    if (!flag) return { ...line, selected: false };
    if (allowed && !allowed.has(line.itemId)) return line;
    return { ...line, selected: true };
  });
  write(lines);
}

export function setQuantity(itemId, qty) {
  const q = Math.floor(Number(qty));
  if (!Number.isFinite(q) || q < 1) return removeLine(itemId);
  const lines = read();
  const line = lines.find((l) => l.itemId === itemId);
  if (line) { line.quantity = Math.min(q, MAX_QTY); write(lines); }
}

export function removeLine(itemId) {
  write(read().filter((l) => l.itemId !== itemId));
}

export function removeSelectedLines() {
  const remaining = read().filter((l) => !l.selected);
  if (remaining.length === 0) clearCart();
  else write(remaining);
}

export function removeLinesById(ids) {
  const sent = new Set(ids);
  const remaining = read().filter((l) => !sent.has(l.itemId));
  if (remaining.length === 0) clearCart();
  else write(remaining);
}

export function clearCart() {
  try { sessionStorage.removeItem(KEY); } catch { /* ignore */ }
}

export function cartCount() {
  return read().reduce((sum, l) => sum + l.quantity, 0);
}

// The exact body shape for POST /api/barter/orders: ids and quantities only (selected lines).
export function toRequestItems(lines = getSelectedCart()) {
  return lines.map((l) => ({ itemId: l.itemId, quantity: l.quantity }));
}

// Display-only estimate, to be labelled "Estimate". The order response totalPoints is the authority.
export function estimateTotal(lines = getSelectedCart()) {
  return lines.reduce((sum, l) => sum + l.pricePoints * l.quantity, 0);
}