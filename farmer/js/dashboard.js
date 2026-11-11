import { requireRole, clearSession, redirectToLogin } from "../../shared/js/auth.js";
import { mountFarmerShell } from "../../shared/js/ui/farmer-shell.js";
import { getPassbook } from "../../api/ledger.api.js";
import { listMyDeposits } from "../../api/barter.api.js";
import { formatPoints, formatQuantity, formatDate } from "../../shared/js/format.js";
import { depositPill } from "../../shared/js/status.js";

const $ = (id) => document.getElementById(id);

const state = {
  balance: { status: "loading", value: null },
  deposit: { status: "loading", item: null, message: "" },
};

async function loadBalance() {
  const silent = state.balance.status === "ready"; // refresh without flicker
  if (!silent) {
    state.balance = { status: "loading", value: null };
    renderBalance();
  }
  try {
    const { balance } = await getPassbook({ limit: 1 }); // only the balance is needed here
    state.balance = { status: "ready", value: balance };
  } catch {
    if (!silent) state.balance = { status: "error", value: null }; // keep the old value on a failed refresh
  }
  renderBalance();
}

async function loadDeposit() {
  const silent = ["ready", "empty"].includes(state.deposit.status);
  if (!silent) {
    state.deposit = { status: "loading", item: null, message: "" };
    renderDeposit();
  }
  try {
    const { deposits } = await listMyDeposits({ limit: 1 });
    state.deposit = { status: deposits.length ? "ready" : "empty", item: deposits[0] ?? null, message: "" };
  } catch (err) {
    if (!silent) state.deposit = { status: "error", item: null, message: err.message };
  }
  renderDeposit();
}

const loadAll = () => Promise.allSettled([loadBalance(), loadDeposit()]);

function renderBalance() {
  const { status, value } = state.balance;
  $("balance").textContent = status === "ready" ? formatPoints(value) : "—";
  $("balance-note").hidden = status !== "error";
  $("balance-retry").hidden = status !== "error";
}

function stateBox(text, { isError = false } = {}) {
  const box = document.createElement("div");
  box.className = `card state${isError ? " state--error" : ""}`;
  const p = document.createElement("p");
  p.textContent = text;
  box.append(p);
  return box;
}

function depositCard(d) {
  const card = document.createElement("div");
  card.className = "card status-card";
  const title = document.createElement("span");
  title.className = "status-card__title";
  title.textContent = `${d.cropName} · ${formatQuantity(d.quantity, d.unit)}`;
  const meta = document.createElement("span");
  meta.className = "status-card__meta text-muted";
  meta.textContent = `Submitted ${formatDate(d.createdAt)}`;
  card.append(title, depositPill(d.status), meta);
  if (d.status === "REJECTED" && d.rejectionReason) {
    const why = document.createElement("span");
    why.className = "status-card__meta text-muted";
    why.textContent = `Reason: ${d.rejectionReason}`;
    card.append(why);
  }
  return card;
}

function renderDeposit() {
  const slot = $("status-slot");
  const { status, item, message } = state.deposit;

  if (status === "loading") {
    const sk = document.createElement("div");
    sk.className = "skeleton skeleton--block";
    slot.replaceChildren(sk);
  } else if (status === "error") {
    const box = stateBox(message || "Could not load your latest deposit.", { isError: true });
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "btn btn--outline";
    retry.textContent = "Try again";
    retry.addEventListener("click", loadDeposit);
    box.append(retry);
    slot.replaceChildren(box);
  } else if (status === "empty") {
    const box = stateBox("No deposits yet.");
    const link = document.createElement("a");
    link.className = "btn btn--outline";
    link.href = "deposit.html";
    link.textContent = "Deposit crops";
    box.append(link);
    slot.replaceChildren(box);
  } else {
    slot.replaceChildren(depositCard(item));
  }
}

function bind() {
  $("balance-retry").addEventListener("click", loadBalance);
  $("logout").addEventListener("click", () => {
    clearSession();
    redirectToLogin("FARMER");
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") loadAll();
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) loadAll();
  });
}

function init() {
  const user = requireRole("FARMER");
  if (!user) return;
  mountFarmerShell("home");
  $("welcome").textContent = `Welcome back, ${user.name}`;
  bind();
  loadAll();
}

init();