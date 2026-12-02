import { requireRole } from "../../shared/js/auth.js";
import { mountFarmerShell } from "../../shared/js/ui/farmer-shell.js";
import { formatDateTime, formatPoints } from "../../shared/js/format.js";
import { orderPill, shortId } from "../../shared/js/status.js";
import { listMyOrders } from "../../client-api/barter.api.js";

const $ = (id) => document.getElementById(id);
const state = { orders: [], nextCursor: null, loadingMore: false, initialPainted: false };

function orderSummary(o) {
  return (o.items || []).map((i) => `${i.name} × ${i.quantity}`).join(", ");
}

function renderOrderLines(container, items = []) {
  container.replaceChildren();
  if (!items.length) {
    container.textContent = "—";
    return;
  }
  for (const item of items) {
    const row = document.createElement("div");
    const lineTotal =
      item.lineTotalPoints != null
        ? item.lineTotalPoints
        : item.pricePoints != null
          ? Number(item.pricePoints) * Number(item.quantity || 0)
          : null;
    row.textContent =
      lineTotal != null
        ? `${item.name} × ${item.quantity} (${formatPoints(lineTotal)})`
        : `${item.name} × ${item.quantity}`;
    container.append(row);
  }
}

function openReceiptModal(order) {
  const modal = $("receipt-modal");
  if (!modal || !order) return;

  const refEl = $("or-ref");
  refEl.textContent = shortId(order.id);
  refEl.title = order.id ?? "";

  $("or-status").replaceChildren(orderPill(order.status));
  renderOrderLines($("or-items"), order.items);
  $("or-total").textContent = formatPoints(order.totalPoints ?? 0);
  $("or-date").textContent = order.createdAt ? formatDateTime(order.createdAt) : "—";

  const hasDelivered = Boolean(order.deliveredAt);
  $("or-delivered-label").hidden = !hasDelivered;
  $("or-delivered").hidden = !hasDelivered;
  $("or-delivered").textContent = hasDelivered ? formatDateTime(order.deliveredAt) : "";

  $("or-note").textContent =
    order.status === "DELIVERED"
      ? "Order delivered and verified at the barter counter."
      : "Present the one-time delivery token issued at checkout when claiming your items.";

  if (typeof modal.showModal === "function") {
    if (!modal.open) modal.showModal();
  } else {
    modal.setAttribute("open", "");
  }
}

function closeReceiptModal() {
  const modal = $("receipt-modal");
  if (!modal) return;
  if (typeof modal.close === "function" && modal.open) modal.close();
  else modal.removeAttribute("open");
}

function orderCard(o, index, animate = false) {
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

  const title = document.createElement("span");
  title.className = "status-card__title";
  title.textContent = orderSummary(o);

  const meta = document.createElement("span");
  meta.className = "status-card__meta text-muted";
  meta.textContent = `${formatPoints(o.totalPoints)} · ${formatDateTime(o.createdAt)}`;

  card.append(title, orderPill(o.status), meta); // the pill always carries text
  card.addEventListener("click", () => openReceiptModal(o));
  return card;
}

function renderOrders({ animate = false } = {}) {
  const shouldAnimate = animate || !state.initialPainted;
  if (state.orders.length > 0) {
    state.initialPainted = true;
  }
  $("order-list").replaceChildren(
    ...state.orders.map((o, i) => orderCard(o, i, shouldAnimate)),
  );
  $("more-wrap").hidden = !state.nextCursor;
}

async function loadOrders(reset = true) {
  if (state.loadingMore) return;
  state.loadingMore = true;
  $("retry-btn").hidden = true;
  $("empty-state").hidden = true;
  $("list-state").textContent = "Loading…";
  try {
    const res = await listMyOrders({ limit: 10, cursor: reset ? undefined : state.nextCursor });
    // Skip rows already shown (a new order shifts the cursor and repeats a row)
    const seen = new Set(reset ? [] : state.orders.map((o) => o.id));
    state.orders = reset
      ? res.orders
      : [...state.orders, ...res.orders.filter((o) => !seen.has(o.id))];
    state.nextCursor = res.nextCursor;
    $("list-state").textContent = "";
    $("empty-state").hidden = state.orders.length > 0;
  } catch (err) {
    $("list-state").textContent = err.message || "Could not load orders.";
    $("retry-btn").hidden = false;
  }
  state.loadingMore = false;
  renderOrders({ animate: reset });
}

function bind() {
  $("more-btn").addEventListener("click", () => loadOrders(false));
  $("retry-btn").addEventListener("click", () => loadOrders(state.orders.length === 0));
  $("receipt-x")?.addEventListener("click", closeReceiptModal);
  $("receipt-done")?.addEventListener("click", closeReceiptModal);
  $("receipt-modal")?.addEventListener("click", (ev) => {
    if (ev.target === $("receipt-modal")) closeReceiptModal();
  });
}

function init() {
  if (!requireRole("FARMER")) return;
  mountFarmerShell("shop");
  bind();
  loadOrders(true);
}

init();