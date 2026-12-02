// api/barter.api.js: deposits and orders.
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

// ---- Moderator (Deposits) ----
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

// ---- Shop (Farmer) ----
// POST /api/barter/orders (Idempotency-Key required)
// items: [{ itemId, quantity }] ONLY. Never send prices (the server answers 400).
// -> 201/200 { order, deliveryToken, replayed }. deliveryToken exists only in this response.
export const checkout = (items, idempotencyKey) =>
  post("/api/barter/orders", { body: { items }, idempotencyKey });

// GET /api/barter/orders/mine?status=PENDING_DELIVERY|DELIVERED|ALL -> { orders, nextCursor } (newest first)
export const listMyOrders = ({ limit = 10, cursor, status } = {}) =>
  get("/api/barter/orders/mine", { query: pageParams({ limit, cursor, status }) });

// GET /api/barter/orders/:id -> Order
export const getOrder = (id) => get(`/api/barter/orders/${encodeURIComponent(id)}`);

// ---- Moderator (Orders & Pickup Check) ----
// GET /api/barter/orders?status=PENDING_DELIVERY|DELIVERED|ALL -> { orders, nextCursor } (pending: oldest first)
export const listOrders = ({ limit = 10, cursor, status = "PENDING_DELIVERY" } = {}) =>
  get("/api/barter/orders", { query: pageParams({ limit, cursor, status }) });

// POST /api/barter/orders/lookup { token } -> Order
export const lookupOrderByToken = (token) =>
  post("/api/barter/orders/lookup", { body: { token } });

// POST /api/barter/orders/:id/deliver { token? } -> Order DELIVERED (empty body {} for lost-code override)
export const deliverOrder = (id, token) =>
  post(`/api/barter/orders/${encodeURIComponent(id)}/deliver`, {
    body: token ? { token } : {},
  });