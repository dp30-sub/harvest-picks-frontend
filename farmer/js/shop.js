import { requireRole } from "../../shared/js/auth.js";
import { mountFarmerShell } from "../../shared/js/ui/farmer-shell.js";
import { formatPoints } from "../../shared/js/format.js";
import { listItems } from "../../api/products.api.js";
import { addToCart, quantityOf, cartCount } from "./cart.js";

const LOW_STOCK = 5; // show "Only N left" at or below this
const CATEGORY_STORAGE_KEY = "hp_mod_item_categories_v1";

// Frontend category definitions (kept client-side until backend maps categories to IDs).
// Crops, vegetables, and fruits are grouped together under "crops-produce".
const CATEGORIES = [
  {
    key: "dairy-product",
    label: "Dairy product",
    pattern: /\b(dairy|milk|cheese|yogurt|butter|cream|gatas|keso|egg|eggs|itlog)\b/i,
  },
  {
    key: "meat",
    label: "Meat",
    pattern: /\b(meat|pork|beef|chicken|poultry|fish|tilapia|bangus|hog|pig|karne|baboy|manok|isda)\b/i,
  },
  {
    key: "crops-produce",
    label: "Crops, vegetables & fruits",
    pattern: /\b(crop|crops|vegetable|vegetables|fruit|fruits|seed|seeds|rice|corn|grain|tomato|eggplant|talong|okra|sitaw|kalabasa|kamatis|gulay|mango|banana|saging|papaya|citrus|calamansi|prutas)\b/i,
  },
  {
    key: "farming-equipment",
    label: "Farming equipment",
    pattern: /\b(fertilizer|compost|urea|trowel|shovel|sprayer|hose|rake|boots|gloves|tool|tools|equipment|sack|pack)\b/i,
  },
];

function loadCategoryMap() {
  try {
    const raw = localStorage.getItem(CATEGORY_STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function inferCategoryKey(item) {
  const haystack = `${item?.name ?? ""} ${item?.description ?? ""}`;
  const hit = CATEGORIES.find((c) => c.pattern.test(haystack));
  return hit ? hit.key : "";
}

function resolveCategoryKey(item, map) {
  if (item?.id && map[item.id]) return map[item.id];
  return inferCategoryKey(item) || "other";
}

const state = {
  status: "loading",
  items: [],
  message: "",
  justAddedId: null,
  activeItemId: null,
  activeCategory: "all",
  categoryMap: loadCategoryMap(),
};
let addedTimer = null;

const els = {
  grid: document.getElementById("shop-grid"),
  cats: document.getElementById("shop-cats"),
  stateBox: document.getElementById("shop-state"),
  notice: document.getElementById("shop-notice"),
  count: document.getElementById("cart-count"),
  cartLink: document.getElementById("cart-link"),
  modal: document.getElementById("product-modal"),
  modalX: document.getElementById("prod-modal-x"),
  modalInitial: document.getElementById("prod-modal-initial"),
  modalName: document.getElementById("prod-modal-name"),
  modalDesc: document.getElementById("prod-modal-desc"),
  modalCat: document.getElementById("prod-modal-cat"),
  modalPrice: document.getElementById("prod-modal-price"),
  modalAvail: document.getElementById("prod-modal-avail"),
  inCartLabel: document.getElementById("prod-incart-label"),
  modalInCart: document.getElementById("prod-modal-incart"),
  modalAdd: document.getElementById("prod-modal-add"),
};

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
  void els.count.offsetWidth;
  els.count.classList.add("is-bumped");
  setTimeout(() => els.count.classList.remove("is-bumped"), 240);
}

function initialFor(name) {
  const ch = String(name ?? "").trim().charAt(0).toUpperCase();
  return ch || "•";
}

function categoryOf(item) {
  return resolveCategoryKey(item, state.categoryMap);
}

function categoryLabelOf(item) {
  const key = categoryOf(item);
  return CATEGORIES.find((c) => c.key === key)?.label || "Other";
}

function getFilterTabs(items) {
  const tabs = [
    { key: "all", label: "All", match: () => true },
    ...CATEGORIES.map((c) => ({
      key: c.key,
      label: c.label,
      match: (item) => categoryOf(item) === c.key,
    })),
  ];

  const hasOther = items.some((item) => categoryOf(item) === "other");
  if (hasOther) {
    tabs.push({
      key: "other",
      label: "Other",
      match: (item) => categoryOf(item) === "other",
    });
  }

  return tabs;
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
  state.categoryMap = loadCategoryMap();
  render();
  try {
    const res = await listItems();
    const items = Array.isArray(res) ? res : res.items;
    state.items = (items || []).filter((i) => i.isVisible !== false);
    state.status = state.items.length ? "ready" : "empty";
  } catch (err) {
    state.message = err.message || "We couldn't load the shop.";
    state.status = "error";
  }
  render();
}

function renderCategories() {
  if (!els.cats) return;
  if (state.status !== "ready" || state.items.length === 0) {
    els.cats.hidden = true;
    els.cats.replaceChildren();
    return;
  }

  const tabs = getFilterTabs(state.items);
  if (!tabs.some((t) => t.key === state.activeCategory)) {
    state.activeCategory = "all";
  }

  const nodes = tabs.map((tab) => {
    const count = state.items.filter(tab.match).length;
    const isActive = state.activeCategory === tab.key;
    const btn = el("button", `shop-cat${isActive ? " shop-cat--active" : ""}`);
    btn.type = "button";
    btn.dataset.category = tab.key;
    btn.setAttribute("aria-pressed", String(isActive));
    btn.append(
      el("span", "shop-cat__label", tab.label),
      el("span", "shop-cat__count", String(count)),
    );
    return btn;
  });

  els.cats.hidden = false;
  els.cats.replaceChildren(...nodes);
}

function renderCard(item) {
  const flags = itemFlags(item);
  const { inCart, stockQty, outOfStock, maxedOut, justAdded } = flags;

  const card = el(
    "article",
    `card shop-card${inCart > 0 ? " shop-card--in-cart" : ""}${outOfStock ? " shop-card--out" : ""}`,
  );
  card.dataset.id = item.id;
  card.tabIndex = 0;
  card.setAttribute("role", "button");
  card.setAttribute("aria-label", `View details for ${item.name}`);

  const media = el("div", "shop-card__media");
  media.append(el("span", "shop-card__initial", initialFor(item.name)));
  card.append(media);

  card.append(el("span", "shop-card__badge", categoryLabelOf(item)));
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

  if (els.modalCat) els.modalCat.textContent = categoryLabelOf(item);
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

function renderState(visibleCount = state.items.length) {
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
  } else if (state.status === "ready" && visibleCount === 0) {
    els.stateBox.append(el("p", "state", "No items in this category right now."));
  }
}

function renderSkeletons() {
  return Array.from({ length: 4 }, () => el("div", "skeleton shop-skeleton"));
}

function render() {
  const n = cartCount();
  els.count.textContent = String(n);
  els.cartLink.setAttribute("aria-label", `Cart, ${n} ${n === 1 ? "item" : "items"}`);
  renderCategories();

  const tabs = getFilterTabs(state.items);
  const activeTab = tabs.find((t) => t.key === state.activeCategory) || tabs[0];
  const filtered = state.status === "ready" ? state.items.filter(activeTab.match) : [];

  renderState(filtered.length);
  const nodes =
    state.status === "ready" ? filtered.map(renderCard)
    : state.status === "loading" ? renderSkeletons()
    : [];
  els.grid.replaceChildren(...nodes);
  renderModal();
}

function bind() {
  els.cats?.addEventListener("click", (e) => {
    const pill = e.target.closest("button[data-category]");
    if (!pill) return;
    state.activeCategory = pill.dataset.category;
    render();
  });

  document.addEventListener("click", (e) => {
    const retryBtn = e.target.closest('button[data-action="retry"]');
    if (retryBtn) return load();

    const addBtn = e.target.closest('button[data-action="add"]');
    if (addBtn) {
      const card = addBtn.closest("[data-id]");
      if (!card) return;
      const item = state.items.find((i) => i.id === card.dataset.id);
      if (item) handleAddItem(item);
      return;
    }

    if (e.target.closest("button, a, input, label")) return;

    const card = e.target.closest(".shop-card[data-id]");
    if (!card) return;
    const item = state.items.find((i) => i.id === card.dataset.id);
    if (item) openProductModal(item.id);
  });

  els.grid?.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    if (e.target.closest("button, a, input, label")) return;
    const card = e.target.closest(".shop-card[data-id]");
    if (!card) return;
    e.preventDefault();
    const item = state.items.find((i) => i.id === card.dataset.id);
    if (item) openProductModal(item.id);
  });

  els.modalAdd?.addEventListener("click", () => {
    const item = state.items.find((i) => i.id === state.activeItemId);
    if (item) handleAddItem(item);
  });

  els.modalX?.addEventListener("click", closeProductModal);
  els.modal?.addEventListener("click", (e) => {
    if (e.target === els.modal) closeProductModal();
  });

  window.addEventListener("storage", (e) => {
    if (e.key === CATEGORY_STORAGE_KEY) {
      state.categoryMap = loadCategoryMap();
      render();
    }
  });

  window.addEventListener("pageshow", () => {
    state.categoryMap = loadCategoryMap();
    render();
  });
}

if (requireRole("FARMER")) {
  mountFarmerShell("shop");
  bind();
  load();
}