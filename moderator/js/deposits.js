// moderator/js/deposits.js: accepted crops + price updates + verification queue.
import { requireRole } from "../../shared/js/auth.js";
import { mountModShell } from "../../shared/js/ui/mod-shell.js";
import { formatPoints, formatQuantity, formatRate, formatDateTime } from "../../shared/js/format.js";
import { depositPill, shortId } from "../../shared/js/status.js";
import { listDeposits } from "../../client-api/barter.api.js";
import { listCrops, createCrop, updateCrop, setCropRate, listCropRates } from "../../client-api/products.api.js";

const $ = (id) => document.getElementById(id);

const PRESET_CROPS = [
  "Apple", "Banana", "Mango", "Orange", "Pineapple", "Papaya", "Watermelon", "Grape", "Strawberry", "Avocado",
  "Coconut", "Guava", "Calamansi", "Lemon", "Dragon Fruit", "Jackfruit", "Rambutan", "Pomelo", "Lanzones", "Kiwi",
  "Tomato", "Eggplant", "Carrot", "Potato", "Onion", "Garlic", "Cabbage", "Spinach", "Water Spinach (Kangkong)",
  "Bitter Gourd (Ampalaya)", "Okra", "Squash (Kalabasa)", "String Beans (Sitaw)", "Broccoli", "Cauliflower",
  "Bell Pepper", "Cucumber", "Radish", "Lettuce", "Bok Choy (Pechay)", "Rice", "Corn (Maize)", "Wheat",
  "Sugarcane", "Cassava", "Sweet Potato (Kamote)", "Taro (Gabi)", "Soybean", "Peanut", "Mung Bean (Mungo)",
  "Coffee", "Cacao", "Abaca", "Cotton", "Barley", "Oats", "Sorghum", "Millet", "Tobacco", "Rubber",
  "Sunflower Seeds", "Pumpkin Seeds (Pepitas)", "Chia Seeds", "Flaxseeds", "Sesame Seeds", "Poppy Seeds",
  "Hemp Seeds", "Watermelon Seeds", "Squash Seeds", "Mustard Seeds", "Coriander Seeds", "Cumin Seeds",
  "Fennel Seeds", "Fenugreek Seeds", "Nigella (Black) Seeds", "Pomegranate Seeds", "Caraway Seeds",
  "Celery Seeds", "Alfalfa Seeds", "Radish Seeds", "Rye", "Quinoa", "Buckwheat", "Amaranth", "Teff", "Spelt",
  "Farro", "Kamut (Khorasan Wheat)", "Einkorn", "Emmer", "Freekeh", "Bulgur", "Triticale", "Fonio",
  "Job's Tears (Adlai)", "Wild Rice", "Durum", "Brown Rice", "Black Rice", "Glutinous Rice (Malagkit)",
];

const state = {
  crops: [],
  cropsLoading: false,
  togglingCropId: null,
  addingCrop: false,
  editingCropId: null,
  savingRate: false,
  rates: [],
  ratesLoading: false,
  status: "PENDING",
  deposits: [],
  nextCursor: null,
  loading: false,
};

function setBanner(type, msg) {
  const el = $("page-banner");
  if (!el) return;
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

function td(content, title) {
  const cell = document.createElement("td");
  if (content instanceof Node) cell.append(content);
  else cell.textContent = content;
  if (title) cell.title = title;
  return cell;
}

/* ---------- Accepted Crops & Rate Management ---------- */
function populateCropPresets() {
  const select = $("crop-preset");
  if (!select) return;
  const manualOpt = document.createElement("option");
  manualOpt.value = "";
  manualOpt.textContent = "Manual entry (type below)…";
  select.replaceChildren(
    manualOpt,
    ...PRESET_CROPS.map((name) => {
      const opt = document.createElement("option");
      opt.value = name;
      opt.textContent = name;
      return opt;
    }),
  );
}

function syncCategorySuggestions() {
  const datalist = $("crop-category-list");
  if (!datalist) return;
  const unique = [...new Set(state.crops.map((c) => c.category).filter(Boolean))];
  datalist.replaceChildren(
    ...unique.map((cat) => {
      const opt = document.createElement("option");
      opt.value = cat;
      return opt;
    }),
  );
}

function renderCrops() {
  const tbody = $("crop-rows");
  const foot = $("crops-state");
  if (!tbody || !foot) return;

  syncCategorySuggestions();

  const activeCount = state.crops.filter((c) => c.isActive).length;
  foot.textContent = state.crops.length
    ? `${activeCount} of ${state.crops.length} crop${state.crops.length === 1 ? "" : "s"} active for farmer deposits.`
    : "No crops configured yet.";

  tbody.replaceChildren(
    ...state.crops.map((crop) => {
      const tr = document.createElement("tr");
      if (!crop.isActive) tr.classList.add("crop-row--inactive");
      if (state.editingCropId === crop.id) tr.classList.add("crop-row--editing");

      const nameWrap = document.createElement("div");
      nameWrap.className = "crop-name-cell";
      const nameSpan = document.createElement("span");
      nameSpan.textContent = crop.name;
      nameWrap.append(nameSpan);
      if (crop.category) {
        const catSpan = document.createElement("span");
        catSpan.className = "crop-cat-tag";
        catSpan.textContent = crop.category;
        nameWrap.append(catSpan);
      }

      const pill = document.createElement("span");
      pill.className = crop.isActive ? "pill pill--success" : "pill pill--muted";
      pill.textContent = crop.isActive ? "Accepted" : "Disabled";

      const actionGroup = document.createElement("div");
      actionGroup.className = "crop-actions-cell";

      const priceBtn = document.createElement("button");
      priceBtn.type = "button";
      priceBtn.className = "btn btn--ghost btn--sm";
      priceBtn.textContent = state.editingCropId === crop.id ? "Editing price" : "Update price";
      priceBtn.setAttribute("aria-label", `Update price for ${crop.name}`);
      priceBtn.addEventListener("click", () => openRateEditor(crop));

      const toggleBtn = document.createElement("button");
      toggleBtn.type = "button";
      toggleBtn.className = crop.isActive ? "btn btn--ghost btn--sm" : "btn btn--primary btn--sm";
      const busy = state.togglingCropId === crop.id;
      toggleBtn.disabled = busy;
      toggleBtn.textContent = busy
        ? "Saving…"
        : crop.isActive
          ? "Turn off"
          : "Allow deposit";
      toggleBtn.setAttribute(
        "aria-label",
        crop.isActive ? `Disable ${crop.name} deposits` : `Allow ${crop.name} deposits`,
      );
      toggleBtn.addEventListener("click", () => handleToggleCrop(crop));

      actionGroup.append(priceBtn, toggleBtn);

      tr.append(
        td(nameWrap),
        td(crop.unit),
        td(formatRate(crop.pointsPerUnit, crop.unit)),
        td(pill),
        td(actionGroup),
      );
      return tr;
    }),
  );
}

async function loadCrops() {
  if (state.cropsLoading) return;
  state.cropsLoading = true;
  if ($("crops-state")) $("crops-state").textContent = "Loading crops…";
  try {
    const res = await listCrops();
    state.crops = res?.crops || [];
  } catch (err) {
    if ($("crops-state")) $("crops-state").textContent = err.message || "Could not load crops.";
    state.cropsLoading = false;
    return;
  }
  state.cropsLoading = false;
  renderCrops();
}

async function handleToggleCrop(crop) {
  if (state.togglingCropId) return;
  state.togglingCropId = crop.id;
  setBanner("", "");
  renderCrops();

  const nextActive = !crop.isActive;
  try {
    const updated = await updateCrop(crop.id, { isActive: nextActive });
    state.crops = state.crops.map((c) => (c.id === crop.id ? updated : c));
    setBanner(
      "success",
      nextActive
        ? `${updated.name} is now accepted and visible in the farmer dropdown.`
        : `${updated.name} is turned off and hidden from the farmer dropdown.`,
    );
  } catch (err) {
    setBanner("error", err.message || `Could not update ${crop.name}.`);
  } finally {
    state.togglingCropId = null;
    renderCrops();
  }
}

/* ---------- Crop Price / Rate Editor & History ---------- */
function setRateError(msg) {
  const el = $("err-rate");
  if (!el) return;
  el.textContent = msg || "";
  el.hidden = !msg;
}

function renderRateHistory(crop) {
  const listEl = $("rate-history-list");
  if (!listEl) return;

  if (state.ratesLoading) {
    const li = document.createElement("li");
    li.className = "muted";
    li.textContent = "Loading rate history…";
    listEl.replaceChildren(li);
    return;
  }

  if (!state.rates.length) {
    const li = document.createElement("li");
    li.className = "muted";
    li.textContent = `Current rate: ${formatRate(crop.pointsPerUnit, crop.unit)} (effective ${formatDateTime(crop.rateEffectiveFrom || crop.createdAt)})`;
    listEl.replaceChildren(li);
    return;
  }

  listEl.replaceChildren(
    ...state.rates.map((r) => {
      const li = document.createElement("li");
      li.className = "rate-history__item";

      const rateText = document.createElement("strong");
      rateText.textContent = formatRate(r.pointsPerUnit, crop.unit);

      const range = document.createElement("span");
      range.className = "muted";
      const from = formatDateTime(r.effectiveFrom);
      range.textContent = r.effectiveTo
        ? `${from} → ${formatDateTime(r.effectiveTo)}`
        : `From ${from}`;

      li.append(rateText, range);

      if (!r.effectiveTo) {
        const badge = document.createElement("span");
        badge.className = "pill pill--success";
        badge.textContent = "Current";
        li.append(badge);
      }
      return li;
    }),
  );
}

async function openRateEditor(crop) {
  state.editingCropId = crop.id;
  state.rates = [];
  state.ratesLoading = true;
  setRateError("");
  setBanner("", "");

  $("rate-editor-title").textContent = `Update price · ${crop.name}`;
  $("rate-editor-current").textContent = `Current rate: ${formatRate(crop.pointsPerUnit, crop.unit)}`;
  $("rate-unit-label").textContent = crop.unit;
  $("new-crop-rate").value = "";
  $("rate-editor").hidden = false;

  renderCrops();
  renderRateHistory(crop);
  $("new-crop-rate").focus();

  try {
    const res = await listCropRates(crop.id, { limit: 20 });
    if (state.editingCropId !== crop.id) return;
    state.rates = res?.rates || [];
  } catch {
    if (state.editingCropId !== crop.id) return;
    state.rates = [];
  } finally {
    if (state.editingCropId === crop.id) {
      state.ratesLoading = false;
      renderRateHistory(crop);
    }
  }
}

function closeRateEditor() {
  state.editingCropId = null;
  state.rates = [];
  state.ratesLoading = false;
  setRateError("");
  if ($("rate-editor")) $("rate-editor").hidden = true;
  renderCrops();
}

async function handleRateSubmit(e) {
  e.preventDefault();
  if (state.savingRate || !state.editingCropId) return;
  setRateError("");
  setBanner("", "");

  const crop = state.crops.find((c) => c.id === state.editingCropId);
  if (!crop) return;

  const raw = $("new-crop-rate").value.trim();
  const nextRate = Number(raw);
  if (!raw || !Number.isFinite(nextRate) || nextRate <= 0) {
    setRateError("Enter a price greater than 0.");
    $("new-crop-rate").focus();
    return;
  }
  if (Number(crop.pointsPerUnit) === nextRate) {
    setRateError(`Price is already ${formatRate(crop.pointsPerUnit, crop.unit)}.`);
    $("new-crop-rate").focus();
    return;
  }

  state.savingRate = true;
  const btn = $("save-rate-btn");
  btn.disabled = true;
  btn.textContent = "Updating…";

  try {
    const updated = await setCropRate(crop.id, nextRate);
    state.crops = state.crops.map((c) => (c.id === crop.id ? updated : c));
    $("rate-editor-current").textContent = `Current rate: ${formatRate(updated.pointsPerUnit, updated.unit)}`;
    $("new-crop-rate").value = "";
    renderCrops();
    setBanner(
      "success",
      `Updated ${updated.name} to ${formatRate(updated.pointsPerUnit, updated.unit)}. Existing deposits still use their original rate.`,
    );

    const res = await listCropRates(crop.id, { limit: 20 }).catch(() => null);
    if (res?.rates && state.editingCropId === crop.id) {
      state.rates = res.rates;
      renderRateHistory(updated);
    }
  } catch (err) {
    if (err?.code === "CONFLICT") {
      setRateError("That is already the current price for this crop.");
    } else {
      setRateError(err?.message || "Could not update crop price.");
    }
  } finally {
    state.savingRate = false;
    btn.disabled = false;
    btn.textContent = "Update price";
  }
}

/* ---------- Add New Crop Form ---------- */
function setAddCropError(msg) {
  const el = $("err-add-crop");
  if (!el) return;
  el.textContent = msg || "";
  el.hidden = !msg;
}

function toggleAddCropForm(open) {
  const form = $("add-crop-form");
  const toggleBtn = $("toggle-add-crop-btn");
  if (!form || !toggleBtn) return;
  form.hidden = !open;
  toggleBtn.hidden = open;
  setAddCropError("");
  if (open) {
    closeRateEditor();
    form.reset();
    if ($("crop-preset")) $("crop-preset").value = "";
    $("crop-preset")?.focus();
  }
}

async function handleAddCropSubmit(e) {
  e.preventDefault();
  if (state.addingCrop) return;
  setAddCropError("");
  setBanner("", "");

  const name = $("crop-name").value.trim();
  const unit = $("crop-unit").value.trim();
  const category = $("crop-category").value.trim();
  const rateRaw = $("crop-rate").value.trim();
  const rateNum = Number(rateRaw);

  if (!name || name.length > 60) {
    setAddCropError("Select a crop or enter a crop name (1 to 60 characters).");
    $("crop-name").focus();
    return;
  }
  if (!unit || unit.length > 20) {
    setAddCropError("Enter a unit such as kg or sack (1 to 20 characters).");
    $("crop-unit").focus();
    return;
  }
  if (category.length > 50) {
    setAddCropError("Category must be 50 characters or less.");
    $("crop-category").focus();
    return;
  }
  if (!rateRaw || !Number.isFinite(rateNum) || rateNum <= 0) {
    setAddCropError("Price must be greater than 0.");
    $("crop-rate").focus();
    return;
  }

  state.addingCrop = true;
  const submitBtn = $("submit-add-crop-btn");
  submitBtn.disabled = true;
  submitBtn.textContent = "Saving…";

  try {
    const created = await createCrop({
      name,
      unit,
      category: category || undefined,
      pointsPerUnit: rateNum,
    });
    state.crops = [...state.crops, created];
    toggleAddCropForm(false);
    renderCrops();
    setBanner("success", `Added ${created.name} (${formatRate(created.pointsPerUnit, created.unit)}).`);
  } catch (err) {
    if (err?.code === "CONFLICT") {
      setAddCropError("That crop already exists.");
    } else {
      setAddCropError(err?.message || "Could not add crop.");
    }
  } finally {
    state.addingCrop = false;
    submitBtn.disabled = false;
    submitBtn.textContent = "Save crop";
  }
}

/* ---------- Deposit Verification Queue ---------- */
async function load(reset = true) {
  if (state.loading) return;
  state.loading = true;
  $("state").textContent = "Loading…";
  try {
    const res = await listDeposits({ status: state.status, cursor: reset ? undefined : state.nextCursor });
    state.deposits = reset ? res.deposits : [...state.deposits, ...res.deposits];
    state.nextCursor = res.nextCursor;
  } catch (err) {
    $("state").textContent = err.message || "Could not load deposits.";
    state.loading = false;
    return render();
  }
  state.loading = false;
  const n = state.deposits.length;
  $("state").textContent = n
    ? `Showing ${n} submission${n === 1 ? "" : "s"}${state.nextCursor ? " (more available)" : ""}`
    : "No deposits in this status.";
  render();
}

function render() {
  $("rows").replaceChildren(
    ...state.deposits.map((d) => {
      const tr = document.createElement("tr");
      const detailHref = `deposit-details.html?id=${encodeURIComponent(d.id)}`;

      tr.classList.add("queue-row");
      tr.tabIndex = 0;
      tr.setAttribute("role", "link");
      tr.setAttribute("aria-label", `View deposit ${shortId(d.id)} for ${d.cropName}`);

      tr.addEventListener("click", (e) => {
        if (e.target.closest("a, button")) return;
        window.location.href = detailHref;
      });
      tr.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          if (e.target.closest("a, button")) return;
          e.preventDefault();
          window.location.href = detailHref;
        }
      });

      const view = document.createElement("a");
      view.className = "btn btn--ghost btn--sm";
      view.href = detailHref;
      view.textContent = "View";

      tr.append(
        td(shortId(d.id), d.id),
        td(shortId(d.farmerUserId), d.farmerUserId),
        td(d.cropName),
        td(formatQuantity(d.quantity, d.unit)),
        td(formatPoints(d.estimatedPoints)),
        td(formatDateTime(d.createdAt)),
        td(depositPill(d.status)),
        td(view),
      );
      return tr;
    }),
  );
  $("more-btn").hidden = !state.nextCursor;
}

function init() {
  if (!requireRole("MODERATOR")) return;
  mountModShell("deposits");

  populateCropPresets();

  $("crop-preset")?.addEventListener("change", (e) => {
    const val = e.target.value;
    const nameInput = $("crop-name");
    if (!nameInput) return;
    if (val) {
      nameInput.value = val;
      $("crop-unit")?.focus();
    } else {
      nameInput.value = "";
      nameInput.focus();
    }
  });

  $("crop-name")?.addEventListener("input", (e) => {
    const select = $("crop-preset");
    if (!select) return;
    const typed = e.target.value.trim().toLowerCase();
    const match = PRESET_CROPS.find((c) => c.toLowerCase() === typed);
    select.value = match || "";
  });

  $("toggle-add-crop-btn")?.addEventListener("click", () => toggleAddCropForm(true));
  $("cancel-add-crop-btn")?.addEventListener("click", () => toggleAddCropForm(false));
  $("add-crop-form")?.addEventListener("submit", handleAddCropSubmit);

  $("close-rate-editor-btn")?.addEventListener("click", closeRateEditor);
  $("rate-form")?.addEventListener("submit", handleRateSubmit);

  $("status").addEventListener("change", (e) => {
    state.status = e.target.value;
    load(true);
  });
  $("more-btn").addEventListener("click", () => load(false));

  loadCrops();
  load(true);
}

init();