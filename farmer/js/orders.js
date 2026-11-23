import { requireRole } from "../../shared/js/auth.js";
import { mountFarmerShell } from "../../shared/js/ui/farmer-shell.js";
import { formatDate, formatPoints } from "../../shared/js/format.js";
import { orderPill } from "../../shared/js/status.js";
import { listMyOrders } from "../../api/barter.api.js";

const $ = (id) => document.getElementById(id);
const state = { orders: [], nextCursor: null, loadingMore: false, initialPainted: false };

function orderSummary(o) {
  return o.items.map((i) => `${i.name} × ${i.quantity}`).join(", ");
}

function orderCard(o, index, animate = false) {
  const card = document.createElement("div");
  card.className = `card status-card tap-card${animate ? " enter-fade" : ""}`;
  if (animate) {
    card.style.animationDelay = `${Math.min(index, 7) * 25}ms`;
  }

  const title = document.createElement("span");
  title.className = "status-card__title";
  title.textContent = orderSummary(o);

  const meta = document.createElement("span");
  meta.className = "status-card__meta text-muted";
  meta.textContent = `${formatPoints(o.totalPoints)} · ${formatDate(o.createdAt)}`;

  card.append(title, orderPill(o.status), meta); // the pill always carries text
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
}

function init() {
  if (!requireRole("FARMER")) return;
  mountFarmerShell("shop");
  bind();
  loadOrders(true);
}

init();