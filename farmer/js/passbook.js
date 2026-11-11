// farmer/js/passbook.js: page lifecycle: guard -> state -> load -> render -> bind
import { requireRole } from "../../shared/js/auth.js";
import { mountFarmerShell } from "../../shared/js/ui/farmer-shell.js";
import { getPassbook } from "../../api/ledger.api.js";
import { formatPoints, formatDate } from "../../shared/js/format.js";

const $ = (id) => document.getElementById(id);
const span = (cls, text) => {
  const el = document.createElement("span");
  el.className = cls;
  el.textContent = text;
  return el;
};

// 1. STATE
const state = {
  status: "loading", // loading | ready | empty | error
  balance: null, // as sent by the backend, never calculated here
  entries: [],
  nextCursor: null, // opaque: passed back unchanged
  loadingMore: false,
  message: "",
};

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
  ul.className = "card ledger";
  for (const e of state.entries) {
    const isIn = e.direction === "IN";
    const li = document.createElement("li");
    li.className = "ledger__row";
    li.append(
      span("ledger__desc", e.description),
      span(`ledger__amount${isIn ? " ledger__amount--in" : ""}`, `${isIn ? "+" : "-"}${formatPoints(e.amount)}`),
      span("ledger__meta", formatDate(e.date)),
      span("ledger__after", formatPoints(e.balanceAfter)),
    );
    ul.append(li);
  }
  return ul;
}

function messageBox(text, { isError = false } = {}) {
  const box = document.createElement("div");
  box.className = `card state${isError ? " state--error" : ""}`;
  const p = document.createElement("p");
  p.textContent = text;
  box.append(p);
  return box;
}

function render() {
  $("balance").textContent = state.balance === null ? "—" : formatPoints(state.balance);
  const slot = $("tx-slot");

  if (state.status === "loading") {
    slot.replaceChildren(...[1, 2, 3].map(() => {
      const sk = document.createElement("div");
      sk.className = "skeleton skeleton--block";
      return sk;
    }));
  } else if (state.status === "error") {
    const box = messageBox(state.message || "Could not load your passbook.", { isError: true });
    const retry = document.createElement("button");
    retry.type = "button";
    retry.className = "btn btn--outline";
    retry.textContent = "Try again";
    retry.addEventListener("click", () => load(true));
    box.append(retry);
    slot.replaceChildren(box);
  } else if (state.status === "empty") {
    const box = messageBox("No transactions yet. Deposit crops to earn your first points.");
    const link = document.createElement("a");
    link.className = "btn btn--outline";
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
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) load(true); // Back button: show the current balance
  });
}

function init() {
  if (!requireRole("FARMER")) return;
  mountFarmerShell("home"); // wireframe 06 keeps Home active
  bind();
  load(true);
}

init();