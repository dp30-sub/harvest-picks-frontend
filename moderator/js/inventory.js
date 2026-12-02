// moderator/js/inventory.js: Moderator Pickup Check, Orders to Deliver & Shop Inventory.
import { requireRole } from "../../shared/js/auth.js";
import { mountModShell } from "../../shared/js/ui/mod-shell.js";
import { formatPoints, formatDateTime } from "../../shared/js/format.js";
import { orderPill } from "../../shared/js/status.js";
import { listOrders, lookupOrderByToken, deliverOrder } from "../../client-api/barter.api.js";
import { listItems, createItem, updateItem, restockItem } from "../../client-api/products.api.js";
import {
  SHOP_IMAGE_PRESETS,
  FALLBACK_ASSET,
  loadImageMap,
  saveImageMap,
  resolveItemImage,
  stripItemMeta,
  extractIconAsset,
  extractIconSlug,
  encodeItemDescription,
} from "../../shared/js/item-media.js";

const $ = (id) => document.getElementById(id);
const CATEGORY_STORAGE_KEY = "hp_mod_item_categories_v1";
const REMOVED_ITEMS_STORAGE_KEY = "hp_mod_removed_items_v1";

// Frontend categories kept client-side until backend maps categories to IDs.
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

function saveCategoryMap(map) {
  try {
    localStorage.setItem(CATEGORY_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

function loadRemovedItemIds() {
  try {
    const raw = localStorage.getItem(REMOVED_ITEMS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed : []);
  } catch {
    return new Set();
  }
}

function saveRemovedItemIds(idSet) {
  try {
    localStorage.setItem(REMOVED_ITEMS_STORAGE_KEY, JSON.stringify([...idSet]));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

function inferCategoryKey(item) {
  const iconSlug = extractIconSlug(item?.description);
  if (iconSlug && VALID_CATEGORY_KEYS.has(iconSlug)) return iconSlug;

  const haystack = `${item?.name ?? ""} ${stripItemMeta(item?.description)}`;
  const hit = CATEGORIES.find((c) => c.pattern.test(haystack));
  return hit ? hit.key : "";
}

function getItemCategoryKey(item, map = loadCategoryMap()) {
  const saved = item?.id ? map[item.id] : "";
  if (saved && VALID_CATEGORY_KEYS.has(saved)) return saved;
  return inferCategoryKey(item);
}

function getItemCategoryLabel(item, map = loadCategoryMap()) {
  const key = getItemCategoryKey(item, map);
  return CATEGORIES.find((c) => c.key === key)?.label || "Uncategorized";
}

const state = {
  lookupToken: "",
  lookedUpOrder: null,
  lookupBusy: false,
  deliverBusyId: null,
  orders: [],
  ordersStatus: "PENDING_DELIVERY",
  ordersNextCursor: null,
  ordersLoading: false,
  items: [],
  itemsLoading: false,
  addingItem: false,
  categoryMap: loadCategoryMap(),
  imageMap: loadImageMap(),
  removedIds: loadRemovedItemIds(),
};

function setBanner(type, msg) {
  const el = $("page-banner");
  if (!msg) {
    el.textContent = "";
    el.hidden = true;
    el.className = "banner";
    return;
  }
  el.className = `banner banner--${type}`;
  el.textContent = msg;
  el.hidden = false;
}

// Turns an API error into a message for the moderator. Server `message` is the fallback.
function deliverErrorMessage(err) {
  if (err?.code === "CONFLICT") return "This order was already delivered.";
  if (err?.code === "DELIVERY_CODE_MISMATCH") return "That code is not for this order.";
  return err?.message || "Could not mark order as delivered.";
}

/* ---------- Orders and pickup check ---------- */

function renderOrderItemsList(lines = []) {
  const ul = document.createElement("ul");
  ul.className = "inv-order-items";
  lines.forEach((l) => {
    const li = document.createElement("li");
    const name = l.name || l.itemName || l.itemId;
    li.textContent = `${name} × ${l.quantity} (${formatPoints(l.lineTotalPoints ?? l.unitPricePoints * l.quantity)})`;
    ul.append(li);
  });
  return ul;
}

function renderLookupResult() {
  const box = $("lookup-result");
  const o = state.lookedUpOrder;
  if (!o) {
    box.replaceChildren();
    box.hidden = true;
    return;
  }

  const top = document.createElement("div");
  top.className = "inv-order-row__top";

  const title = document.createElement("span");
  title.className = "inv-order-row__id";
  title.textContent = `Order ${o.id}`;
  top.append(title, orderPill(o.status));

  const meta = document.createElement("p");
  meta.className = "muted inv-order-row__meta";
  meta.textContent = `Farmer: ${o.farmerUserId} · Total: ${formatPoints(o.totalPoints)} · Ordered ${formatDateTime(o.createdAt)}`;

  const actions = document.createElement("div");
  actions.className = "inv-order-row__actions";

  if (o.status === "PENDING_DELIVERY") {
    const deliverBtn = document.createElement("button");
    deliverBtn.type = "button";
    deliverBtn.className = "btn btn--primary btn--sm";
    deliverBtn.textContent = state.deliverBusyId === o.id ? "Marking delivered…" : "Mark Delivered";
    deliverBtn.disabled = state.deliverBusyId === o.id;
    // Uses the code that was looked up, not whatever is in the input now.
    deliverBtn.addEventListener("click", () => handleDeliver(o, state.lookupToken));
    actions.append(deliverBtn);
  } else {
    const doneNote = document.createElement("span");
    doneNote.className = "muted inv-order-row__meta";
    doneNote.textContent = o.deliveredAt ? `Delivered ${formatDateTime(o.deliveredAt)}` : "Already delivered.";
    actions.append(doneNote);
  }

  const clearBtn = document.createElement("button");
  clearBtn.type = "button";
  clearBtn.className = "btn btn--ghost btn--sm";
  clearBtn.textContent = "Clear";
  clearBtn.addEventListener("click", () => {
    state.lookedUpOrder = null;
    state.lookupToken = "";
    $("pickup-code-input").value = "";
    renderLookupResult();
  });
  actions.append(clearBtn);

  box.replaceChildren(top, meta, renderOrderItemsList(o.items), actions);
  box.hidden = false;
}

function renderOrders() {
  const listEl = $("orders-list");
  const rows = state.orders.map((o) => {
    const card = document.createElement("article");
    card.className = "inv-order-row";

    const main = document.createElement("div");
    main.className = "inv-order-row__main";

    const top = document.createElement("div");
    top.className = "inv-order-row__top";

    const idSpan = document.createElement("span");
    idSpan.className = "inv-order-row__id";
    idSpan.textContent = `Order ${o.id}`;
    top.append(idSpan, orderPill(o.status));

    const meta = document.createElement("span");
    meta.className = "muted inv-order-row__meta";
    meta.textContent = `Farmer: ${o.farmerUserId} · Total ${formatPoints(o.totalPoints)} · ${formatDateTime(o.createdAt)}`;

    main.append(top, meta, renderOrderItemsList(o.items));

    const actions = document.createElement("div");
    actions.className = "inv-order-row__actions";

    if (o.status === "PENDING_DELIVERY") {
      const overrideBtn = document.createElement("button");
      overrideBtn.type = "button";
      overrideBtn.className = "btn btn--outline btn--sm";
      overrideBtn.textContent = state.deliverBusyId === o.id ? "Delivering…" : "Deliver without code";
      overrideBtn.disabled = state.deliverBusyId === o.id;
      overrideBtn.addEventListener("click", () => handleDeliverWithoutCode(o));
      actions.append(overrideBtn);
    } else if (o.deliveredAt) {
      const stamp = document.createElement("span");
      stamp.className = "muted inv-order-row__meta";
      stamp.textContent = `Delivered ${formatDateTime(o.deliveredAt)}`;
      actions.append(stamp);
    }

    card.append(main, actions);
    return card;
  });

  listEl.replaceChildren(...rows);
  $("orders-more-btn").hidden = !state.ordersNextCursor;
}

async function loadOrders(reset = true) {
  if (state.ordersLoading) return;
  state.ordersLoading = true;
  $("orders-state").textContent = "Loading orders…";

  try {
    const res = await listOrders({
      limit: 10,
      status: state.ordersStatus,
      cursor: reset ? undefined : state.ordersNextCursor,
    });
    const seen = new Set(reset ? [] : state.orders.map((o) => o.id));
    const fresh = (res.orders || []).filter((o) => !seen.has(o.id));
    state.orders = reset ? fresh : [...state.orders, ...fresh];
    state.ordersNextCursor = res.nextCursor ?? null;
    $("orders-state").textContent = state.orders.length
      ? ""
      : state.ordersStatus === "PENDING_DELIVERY"
        ? "No pending orders waiting for pickup."
        : "No orders found.";
  } catch (err) {
    $("orders-state").textContent = err?.message || "Could not load orders.";
  }

  state.ordersLoading = false;
  renderOrders();
}

async function handleLookupSubmit(e) {
  e.preventDefault();
  if (state.lookupBusy) return;

  const raw = $("pickup-code-input").value.trim().toUpperCase();
  const errEl = $("err-pickup-code");
  if (!raw) {
    errEl.textContent = "Enter the farmer's pickup code.";
    errEl.hidden = false;
    return;
  }
  errEl.textContent = "";
  errEl.hidden = true;

  state.lookupBusy = true;
  $("lookup-btn").disabled = true;
  $("lookup-btn").textContent = "Looking up…";
  setBanner(null, "");

  try {
    const order = await lookupOrderByToken(raw);
    state.lookupToken = raw;
    state.lookedUpOrder = order;
    renderLookupResult();
  } catch (err) {
    state.lookedUpOrder = null;
    renderLookupResult();
    setBanner("error", err?.message || "No order found for that pickup code.");
  }

  state.lookupBusy = false;
  $("lookup-btn").disabled = false;
  $("lookup-btn").textContent = "Look up order";
}

async function handleDeliver(order, token) {
  if (state.deliverBusyId) return;
  state.deliverBusyId = order.id;
  setBanner(null, "");
  renderLookupResult();
  renderOrders();

  try {
    const updated = await deliverOrder(order.id, token);
    // Show the delivered state in the lookup box only if this order is the one looked up.
    if (state.lookedUpOrder?.id === order.id) state.lookedUpOrder = updated;
    setBanner("success", `Order ${order.id} marked as delivered.`);
    await loadOrders(true); // delivering does not change stock, so items are not reloaded
  } catch (err) {
    setBanner("error", deliverErrorMessage(err));
  }

  state.deliverBusyId = null;
  renderLookupResult();
  renderOrders();
}

async function handleDeliverWithoutCode(order) {
  const ok = window.confirm(
    `Confirm lost-code override for Order ${order.id} (Farmer: ${order.farmerUserId})?\n\nOnly proceed if you verified the farmer's identity at pickup.`
  );
  if (!ok) return;
  await handleDeliver(order, null);
}

/* ---------- Shop catalog ---------- */

function renderItemsState(visibleCount, removedCount) {
  const stateEl = $("items-state");
  stateEl.replaceChildren();

  if (visibleCount === 0 && removedCount === 0) {
    stateEl.textContent = "No shop items yet.";
    return;
  }

  if (visibleCount === 0 && removedCount > 0) {
    stateEl.append(`All ${removedCount} catalog item${removedCount === 1 ? " is" : "s are"} removed. `);
  } else if (removedCount > 0) {
    stateEl.append(`${removedCount} removed item${removedCount === 1 ? "" : "s"} hidden from catalog. `);
  }

  if (removedCount > 0) {
    const restoreBtn = document.createElement("button");
    restoreBtn.type = "button";
    restoreBtn.className = "btn btn--ghost btn--sm";
    restoreBtn.textContent = "Restore removed";
    restoreBtn.addEventListener("click", () => {
      state.removedIds.clear();
      saveRemovedItemIds(state.removedIds);
      setBanner("success", "Restored removed items to the shop catalog (still hidden from farmers until shown).");
      renderItems();
    });
    stateEl.append(restoreBtn);
  }
}

function renderItems() {
  state.categoryMap = loadCategoryMap();
  state.imageMap = loadImageMap();
  state.removedIds = loadRemovedItemIds();

  const activeItems = state.items.filter((it) => !state.removedIds.has(it.id));
  const removedCount = state.items.length - activeItems.length;

  const tbody = $("items-tbody");
  const rows = activeItems.map((it) => {
    const tr = document.createElement("tr");
    const catKey = getItemCategoryKey(it, state.categoryMap);

    // Image preview + preset selector (synced to backend via description tag)
    const imgTd = document.createElement("td");
    const thumbWrap = document.createElement("div");
    thumbWrap.className = "inv-item-media";

    const thumb = document.createElement("img");
    thumb.className = "inv-item-thumb";
    thumb.src = resolveItemImage(it, catKey, state.imageMap);
    thumb.alt = "";
    thumb.addEventListener("error", () => {
      thumb.src = FALLBACK_ASSET;
    });

    const imgSelect = document.createElement("select");
    imgSelect.className = "input inv-filter";
    imgSelect.setAttribute("aria-label", `Icon for ${it.name}`);
    for (const p of SHOP_IMAGE_PRESETS) {
      const opt = document.createElement("option");
      opt.value = p.key;
      opt.textContent = p.label;
      imgSelect.append(opt);
    }
    const syncedAsset = extractIconAsset(it.description);
    const savedImg = syncedAsset || state.imageMap[it.id] || "";
    imgSelect.value = SHOP_IMAGE_PRESETS.some((p) => p.key === savedImg) ? savedImg : "";

    imgSelect.addEventListener("change", async () => {
      const chosen = imgSelect.value;
      const previousDesc = it.description ?? "";
      const nextDesc = encodeItemDescription(stripItemMeta(previousDesc), chosen);

      if (nextDesc.length > 500) {
        setBanner("error", "Description is too long to save icon metadata.");
        imgSelect.value = SHOP_IMAGE_PRESETS.some((p) => p.key === savedImg) ? savedImg : "";
        return;
      }

      if (chosen) {
        state.imageMap[it.id] = chosen;
      } else {
        delete state.imageMap[it.id];
      }
      saveImageMap(state.imageMap);

      it.description = nextDesc;
      thumb.src = resolveItemImage(it, getItemCategoryKey(it, state.categoryMap), state.imageMap);

      imgSelect.disabled = true;
      setBanner(null, "");
      try {
        // PATCH accepts only name, description, isVisible
        await updateItem(it.id, { description: nextDesc });
        setBanner("success", `Updated icon for "${it.name}".`);
      } catch (err) {
        it.description = previousDesc;
        thumb.src = resolveItemImage(it, getItemCategoryKey(it, state.categoryMap), state.imageMap);
        setBanner("error", err?.message || `Could not sync icon for "${it.name}".`);
      } finally {
        imgSelect.disabled = false;
      }
    });

    thumbWrap.append(thumb, imgSelect);
    imgTd.append(thumbWrap);

    // Name + description (strip internal [icon:...] tag before rendering)
    const nameTd = document.createElement("td");
    const nameSpan = document.createElement("span");
    nameSpan.className = "inv-item-name";
    nameSpan.textContent = it.name;
    nameTd.append(nameSpan);
    const cleanDesc = stripItemMeta(it.description);
    if (cleanDesc) {
      const descSpan = document.createElement("span");
      descSpan.className = "muted inv-item-desc";
      descSpan.textContent = cleanDesc;
      nameTd.append(descSpan);
    }

    // Category (frontend grouping)
    const catTd = document.createElement("td");
    const catSelect = document.createElement("select");
    catSelect.className = "input inv-filter";
    catSelect.setAttribute("aria-label", `Category for ${it.name}`);

    const blankOpt = document.createElement("option");
    blankOpt.value = "";
    blankOpt.textContent = inferCategoryKey(it) ? `Auto (${getItemCategoryLabel(it, {})})` : "Uncategorized";
    catSelect.append(blankOpt);

    for (const c of CATEGORIES) {
      const opt = document.createElement("option");
      opt.value = c.key;
      opt.textContent = c.label;
      catSelect.append(opt);
    }
    const savedKey = state.categoryMap[it.id];
    catSelect.value = savedKey && VALID_CATEGORY_KEYS.has(savedKey) ? savedKey : "";
    catSelect.addEventListener("change", () => {
      if (catSelect.value) {
        state.categoryMap[it.id] = catSelect.value;
      } else {
        delete state.categoryMap[it.id];
      }
      saveCategoryMap(state.categoryMap);
      if (!extractIconAsset(it.description) && !state.imageMap[it.id]) {
        thumb.src = resolveItemImage(it, getItemCategoryKey(it, state.categoryMap), state.imageMap);
      }
    });
    catTd.append(catSelect);

    // Price
    const priceTd = document.createElement("td");
    priceTd.textContent = formatPoints(it.pricePoints);

    // Stock pill
    const stockTd = document.createElement("td");
    const stockPill = document.createElement("span");
    const qty = Number(it.stockQuantity) || 0;
    stockPill.className = `pill ${qty === 0 ? "pill--error" : qty <= 5 ? "pill--warning" : "pill--success"}`;
    stockPill.textContent = qty === 0 ? "Out of stock (0)" : `${qty} left`;
    stockTd.append(stockPill);

    // Visibility pill
    const visTd = document.createElement("td");
    const visPill = document.createElement("span");
    visPill.className = `pill ${it.isVisible ? "pill--success" : "pill--warning"}`;
    visPill.textContent = it.isVisible ? "Visible" : "Hidden from farmers";
    visTd.append(visPill);

    // Restock (adds to stock) + show/hide + remove
    const actTd = document.createElement("td");
    const form = document.createElement("div");
    form.className = "inv-stock-form";

    const qtyInput = document.createElement("input");
    qtyInput.type = "number";
    qtyInput.min = "1";
    qtyInput.step = "1";
    qtyInput.value = "1";
    qtyInput.className = "input inv-stock-input";
    qtyInput.setAttribute("aria-label", `Add stock to ${it.name}`);

    const restockBtn = document.createElement("button");
    restockBtn.type = "button";
    restockBtn.className = "btn btn--outline btn--sm";
    restockBtn.textContent = "Restock";
    restockBtn.addEventListener("click", async () => {
      if (restockBtn.disabled) return; // restock has no server-side double-click protection
      const add = Number(qtyInput.value);
      if (!Number.isInteger(add) || add < 1 || add > 1000000) {
        setBanner("error", "Enter a whole number from 1 to 1,000,000.");
        return;
      }
      restockBtn.disabled = true;
      setBanner(null, "");
      try {
        await restockItem(it.id, add);
        setBanner("success", `Added ${add} to ${it.name}.`);
        await loadItems(); // re-renders the table, so the button is replaced
      } catch (err) {
        setBanner("error", err?.message || "Could not restock.");
        restockBtn.disabled = false;
      }
    });

    const visBtn = document.createElement("button");
    visBtn.type = "button";
    visBtn.className = "btn btn--ghost btn--sm";
    visBtn.textContent = it.isVisible ? "Hide" : "Show";
    visBtn.addEventListener("click", async () => {
      if (visBtn.disabled) return;
      visBtn.disabled = true;
      setBanner(null, "");
      try {
        await updateItem(it.id, { isVisible: !it.isVisible }); // PATCH accepts only name, description, isVisible
        setBanner("success", `${it.name} is now ${!it.isVisible ? "visible" : "hidden"}.`);
        await loadItems();
      } catch (err) {
        setBanner("error", err?.message || "Could not update visibility.");
        visBtn.disabled = false;
      }
    });

    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "btn btn--ghost btn--sm inv-remove-btn";
    removeBtn.textContent = "Remove";
    removeBtn.setAttribute("aria-label", `Remove ${it.name} from shop catalog`);
    removeBtn.addEventListener("click", async () => {
      if (removeBtn.disabled) return;
      const ok = window.confirm(
        `Remove "${it.name}" from the shop catalog?\n\nThis will hide it from farmers and remove it from your catalog list.`
      );
      if (!ok) return;

      removeBtn.disabled = true;
      setBanner(null, "");
      try {
        if (it.isVisible) {
          await updateItem(it.id, { isVisible: false });
          it.isVisible = false;
        }
        state.removedIds.add(it.id);
        saveRemovedItemIds(state.removedIds);

        delete state.categoryMap[it.id];
        saveCategoryMap(state.categoryMap);

        delete state.imageMap[it.id];
        saveImageMap(state.imageMap);

        setBanner("success", `Removed "${it.name}" from the shop catalog.`);
        renderItems();
      } catch (err) {
        setBanner("error", err?.message || `Could not remove "${it.name}".`);
        removeBtn.disabled = false;
      }
    });

    form.append(qtyInput, restockBtn, visBtn, removeBtn);
    actTd.append(form);

    tr.append(imgTd, nameTd, catTd, priceTd, stockTd, visTd, actTd);
    return tr;
  });

  tbody.replaceChildren(...rows);
  $("items-table-wrap").hidden = activeItems.length === 0;
  if (!state.itemsLoading) {
    renderItemsState(activeItems.length, removedCount);
  }
}

async function loadItems() {
  if (state.itemsLoading) return;
  state.itemsLoading = true;
  $("items-state").textContent = "Loading shop items…";

  try {
    const res = await listItems();
    state.items = res.items || [];
  } catch (err) {
    $("items-state").textContent = err?.message || "Could not load shop items.";
    state.itemsLoading = false;
    return;
  }

  state.itemsLoading = false;
  renderItems();
}

async function handleAddItemSubmit(e) {
  e.preventDefault();
  if (state.addingItem) return;

  const errEl = $("err-add-item");
  errEl.hidden = true;
  errEl.textContent = "";
  const showError = (msg) => { errEl.textContent = msg; errEl.hidden = false; };

  const name = $("item-name").value.trim();
  const selectedCategory = $("item-category")?.value || "";
  const presetImage = $("item-image-preset")?.value || "";
  const rawDescription = $("item-desc").value.trim();
  const encodedDescription = encodeItemDescription(rawDescription, presetImage);
  const priceRaw = $("item-price").value.trim();
  const stockRaw = $("item-stock").value.trim();
  const pricePoints = Number(priceRaw);
  const stockQuantity = Number(stockRaw);
  const isVisible = $("item-visible").checked;

  if (!name) return showError("Item name is required.");
  if (name.length > 80) return showError("Item name must be 80 characters or fewer.");
  if (encodedDescription.length > 500) return showError("Description must be 500 characters or fewer.");
  if (!/^\d+$/.test(priceRaw) || !Number.isInteger(pricePoints) || pricePoints < 1) {
    return showError("Price must be a whole number of at least 1 AP.");
  }
  if (!/^\d+$/.test(stockRaw) || !Number.isInteger(stockQuantity) || stockQuantity < 0) {
    return showError("Initial stock must be a whole number of 0 or more.");
  }

  state.addingItem = true;
  $("submit-add-item-btn").disabled = true;
  $("submit-add-item-btn").textContent = "Saving…";
  setBanner(null, "");

  try {
    // Strictly send only contract-allowed fields to POST /api/products/items
    const res = await createItem({
      name,
      description: encodedDescription,
      pricePoints,
      stockQuantity,
      isVisible,
    });
    const created = res?.item ?? res;
    if (created?.id) {
      if (state.removedIds.has(created.id)) {
        state.removedIds.delete(created.id);
        saveRemovedItemIds(state.removedIds);
      }

      if (selectedCategory) {
        state.categoryMap[created.id] = selectedCategory;
      } else {
        delete state.categoryMap[created.id];
      }
      saveCategoryMap(state.categoryMap);

      if (presetImage) {
        state.imageMap[created.id] = presetImage;
      } else {
        delete state.imageMap[created.id];
      }
      saveImageMap(state.imageMap);
    }
    $("add-item-form").reset();
    $("item-visible").checked = true;
    $("add-item-form").hidden = true;
    setBanner("success", `Added "${name}" to shop inventory.`);
    await loadItems();
  } catch (err) {
    showError(err?.message || "Could not add shop item.");
  }

  state.addingItem = false;
  $("submit-add-item-btn").disabled = false;
  $("submit-add-item-btn").textContent = "Save item";
}

/* ---------- Wiring ---------- */

function populateImagePresets() {
  const presetSel = $("item-image-preset");
  if (!presetSel) return;
  presetSel.replaceChildren(
    ...SHOP_IMAGE_PRESETS.map((p) => {
      const opt = document.createElement("option");
      opt.value = p.key;
      opt.textContent = p.label;
      return opt;
    }),
  );
}

function bind() {
  $("lookup-form").addEventListener("submit", handleLookupSubmit);

  $("order-status-filter").addEventListener("change", (e) => {
    state.ordersStatus = e.target.value;
    loadOrders(true);
  });

  $("orders-more-btn").addEventListener("click", () => loadOrders(false));

  $("toggle-add-item-btn").addEventListener("click", () => {
    $("add-item-form").hidden = !$("add-item-form").hidden;
    if (!$("add-item-form").hidden) $("item-name").focus();
  });

  $("cancel-add-item-btn").addEventListener("click", () => {
    $("add-item-form").reset();
    $("item-visible").checked = true;
    $("add-item-form").hidden = true;
    $("err-add-item").hidden = true;
  });

  $("add-item-form").addEventListener("submit", handleAddItemSubmit);
  $("refresh-items-btn").addEventListener("click", loadItems);
}

function init() {
  if (!requireRole("MODERATOR")) return;
  mountModShell("inventory");
  populateImagePresets();
  bind();
  loadOrders(true);
  loadItems();
}

init();