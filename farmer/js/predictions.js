// predictions.js: "My predictions" (wireframe 12 row). Same pattern as orders.js.
import { requireRole } from "../../shared/js/auth.js";
import { mountFarmerShell } from "../../shared/js/ui/farmer-shell.js";
import { formatDate, formatPoints } from "../../shared/js/format.js";
import { betPill } from "../../shared/js/status.js";
import { listMyBets } from "../../api/prediction.api.js";

const $ = (id) => document.getElementById(id);
const state = { bets: [], nextCursor: null, loadingMore: false };

function textEl(tag, className, text) {
  const n = document.createElement(tag);
  n.className = className;
  n.textContent = text; // server text: textContent only
  return n;
}

function betCard(b) {
  const card = document.createElement("div");
  card.className = "card status-card";
  card.append(
    textEl("span", "status-card__title", b.question),
    betPill(b.status), // the pill always carries text
    textEl("span", "status-card__meta text-muted", `${b.optionLabel} · Stake ${formatPoints(b.stakePoints)}`),
    // LOCKED values from the bet itself. Never the event's current odds.
    textEl("span", "status-card__meta text-muted", `Locked odds ${b.lockedMultiplier}x · Potential ${formatPoints(b.potentialPayoutPoints)}`),
    textEl("span", "status-card__meta text-muted", formatDate(b.createdAt))
  );
  return card;
}

function renderBets() {
  $("bet-list").replaceChildren(...state.bets.map(betCard));
  $("more-wrap").hidden = !state.nextCursor;
}

async function loadBets(reset = true) {
  if (state.loadingMore) return;
  state.loadingMore = true;
  $("retry-btn").hidden = true;
  $("empty-state").hidden = true;
  $("list-state").textContent = "Loading…";
  try {
    const res = await listMyBets({ limit: 10, cursor: reset ? undefined : state.nextCursor });
    // skip rows already shown (a new bet shifts the cursor and repeats a row)
    const seen = new Set(reset ? [] : state.bets.map((b) => b.id));
    state.bets = reset ? res.bets : [...state.bets, ...res.bets.filter((b) => !seen.has(b.id))];
    state.nextCursor = res.nextCursor;
    $("list-state").textContent = "";
    $("empty-state").hidden = state.bets.length > 0;
  } catch (err) {
    $("list-state").textContent = err.message || "Could not load predictions.";
    $("retry-btn").hidden = false;
  }
  state.loadingMore = false;
  renderBets();
}

function bind() {
  $("more-btn").addEventListener("click", () => loadBets(false));
  $("retry-btn").addEventListener("click", () => loadBets(state.bets.length === 0));
}

function init() {
  if (!requireRole("FARMER")) return;
  mountFarmerShell("profile"); // see check 2 below
  bind();
  loadBets(true);
}

init();