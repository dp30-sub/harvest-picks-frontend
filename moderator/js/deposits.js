// moderator/js/deposits.js: verification queue. guard -> state -> load -> render -> bind
import { requireRole } from "../../shared/js/auth.js";
import { mountModShell } from "../../shared/js/ui/mod-shell.js";
import { formatPoints, formatQuantity, formatDateTime } from "../../shared/js/format.js";
import { depositPill, shortId } from "../../shared/js/status.js";
import { listDeposits } from "../../api/barter.api.js";

const $ = (id) => document.getElementById(id);
const state = { status: "PENDING", deposits: [], nextCursor: null, loading: false };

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
  // No total from the backend, so say how many are loaded and whether more exist.
  $("state").textContent = n
    ? `Showing ${n} submission${n === 1 ? "" : "s"}${state.nextCursor ? " (more available)" : ""}`
    : "No deposits in this status.";
  render();
}

function td(content, title) {
  const cell = document.createElement("td");
  if (content instanceof Node) cell.append(content);
  else cell.textContent = content; // textContent only: data is never HTML
  if (title) cell.title = title;
  return cell;
}

function render() {
  $("rows").replaceChildren(...state.deposits.map((d) => {
    const tr = document.createElement("tr");
    const detailHref = `deposit-details.html?id=${encodeURIComponent(d.id)}`;

    tr.className = "queue-row";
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
  }));
  $("more-btn").hidden = !state.nextCursor;
}

function init() {
  if (!requireRole("MODERATOR")) return;
  mountModShell("deposits");
  $("status").addEventListener("change", (e) => { state.status = e.target.value; load(true); });
  $("more-btn").addEventListener("click", () => load(false));
  load(true);
}
init();