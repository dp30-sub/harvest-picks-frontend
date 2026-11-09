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