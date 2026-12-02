// passbook.js: page lifecycle: guard -> state -> load -> render -> bind
import { requireRole } from "../../shared/js/auth.js";
import { mountFarmerShell } from "../../shared/js/ui/farmer-shell.js";
import { getPassbook } from "../../client-api/ledger.api.js";
import { formatPoints, formatDateTime } from "../../shared/js/format.js";

const $ = (id) => document.getElementById(id);
const span = (cls, text) => {
  const el = document.createElement("span");
  el.className = cls;
  el.textContent = text;
  return el;
};

// 1. STATE
const state = {
  user: null,
  status: "loading", // loading | ready | empty | error
  balance: null, // as sent by the backend, never calculated here
  entries: [],
  nextCursor: null, // opaque: passed back unchanged
  loadingMore: false,
  message: "",
};

function formatAccountHandle(user) {
  const raw = user?.username || user?.handle || user?.name || "farmer";
  const cleaned = String(raw).trim().replace(/^@+/, "");
  return `@${cleaned || "farmer"}`;
}

function openReceiptModal(entry) {
  const modal = $("receipt-modal");
  if (!modal || !entry) return;

  const isIn = entry.direction === "IN";
  const signedAmount = `${isIn ? "+" : "−"}${formatPoints(entry.amount)}`;

  const amtEl = $("rc-amount");
  amtEl.textContent = signedAmount;
  amtEl.className = `rc-amount ${isIn ? "rc-amount--in" : "rc-amount--out"}`;

  $("rc-account").textContent = formatAccountHandle(state.user);
  $("rc-ref").textContent = entry.id ?? "—";
  $("rc-type").textContent = entry.description || entry.type || "—";
  $("rc-date").textContent = entry.date ? formatDateTime(entry.date) : "—";
  $("rc-after").textContent = entry.balanceAfter != null ? formatPoints(entry.balanceAfter) : "—";

  if (typeof modal.showModal === "function") {
    if (!modal.open) modal.showModal();
  } else {
    modal.setAttribute("open", "");
  }
}

function closeReceiptModal() {
  const modal = $("receipt-modal");
  if (!modal) return;
  if (typeof modal.close === "function" && modal.open) modal.close();
  else modal.removeAttribute("open");
}

// 2. LOAD (reset = first page, otherwise the next page)
async function load(reset = true) {
  if (reset) {
    state.status = "loading";
  } else {
    state.loadingMore = true;
  }
  render();
  try {
    const res = await getPassbook({ cursor: reset ? undefined : state.nextCursor });
    state.balance = res.balance;
    state.entries = reset ? res.entries : [...state.entries, ...res.entries];
    state.nextCursor = res.nextCursor;
    state.status = state.entries.length ? "ready" : "empty";
    state.message = "";
  } catch (err) {
    if (reset) state.status = "error"; // a failed "load more" keeps the rows already shown
    state.message = err.message;
  }
  state.loadingMore = false;
  render();
}

// 3. RENDER
function ledgerList() {
  const ul = document.createElement("ul");
  ul.className = "card ledger enter-fade";
  for (const e of state.entries) {
    const isIn = e.direction === "IN";
    const li = document.createElement("li");
    li.className = "ledger__row";

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ledger__btn";
    btn.append(
      span("ledger__desc", e.description),
      span(`ledger__amount ${isIn ? "ledger__amount--in" : "ledger__amount--out"}`, `${isIn ? "+" : "−"}${formatPoints(e.amount)}`),
      span("ledger__meta", formatDateTime(e.date)),
      span("ledger__after", `Bal ${formatPoints(e.balanceAfter)}`),
    );
    btn.addEventListener("click", () => openReceiptModal(e));

    li.append(btn);
    ul.append(li);
  }
  return ul;
}

function messageBox(text, { isError = false } = {}) {
  const box = document.createElement("div");
  box.className = `card state enter-fade${isError ? " state--error" : ""}`;
  const p = document.createElement("p");
  p.textContent = text;
  box.append(p);
  return box;
}

function render() {
  $("balance").textContent = state.balance === null ? "—" : formatPoints(state.balance);
  const slot = $("tx-slot");

  if (state.status === "loading") {
    const loading = document.createElement("p");
    loading.className = "passbook-loading text-muted";
    loading.textContent = "Loading…";
    slot.replaceChildren(loading);
  } else if (state.status === "error") {
    const box = messageBox(state.message || "Could not load your passbook.", { isError: true });
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "btn btn--outline tap-pill";
    retry.textContent = "Try again";
    retry.addEventListener("click", () => load(true));
    box.append(retry);
    slot.replaceChildren(box);
  } else if (state.status === "empty") {
    const box = messageBox("No transactions yet. Deposit crops to earn your first points.");
    const link = document.createElement("a");
    link.className = "btn btn--outline tap-pill";
    link.href = "deposit.html";
    link.textContent = "Deposit crops";
    box.append(link);
    slot.replaceChildren(box);
  } else {
    slot.replaceChildren(ledgerList());
  }

  const ready = state.status === "ready";
  $("more-wrap").hidden = !(ready && state.nextCursor);
  $("more-btn").disabled = state.loadingMore;
  $("more-btn").textContent = state.loadingMore ? "Loading…" : "Load more";
  $("more-error").hidden = !(ready && state.message);
  $("more-error").textContent = state.message;
}

// 4. BIND
function bind() {
  $("more-btn").addEventListener("click", () => {
    if (!state.loadingMore) load(false); // double-click guard
  });
  $("receipt-x")?.addEventListener("click", closeReceiptModal);
  $("receipt-done")?.addEventListener("click", closeReceiptModal);
  $("receipt-modal")?.addEventListener("click", (ev) => {
    if (ev.target === $("receipt-modal")) closeReceiptModal();
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) load(true); // Back button: show the current balance
  });
}

function init() {
  const user = requireRole("FARMER");
  if (!user) return;
  state.user = user;
  mountFarmerShell("home"); // wireframe 06 keeps Home active
  bind();
  load(true);
}

init(); 