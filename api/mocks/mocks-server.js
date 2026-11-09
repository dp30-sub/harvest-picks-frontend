// mocks-server.js: a fake fetch for USE_MOCKS = true. Shapes follow docs/api-contracts.md.
// Math here imitates the backend. Real pages must never do it.
// NOTE: http.js imports this file as ../../api/mocks/mocks-server.js, so keep this exact name.
import { ApiError } from "../../shared/js/api-error.js"; // not used yet, kept for later routes

const wait = (ms = 300) => new Promise((r) => setTimeout(r, ms));
const reply = (status, data) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
const fail = (status, code, message, details) => reply(status, { error: { code, message, details } });

const USERS = [
  { id: "u-farmer-1", name: "maria", password: "password123", role: "FARMER" },
  { id: "u-mod-1", name: "mod", password: "password123", role: "MODERATOR" },
];

const CROPS = [
  { id: "c-rice", name: "Rice", unit: "kg", category: null, isActive: true, pointsPerUnit: "20" },
  { id: "c-corn", name: "Corn", unit: "kg", category: null, isActive: true, pointsPerUnit: "12.5" },
  { id: "c-banana", name: "Banana", unit: "kg", category: null, isActive: true, pointsPerUnit: "8" },
].map((c) => ({ ...c, rateEffectiveFrom: "2026-11-01T00:00:00Z", createdAt: "2026-11-01T00:00:00Z", updatedAt: "2026-11-01T00:00:00Z" }));

// Deposits survive page loads (farmer submits, moderator reviews on another page).
const DKEY = "hp_mock_deposits";
const loadDeposits = () => {
  try { return JSON.parse(localStorage.getItem(DKEY)) ?? []; } catch { return []; }
};
const saveDeposits = (list) => localStorage.setItem(DKEY, JSON.stringify(list));
const keysSeen = new Map(); // Idempotency-Key -> deposit (resets on reload, fine for mocks)

// Add ?simulate=401 (or 409, 422, 503) to the page URL to force that error on every call.
const SIMULATED = {
  401: ["UNAUTHORIZED", "Your session has expired. Please log in again."],
  409: ["CONFLICT", "This action was already done."],
  422: ["INSUFFICIENT_FUNDS", "The fund does not have enough points."],
  503: ["RETRY_LATER", "The server is busy. Please try again."],
};

const userFrom = (headers) => {
  const id = headers.Authorization?.replace("Bearer mock-", "");
  return USERS.find((u) => u.id === id) ?? null;
};
const publicUser = ({ id, name, role }) => ({ id, name, role });

const ROUTES = [
  {
    method: "POST",
    path: "/api/users/login",
    handle: ({ body }) => {
      const details = [];
      if (!body?.name) details.push({ path: "name", message: "Name is required" });
      if (!body?.password) details.push({ path: "password", message: "Password is required" });
      if (details.length) return fail(400, "VALIDATION_ERROR", "Check the highlighted fields.", details);
      const user = USERS.find((u) => u.name === body.name && u.password === body.password);
      if (!user) return fail(401, "UNAUTHORIZED", "Wrong name or password.");
      return reply(200, { user: publicUser(user), token: `mock-${user.id}` });
    },
  },
  {
    method: "GET",
    path: "/api/users/me",
    handle: ({ user }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      return reply(200, { ...publicUser(user), status: "ACTIVE", createdAt: "2026-11-01T00:00:00Z", lastLoginAt: new Date().toISOString(), profile: {} });
    },
  },
  {
    method: "GET",
    path: "/api/products/crops",
    handle: ({ user }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      return reply(200, { crops: CROPS });
    },
  },
  {
    method: "GET",
    path: "/api/barter/deposits/estimate",
    handle: ({ user, query }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      if (user.role !== "FARMER") return fail(403, "FORBIDDEN", "Farmers only.");
      const crop = CROPS.find((c) => c.id === query.get("cropId"));
      if (!crop) return fail(404, "NOT_FOUND", "Crop not found.");
      const qty = Number(query.get("quantity"));
      if (!(qty > 0)) {
        return fail(400, "VALIDATION_ERROR", "Check the highlighted fields.", [{ path: "quantity", message: "Quantity must be above 0" }]);
      }
      const estimatedPoints = Math.floor(qty * Number(crop.pointsPerUnit)); // rounding assumed: TODO confirm
      return reply(200, {
        cropId: crop.id, cropName: crop.name, unit: crop.unit, quantity: String(qty),
        pointsPerUnit: crop.pointsPerUnit, estimatedPoints, meetsMinimum: estimatedPoints >= 1,
      });
    },
  },
  // ---- Step 5 additions ----
  {
    method: "POST",
    path: "/api/barter/deposits",
    handle: ({ user, body, headers }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      if (user.role !== "FARMER") return fail(403, "FORBIDDEN", "Farmers only.");
      const key = headers["Idempotency-Key"];
      if (!key) return fail(400, "BAD_REQUEST", "Idempotency-Key header is required.");
      if (keysSeen.has(key)) return reply(200, { deposit: keysSeen.get(key), replayed: true });
      const crop = CROPS.find((c) => c.id === body?.cropId);
      if (!crop) return fail(404, "NOT_FOUND", "Crop not found.");
      const estimatedPoints = Math.floor(Number(body.quantity) * Number(crop.pointsPerUnit));
      if (estimatedPoints < 1) return fail(422, "DEPOSIT_TOO_SMALL", "This deposit is worth less than 1 point.");
      const deposit = {
        id: `d-${Date.now()}`, farmerUserId: user.id, cropId: crop.id, cropName: crop.name,
        unit: crop.unit, quantity: String(body.quantity), pointsPerUnit: crop.pointsPerUnit,
        estimatedPoints, status: "PENDING", createdAt: new Date().toISOString(),
      };
      saveDeposits([deposit, ...loadDeposits()]);
      keysSeen.set(key, deposit);
      return reply(201, { deposit, replayed: false });
    },
  },
  {
    method: "GET",
    path: "/api/barter/deposits/mine",
    handle: ({ user, query }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      const status = query.get("status") ?? "ALL";
      const limit = Number(query.get("limit")) || 20;
      const start = Number(query.get("before")) || 0; // mock cursor = offset; real ones are opaque
      const all = loadDeposits().filter((d) => d.farmerUserId === user.id && (status === "ALL" || d.status === status));
      const next = start + limit < all.length ? String(start + limit) : null;
      return reply(200, { deposits: all.slice(start, start + limit), nextCursor: next });
    },
  },
];

export async function mockFetch(url, init = {}) {
  await wait();
  const { pathname, searchParams } = new URL(url);
  const method = init.method ?? "GET";

  const forced = new URLSearchParams(window.location.search).get("simulate");
  if (SIMULATED[forced]) {
    const [code, message] = SIMULATED[forced];
    return fail(Number(forced), code, message);
  }

  const route = ROUTES.find((r) => r.method === method && r.path === pathname);
  if (!route) return fail(404, "NOT_FOUND", `Mock not built yet: ${method} ${pathname}`);

  return route.handle({
    query: searchParams,
    body: init.body ? JSON.parse(init.body) : undefined,
    user: userFrom(init.headers ?? {}),
    headers: init.headers ?? {}, // Step 5: lets routes read Idempotency-Key
  });
}