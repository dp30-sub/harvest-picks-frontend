import { requireRole } from "../../shared/js/auth.js";
import { mountFarmerShell } from "../../shared/js/ui/farmer-shell.js";
import { formatPoints } from "../../shared/js/format.js";
import { listItems } from "../../api/products.api.js";
import { addToCart, quantityOf, cartCount } from "./cart.js";

const LOW_STOCK = 5; // show "Only N left" at or below this

const state = {
  status: "loading",
  items: [],
  message: "",
  justAddedId: null,
  activeItemId: null,
};
let addedTimer = null;

const els = {
  grid: document.getElementById("shop-grid"),
  stateBox: document.getElementById("shop-state"),
  notice: document.getElementById("shop-notice"),
  count: document.getElementById("cart-count"),
  cartLink: document.getElementById("cart-link"),
  modal: document.getElementById("product-modal"),
  modalX: document.getElementById("prod-modal-x"),
  modalInitial: document.getElementById("prod-modal-initial"),
  modalName: document.getElementById("prod-modal-name"),
  modalDesc: document.getElementById("prod-modal-desc"),
  catLabel: document.getElementById("prod-cat-label"),
  modalCat: document.getElementById("prod-modal-cat"),
  modalPrice: document.getElementById("prod-modal-price"),
  modalAvail: document.getElementById("prod-modal-avail"),
  inCartLabel: document.getElementById("prod-incart-label"),
  modalInCart: document.getElementById("prod-modal-incart"),
  modalAdd: document.getElementById("prod-modal-add"),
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

function initialFor(name) {
  const ch = String(name ?? "").trim().charAt(0).toUpperCase();
  return ch || "•";
}

function itemFlags(item) {
  const inCart = quantityOf(item.id);
  const stockQty = Number(item.stockQuantity ?? 0);
  const outOfStock = !item.inStock || stockQty < 1;
  const maxedOut = !outOfStock && inCart >= stockQty;
  const justAdded = state.justAddedId === item.id;
  return { inCart, stockQty, outOfStock, maxedOut, justAdded };
}

function addButtonLabel({ outOfStock, maxedOut, justAdded }) {
  if (outOfStock) return "Out of stock";
  if (justAdded) return "Added ✓";
  if (maxedOut) return "All in cart";
  return "Add to cart";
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
  const flags = itemFlags(item);
  const { inCart, stockQty, outOfStock, maxedOut, justAdded } = flags;

  const card = el(
    "article",
    `card shop-card${inCart > 0 ? " shop-card--in-cart" : ""}${outOfStock ? " shop-card--out" : ""}`,
  );
  card.dataset.id = item.id;

  const media = el("div", "shop-card__media");
  media.append(el("span", "shop-card__initial", initialFor(item.name)));
  card.append(media);

  card.append(el("h2", "shop-card__name", item.name));
  if (item.description) card.append(el("p", "shop-card__desc", item.description));

  const priceRow = el("div", "shop-card__price-row");
  priceRow.append(
    el("span", "shop-card__price", formatPoints(item.pricePoints)),
    el("span", "shop-card__unit", "each"),
  );
  card.append(priceRow);

  if (outOfStock) {
    card.append(el("p", "shop-card__stock shop-card__stock--out", "Out of stock"));
  } else if (stockQty <= LOW_STOCK) {
    card.append(el("p", "shop-card__stock shop-card__stock--low", `Only ${stockQty} left`));
  }
  if (inCart > 0) card.append(el("p", "shop-card__incart", `In cart: ${inCart}`));

  const infoBtn = el("button", "btn btn--secondary btn--block", "Product info");
  infoBtn.type = "button";
  infoBtn.dataset.action = "info";
  card.append(infoBtn);

  const addBtn = el(
    "button",
    `btn ${justAdded ? "btn--added" : "btn--primary"} btn--block`,
    addButtonLabel(flags),
  );
  addBtn.type = "button";
  addBtn.dataset.action = "add";
  addBtn.disabled = outOfStock || maxedOut;
  card.append(addBtn);
  return card;
}

function renderModal() {
  if (!els.modal) return;
  const item = state.items.find((i) => i.id === state.activeItemId);
  if (!item) return;

  const flags = itemFlags(item);
  const { inCart, stockQty, outOfStock, maxedOut, justAdded } = flags;

  if (els.modalInitial) els.modalInitial.textContent = initialFor(item.name);
  if (els.modalName) els.modalName.textContent = item.name;

  if (els.modalDesc) {
    if (item.description) {
      els.modalDesc.textContent = item.description;
      els.modalDesc.hidden = false;
    } else {
      els.modalDesc.textContent = "";
      els.modalDesc.hidden = true;
    }
  }

  const hasCat = Boolean(item.category);
  if (els.catLabel) els.catLabel.hidden = !hasCat;
  if (els.modalCat) {
    els.modalCat.hidden = !hasCat;
    els.modalCat.textContent = hasCat ? String(item.category) : "";
  }

  if (els.modalPrice) els.modalPrice.textContent = `${formatPoints(item.pricePoints)} each`;
  if (els.modalAvail) {
    els.modalAvail.textContent = outOfStock
      ? "Out of stock"
      : stockQty <= LOW_STOCK
        ? `Only ${stockQty} left`
        : "In stock";
  }

  if (els.inCartLabel) els.inCartLabel.hidden = inCart < 1;
  if (els.modalInCart) {
    els.modalInCart.hidden = inCart < 1;
    els.modalInCart.textContent = inCart > 0 ? String(inCart) : "";
  }

  if (els.modalAdd) {
    els.modalAdd.className = `btn ${justAdded ? "btn--added" : "btn--primary"} btn--block`;
    els.modalAdd.textContent = addButtonLabel(flags);
    els.modalAdd.disabled = outOfStock || maxedOut;
  }
}

function openProductModal(itemId) {
  state.activeItemId = itemId;
  renderModal();
  if (!els.modal) return;
  if (typeof els.modal.showModal === "function") {
    if (!els.modal.open) els.modal.showModal();
  } else {
    els.modal.setAttribute("open", "");
  }
}

function closeProductModal() {
  state.activeItemId = null;
  if (!els.modal) return;
  if (typeof els.modal.close === "function" && els.modal.open) els.modal.close();
  else els.modal.removeAttribute("open");
}

function handleAddItem(item) {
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
  renderModal();
}

function bind() {
  // One listener for the whole page (event delegation).
  document.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-action]");
    if (!btn) return;
    if (btn.dataset.action === "retry") return load();

    const card = btn.closest("[data-id]");
    if (!card) return;
    const item = state.items.find((i) => i.id === card.dataset.id);
    if (!item) return;

    if (btn.dataset.action === "info") {
      openProductModal(item.id);
      return;
    }

    if (btn.dataset.action === "add") {
      handleAddItem(item);
    }
  });

  els.modalAdd?.addEventListener("click", () => {
    const item = state.items.find((i) => i.id === state.activeItemId);
    if (item) handleAddItem(item);
  });

  els.modalX?.addEventListener("click", closeProductModal);
  els.modal?.addEventListener("click", (e) => {
    if (e.target === els.modal) closeProductModal();
  });

  // Back/forward restores the page from cache: re-read the cart so the badge is right.
  window.addEventListener("pageshow", (e) => { if (e.persisted) render(); });
}

if (requireRole("FARMER")) {
  mountFarmerShell("shop");
  bind();
  load();
}