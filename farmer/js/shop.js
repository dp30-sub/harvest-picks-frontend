import { requireRole } from "../../shared/js/auth.js";
import { mountFarmerShell } from "../../shared/js/ui/farmer-shell.js";
import { formatPoints } from "../../shared/js/format.js";
import {
  resolveItemImage,
  FALLBACK_ASSET,
  IMAGE_STORAGE_KEY,
  stripItemMeta,
  extractIconSlug,
} from "../../shared/js/item-media.js";
import { listItems } from "../../client-api/products.api.js";
import { addToCart, setQuantity, removeLine, quantityOf, cartCount } from "./cart.js";

const LOW_STOCK = 5; // show "Only N left" at or below this
const MAX_QTY = 1000000; // same per-line limit as cart.js
const CATEGORY_STORAGE_KEY = "hp_mod_item_categories_v1";

// Frontend category definitions (kept client-side until backend maps categories to IDs).
const CATEGORIES = [
  {
    key: "grains",
    label: "Grains",
    pattern: /\b(grain|grains|rice|palay|bigas|corn|mais|wheat|oat|oats|barley|sorghum|millet|cereal)\b/i,
  },
  {
    key: "vegetables",
    label: "Vegetables",
    pattern: /\b(vegetable|vegetables|gulay|tomato|kamatis|eggplant|talong|okra|sitaw|squash|kalabasa|cabbage|repolyo|pechay|kangkong|ampalaya|carrot|onion|sibuyas|garlic|bawang|potato|patatas|pepper|sili|lettuce|spinach|radish|labanos)\b/i,
  },
  {
    key: "fruits",
    label: "Fruits",
    pattern: /\b(fruit|fruits|prutas|mango|mangga|banana|saging|papaya|citrus|calamansi|pineapple|pinya|watermelon|pakwan|melon|guava|bayabas|avocado|pomelo|suha|coconut|niyog|orange|apple|grape|grapes)\b/i,
  },
  {
    key: "seeds",
    label: "Seeds",
    pattern: /\b(seed|seeds|binhi|seedling|seedlings|punla|hybrid|germination|kernel|kernels)\b/i,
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

const VALID_CATEGORY_KEYS = new Set(CATEGORIES.map((c) => c.key));

function inferCategoryKey(item) {
  const iconSlug = extractIconSlug(item?.description);
  if (iconSlug && VALID_CATEGORY_KEYS.has(iconSlug)) return iconSlug;

  const haystack = `${item?.name ?? ""} ${stripItemMeta(item?.description)}`;
  const hit = CATEGORIES.find((c) => c.pattern.test(haystack));
  return hit ? hit.key : "";
}

function resolveCategoryKey(item, map) {
  const saved = item?.id ? map[item.id] : "";
  if (saved && VALID_CATEGORY_KEYS.has(saved)) return saved;
  return inferCategoryKey(item) || "other";
}

const state = {
  status: "loading",
  items: [],
  message: "",
  activeItemId: null, // product info modal
  qtyItemId: null,    // quantity modal
  qty: 1,             // target quantity in the quantity modal
  activeCategory: "all",
  searchQuery: "",
  categoryMap: loadCategoryMap(),
};

const els = {
  grid: document.getElementById("shop-grid"),
  controls: document.getElementById("shop-controls"),
  search: document.getElementById("shop-search"),
  searchClear: document.getElementById("shop-search-clear"),
  catSelect: document.getElementById("shop-cat-select"),
  cats: document.getElementById("shop-cats"),
  stateBox: document.getElementById("shop-state"),
  notice: document.getElementById("shop-notice"),
  count: document.getElementById("cart-count"),
  cartLink: document.getElementById("cart-link"),
  // product info modal
  modal: document.getElementById("product-modal"),
  modalX: document.getElementById("prod-modal-x"),
  modalMedia: document.getElementById("prod-modal-media"),
  modalImg: document.getElementById("prod-modal-img"),
  modalName: document.getElementById("prod-modal-name"),
  modalDesc: document.getElementById("prod-modal-desc"),
  modalCat: document.getElementById("prod-modal-cat"),
  modalPrice: document.getElementById("prod-modal-price"),
  modalAvail: document.getElementById("prod-modal-avail"),
  inCartLabel: document.getElementById("prod-incart-label"),
  modalInCart: document.getElementById("prod-modal-incart"),
  modalAdd: document.getElementById("prod-modal-add"),
  // quantity modal
  qtyModal: document.getElementById("qty-modal"),
  qtyTitle: document.getElementById("qty-modal-title"),
  qtyX: document.getElementById("qty-modal-x"),
  qtyName: document.getElementById("qty-name"),
  qtyUnit: document.getElementById("qty-unit"),
  qtyDec: document.getElementById("qty-dec"),
  qtyInc: document.getElementById("qty-inc"),
  qtyValue: document.getElementById("qty-value"),
  qtyTotal: document.getElementById("qty-total"),
  qtyHint: document.getElementById("qty-hint"),
  qtyConfirm: document.getElementById("qty-confirm"),
  qtyRemove: document.getElementById("qty-remove"),
  qtyCancel: document.getElementById("qty-cancel"),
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

function showDialog(dialog) {
  if (!dialog) return;
  if (typeof dialog.showModal === "function") {
    if (!dialog.open) dialog.showModal();
  } else {
    dialog.setAttribute("open", "");
  }
}

function hideDialog(dialog) {
  if (!dialog) return;
  if (typeof dialog.close === "function" && dialog.open) dialog.close();
  else dialog.removeAttribute("open");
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

function applyItemMedia(container, img, item, photoClass, initialClass) {
  const catKey = categoryOf(item);
  const src = resolveItemImage(item, catKey === "other" ? "" : catKey);
  const isUploadedPhoto = typeof src === "string" && src.startsWith("data:");
  container.classList.toggle(photoClass, isUploadedPhoto);

  img.src = src || FALLBACK_ASSET;
  img.alt = "";
  img.onerror = () => {
    container.classList.remove(photoClass);
    if (!img.src.endsWith("fallback.svg")) {
      img.src = FALLBACK_ASSET;
    } else {
      container.replaceChildren(el("span", initialClass, initialFor(item.name)));
    }
  };
  if (!img.parentElement) container.replaceChildren(img);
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

function matchesSearch(item, query) {
  if (!query) return true;
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const name = String(item.name ?? "").toLowerCase();
  const desc = stripItemMeta(item.description).toLowerCase();
  const cat = categoryLabelOf(item).toLowerCase();
  return name.includes(q) || desc.includes(q) || cat.includes(q);
}

function itemFlags(item) {
  const inCart = quantityOf(item.id);
  const stockQty = Number(item.stockQuantity ?? 0);
  const outOfStock = !item.inStock || stockQty < 1;
  return { inCart, stockQty, outOfStock };
}

function maxQtyFor(item) {
  return Math.min(Number(item.stockQuantity ?? 0), MAX_QTY);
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

function renderFilters() {
  if (state.status !== "ready" || state.items.length === 0) {
    if (els.controls) els.controls.hidden = true;
    if (els.cats) {
      els.cats.hidden = true;
      els.cats.replaceChildren();
    }
    return;
  }

  if (els.controls) els.controls.hidden = false;
  if (els.searchClear) {
    els.searchClear.hidden = state.searchQuery.length === 0;
  }

  const tabs = getFilterTabs(state.items);
  if (!tabs.some((t) => t.key === state.activeCategory)) {
    state.activeCategory = "all";
  }

  if (els.catSelect) {
    const options = tabs.map((tab) => {
      const count = state.items.filter(tab.match).length;
      const opt = document.createElement("option");
      opt.value = tab.key;
      opt.textContent = `${tab.label} (${count})`;
      opt.selected = state.activeCategory === tab.key;
      return opt;
    });
    els.catSelect.replaceChildren(...options);
  }

  if (els.cats) {
    const nodes = tabs.map((tab) => {
      const count = state.items.filter(tab.match).length;
      const isActive = state.activeCategory === tab.key;
      const btn = el("button", `shop-cat tap-pill${isActive ? " shop-cat--active" : ""}`);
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
}

// Whole card opens the Product info modal (no card button or in-cart badge).
function renderCard(item, index) {
  const { inCart, stockQty, outOfStock } = itemFlags(item);

  const card = el(
    "article",
    `card shop-card tap-card enter-fade${inCart > 0 ? " shop-card--in-cart" : ""}${outOfStock ? " shop-card--out" : ""}`,
  );
  card.dataset.id = item.id;
  card.tabIndex = 0;
  card.setAttribute("role", "button");
  card.setAttribute("aria-label", `View details for ${item.name}`);
  card.style.animationDelay = `${Math.min(index, 7) * 25}ms`;

  const media = el("div", "shop-card__media");
  media.setAttribute("aria-hidden", "true");
  const img = el("img", "shop-card__img");
  media.append(img);
  applyItemMedia(media, img, item, "shop-card__media--photo", "shop-card__initial");
  card.append(media);

  const catLabel = categoryLabelOf(item);
  const badge = el("span", "shop-card__badge", catLabel);
  badge.title = catLabel;
  card.append(badge);

  card.append(el("h2", "shop-card__name", item.name));
  const cleanDesc = stripItemMeta(item.description);
  if (cleanDesc) card.append(el("p", "shop-card__desc", cleanDesc));

  const foot = el("div", "shop-card__foot");

  const priceRow = el("div", "shop-card__price-row");
  priceRow.append(
    el("span", "shop-card__price", formatPoints(item.pricePoints)),
    el("span", "shop-card__unit", "kg"),
  );
  foot.append(priceRow);

  if (outOfStock) {
    foot.append(el("p", "shop-card__stock shop-card__stock--out", "Out of stock"));
  } else if (stockQty <= LOW_STOCK) {
    foot.append(el("p", "shop-card__stock shop-card__stock--low", `Only ${stockQty} left`));
  }

  card.append(foot);
  return card;
}

/* ---------- Product info modal ---------- */

function renderModal() {
  if (!els.modal) return;
  const item = state.items.find((i) => i.id === state.activeItemId);
  if (!item) return;

  const { inCart, stockQty, outOfStock } = itemFlags(item);

  if (els.modalMedia && els.modalImg) {
    applyItemMedia(els.modalMedia, els.modalImg, item, "shop-modal__media--photo", "shop-modal__initial");
  }
  if (els.modalName) els.modalName.textContent = item.name;

  const cleanDesc = stripItemMeta(item.description);
  if (els.modalDesc) {
    if (cleanDesc) {
      els.modalDesc.textContent = cleanDesc;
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
    els.modalAdd.textContent = outOfStock ? "Out of stock" : inCart > 0 ? "Change quantity" : "Add to cart";
    els.modalAdd.disabled = outOfStock;
  }
}

function openProductModal(itemId) {
  state.activeItemId = itemId;
  renderModal();
  showDialog(els.modal);
}

function closeProductModal() {
  state.activeItemId = null;
  hideDialog(els.modal);
}

/* ---------- Quantity modal ---------- */

function renderQtyModal({ syncInput = true } = {}) {
  const item = state.items.find((i) => i.id === state.qtyItemId);
  if (!item) return;

  const inCart = quantityOf(item.id);
  const max = maxQtyFor(item);

  els.qtyTitle.textContent = inCart > 0 ? "Change quantity" : "Add to cart";
  els.qtyName.textContent = item.name;
  els.qtyUnit.textContent = `${formatPoints(item.pricePoints)} each`;

  els.qtyValue.max = String(max);
  if (syncInput) {
    els.qtyValue.value = String(state.qty);
  }
  els.qtyDec.disabled = state.qty <= 1;
  els.qtyInc.disabled = state.qty >= max;
  els.qtyTotal.textContent = formatPoints(item.pricePoints * state.qty);

  els.qtyHint.textContent = state.qty >= max ? `Maximum in stock (${max}).` : "";

  els.qtyConfirm.textContent = inCart > 0 ? "Update cart" : `Add ${state.qty} to cart`;
  els.qtyRemove.hidden = inCart < 1;
}

function handleQtyInput() {
  const item = state.items.find((i) => i.id === state.qtyItemId);
  if (!item) return;
  const max = maxQtyFor(item);
  const raw = els.qtyValue.value.trim();

  if (raw === "") {
    state.qty = 1;
    renderQtyModal({ syncInput: false });
    return;
  }

  let parsed = Math.floor(Number(raw));
  if (!Number.isFinite(parsed) || parsed < 1) {
    parsed = 1;
  } else if (parsed > max) {
    parsed = max;
    els.qtyValue.value = String(max);
  }

  state.qty = parsed;
  renderQtyModal({ syncInput: false });
}

function commitQtyInput() {
  const item = state.items.find((i) => i.id === state.qtyItemId);
  if (!item) return;
  const max = maxQtyFor(item);
  const parsed = Math.floor(Number(els.qtyValue.value));
  state.qty = Number.isFinite(parsed) ? Math.min(Math.max(parsed, 1), max) : 1;
  renderQtyModal({ syncInput: true });
}

function openQtyModal(itemId) {
  const item = state.items.find((i) => i.id === itemId);
  if (!item) return;
  const { inCart, outOfStock } = itemFlags(item);
  if (outOfStock) return;

  state.qtyItemId = itemId;
  state.qty = inCart > 0 ? Math.min(inCart, maxQtyFor(item)) : 1;
  closeProductModal();
  renderQtyModal({ syncInput: true });
  showDialog(els.qtyModal);
}

function closeQtyModal() {
  state.qtyItemId = null;
  hideDialog(els.qtyModal);
}

function confirmQty() {
  commitQtyInput();
  const item = state.items.find((i) => i.id === state.qtyItemId);
  if (!item) return;
  const qty = state.qty;

  if (quantityOf(item.id) > 0) {
    setQuantity(item.id, qty);
    setNotice(`Updated ${item.name} to ${qty} in your cart.`, false);
  } else {
    const result = addToCart(item, qty);
    if (!result.ok) {
      const msg =
        result.reason === "stock" ? `Not enough ${item.name} in stock.`
        : result.reason === "max" ? "That quantity is too large."
        : "Your cart is full.";
      setNotice(msg, true);
      closeQtyModal();
      render();
      return;
    }
    setNotice(`Added ${qty} × ${item.name} to your cart.`, false);
  }

  closeQtyModal();
  render();
  bumpCartBadge();
}

function removeFromQtyModal() {
  const item = state.items.find((i) => i.id === state.qtyItemId);
  if (!item) return;
  removeLine(item.id);
  setNotice(`Removed ${item.name} from your cart.`, false);
  closeQtyModal();
  render();
  bumpCartBadge();
}

/* ---------- Page states and render ---------- */

function renderState(visibleCount = state.items.length) {
  els.stateBox.replaceChildren();
  if (state.status === "loading") {
    els.stateBox.append(el("p", "text-muted", "Loading…"));
  } else if (state.status === "empty") {
    els.stateBox.append(el("p", "state enter-fade", "The shop has no items right now."));
  } else if (state.status === "error") {
    const box = el("div", "state enter-fade");
    box.append(el("p", "", state.message));
    const retry = el("button", "btn btn--outline tap-pill", "Try again");
    retry.type = "button";
    retry.dataset.action = "retry";
    box.append(retry);
    els.stateBox.append(box);
  } else if (state.status === "ready" && visibleCount === 0) {
    const hasSearch = state.searchQuery.trim().length > 0;
    const msg = hasSearch
      ? `No items match "${state.searchQuery.trim()}".`
      : "No items in this category right now.";
    const box = el("div", "state enter-fade");
    box.append(el("p", "", msg));
    if (hasSearch || state.activeCategory !== "all") {
      const reset = el("button", "btn btn--outline tap-pill", "Reset filters");
      reset.type = "button";
      reset.dataset.action = "reset-filters";
      box.append(reset);
    }
    els.stateBox.append(box);
  }
}

function render() {
  const n = cartCount();
  els.count.textContent = String(n);
  els.cartLink.setAttribute("aria-label", `Cart, ${n} ${n === 1 ? "item" : "items"}`);
  renderFilters();

  const tabs = getFilterTabs(state.items);
  const activeTab = tabs.find((t) => t.key === state.activeCategory) || tabs[0];
  const filtered =
    state.status === "ready"
      ? state.items.filter((item) => activeTab.match(item) && matchesSearch(item, state.searchQuery))
      : [];

  renderState(filtered.length);
  const nodes = state.status === "ready" ? filtered.map((item, i) => renderCard(item, i)) : [];
  els.grid.replaceChildren(...nodes);
  renderModal();
}

function bind() {
  els.search?.addEventListener("input", () => {
    state.searchQuery = els.search.value;
    render();
  });

  els.searchClear?.addEventListener("click", () => {
    state.searchQuery = "";
    if (els.search) {
      els.search.value = "";
      els.search.focus();
    }
    render();
  });

  els.catSelect?.addEventListener("change", () => {
    state.activeCategory = els.catSelect.value;
    render();
  });

  els.cats?.addEventListener("click", (e) => {
    const pill = e.target.closest("button[data-category]");
    if (!pill) return;
    state.activeCategory = pill.dataset.category;
    render();
  });

  document.addEventListener("click", (e) => {
    const actionBtn = e.target.closest("button[data-action]");
    if (actionBtn) {
      if (actionBtn.dataset.action === "retry") return load();
      if (actionBtn.dataset.action === "reset-filters") {
        state.activeCategory = "all";
        state.searchQuery = "";
        if (els.search) els.search.value = "";
        render();
        return;
      }
    }

    if (e.target.closest("button, a, input, select, label")) return;

    const card = e.target.closest(".shop-card[data-id]");
    if (!card) return;
    const item = state.items.find((i) => i.id === card.dataset.id);
    if (item) openProductModal(item.id);
  });

  els.grid?.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    if (e.target.closest("button, a, input, select, label")) return;
    const card = e.target.closest(".shop-card[data-id]");
    if (!card) return;
    e.preventDefault();
    const item = state.items.find((i) => i.id === card.dataset.id);
    if (item) openProductModal(item.id);
  });

  // Product info modal
  els.modalAdd?.addEventListener("click", () => {
    if (state.activeItemId) openQtyModal(state.activeItemId);
  });
  els.modalX?.addEventListener("click", closeProductModal);
  els.modal?.addEventListener("click", (e) => {
    if (e.target === els.modal) closeProductModal();
  });
  els.modal?.addEventListener("close", () => { state.activeItemId = null; });

  // Quantity modal
  els.qtyDec?.addEventListener("click", () => {
    if (state.qty > 1) { state.qty -= 1; renderQtyModal({ syncInput: true }); }
  });
  els.qtyInc?.addEventListener("click", () => {
    const item = state.items.find((i) => i.id === state.qtyItemId);
    if (item && state.qty < maxQtyFor(item)) { state.qty += 1; renderQtyModal({ syncInput: true }); }
  });
  els.qtyValue?.addEventListener("input", handleQtyInput);
  els.qtyValue?.addEventListener("blur", commitQtyInput);
  els.qtyValue?.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      confirmQty();
    }
  });
  els.qtyConfirm?.addEventListener("click", confirmQty);
  els.qtyRemove?.addEventListener("click", removeFromQtyModal);
  els.qtyCancel?.addEventListener("click", closeQtyModal);
  els.qtyX?.addEventListener("click", closeQtyModal);
  els.qtyModal?.addEventListener("click", (e) => {
    if (e.target === els.qtyModal) closeQtyModal();
  });
  els.qtyModal?.addEventListener("close", () => { state.qtyItemId = null; });

  window.addEventListener("storage", (e) => {
    if (e.key === CATEGORY_STORAGE_KEY || e.key === IMAGE_STORAGE_KEY) {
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