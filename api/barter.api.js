// api/barter.api.js: deposits (orders come in the shop step).
import { get, post, pageParams } from "../shared/js/http.js";

// GET /api/barter/deposits/estimate?cropId=&quantity=
// -> { cropId, cropName, unit, quantity, pointsPerUnit, estimatedPoints, meetsMinimum }
export const estimateDeposit = (cropId, quantity) =>
  get("/api/barter/deposits/estimate", { query: { cropId, quantity } });

// POST /api/barter/deposits (Idempotency-Key required) -> 201/200 { deposit, replayed }
export const submitDeposit = ({ cropId, quantity }, idempotencyKey) =>
  post("/api/barter/deposits", { body: { cropId, quantity: Number(quantity) }, idempotencyKey });

// GET /api/barter/deposits/mine -> { deposits, nextCursor }
export const listMyDeposits = ({ limit = 10, cursor, status } = {}) =>
  get("/api/barter/deposits/mine", { query: pageParams({ limit, cursor, status }) });

// ---- Moderator (Step 6) ----
// GET /api/barter/deposits?status=PENDING|APPROVED|REJECTED|ALL -> { deposits, nextCursor } (pending: oldest first)
export const listDeposits = ({ limit = 10, cursor, status } = {}) =>
  get("/api/barter/deposits", { query: pageParams({ limit, cursor, status }) });

// GET /api/barter/deposits/:id -> Deposit
export const getDeposit = (id) => get(`/api/barter/deposits/${encodeURIComponent(id)}`);

// POST /api/barter/deposits/:id/confirm (no body) -> Deposit APPROVED. 422 INSUFFICIENT_FUNDS = fund too low.
export const confirmDeposit = (id) => post(`/api/barter/deposits/${encodeURIComponent(id)}/confirm`);

// POST /api/barter/deposits/:id/reject { reason: 3-200 chars } -> Deposit REJECTED
export const rejectDeposit = (id, reason) =>
  post(`/api/barter/deposits/${encodeURIComponent(id)}/reject`, { body: { reason } });