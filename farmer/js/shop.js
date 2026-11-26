// farmer/js/shop.js: Barter shop catalog, search + responsive category filter, product info & quantity modals.
import { requireRole } from "../../shared/js/auth.js";
import { mountFarmerShell } from "../../shared/js/ui/farmer-shell.js";
import { formatPoints } from "../../shared/js/format.js";
import { listItems } from "../../api/products.api.js";
import { getCart, addToCart, setQuantity, removeLine, cartCount } from "./cart.js";
import {
  IMAGE_STORAGE_KEY,
  FALLBACK_ASSET,
  loadImageMap,
  resolveItemImage,
} from "../../shared/js/item-media.js";

if (!requireRole("FARMER")) throw new Error("unauthorized");
mountFarmerShell("shop");

const $ = (id) => document.getElementById(id);
const CATEGORY_STORAGE_KEY = "hp_mod_item_categories_v1";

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

const VALID_CATEGORY_KEYS = new Set(CATEGORIES.map((c) => c.key));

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

function categoryOf(item) {
  const saved = item?.id ? state.categoryMap[item.id] : "";
  if (saved && VALID_CATEGORY_KEYS.has(saved)) return saved;
  return inferCategoryKey(item) || "other";
}

function categoryLabelOf(item) {
  const key = categoryOf(item);
  return CATEGORIES.find((c) => c.key === key)?.label || "Other";
}

const els = {
  notice: $("shop-notice"),
  controls: $("shop-controls"),
  search: $("shop-search"),
  searchClear: $("shop-search-clear"),
  catSelect: $("shop-cat-select"),
  cats: $("shop-cats"),
  state: $("shop-state"),
  grid: $("shop-grid"),
  cartLink: $("cart-link"),
  cartCount: $("cart-count"),
  modal: $("product-modal"),
  modalX: $("prod-modal-x"),
  modalMedia: document.querySelector(".shop-modal__media"),
  modalName: $("prod-modal-name"),
  modalDesc: $("prod-modal-desc"),
  modalCat: $("prod-modal-cat"),
  modalPrice: $("prod-modal-price"),
  modalAvail: $("prod-modal-avail"),
  modalIncartLabel: $("prod-incart-label"),
  modalIncart: $("prod-modal-incart"),
  modalAdd: $("prod-modal-add"),
  qtyModal: $("qty-modal"),
  qtyX: $("qty-modal-x"),
  qtyName: $("qty-name"),
  qtyUnit: $("qty-unit"),
  qtyDec: $("qty-dec"),
  qtyValue: $("qty-value"),
  qtyInc: $("qty-inc"),
  qtyTotal: $("qty-total"),
  qtyHint: $("qty-hint"),
  qtyRemove: $("qty-remove"),
  qtyConfirm: $("qty-confirm"),
  qtyCancel: $("qty-cancel"),
};

const state = {
  items: [],
  category: "all",
  query: "",
  categoryMap: loadCategoryMap(),
  imageMap: loadImageMap(),
  activeId: null,
  qtyItemId: null,
  qtyDraft: 1,
};

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function initialFor(name) {
  return String(name ?? "").trim().charAt(0).toUpperCase() || "•";
}

function buildItemMedia(item, imgClass, initialClass) {
  const catKey = categoryOf(item);
  const src = resolveItemImage(item, catKey === "other" ? "" : catKey, state.imageMap);
  const img = document.createElement("img");
  img.className = imgClass;
  if (src.startsWith("data:")) img.classList.add("is-photo");
  img.src = src;
  img.alt = "";
  img.loading = "lazy";
  img.decoding = "async";

  img.addEventListener("error", () => {
    if (!img.src.endsWith("fallback.svg")) {
      img.classList.remove("is-photo");
      img.src = FALLBACK_ASSET;
    } else {
      img.replaceWith(el("span", initialClass, initialFor(item.name)));
    }
  });

  return img;
}

function showNotice(text, isError = false) {
  els.notice.textContent = text;
  els.notice.classList.toggle("shop-notice--error", isError);
}

function showDialog(dlg) {
  if (!dlg) return;
  if (typeof dlg.showModal === "function") {
    if (!dlg.open) dlg.showModal();
  } else {
    dlg.setAttribute("open", "");
  }
}

function hideDialog(dlg) {
  if (!dlg) return;
  if (typeof dlg.close === "function" && dlg.open) dlg.close();
  else dlg.removeAttribute("open");
}

function inCartQty(itemId) {
  const line = getCart().find((l) => l.itemId === itemId);
  return line ? line.quantity : 0;
}

function maxAllowed(item) {
  return Math.max(0, Math.min(99, Number(item.stockQuantity) || 0));
}

function isSoldOut(item) {
  const stock = Number(item.stockQuantity) || 0;
  return item.inStock === false || stock <= 0;
}

function refreshCartBadge(bump = false) {
  const n = cartCount();
  els.cartCount.textContent = String(n);
  els.cartLink.setAttribute("aria-label", `Cart, ${n} ${n === 1 ? "item" : "items"}`);
  if (bump) {
    els.cartCount.classList.remove("is-bumped");
    void els.cartCount.offsetWidth;
    els.cartCount.classList.add("is-bumped");
  }
}

function matchesSearch(item, q) {
  if (!q) return true;
  const haystack = `${item.name ?? ""} ${item.description ?? ""} ${categoryLabelOf(item)}`.toLowerCase();
  return haystack.includes(q);
}

function filteredItems() {
  const q = state.query.trim().toLowerCase();
  return state.items.filter((item) => {
    if (state.category !== "all" && categoryOf(item) !== state.category) return false;
    return matchesSearch(item, q);
  });
}

function renderCategories() {
  if (!state.items.length) {
    if (els.controls) els.controls.hidden = true;
    return;
  }
  if (els.controls) els.controls.hidden = false;

  const counts = { all: state.items.length };
  for (const c of CATEGORIES) counts[c.key] = 0;
  counts.other = 0;
  for (const item of state.items) {
    const k = categoryOf(item);
    counts[k] = (counts[k] || 0) + 1;
  }

  const tabs = [
    { key: "all", label: "All" },
    ...CATEGORIES.filter((c) => counts[c.key] > 0),
    ...(counts.other > 0 ? [{ key: "other", label: "Other" }] : []),
  ];

  if (!tabs.some((t) => t.key === state.category)) {
    state.category = "all";
  }

  if (els.catSelect) {
    els.catSelect.replaceChildren(
      ...tabs.map((t) => {
        const opt = document.createElement("option");
        opt.value = t.key;
        opt.textContent = `${t.label} (${counts[t.key] ?? 0})`;
        return opt;
      }),
    );
    els.catSelect.value = state.category;
  }

  if (els.cats) {
    els.cats.replaceChildren(
      ...tabs.map((t) => {
        const active = state.category === t.key;
        const btn = el("button", `shop-cat${active ? " shop-cat--active" : ""}`);
        btn.type = "button";
        btn.setAttribute("aria-pressed", String(active));
        btn.append(el("span", null, t.label), el("span", "shop-cat__count", String(counts[t.key] ?? 0)));
        btn.addEventListener("click", () => {
          state.category = t.key;
          render();
        });
        return btn;
      }),
    );
  }
}

function handleAddOne(item) {
  const stock = Number(item.stockQuantity) || 0;
  const soldOut = isSoldOut(item);
  const inCart = inCartQty(item.id);
  const cap = maxAllowed(item);

  if (soldOut) {
    showNotice(`${item.name} is out of stock.`, true);
    return;
  }
  if (inCart >= cap) {
    showNotice(`Maximum available quantity (${cap}) for ${item.name} is already in your cart.`, true);
    return;
  }

  addToCart(item, 1);
  const nextQty = inCartQty(item.id);
  refreshCartBadge(true);
  showNotice(`Added ${item.name} to cart (${nextQty} in cart).`);
  render();
  if (state.activeId === item.id && els.modal?.open) renderModal();
}

function renderCard(item) {
  const stock = Number(item.stockQuantity) || 0;
  const soldOut = isSoldOut(item);
  const inCart = inCartQty(item.id);
  const cap = maxAllowed(item);
  const atCap = !soldOut && inCart >= cap;

  const card = el(
    "article",
    `card shop-card${soldOut ? " shop-card--out" : ""}${inCart > 0 ? " shop-card--in-cart" : ""}`,
  );
  card.tabIndex = 0;
  card.setAttribute("role", "button");
  card.setAttribute("aria-label", `${item.name}, ${formatPoints(item.pricePoints)}. View product details`);

  const openDetails = () => openProductModal(item.id);
  card.addEventListener("click", openDetails);
  card.addEventListener("keydown", (e) => {
    if (e.target !== card) return;
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      openDetails();
    }
  });

  const media = el("div", "shop-card__media");
  media.append(buildItemMedia(item, "shop-card__img", "shop-card__initial"));
  card.append(media);

  card.append(el("span", "shop-card__badge", categoryLabelOf(item)));
  card.append(el("h2", "shop-card__name", item.name));

  if (item.description) {
    card.append(el("p", "shop-card__desc", item.description));
  }

  const foot = el("div", "shop-card__foot");

  const priceRow = el("div", "shop-card__price-row");
  priceRow.append(
    el("span", "shop-card__price", `${Number(item.pricePoints || 0).toLocaleString()} AP`),
    el("span", "shop-card__unit", "per kg"),
  );
  foot.append(priceRow);

  if (soldOut) {
    foot.append(el("p", "shop-card__stock shop-card__stock--out", "Out of stock"));
  } else if (stock <= 5) {
    foot.append(el("p", "shop-card__stock shop-card__stock--low", `Only ${stock} left`));
  }

  if (inCart > 0) {
    foot.append(el("p", "shop-card__incart", `In cart: ${inCart}`));
  }

  const addBtn = el(
    "button",
    "btn btn--primary",
    soldOut ? "Out of stock" : atCap ? "Max in cart" : inCart > 0 ? `Add more (${inCart})` : "Add to cart",
  );
  addBtn.type = "button";
  addBtn.disabled = soldOut || atCap;
  addBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    handleAddOne(item);
  });
  foot.append(addBtn);

  card.append(foot);
  return card;
}

function renderModal() {
  const item = state.items.find((x) => x.id === state.activeId);
  if (!item || !els.modal) return;

  const stock = Number(item.stockQuantity) || 0;
  const soldOut = isSoldOut(item);
  const inCart = inCartQty(item.id);
  const cap = maxAllowed(item);
  const atCap = !soldOut && inCart >= cap;

  if (els.modalMedia) {
    const mediaEl = buildItemMedia(item, "shop-modal__img", "shop-modal__initial");
    const isPhoto = mediaEl.classList.contains("is-photo");
    els.modalMedia.classList.toggle("has-photo", isPhoto);
    if (isPhoto) {
      mediaEl.addEventListener("error", () => els.modalMedia.classList.remove("has-photo"), { once: true });
    }
    els.modalMedia.replaceChildren(mediaEl);
  }

  els.modalName.textContent = item.name;
  els.modalDesc.textContent = item.description || "";
  els.modalDesc.hidden = !item.description;

  if (els.modalCat) els.modalCat.textContent = categoryLabelOf(item);
  els.modalPrice.textContent = `${formatPoints(item.pricePoints)} / unit`;
  els.modalAvail.textContent = soldOut ? "Out of stock" : `${stock} available`;

  els.modalIncartLabel.hidden = inCart <= 0;
  els.modalIncart.hidden = inCart <= 0;
  els.modalIncart.textContent = `${inCart} in cart`;

  els.modalAdd.disabled = soldOut || atCap;
  els.modalAdd.textContent = soldOut
    ? "Out of stock"
    : atCap
      ? "Max in cart"
      : inCart > 0
        ? `Add another (${inCart} in cart)`
        : "Add to cart";
}

function openProductModal(itemId) {
  state.activeId = itemId;
  renderModal();
  showDialog(els.modal);
}

function closeProductModal() {
  state.activeId = null;
  hideDialog(els.modal);
}

function renderQtyModal() {
  const item = state.items.find((x) => x.id === state.qtyItemId);
  if (!item || !els.qtyModal) return;

  const inCart = inCartQty(item.id);
  const cap = Math.max(1, maxAllowed(item));
  state.qtyDraft = Math.max(1, Math.min(state.qtyDraft, cap));

  if (els.qtyName) els.qtyName.textContent = item.name;
  if (els.qtyUnit) els.qtyUnit.textContent = `${formatPoints(item.pricePoints)} each`;
  if (els.qtyValue) els.qtyValue.textContent = String(state.qtyDraft);
  if (els.qtyDec) els.qtyDec.disabled = state.qtyDraft <= 1;
  if (els.qtyInc) els.qtyInc.disabled = state.qtyDraft >= cap;
  if (els.qtyTotal) els.qtyTotal.textContent = formatPoints((Number(item.pricePoints) || 0) * state.qtyDraft);
  if (els.qtyHint) els.qtyHint.textContent = state.qtyDraft >= cap ? `Maximum available (${cap}).` : "";
  if (els.qtyRemove) els.qtyRemove.hidden = inCart < 1;
  if (els.qtyConfirm) els.qtyConfirm.textContent = inCart > 0 ? "Update cart" : `Add ${state.qtyDraft} to cart`;
}

function closeQtyModal() {
  state.qtyItemId = null;
  hideDialog(els.qtyModal);
}

function render() {
  renderCategories();
  if (els.searchClear) els.searchClear.hidden = !state.query;

  const visible = filteredItems();
  if (!state.items.length) {
    els.grid.replaceChildren();
    return;
  }

  if (!visible.length) {
    els.grid.replaceChildren();
    const empty = el("div", "empty-state");
    empty.append(el("p", null, "No matching supplies found."));
    const resetBtn = el("button", "btn btn--outline", "Reset filters");
    resetBtn.type = "button";
    resetBtn.addEventListener("click", () => {
      state.category = "all";
      state.query = "";
      if (els.search) els.search.value = "";
      render();
    });
    empty.append(resetBtn);
    els.state.replaceChildren(empty);
    return;
  }

  els.state.replaceChildren();
  els.grid.replaceChildren(...visible.map((item) => renderCard(item)));
}

async function load() {
  els.state.replaceChildren(el("p", "muted", "Loading shop items…"));
  els.grid.replaceChildren();
  try {
    const res = await listItems();
    const rawItems = Array.isArray(res) ? res : (res.items || []);
    state.items = rawItems.filter((it) => it.isVisible !== false);
    if (!state.items.length) {
      els.state.replaceChildren(el("div", "empty-state", "No items are available in the shop right now."));
      return;
    }
    render();
  } catch (err) {
    const box = el("div", "errbox");
    box.append(
      el("p", "errbox__title", "Couldn't load the shop"),
      el("p", "errbox__sub", err?.message || "Please check your connection and try again."),
    );
    const retry = el("button", "btn btn--outline", "Try again");
    retry.type = "button";
    retry.addEventListener("click", load);
    box.append(retry);
    els.state.replaceChildren(box);
  }
}

function bind() {
  els.search?.addEventListener("input", (e) => {
    state.query = e.target.value;
    render();
  });

  els.searchClear?.addEventListener("click", () => {
    state.query = "";
    if (els.search) {
      els.search.value = "";
      els.search.focus();
    }
    render();
  });

  els.catSelect?.addEventListener("change", (e) => {
    state.category = e.target.value;
    render();
  });

  els.modalX?.addEventListener("click", closeProductModal);
  els.modal?.addEventListener("click", (e) => {
    if (e.target === els.modal) closeProductModal();
  });
  els.modal?.addEventListener("cancel", () => {
    state.activeId = null;
  });

  els.modalAdd?.addEventListener("click", () => {
    const item = state.items.find((x) => x.id === state.activeId);
    if (item) handleAddOne(item);
  });

  els.qtyDec?.addEventListener("click", () => {
    if (state.qtyDraft > 1) {
      state.qtyDraft -= 1;
      renderQtyModal();
    }
  });

  els.qtyInc?.addEventListener("click", () => {
    const item = state.items.find((x) => x.id === state.qtyItemId);
    if (item && state.qtyDraft < maxAllowed(item)) {
      state.qtyDraft += 1;
      renderQtyModal();
    }
  });

  els.qtyConfirm?.addEventListener("click", () => {
    const item = state.items.find((x) => x.id === state.qtyItemId);
    if (!item) return;
    setQuantity(item.id, state.qtyDraft);
    refreshCartBadge(true);
    showNotice(`Updated ${item.name} quantity to ${state.qtyDraft}.`);
    closeQtyModal();
    render();
    if (state.activeId === item.id && els.modal?.open) renderModal();
  });

  els.qtyRemove?.addEventListener("click", () => {
    const item = state.items.find((x) => x.id === state.qtyItemId);
    if (!item) return;
    removeLine(item.id);
    refreshCartBadge();
    showNotice(`Removed ${item.name} from cart.`);
    closeQtyModal();
    render();
    if (state.activeId === item.id && els.modal?.open) renderModal();
  });

  els.qtyCancel?.addEventListener("click", closeQtyModal);
  els.qtyX?.addEventListener("click", closeQtyModal);
  els.qtyModal?.addEventListener("click", (e) => {
    if (e.target === els.qtyModal) closeQtyModal();
  });
  els.qtyModal?.addEventListener("cancel", () => {
    state.qtyItemId = null;
  });

  window.addEventListener("storage", (e) => {
    if (e.key === CATEGORY_STORAGE_KEY) {
      state.categoryMap = loadCategoryMap();
      render();
      if (els.modal?.open) renderModal();
    } else if (e.key === IMAGE_STORAGE_KEY) {
      state.imageMap = loadImageMap();
      render();
      if (els.modal?.open) renderModal();
    } else {
      refreshCartBadge();
      render();
    }
  });

  window.addEventListener("pageshow", () => {
    state.categoryMap = loadCategoryMap();
    state.imageMap = loadImageMap();
    refreshCartBadge();
    render();
  });
}

refreshCartBadge();
bind();
load();