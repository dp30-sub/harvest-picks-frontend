// moderator/js/create-event.js: moderator create event form (Slice 2).
import { requireRole } from "../../shared/js/auth.js";
import { mountModShell } from "../../shared/js/ui/mod-shell.js";
import { toFieldErrors } from "../../shared/js/http.js";
import { createEvent } from "../../client-api/prediction.api.js";

const $ = (id) => document.getElementById(id);

const MIN_OPTIONS = 2;
const MAX_OPTIONS = 15;
const DECIMAL_4_RE = /^(?:0|[1-9]\d*)(?:\.\d{1,4})?$/;

const state = {
  submitting: false,
  options: [
    { label: "", seedPoints: "0" },
    { label: "", seedPoints: "0" },
  ],
};

function setError(id, msg) {
  const el = $(id);
  if (!el) return;
  el.textContent = msg || "";
  el.hidden = !msg;
}

function setBanner(type, msg) {
  const banner = $("form-banner");
  if (!msg) {
    banner.textContent = "";
    banner.hidden = true;
    banner.className = "banner";
    return;
  }
  banner.className = `banner banner--${type}`;
  banner.textContent = msg;
  banner.hidden = false;
}

function clearAllErrors() {
  setBanner(null, "");
  [
    "err-question",
    "err-description",
    "err-options",
    "err-maxBetPoints",
    "err-closesAt",
    "err-houseMargin",
    "err-noWinnerPolicy",
  ].forEach((id) => setError(id, ""));
}

function combineDateAndTime(dateStr, timeStr) {
  const d = String(dateStr || "").trim();
  const t = String(timeStr || "").trim();
  if (!d || !t) return { date: null, iso: "" };
  const normalizedTime = t.length === 5 ? `${t}:00` : t;
  const parsed = new Date(`${d}T${normalizedTime}`);
  if (Number.isNaN(parsed.getTime())) return { date: null, iso: "" };

  const offsetMinutes = -parsed.getTimezoneOffset();
  const sign = offsetMinutes >= 0 ? "+" : "-";
  const absMins = Math.abs(offsetMinutes);
  const hh = String(Math.floor(absMins / 60)).padStart(2, "0");
  const mm = String(absMins % 60).padStart(2, "0");

  const y = parsed.getFullYear();
  const mo = String(parsed.getMonth() + 1).padStart(2, "0");
  const day = String(parsed.getDate()).padStart(2, "0");
  const h = String(parsed.getHours()).padStart(2, "0");
  const mi = String(parsed.getMinutes()).padStart(2, "0");
  const s = String(parsed.getSeconds()).padStart(2, "0");

  return {
    date: parsed,
    iso: `${y}-${mo}-${day}T${h}:${mi}:${s}${sign}${hh}:${mm}`,
  };
}

function validateForm() {
  clearAllErrors();
  let valid = true;

  const question = $("ev-question").value.trim();
  if (question.length < 5 || question.length > 200) {
    setError("err-question", "Question must be between 5 and 200 characters.");
    valid = false;
  }

  const description = $("ev-description").value.trim();
  if (description.length > 1000) {
    setError("err-description", "Description must be 1,000 characters or fewer.");
    valid = false;
  }

  if (state.options.length < MIN_OPTIONS || state.options.length > MAX_OPTIONS) {
    setError("err-options", `Provide between ${MIN_OPTIONS} and ${MAX_OPTIONS} options.`);
    valid = false;
  }

  const seenLabels = new Set();
  const normalizedOptions = [];

  for (let i = 0; i < state.options.length; i += 1) {
    const opt = state.options[i];
    const label = String(opt.label ?? "").trim();
    const seedRaw = String(opt.seedPoints ?? "").trim();
    const seedNum = Number(seedRaw);

    if (!label || label.length > 60) {
      setError("err-options", `Option ${i + 1} label must be 1 to 60 characters.`);
      valid = false;
      break;
    }

    const dedupeKey = label.toLowerCase();
    if (seenLabels.has(dedupeKey)) {
      setError("err-options", `Duplicate option label "${label}". All options must be distinct.`);
      valid = false;
      break;
    }
    seenLabels.add(dedupeKey);

    if (seedRaw === "" || !Number.isFinite(seedNum) || seedNum < 0) {
      setError("err-options", `Option ${i + 1} seed points must be a number ≥ 0.`);
      valid = false;
      break;
    }

    normalizedOptions.push({ label, seedPoints: seedNum });
  }

  const { date: closesDate, iso: closesIso } = combineDateAndTime(
    $("ev-close-date").value,
    $("ev-close-time").value
  );
  if (!closesDate || !closesIso) {
    setError("err-closesAt", "Choose both a valid close date and close time.");
    valid = false;
  } else if (closesDate.getTime() <= Date.now()) {
    setError("err-closesAt", "Closing date and time must be in the future.");
    valid = false;
  }

  const maxBetRaw = String($("ev-max-bet").value ?? "").trim();
  const maxBetNum = Number(maxBetRaw);
  if (!/^\d+$/.test(maxBetRaw) || !Number.isInteger(maxBetNum) || maxBetNum < 1) {
    setError("err-maxBetPoints", "Max bet points must be a whole number ≥ 1.");
    valid = false;
  }

  const marginRaw = String($("ev-house-margin").value ?? "").trim();
  const marginNum = marginRaw === "" ? 0 : Number(marginRaw);
  if (
    marginRaw !== "" &&
    (!DECIMAL_4_RE.test(marginRaw) || !Number.isFinite(marginNum) || marginNum < 0 || marginNum >= 1)
  ) {
    setError("err-houseMargin", "House margin must be 0 up to (but below) 1, with up to 4 decimals.");
    valid = false;
  }

  const policy = $("ev-no-winner-policy").value;
  if (policy !== "REFUND_ALL" && policy !== "FUND_TAKES_POOL") {
    setError("err-noWinnerPolicy", "Select REFUND_ALL or FUND_TAKES_POOL.");
    valid = false;
  }

  if (!valid) return null;

  const payload = {
    question,
    options: normalizedOptions,
    maxBetPoints: maxBetNum,
    closesAt: closesIso,
    houseMargin: marginRaw === "" ? 0 : marginNum,
    noWinnerPolicy: policy,
  };

  if (description) {
    payload.description = description;
  }

  return payload;
}

function renderOptions() {
  const container = $("options-list");
  const rows = state.options.map((opt, idx) => {
    const row = document.createElement("div");
    row.className = "ev-option-row";

    const labelWrap = document.createElement("div");
    labelWrap.className = "field";
    const labelEl = document.createElement("label");
    labelEl.className = "label";
    labelEl.htmlFor = `opt-label-${idx}`;
    labelEl.textContent = `Option ${idx + 1} (1–60 chars)`;
    const labelInput = document.createElement("input");
    labelInput.id = `opt-label-${idx}`;
    labelInput.className = "input";
    labelInput.type = "text";
    labelInput.maxLength = 60;
    labelInput.placeholder = `Option ${idx + 1}`;
    labelInput.value = opt.label;
    labelInput.addEventListener("input", (e) => {
      state.options[idx].label = e.target.value;
      setError("err-options", "");
    });
    labelWrap.append(labelEl, labelInput);

    const seedWrap = document.createElement("div");
    seedWrap.className = "field ev-option-seed";
    const seedEl = document.createElement("label");
    seedEl.className = "label";
    seedEl.htmlFor = `opt-seed-${idx}`;
    seedEl.textContent = "Virtual seed (≥ 0)";
    const seedInput = document.createElement("input");
    seedInput.id = `opt-seed-${idx}`;
    seedInput.className = "input";
    seedInput.type = "number";
    seedInput.min = "0";
    seedInput.step = "any";
    seedInput.inputMode = "decimal";
    seedInput.value = opt.seedPoints;
    seedInput.addEventListener("input", (e) => {
      state.options[idx].seedPoints = e.target.value;
      setError("err-options", "");
    });
    seedWrap.append(seedEl, seedInput);

    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "btn btn--ghost btn--sm ev-option-remove";
    removeBtn.setAttribute("aria-label", `Remove option ${idx + 1}`);
    removeBtn.textContent = "×";
    removeBtn.disabled = state.options.length <= MIN_OPTIONS;
    removeBtn.addEventListener("click", () => {
      if (state.options.length <= MIN_OPTIONS) return;
      state.options.splice(idx, 1);
      setError("err-options", "");
      renderOptions();
    });

    row.append(labelWrap, seedWrap, removeBtn);
    return row;
  });

  container.replaceChildren(...rows);
  $("add-option-btn").disabled = state.options.length >= MAX_OPTIONS;
}

function setSubmitting(busy) {
  state.submitting = busy;
  $("submit-btn").disabled = busy;
  $("submit-btn").textContent = busy ? "Publishing…" : "Publish event";
}

async function handleSubmit(e) {
  e.preventDefault();
  if (state.submitting) return;

  const payload = validateForm();
  if (!payload) return;

  setSubmitting(true);
  setBanner(null, "");

  try {
    await createEvent(payload);
    setBanner("success", "Event published. Redirecting to events list…");
    window.location.assign("events.html");
  } catch (err) {
    if (err?.code === "VALIDATION_ERROR" && err?.details) {
      const fields = toFieldErrors(err.details);
      if (fields.question) setError("err-question", fields.question);
      if (fields.description) setError("err-description", fields.description);
      if (fields.options) setError("err-options", fields.options);
      if (fields.maxBetPoints) setError("err-maxBetPoints", fields.maxBetPoints);
      if (fields.closesAt) setError("err-closesAt", fields.closesAt);
      if (fields.houseMargin) setError("err-houseMargin", fields.houseMargin);
      if (fields.noWinnerPolicy) setError("err-noWinnerPolicy", fields.noWinnerPolicy);
    }
    setBanner("error", err?.message || "Could not create event.");
    setSubmitting(false);
  }
}

function bind() {
  $("add-option-btn").addEventListener("click", () => {
    if (state.options.length >= MAX_OPTIONS) return;
    state.options.push({ label: "", seedPoints: "0" });
    setError("err-options", "");
    renderOptions();
  });
  $("create-event-form").addEventListener("submit", handleSubmit);
}

function init() {
  if (!requireRole("MODERATOR")) return;
  mountModShell("events");
  renderOptions();
  bind();
}

init();