import { requireRole } from "../../shared/js/auth.js";
import { mountFarmerShell } from "../../shared/js/ui/farmer-shell.js";
import { formatPoints } from "../../shared/js/format.js";
import { listItems } from "../../api/products.api.js";
import { addToCart, quantityOf, cartCount } from "./cart.js";

const LOW_STOCK = 5; // show "Only N left" at or below this

const state = { status: "loading", items: [], message: "", justAddedId: null };
let addedTimer = null;

const els = {
  grid: document.getElementById("shop-grid"),
  stateBox: document.getElementById("shop-state"),
  notice: document.getElementById("shop-notice"),
  count: document.getElementById("cart-count"),
  cartLink: document.getElementById("cart-link"),
};

// Small helper so user text always goes through textContent (never innerHTML).
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function setNotice(text, isError = false) {
  els.notice.classList.toggle("shop-notice--error", isError);
  els.notice.textContent = text;
}

function bumpCartBadge() {
  els.count.classList.remove("is-bumped");
  void els.count.offsetWidth; // restart CSS transition on rapid taps
  els.count.classList.add("is-bumped");
  setTimeout(() => els.count.classList.remove("is-bumped"), 240);
}

async function load() {
  state.status = "loading";
  render();
  try {
    const res = await listItems();
    const items = Array.isArray(res) ? res : res.items; // accept { items } or a bare array
    state.items = (items || []).filter((i) => i.isVisible !== false);
    state.status = state.items.length ? "ready" : "empty";
  } catch (err) {
    state.message = err.message || "We couldn't load the shop.";
    state.status = "error";
  }
  render();
}

function renderCard(item) {
  const inCart = quantityOf(item.id);
  const outOfStock = !item.inStock || item.stockQuantity < 1;
  const maxedOut = !outOfStock && inCart >= item.stockQuantity;
  const justAdded = state.justAddedId === item.id;

  const card = el("article", `card shop-card${inCart > 0 ? " shop-card--in-cart" : ""}`);
  card.dataset.id = item.id;
  card.append(el("h2", "shop-card__name", item.name));
  if (item.description) card.append(el("p", "shop-card__desc", item.description));
  card.append(el("p", "shop-card__price", `${formatPoints(item.pricePoints)} each`));

  if (outOfStock) {
    card.append(el("p", "shop-card__stock shop-card__stock--out", "Out of stock"));
  } else if (item.stockQuantity <= LOW_STOCK) {
    card.append(el("p", "shop-card__stock shop-card__stock--low", `Only ${item.stockQuantity} left`));
  }
  if (inCart > 0) card.append(el("p", "shop-card__incart", `In cart: ${inCart}`));

  const btn = el(
    "button",
    `btn ${justAdded ? "btn--added" : "btn--primary"} btn--block`,
    outOfStock ? "Out of stock" : justAdded ? "Added ✓" : maxedOut ? "All in cart" : "Add to cart",
  );
  btn.type = "button";
  btn.dataset.action = "add";
  btn.disabled = outOfStock || maxedOut;
  card.append(btn);
  return card;
}

function renderState() {
  els.stateBox.replaceChildren();
  if (state.status === "empty") {
    els.stateBox.append(el("p", "state", "The shop has no items right now."));
  } else if (state.status === "error") {
    const box = el("div", "state");
    box.append(el("p", "", state.message));
    const retry = el("button", "btn btn--outline", "Try again");
    retry.type = "button";
    retry.dataset.action = "retry";
    box.append(retry);
    els.stateBox.append(box);
  }
}

function renderSkeletons() {
  return Array.from({ length: 4 }, () => el("div", "skeleton shop-skeleton"));
}

function render() {
  const n = cartCount();
  els.count.textContent = String(n);
  els.cartLink.setAttribute("aria-label", `Cart, ${n} ${n === 1 ? "item" : "items"}`);
  renderState();
  const nodes =
    state.status === "ready" ? state.items.map(renderCard)
    : state.status === "loading" ? renderSkeletons()
    : [];
  els.grid.replaceChildren(...nodes);
}

function bind() {
  // One listener for the whole page (event delegation).
  document.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-action]");
    if (!btn) return;
    if (btn.dataset.action === "retry") return load();
    if (btn.dataset.action !== "add") return;

    const card = btn.closest("[data-id]");
    const item = state.items.find((i) => i.id === card.dataset.id);
    if (!item) return;

    const result = addToCart(item, 1);
    if (result.ok) {
      const nextQty = quantityOf(item.id);
      setNotice(`Added ${item.name} to your cart (${nextQty} in cart).`, false);
      state.justAddedId = item.id;
      clearTimeout(addedTimer);
      addedTimer = setTimeout(() => {
        state.justAddedId = null;
        render();
      }, 1100);
      render();
      bumpCartBadge();
      return;
    }

    if (result.reason === "stock") {
      setNotice(`No more ${item.name} in stock.`, true);
    } else {
      setNotice("Your cart is full.", true);
    }
    render();
  });

  // Back/forward restores the page from cache: re-read the cart so the badge is right.
  window.addEventListener("pageshow", (e) => { if (e.persisted) render(); });
}

if (requireRole("FARMER")) {
  mountFarmerShell("shop");
  bind();
  load();
}