import { get, pageParams } from "../shared/js/http.js";
// GET /api/ledger/passbook -> { balance, entries, nextCursor }
export const getPassbook = ({ limit, cursor } = {}) =>
  get("/api/ledger/passbook", { query: pageParams({ limit, cursor }) });