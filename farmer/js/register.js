// register.js: page script for farmer/register.html. Same structure as login.js.
import { register } from "../../client-api/users.api.js";
import { getUser, saveSession, redirectHome } from "../../shared/js/auth.js";
import { toFieldErrors } from "../../shared/js/http.js";

const form = document.getElementById("register-form");
const submitBtn = document.getElementById("submit");
const formError = document.getElementById("form-error");
const fields = {
  name: { input: document.getElementById("name"), error: document.getElementById("name-error") },
  password: { input: document.getElementById("password"), error: document.getElementById("password-error") },
  confirm: { input: document.getElementById("confirm"), error: document.getElementById("confirm-error") },
};

if (getUser()?.role === "FARMER") redirectHome("FARMER");

function setLoading(isLoading) {
  submitBtn.disabled = isLoading;
  submitBtn.textContent = isLoading ? "Creating account…" : "Create account";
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
  formError.textContent = message;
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
  if (err.code === "CONFLICT") {
    showFieldError("name", "That username is already taken. Try another."); // 409 = name taken
    return;
  }
  showFormError(err.message);
}

// Mirrors the server rules so we skip a round trip. The server still decides.
function validate(name, password, confirm) {
  let ok = true;
  const bad = (key, msg) => { showFieldError(key, msg); ok = false; };
  if (name.length < 2 || name.length > 50) bad("name", "Use 2 to 50 characters.");
  if (password.length < 8 || password.length > 72) bad("password", "Use 8 to 72 characters.");
  else if (confirm !== password) bad("confirm", "Passwords do not match.");
  return ok;
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearErrors();

  const name = fields.name.input.value.trim();
  const password = fields.password.input.value;
  const confirm = fields.confirm.input.value;
  if (!validate(name, password, confirm)) return;

  setLoading(true);
  try {
    // Only name and password. Never send `role`: the server rejects extra fields with 400.
    const session = await register(name, password); // { user, token }
    saveSession(session);
    redirectHome("FARMER"); // auto-login, as decided
  } catch (err) {
    handleError(err);
  } finally {
    setLoading(false);
  }
});