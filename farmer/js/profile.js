// profile.js: page script for farmer/profile.html.
import { getMe, updateMe } from "../../client-api/users.api.js";
import { getToken, getUser, saveSession, clearSession, redirectToLogin, requireRole } from "../../shared/js/auth.js";
import { toFieldErrors } from "../../shared/js/http.js";
import { mountFarmerShell, initialsOf } from "../../shared/js/ui/farmer-shell.js";

const allowed = requireRole("FARMER");
if (allowed) mountFarmerShell("profile");

const KEYS = ["name", "email", "phoneNumber", "address"];
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_CHARS_RE = /^[+\d\s().-]+$/;
const MIN_PHONE_DIGITS = 7;
const MAX_PHONE_DIGITS = 15;
const MAX_ADDRESS_LEN = 200;

const stateEl = document.getElementById("profile-state");
const content = document.getElementById("profile-content");
const avatarEl = document.getElementById("profile-avatar");
const heroNameEl = document.getElementById("profile-name");
const heroIdEl = document.getElementById("profile-id");
const form = document.getElementById("profile-form");
const submitBtn = document.getElementById("submit");
const formError = document.getElementById("form-error");
const notice = document.getElementById("notice");
const logoutModal = document.getElementById("logout-modal");
const logoutCancelBtn = document.getElementById("logout-cancel");
const logoutConfirmBtn = document.getElementById("logout-confirm");

const fields = Object.fromEntries(
  KEYS.map((k) => [k, { input: document.getElementById(k), error: document.getElementById(`${k}-error`) }]),
);

let loaded = null; // what the server last gave us, used to find what changed

function clearFieldError(key) {
  const f = fields[key];
  if (!f) return;
  f.input.classList.remove("field__input--error");
  f.input.removeAttribute("aria-invalid");
  f.error.hidden = true;
  f.error.textContent = "";
}

function clearErrors() {
  formError.hidden = true;
  formError.textContent = "";
  notice.textContent = "";
  for (const k of KEYS) clearFieldError(k);
}

function showFieldError(key, message) {
  const f = fields[key];
  if (!f) return false;
  f.input.classList.add("field__input--error");
  f.input.setAttribute("aria-invalid", "true");
  f.error.textContent = message;
  f.error.hidden = false;
  return true;
}

function showFormError(message) {
  formError.textContent = message;
  formError.hidden = false;
}

function validateValues(values) {
  let valid = true;

  if (values.name.length < 2 || values.name.length > 50) {
    showFieldError("name", "Username must be between 2 and 50 characters.");
    valid = false;
  }

  if (values.email !== "") {
    if (!values.email.includes("@")) {
      showFieldError("email", "Email address must include @ (e.g. farmer@example.com).");
      valid = false;
    } else if (values.email.length > 254 || !EMAIL_RE.test(values.email)) {
      showFieldError("email", "Enter a valid email address (e.g. farmer@example.com).");
      valid = false;
    }
  }

  if (values.phoneNumber !== "") {
    const digitsOnly = values.phoneNumber.replace(/\D/g, "");
    if (!PHONE_CHARS_RE.test(values.phoneNumber)) {
      showFieldError("phoneNumber", "Phone number may contain digits, spaces, +, -, and parentheses only.");
      valid = false;
    } else if (digitsOnly.length < MIN_PHONE_DIGITS) {
      showFieldError("phoneNumber", `Phone number must have at least ${MIN_PHONE_DIGITS} digits.`);
      valid = false;
    } else if (digitsOnly.length > MAX_PHONE_DIGITS) {
      showFieldError("phoneNumber", `Phone number cannot exceed ${MAX_PHONE_DIGITS} digits.`);
      valid = false;
    }
  }

  if (values.address.length > MAX_ADDRESS_LEN) {
    showFieldError("address", `Address must be ${MAX_ADDRESS_LEN} characters or fewer.`);
    valid = false;
  }

  return valid;
}

function renderHero(me) {
  avatarEl.textContent = initialsOf(me.name);
  heroNameEl.textContent = me.name;
  heroIdEl.textContent = `Farmer ID: ${me.id}`;
}

function fill(me) {
  loaded = {
    name: me.name,
    email: me.profile?.email ?? "",
    phoneNumber: me.profile?.phoneNumber ?? "",
    address: me.profile?.address ?? "",
  };
  renderHero(me);
  for (const k of KEYS) fields[k].input.value = loaded[k];
}

function showContent() {
  content.hidden = false;
  content.classList.remove("enter-fade");
  void content.offsetWidth;
  content.classList.add("enter-fade");
}

async function load() {
  stateEl.textContent = "Loading…";
  content.hidden = true;
  try {
    fill(await getMe());
    stateEl.replaceChildren();
    showContent();
  } catch (err) {
    stateEl.replaceChildren();
    const msg = document.createElement("p");
    msg.textContent = err.message;
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "btn btn--outline tap-pill";
    retry.textContent = "Try again";
    retry.addEventListener("click", load);
    stateEl.replaceChildren(msg, retry);
  }
}

// Keep the header initials and hero badge in step with a renamed account.
function syncSessionName(name) {
  const user = getUser();
  if (user) saveSession({ user: { ...user, name }, token: getToken() });
  mountFarmerShell("profile");
}

for (const k of KEYS) {
  fields[k].input.addEventListener("input", () => {
    clearFieldError(k);
    notice.textContent = "";
  });
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearErrors();

  const current = Object.fromEntries(KEYS.map((k) => [k, fields[k].input.value.trim()]));
  if (!validateValues(current)) {
    const firstInvalid = KEYS.find((k) => !fields[k].error.hidden);
    if (firstInvalid) fields[firstInvalid].input.focus();
    return;
  }

  // Send only what changed. "" becomes null for the optional fields, which clears them.
  const changes = {};
  for (const k of KEYS) {
    if (current[k] === loaded[k]) continue;
    changes[k] = k !== "name" && current[k] === "" ? null : current[k];
  }
  if (!Object.keys(changes).length) {
    notice.textContent = "Nothing to save.";
    return;
  }

  submitBtn.disabled = true;
  submitBtn.textContent = "Saving…";
  try {
    const me = await updateMe(changes);
    fill(me);
    if ("name" in changes) syncSessionName(me.name);
    notice.textContent = "Profile changes saved.";
  } catch (err) {
    if (err.code === "VALIDATION_ERROR") {
      const shown = Object.entries(toFieldErrors(err.details)).map(([k, m]) => showFieldError(k, m));
      if (shown.some(Boolean)) return;
    }
    if (err.code === "CONFLICT") showFieldError("name", "That username is already taken.");
    else showFormError(err.message);
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = "Save changes";
  }
});

function performLogout() {
  try { sessionStorage.removeItem("hp_cart"); } catch { /* storage blocked: ignore */ }
  clearSession();
  redirectToLogin("FARMER");
}

document.getElementById("logout").addEventListener("click", () => {
  if (typeof logoutModal?.showModal === "function") {
    logoutModal.showModal();
    logoutCancelBtn?.focus();
  } else {
    performLogout();
  }
});

logoutCancelBtn?.addEventListener("click", () => logoutModal?.close());
logoutConfirmBtn?.addEventListener("click", performLogout);
logoutModal?.addEventListener("click", (e) => {
  if (e.target === logoutModal) logoutModal.close();
});

if (allowed) load();