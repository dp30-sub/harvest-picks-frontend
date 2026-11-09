// mock-server.js: a fake fetch for USE_MOCKS = true. Shapes follow docs/api-contracts.md.
// Math here imitates the backend. Real pages must never do it.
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
  });
}