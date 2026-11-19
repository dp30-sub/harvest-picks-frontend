import { get, post, pageParams } from "../shared/js/http.js";

// GET /api/ledger/passbook -> { balance, entries, nextCursor }
export const getPassbook = ({ limit, cursor } = {}) =>
  get("/api/ledger/passbook", { query: pageParams({ limit, cursor }) });

// ---- Moderator Fund & Top-Ups ----
// GET /api/ledger/fund -> { balance, lowBalanceLevel, isLow }
export const getFund = () => get("/api/ledger/fund");

// GET /api/ledger/fund/history?limit=&before= -> { balance, entries, nextCursor }
export const listFundHistory = ({ limit = 10, cursor } = {}) =>
  get("/api/ledger/fund/history", { query: pageParams({ limit, cursor }) });

// GET /api/ledger/fund/topups?status=PENDING_REVIEW|CONFIRMED|DISPUTED|ALL&limit= -> { topups }
export const listTopups = ({ status, limit = 50 } = {}) =>
  get("/api/ledger/fund/topups", { query: pageParams({ status, limit }) });

// POST /api/ledger/fund/topups (Idempotency-Key required) -> 201/200 { topup, replayed }
export const createTopup = (amount, idempotencyKey) =>
  post("/api/ledger/fund/topups", { body: { amount: Number(amount) }, idempotencyKey });

// POST /api/ledger/fund/topups/:id/confirm (no body) -> 200 { topup, adjustmentTransferId: null }
export const confirmTopup = (id) =>
  post(`/api/ledger/fund/topups/${encodeURIComponent(id)}/confirm`);

// POST /api/ledger/fund/topups/:id/dispute (no body) -> 200 { topup, adjustmentTransferId }
export const disputeTopup = (id) =>
  post(`/api/ledger/fund/topups/${encodeURIComponent(id)}/dispute`);