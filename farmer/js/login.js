// login.js: page script for farmer/login.html.
import { login } from "../../client-api/users.api.js";
import { getUser, saveSession, redirectHome } from "../../shared/js/auth.js";
import { toFieldErrors } from "../../shared/js/http.js";

const form = document.getElementById("login-form");
const submitBtn = document.getElementById("submit");
const formError = document.getElementById("form-error");
const sheet = document.getElementById("login-sheet");
const closeBtn = document.getElementById("login-close");
const togglePwBtn = document.getElementById("toggle-pw");

const fields = {
  name: { input: document.getElementById("name"), error: document.getElementById("name-error") },
  password: { input: document.getElementById("password"), error: document.getElementById("password-error") },
};

// Already logged in as a farmer: skip the form.
if (getUser()?.role === "FARMER") redirectHome("FARMER");

function openLoginSheet() {
  if (!sheet) return;
  const tabLogin = document.getElementById("tab-login");
  if (tabLogin && tabLogin.getAttribute("aria-selected") !== "true") {
    tabLogin.click();
  }
  if (!sheet.open) sheet.showModal();
  setTimeout(() => fields.name.input.focus(), 60);
}

function closeLoginSheet() {
  if (sheet?.open) sheet.close();
}

document.querySelectorAll("[data-open-login]").forEach((btn) => {
  btn.addEventListener("click", openLoginSheet);
});
closeBtn?.addEventListener("click", closeLoginSheet);
sheet?.addEventListener("click", (event) => {
  if (event.target === sheet) closeLoginSheet();
});

// Support direct ?login=1 deep-link (e.g. from register.html "I already have an account")
if (new URLSearchParams(window.location.search).get("login") === "1") {
  openLoginSheet();
}

togglePwBtn?.addEventListener("click", () => {
  const hidden = fields.password.input.type === "password";
  fields.password.input.type = hidden ? "text" : "password";
  togglePwBtn.textContent = hidden ? "Hide" : "Show";
  togglePwBtn.setAttribute("aria-label", hidden ? "Hide password" : "Show password");
});

function setLoading(isLoading) {
  submitBtn.disabled = isLoading;
  submitBtn.textContent = isLoading ? "Logging in…" : "Log in";
}

function clearErrors() {
  formError.hidden = true;
  formError.textContent = "";
  for (const { input, error } of Object.values(fields)) {
    input.classList.remove("field__input--error");
    input.removeAttribute("aria-invalid");
    error.hidden = true;
    error.textContent = "";
  }
}

function showFormError(message) {
  formError.textContent = message; // textContent, never innerHTML
  formError.hidden = false;
}

function showFieldError(key, message) {
  const field = fields[key];
  if (!field) return false;
  field.input.classList.add("field__input--error");
  field.input.setAttribute("aria-invalid", "true");
  field.error.textContent = message;
  field.error.hidden = false;
  return true;
}

function handleError(err) {
  if (err.code === "VALIDATION_ERROR") {
    const shown = Object.entries(toFieldErrors(err.details)).map(([key, msg]) => showFieldError(key, msg));
    if (shown.some(Boolean)) return;
  }
  showFormError(err.message); // 401 wrong login, 403 suspended, network error, anything else
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearErrors();

  const name = fields.name.input.value.trim();
  const password = fields.password.input.value;

  // quick presence check so we skip a round trip; the server still decides
  let missing = false;
  if (!name) {
    showFieldError("name", "Enter your username.");
    missing = true;
  }
  if (!password) {
    showFieldError("password", "Enter your password.");
    missing = true;
  }
  if (missing) return;

  setLoading(true);
  try {
    const session = await login(name, password);
    if (session.user.role !== "FARMER") {
      showFormError("This login is for farmers. Moderators use the moderator login.");
      return; // do NOT save the session
    }
    saveSession(session);
    redirectHome("FARMER");
  } catch (err) {
    handleError(err);
  } finally {
    setLoading(false);
  }
});