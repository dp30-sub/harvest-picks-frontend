import { requireRole, clearSession, redirectToLogin } from "../../shared/js/auth.js";

const user = requireRole("FARMER"); // redirects away and returns null if not a logged-in farmer
if (user) {
  document.getElementById("who").textContent = user.name;
  document.getElementById("logout").addEventListener("click", () => {
    clearSession();
    redirectToLogin("FARMER");
  });
}