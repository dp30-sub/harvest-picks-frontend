// mocks-server.js: a fake fetch for USE_MOCKS = true. Shapes follow docs/api-contracts.md.
// Math here imitates the backend. Real pages must never do it.
// NOTE: http.js imports this file as ../../api/mocks/mocks-server.js, so keep this exact name.

import { SHOP_ROUTES, shopLedgerEvents } from "./shop.mock.js";
import { PREDICTION_ROUTES, betLedgerEvents } from "./prediction.mock.js";

const wait = (ms = 300) => new Promise((r) => setTimeout(r, ms));
const reply = (status, data) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
const fail = (status, code, message, details) => reply(status, { error: { code, message, details } });

const USERS = [
  { id: "u-farmer-1", name: "maria", password: "password123", role: "FARMER" },
  { id: "u-mod-1", name: "mod", password: "password123", role: "MODERATOR" },
];

// Users persist so a registered farmer can log in again. First read seeds from USERS.
const UKEY = "hp_mock_users";
const loadUsers = () => {
  try {
    const saved = JSON.parse(localStorage.getItem(UKEY));
    if (Array.isArray(saved)) return saved;
  } catch { /* fall through to the seed */ }
  return USERS.map((u) => ({ ...u }));
};
const saveUsers = (list) => localStorage.setItem(UKEY, JSON.stringify(list));
const nameTaken = (list, name, exceptId) =>
  list.some((u) => u.id !== exceptId && u.name.toLowerCase() === name.toLowerCase());
const meBody = (u) => ({
  id: u.id, name: u.name, role: u.role, status: "ACTIVE",
  createdAt: u.createdAt ?? "2026-11-01T00:00:00Z",
  lastLoginAt: new Date().toISOString(),
  profile: u.profile ?? {},
});

const SEED_CROPS = [
  { id: "c-rice", name: "Rice", unit: "kg", category: null, isActive: true, pointsPerUnit: "20" },
  { id: "c-corn", name: "Corn", unit: "kg", category: null, isActive: true, pointsPerUnit: "12.5" },
  { id: "c-banana", name: "Banana", unit: "kg", category: null, isActive: true, pointsPerUnit: "8" },
].map((c) => ({
  ...c,
  rateEffectiveFrom: "2026-11-01T00:00:00Z",
  createdAt: "2026-11-01T00:00:00Z",
  updatedAt: "2026-11-01T00:00:00Z",
}));

const CKEY = "hp_mock_crops";
const RKEY = "hp_mock_crop_rates";

const loadCrops = () => {
  try {
    const raw = localStorage.getItem(CKEY);
    if (raw === null) {
      localStorage.setItem(CKEY, JSON.stringify(SEED_CROPS));
      return SEED_CROPS.map((c) => ({ ...c }));
    }
    const saved = JSON.parse(raw);
    if (Array.isArray(saved)) return saved;
  } catch { /* fall through */ }
  return SEED_CROPS.map((c) => ({ ...c }));
};
const saveCrops = (list) => localStorage.setItem(CKEY, JSON.stringify(list));

const loadRatesMap = () => {
  try {
    return JSON.parse(localStorage.getItem(RKEY)) || {};
  } catch {
    return {};
  }
};
const saveRatesMap = (map) => localStorage.setItem(RKEY, JSON.stringify(map));

// Deposits survive page loads (farmer submits, moderator reviews on another page).
const DKEY = "hp_mock_deposits";
const loadDeposits = () => {
  try { return JSON.parse(localStorage.getItem(DKEY)) ?? []; } catch { return []; }
};
const saveDeposits = (list) => localStorage.setItem(DKEY, JSON.stringify(list));
const FKEY = "hp_mock_fund"; // moderator fund balance; starts at 5000 AP
const getFund = () => Number(localStorage.getItem(FKEY) ?? 5000);
const setFund = (n) => localStorage.setItem(FKEY, String(n));
const keysSeen = new Map(); // Idempotency-Key -> { sig, deposit }

// Add ?simulate=401 (or 409, 422, 503) to the page URL to force that error on every call.
const SIMULATED = {
  401: ["UNAUTHORIZED", "Your session has expired. Please log in again."],
  409: ["CONFLICT", "This action was already done."],
  422: ["INSUFFICIENT_FUNDS", "The fund does not have enough points.", { accountType: "MODERATOR_FUND", required: 1000 }],
  503: ["RETRY_LATER", "The server is busy. Please try again."],
};

const userFrom = (headers) => {
  const id = headers.Authorization?.replace("Bearer mock-", "");
  return loadUsers().find((u) => u.id === id) ?? null;
};
const publicUser = ({ id, name, role }) => ({ id, name, role });

const LOW_FUND_LEVEL = 1000;
const TKEY = "hp_mock_topups";
const topupKeysSeen = new Map();
const SEED_TOPUPS = [
  {
    id: "tu-seed-auto",
    ledgerTransferId: "lt-seed-auto",
    triggerType: "AUTO_SHORTFALL",
    eventId: "ev-rice",
    betId: null,
    status: "PENDING_REVIEW",
    amount: 1500,
    authorizedByUserId: "u-mod-1",
    reviewedByUserId: null,
    reviewedAt: null,
    createdAt: "2026-11-18T09:15:00Z",
  },
  {
    id: "tu-seed-init",
    ledgerTransferId: "lt-seed-init",
    triggerType: "MANUAL",
    status: "CONFIRMED",
    amount: 5000,
    authorizedByUserId: "u-mod-1",
    reviewedByUserId: "u-mod-1",
    reviewedAt: "2026-11-01T00:00:00Z",
    createdAt: "2026-11-01T00:00:00Z",
  },
];

function loadTopups() {
  const raw = localStorage.getItem(TKEY);
  if (raw) return JSON.parse(raw);
  localStorage.setItem(TKEY, JSON.stringify(SEED_TOPUPS));
  return JSON.parse(JSON.stringify(SEED_TOPUPS));
}

function saveTopups(list) {
  localStorage.setItem(TKEY, JSON.stringify(list));
}

const ROUTES = [
  {
    method: "POST",
    path: "/api/users/login",
    handle: ({ body }) => {
      const details = [];
      if (!body?.name) details.push({ path: "name", message: "Name is required" });
      if (!body?.password) details.push({ path: "password", message: "Password is required" });
      if (details.length) return fail(400, "VALIDATION_ERROR", "Check the highlighted fields.", details);
      const user = loadUsers().find((u) => u.name === body.name && u.password === body.password);
      if (!user) return fail(401, "UNAUTHORIZED", "Wrong name or password.");
      return reply(200, { user: publicUser(user), token: `mock-${user.id}` });
    },
  },
  {
    method: "POST",
    path: "/api/users/register",
    handle: ({ body }) => {
      const extra = Object.keys(body ?? {}).filter((k) => k !== "name" && k !== "password");
      if (extra.length) return fail(400, "VALIDATION_ERROR", "Check the highlighted fields.", extra.map((k) => ({ path: k, message: "Not allowed" })));
      const name = String(body?.name ?? "").trim();
      const password = String(body?.password ?? "");
      const details = [];
      if (name.length < 2 || name.length > 50 || !/^[\w .'-]+$/.test(name)) details.push({ path: "name", message: "Name must be 2 to 50 characters" });
      if (password.length < 8 || password.length > 72) details.push({ path: "password", message: "Password must be 8 to 72 characters" });
      if (details.length) return fail(400, "VALIDATION_ERROR", "Check the highlighted fields.", details);
      const users = loadUsers();
      if (nameTaken(users, name)) return fail(409, "CONFLICT", "That name is already taken.");
      const user = { id: `u-farmer-${Date.now()}`, name, password, role: "FARMER", createdAt: new Date().toISOString(), profile: {} };
      saveUsers([...users, user]);
      return reply(201, { user: publicUser(user), token: `mock-${user.id}` });
    },
  },
  {
    method: "GET",
    path: "/api/users/me",
    handle: ({ user }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      return reply(200, meBody(user));
    },
  },
  {
    method: "PATCH",
    path: "/api/users/me",
    handle: ({ user, body }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      const allowed = ["name", "email", "phoneNumber", "address"];
      const keys = Object.keys(body ?? {});
      const bad = keys.filter((k) => !allowed.includes(k));
      if (!keys.length || bad.length) {
        return fail(400, "VALIDATION_ERROR", "Check the highlighted fields.",
          keys.length ? bad.map((k) => ({ path: k, message: "Not allowed" })) : [{ path: "name", message: "Send at least one field" }]);
      }
      const users = loadUsers();
      const me = users.find((u) => u.id === user.id);
      if (!me) return fail(401, "UNAUTHORIZED", "Please log in.");
      if ("name" in body) {
        const name = String(body.name ?? "").trim();
        if (name.length < 2 || name.length > 50) return fail(400, "VALIDATION_ERROR", "Check the highlighted fields.", [{ path: "name", message: "Name must be 2 to 50 characters" }]);
        if (nameTaken(users, name, me.id)) return fail(409, "CONFLICT", "That name is already taken.");
        me.name = name;
      }
      me.profile = { ...(me.profile ?? {}) };
      for (const k of ["email", "phoneNumber", "address"]) {
        if (!(k in body)) continue;
        const v = body[k] == null ? "" : String(body[k]).trim();
        if (v) me.profile[k] = v; else delete me.profile[k];
      }
      saveUsers(users);
      return reply(200, meBody(me));
    },
  },
  {
    method: "GET",
    path: "/api/products/crops",
    handle: ({ user }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      const all = loadCrops();
      const crops = user.role === "FARMER" ? all.filter((c) => c.isActive) : all;
      return reply(200, { crops });
    },
  },
  {
    method: "POST",
    path: "/api/products/crops",
    handle: ({ user, body }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      if (user.role !== "MODERATOR") return fail(403, "FORBIDDEN", "Moderators only.");
      const name = String(body?.name ?? "").trim();
      const unit = String(body?.unit ?? "").trim();
      const category = body?.category ? String(body.category).trim() : null;
      const rate = Number(body?.pointsPerUnit);
      if (!name || name.length > 60 || !unit || unit.length > 20 || !Number.isFinite(rate) || rate <= 0) {
        return fail(400, "VALIDATION_ERROR", "Check the highlighted fields.");
      }
      const list = loadCrops();
      if (list.some((c) => c.name.toLowerCase() === name.toLowerCase())) {
        return fail(409, "CONFLICT", "That crop already exists.");
      }
      const now = new Date().toISOString();
      const crop = {
        id: `c-${Date.now()}`,
        name,
        unit,
        category,
        isActive: true,
        pointsPerUnit: String(rate),
        rateEffectiveFrom: now,
        createdAt: now,
        updatedAt: now,
      };
      saveCrops([...list, crop]);
      return reply(201, crop);
    },
  },
  {
    method: "PATCH",
    path: "/api/products/crops/:id",
    handle: ({ user, params, body }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      if (user.role !== "MODERATOR") return fail(403, "FORBIDDEN", "Moderators only.");
      const list = loadCrops();
      const crop = list.find((c) => c.id === params.id);
      if (!crop) return fail(404, "NOT_FOUND", "Crop not found.");
      if (typeof body?.isActive === "boolean") crop.isActive = body.isActive;
      if (typeof body?.name === "string" && body.name.trim()) crop.name = body.name.trim();
      if (body?.category !== undefined) crop.category = body.category ? String(body.category).trim() : null;
      crop.updatedAt = new Date().toISOString();
      saveCrops(list);
      return reply(200, crop);
    },
  },
  {
    method: "GET",
    path: "/api/products/crops/:id/rates",
    handle: ({ user, params, query }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      if (user.role !== "MODERATOR") return fail(403, "FORBIDDEN", "Moderators only.");
      const crop = loadCrops().find((c) => c.id === params.id);
      if (!crop) return fail(404, "NOT_FOUND", "Crop not found.");
      const limit = Math.min(200, Math.max(1, Number(query.get("limit")) || 50));
      const map = loadRatesMap();
      const rates = map[crop.id] || [
        {
          id: `cr-init-${crop.id}`,
          pointsPerUnit: String(crop.pointsPerUnit),
          effectiveFrom: crop.rateEffectiveFrom || crop.createdAt,
          effectiveTo: null,
          createdByUserId: "u-mod-1",
        },
      ];
      return reply(200, { rates: rates.slice(0, limit) });
    },
  },
  {
    method: "POST",
    path: "/api/products/crops/:id/rates",
    handle: ({ user, params, body }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      if (user.role !== "MODERATOR") return fail(403, "FORBIDDEN", "Moderators only.");
      const list = loadCrops();
      const crop = list.find((c) => c.id === params.id);
      if (!crop) return fail(404, "NOT_FOUND", "Crop not found.");
      const nextRate = Number(body?.pointsPerUnit);
      if (!Number.isFinite(nextRate) || nextRate <= 0) {
        return fail(400, "VALIDATION_ERROR", "Price must be greater than 0.");
      }
      if (Number(crop.pointsPerUnit) === nextRate) {
        return fail(409, "CONFLICT", "That is already the current price.");
      }
      const now = new Date().toISOString();
      const map = loadRatesMap();
      const history = map[crop.id] || [
        {
          id: `cr-init-${crop.id}`,
          pointsPerUnit: String(crop.pointsPerUnit),
          effectiveFrom: crop.rateEffectiveFrom || crop.createdAt,
          effectiveTo: null,
          createdByUserId: "u-mod-1",
        },
      ];
      if (history[0] && !history[0].effectiveTo) history[0].effectiveTo = now;
      history.unshift({
        id: `cr-${Date.now()}`,
        pointsPerUnit: String(nextRate),
        effectiveFrom: now,
        effectiveTo: null,
        createdByUserId: user.id,
      });
      map[crop.id] = history;
      saveRatesMap(map);

      crop.pointsPerUnit = String(nextRate);
      crop.rateEffectiveFrom = now;
      crop.updatedAt = now;
      saveCrops(list);
      return reply(201, crop);
    },
  },
  {
    method: "GET",
    path: "/api/barter/deposits/estimate",
    handle: ({ user, query }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      if (user.role !== "FARMER") return fail(403, "FORBIDDEN", "Farmers only.");
      const crop = loadCrops().find((c) => c.id === query.get("cropId"));
      if (!crop) return fail(404, "NOT_FOUND", "Crop not found.");
      const qty = Number(query.get("quantity"));
      if (!(qty > 0)) {
        return fail(400, "VALIDATION_ERROR", "Check the highlighted fields.", [{ path: "quantity", message: "Quantity must be above 0" }]);
      }
      const estimatedPoints = Math.floor(qty * Number(crop.pointsPerUnit));
      return reply(200, {
        cropId: crop.id, cropName: crop.name, unit: crop.unit, quantity: String(qty),
        pointsPerUnit: crop.pointsPerUnit, estimatedPoints, meetsMinimum: estimatedPoints >= 1,
      });
    },
  },
  {
    method: "GET",
    path: "/api/ledger/passbook",
    handle: ({ user, query }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      if (user.role !== "FARMER") return fail(403, "FORBIDDEN", "Farmers only.");
      const deposits = loadDeposits()
        .filter((d) => d.farmerUserId === user.id && d.status === "APPROVED")
        .map((d) => ({ id: `e-${d.id}`, date: d.reviewedAt, type: "CROP_DEPOSIT", description: `Crop deposit · ${d.cropName}`, direction: "IN", amount: d.estimatedPoints }));
      let running = 0;
      const all = [...deposits, ...shopLedgerEvents(user.id), ...betLedgerEvents(user.id)]
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((e) => {
          running += e.direction === "IN" ? e.amount : -e.amount;
          return { ...e, balanceAfter: running };
        })
        .reverse();
      const limit = Number(query.get("limit")) || 20;
      const start = Number(query.get("before")) || 0;
      const next = start + limit < all.length ? String(start + limit) : null;
      return reply(200, { balance: running, entries: all.slice(start, start + limit), nextCursor: next });
    },
  },
  // ---- additions ----
  {
    method: "POST",
    path: "/api/barter/deposits",
    handle: ({ user, body, headers }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      if (user.role !== "FARMER") return fail(403, "FORBIDDEN", "Farmers only.");
      const key = headers["Idempotency-Key"];
      if (!key) return fail(400, "BAD_REQUEST", "Idempotency-Key header is required.");
      const sig = JSON.stringify(body);
      const prev = keysSeen.get(key);
      if (prev) {
        return prev.sig === sig
          ? reply(200, { deposit: prev.deposit, replayed: true })
          : fail(409, "CONFLICT", "This key was already used for a different request.");
      }
      const crop = loadCrops().find((c) => c.id === body?.cropId);
      if (!crop) return fail(404, "NOT_FOUND", "Crop not found.");
      if (!crop.isActive) return fail(422, "CROP_NOT_ACCEPTED", "This crop is not accepted right now.");
      const qty = Number(body.quantity);
      if (!(qty > 0)) {
        return fail(400, "VALIDATION_ERROR", "Check the highlighted fields.", [{ path: "quantity", message: "Quantity must be above 0" }]);
      }
      const estimatedPoints = Math.floor(qty * Number(crop.pointsPerUnit));
      if (!(estimatedPoints >= 1)) return fail(422, "DEPOSIT_TOO_SMALL", "This deposit is worth less than 1 point.");
      const deposit = {
        id: `d-${Date.now()}`, farmerUserId: user.id, cropId: crop.id, cropName: crop.name,
        unit: crop.unit, quantity: String(body.quantity), pointsPerUnit: crop.pointsPerUnit,
        estimatedPoints, status: "PENDING", createdAt: new Date().toISOString(),
      };
      saveDeposits([deposit, ...loadDeposits()]);
      keysSeen.set(key, { sig, deposit });
      return reply(201, { deposit, replayed: false });
    },
  },
  {
    method: "GET",
    path: "/api/barter/deposits/mine",
    handle: ({ user, query }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      if (user.role !== "FARMER") return fail(403, "FORBIDDEN", "Farmers only.");
      const status = query.get("status") ?? "ALL";
      const limit = Number(query.get("limit")) || 20;
      const start = Number(query.get("before")) || 0;
      const all = loadDeposits().filter((d) => d.farmerUserId === user.id && (status === "ALL" || d.status === status));
      const next = start + limit < all.length ? String(start + limit) : null;
      return reply(200, { deposits: all.slice(start, start + limit), nextCursor: next });
    },
  },
  // ---- additions (moderator) ----
  {
    method: "GET",
    path: "/api/barter/deposits",
    handle: ({ user, query }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      if (user.role !== "MODERATOR") return fail(403, "FORBIDDEN", "Moderators only.");
      const status = query.get("status") ?? "PENDING";
      const limit = Number(query.get("limit")) || 20;
      const start = Number(query.get("before")) || 0;
      let all = loadDeposits().filter((d) => status === "ALL" || d.status === status);
      if (status === "PENDING") all = [...all].reverse();
      const next = start + limit < all.length ? String(start + limit) : null;
      return reply(200, { deposits: all.slice(start, start + limit), nextCursor: next });
    },
  },
  {
    method: "GET",
    path: "/api/barter/deposits/:id",
    handle: ({ user, params }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      const d = loadDeposits().find((x) => x.id === params.id);
      if (!d || (user.role === "FARMER" && d.farmerUserId !== user.id)) return fail(404, "NOT_FOUND", "Deposit not found.");
      return reply(200, d);
    },
  },
  {
    method: "POST",
    path: "/api/barter/deposits/:id/confirm",
    handle: ({ user, params }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      if (user.role !== "MODERATOR") return fail(403, "FORBIDDEN", "Moderators only.");
      const list = loadDeposits();
      const d = list.find((x) => x.id === params.id);
      if (!d) return fail(404, "NOT_FOUND", "Deposit not found.");
      if (d.status !== "PENDING") return fail(409, "CONFLICT", "This deposit was already decided.");
      const fund = getFund();
      if (fund < d.estimatedPoints) {
        return fail(422, "INSUFFICIENT_FUNDS", "The fund does not have enough points.", { accountType: "MODERATOR_FUND", required: d.estimatedPoints });
      }
      setFund(fund - d.estimatedPoints);
      Object.assign(d, { status: "APPROVED", reviewedByUserId: user.id, reviewedAt: new Date().toISOString(), ledgerTransferId: `lt-${Date.now()}` });
      saveDeposits(list);
      return reply(200, d);
    },
  },
  {
    method: "POST",
    path: "/api/barter/deposits/:id/reject",
    handle: ({ user, params, body }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      if (user.role !== "MODERATOR") return fail(403, "FORBIDDEN", "Moderators only.");
      const reason = String(body?.reason ?? "").trim();
      if (reason.length < 3 || reason.length > 200) {
        return fail(400, "VALIDATION_ERROR", "Check the highlighted fields.", [{ path: "reason", message: "Reason must be 3 to 200 characters" }]);
      }
      const list = loadDeposits();
      const d = list.find((x) => x.id === params.id);
      if (!d) return fail(404, "NOT_FOUND", "Deposit not found.");
      if (d.status !== "PENDING") return fail(409, "CONFLICT", "This deposit was already decided.");
      Object.assign(d, { status: "REJECTED", rejectionReason: reason, reviewedByUserId: user.id, reviewedAt: new Date().toISOString() });
      saveDeposits(list);
      return reply(200, d);
    },
  },
  // ---- Moderator Fund & Top-Ups ----
  {
    method: "GET",
    path: "/api/ledger/fund",
    handle: ({ user }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      if (user.role !== "MODERATOR") return fail(403, "FORBIDDEN", "Moderators only.");
      const balance = getFund();
      return reply(200, {
        balance,
        lowBalanceLevel: LOW_FUND_LEVEL,
        isLow: balance < LOW_FUND_LEVEL,
      });
    },
  },
  {
    method: "GET",
    path: "/api/ledger/fund/history",
    handle: ({ user, query }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      if (user.role !== "MODERATOR") return fail(403, "FORBIDDEN", "Moderators only.");
      const topupEvents = loadTopups()
        .filter((t) => t.triggerType === "MANUAL")
        .map((t) => ({
          id: `fe-${t.id}`,
          date: t.createdAt,
          type: "MODERATOR_TOPUP",
          description: "Simulated fund top-up",
          direction: "IN",
          amount: t.amount,
          createdByUserId: t.authorizedByUserId ?? null,
        }));
      const depositPayouts = loadDeposits()
        .filter((d) => d.status === "APPROVED")
        .map((d) => ({
          id: `fe-${d.id}`,
          date: d.reviewedAt,
          type: "CROP_DEPOSIT",
          description: `Approved deposit · ${d.cropName}`,
          direction: "OUT",
          amount: d.estimatedPoints,
          createdByUserId: d.reviewedByUserId ?? null,
        }));
      let running = 0;
      const all = [...topupEvents, ...depositPayouts]
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((e) => {
          running += e.direction === "IN" ? e.amount : -e.amount;
          return { ...e, balanceAfter: running };
        })
        .reverse();
      const limit = Number(query.get("limit")) || 20;
      const start = Number(query.get("before")) || 0;
      const next = start + limit < all.length ? String(start + limit) : null;
      return reply(200, {
        balance: getFund(),
        entries: all.slice(start, start + limit),
        nextCursor: next,
      });
    },
  },
  {
    method: "GET",
    path: "/api/ledger/fund/topups",
    handle: ({ user, query }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      if (user.role !== "MODERATOR") return fail(403, "FORBIDDEN", "Moderators only.");
      const status = query.get("status") ?? "PENDING_REVIEW";
      const allowed = ["PENDING_REVIEW", "CONFIRMED", "DISPUTED", "ALL"];
      if (!allowed.includes(status)) {
        return fail(400, "VALIDATION_ERROR", "Check the highlighted fields.", [
          { path: "status", message: "Invalid status filter" },
        ]);
      }
      const limit = Number(query.get("limit")) || 50;
      const topups = loadTopups()
        .filter((t) => status === "ALL" || t.status === status)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, limit);
      return reply(200, { topups });
    },
  },
  {
    method: "POST",
    path: "/api/ledger/fund/topups",
    handle: ({ user, body, headers }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      if (user.role !== "MODERATOR") return fail(403, "FORBIDDEN", "Moderators only.");
      const key = headers["Idempotency-Key"];
      if (!key) return fail(400, "BAD_REQUEST", "Idempotency-Key header is required.");
      const sig = JSON.stringify(body);
      const prev = topupKeysSeen.get(key);
      if (prev) {
        return prev.sig === sig
          ? reply(200, { topup: prev.topup, replayed: true })
          : fail(409, "CONFLICT", "This key was already used for a different request.");
      }
      const amount = body?.amount;
      if (typeof amount !== "number" || !Number.isInteger(amount) || amount < 1 || amount > 1_000_000_000_000) {
        return fail(400, "VALIDATION_ERROR", "Check the highlighted fields.", [
          { path: "amount", message: "Amount must be a whole number between 1 and 1,000,000,000,000" },
        ]);
      }
      setFund(getFund() + amount);
      const now = new Date().toISOString();
      const topup = {
        id: `tu-${Date.now()}`,
        ledgerTransferId: `lt-${Date.now()}`,
        triggerType: "MANUAL",
        status: "CONFIRMED",
        amount,
        authorizedByUserId: user.id,
        reviewedByUserId: user.id,
        reviewedAt: now,
        createdAt: now,
      };
      saveTopups([topup, ...loadTopups()]);
      topupKeysSeen.set(key, { sig, topup });
      return reply(201, { topup, replayed: false });
    },
  },
  {
    method: "POST",
    path: "/api/ledger/fund/topups/:id/confirm",
    handle: ({ user, params }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      if (user.role !== "MODERATOR") return fail(403, "FORBIDDEN", "Moderators only.");
      const list = loadTopups();
      const item = list.find((t) => t.id === params.id);
      if (!item) return fail(404, "NOT_FOUND", "Top-up not found.");
      if (item.status !== "PENDING_REVIEW") {
        return fail(409, "CONFLICT", "This top-up was already reviewed.");
      }
      Object.assign(item, {
        status: "CONFIRMED",
        reviewedByUserId: user.id,
        reviewedAt: new Date().toISOString(),
      });
      saveTopups(list);
      return reply(200, { topup: item, adjustmentTransferId: null });
    },
  },
  {
    method: "POST",
    path: "/api/ledger/fund/topups/:id/dispute",
    handle: ({ user, params }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      if (user.role !== "MODERATOR") return fail(403, "FORBIDDEN", "Moderators only.");
      const list = loadTopups();
      const item = list.find((t) => t.id === params.id);
      if (!item) return fail(404, "NOT_FOUND", "Top-up not found.");
      if (item.status !== "PENDING_REVIEW") {
        return fail(409, "CONFLICT", "This top-up was already reviewed.");
      }
      const fund = getFund();
      if (fund < item.amount) {
        return fail(422, "INSUFFICIENT_FUNDS", "The fund no longer holds the points to take back.", {
          accountType: "MODERATOR_FUND",
          required: item.amount,
        });
      }
      setFund(fund - item.amount);
      Object.assign(item, {
        status: "DISPUTED",
        reviewedByUserId: user.id,
        reviewedAt: new Date().toISOString(),
      });
      saveTopups(list);
      return reply(200, { topup: item, adjustmentTransferId: `lt-adj-${Date.now()}` });
    },
  },
];

ROUTES.push(...SHOP_ROUTES);
ROUTES.push(...PREDICTION_ROUTES);

// "/api/x/:id/y" -> params object, or null when the path does not match.
function matchPath(pattern, pathname) {
  const names = [];
  const re = new RegExp("^" + pattern.replace(/:(\w+)/g, (_, n) => (names.push(n), "([^/]+)")) + "$");
  const m = pathname.match(re);
  return m ? Object.fromEntries(names.map((n, i) => [n, decodeURIComponent(m[i + 1])])) : null;
}

export async function mockFetch(url, init = {}) {
  await wait();
  const { pathname, searchParams } = new URL(url);
  const method = init.method ?? "GET";

  // ?simulate=409 (every call) or ?simulate=409:post (only POST calls)
  const [forced, only] = (new URLSearchParams(window.location.search).get("simulate") ?? "").split(":");
  if (SIMULATED[forced] && (!only || only.toUpperCase() === method)) {
    const [code, message, details] = SIMULATED[forced];
    return fail(Number(forced), code, message, details);
  }

  for (const r of ROUTES) {
    if (r.method !== method) continue;
    const params = matchPath(r.path, pathname);
    if (!params) continue;
    return r.handle({
      query: searchParams,
      params,
      body: init.body ? JSON.parse(init.body) : undefined,
      user: userFrom(init.headers ?? {}),
      headers: init.headers ?? {},
    });
  }
  return fail(404, "NOT_FOUND", `Mock not built yet: ${method} ${pathname}`);
}