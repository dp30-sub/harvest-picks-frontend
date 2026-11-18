// profile.js: page script for farmer/profile.html.
import { getMe, updateMe } from "../../api/users.api.js";
import { getToken, getUser, saveSession, clearSession, redirectToLogin, requireRole } from "../../shared/js/auth.js";
import { toFieldErrors } from "../../shared/js/http.js";
import { mountFarmerShell } from "../../shared/js/ui/farmer-shell.js";

// FIX 1: requireRole returns false and redirects when the role is wrong.
// A module's top level cannot `return`, so keep the result and gate the rest on it.
const allowed = requireRole("FARMER");
if (allowed) mountFarmerShell("profile"); // no tab matches, so none is highlighted

const KEYS = ["name", "email", "phoneNumber", "address"];
const stateEl = document.getElementById("profile-state");
const content = document.getElementById("profile-content");
const form = document.getElementById("profile-form");
const submitBtn = document.getElementById("submit");
const formError = document.getElementById("form-error");
const notice = document.getElementById("notice");
const fields = Object.fromEntries(
  KEYS.map((k) => [k, { input: document.getElementById(k), error: document.getElementById(`${k}-error`) }])
);

let loaded = null; // what the server last gave us, used to find what changed

function clearErrors() {
  formError.hidden = true;
  formError.textContent = "";
  notice.textContent = "";
  for (const { input, error } of Object.values(fields)) {
    input.classList.remove("field__input--error");
    input.removeAttribute("aria-invalid");
    error.hidden = true;
    error.textContent = "";
  }
}

function showFieldError(key, message) {
  const f = fields[key];
  if (!f) return false;
  f.input.classList.add("field__input--error");
  f.input.setAttribute("aria-invalid", "true");
  f.error.textContent = message; // textContent, never innerHTML
  f.error.hidden = false;
  return true;
}

function showFormError(message) {
  formError.textContent = message;
  formError.hidden = false;
}

function fill(me) {
  loaded = {
    name: me.name,
    email: me.profile?.email ?? "",
    phoneNumber: me.profile?.phoneNumber ?? "",
    address: me.profile?.address ?? "",
  };
  for (const k of KEYS) fields[k].input.value = loaded[k];
}

async function load() {
  stateEl.textContent = "Loading…";
  content.hidden = true;
  try {
    fill(await getMe());
    stateEl.textContent = "";
    content.hidden = false;
  } catch (err) {
    stateEl.textContent = "";
    const msg = document.createElement("p");
    msg.textContent = err.message;
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "btn btn--outline";
    retry.textContent = "Try again";
    retry.addEventListener("click", load);
    stateEl.replaceChildren(msg, retry);
  }
}

// Keep the header initials in step with a renamed account.
function syncSessionName(name) {
  const user = getUser();
  if (user) saveSession({ user: { ...user, name }, token: getToken() });
  mountFarmerShell("profile");
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearErrors();

  // Send only what changed. "" becomes null for the optional fields, which clears them.
  const changes = {};
  for (const k of KEYS) {
    const v = fields[k].input.value.trim();
    if (v === loaded[k]) continue;
    changes[k] = k !== "name" && v === "" ? null : v;
  }
  if ("name" in changes && (changes.name.length < 2 || changes.name.length > 50)) {
    showFieldError("name", "Use 2 to 50 characters.");
    return;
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
    notice.textContent = "Saved.";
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

document.getElementById("logout").addEventListener("click", () => {
  // FIX 2: the cart lives in sessionStorage, so the next login on this tab would inherit it.
  try { sessionStorage.removeItem("hp_cart"); } catch { /* storage blocked: ignore */ }
  clearSession();
  redirectToLogin("FARMER");
});

if (allowed) load(); // FIX 1: no request when the role guard is already redirecting