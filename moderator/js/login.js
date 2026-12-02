// moderator/js/login.js: login -> check role -> save session -> go home.
import { saveSession, getToken, getUser, redirectHome } from "../../shared/js/auth.js";
import { toFieldErrors } from "../../shared/js/http.js";
import { login } from "../../client-api/users.api.js";

const $ = (id) => document.getElementById(id);
const state = { busy: false };

function showFieldError(field, message) {
  const el = $(`${field}-error`);
  el.textContent = message ?? "";
  el.hidden = !message;
  $(field).setAttribute("aria-invalid", message ? "true" : "false");
}

function clearErrors() {
  showFieldError("name"); showFieldError("password");
  $("form-error").hidden = true;
}

function showFormError(message) {
  $("form-error").textContent = message;
  $("form-error").hidden = false;
}

async function onSubmit(e) {
  e.preventDefault();
  if (state.busy) return;
  clearErrors();

  const name = $("name").value.trim();
  const password = $("password").value;
  if (!name) showFieldError("name", "Enter your username.");
  if (!password) showFieldError("password", "Enter your password.");
  if (!name || !password) return;

  state.busy = true;
  $("submit-btn").disabled = true;
  $("submit-btn").textContent = "Logging in…";
  try {
    const { user, token } = await login(name, password);
    if (user.role !== "MODERATOR") {
      // Right password, wrong portal. Do not save the session.
      showFormError("This account is not a moderator. Farmers log in on the farmer page.");
      return;
    }
    saveSession({ user, token });
    redirectHome("MODERATOR");
  } catch (err) {
    if (err.code === "VALIDATION_ERROR") {
      const fields = toFieldErrors(err.details);
      showFieldError("name", fields.name);
      showFieldError("password", fields.password);
    } else {
      showFormError(err.message); // 401 wrong credentials, 403 suspended, network error
    }
  } finally {
    state.busy = false;
    $("submit-btn").disabled = false;
    $("submit-btn").textContent = "Log in";
  }
}

function init() {
  // Already signed in as a moderator: skip the form.
  if (getToken() && getUser()?.role === "MODERATOR") return redirectHome("MODERATOR");
  $("login-form").addEventListener("submit", onSubmit);
}
init();