// api/mocks/shop.mock.js: shop routes for USE_MOCKS. mocks-server.js only hooks them in.
// Imitates the backend. Real pages never do this math.
const reply = (status, data) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
const fail = (status, code, message, details) => reply(status, { error: { code, message, details } });
const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
const write = (key, value) => localStorage.setItem(key, JSON.stringify(value));

const IKEY = "hp_mock_items";   // items with live stock
const OKEY = "hp_mock_orders";  // newest first
const SEED = [
  { id: "i-fert", name: "Organic fertilizer 25 kg", description: "Slow-release compost blend.", pricePoints: 700, stockQuantity: 20, isVisible: true },
  { id: "i-seed", name: "Vegetable seed pack", description: "Mixed seeds for one plot.", pricePoints: 150, stockQuantity: 40, isVisible: true },
  { id: "i-trowel", name: "Hand trowel", description: "Steel blade, wooden handle.", pricePoints: 300, stockQuantity: 3, isVisible: true },
  { id: "i-sprayer", name: "Knapsack sprayer", description: "16 L, adjustable nozzle.", pricePoints: 1200, stockQuantity: 0, isVisible: true },
  { id: "i-hidden", name: "Hidden test item", description: "Farmers must never see this.", pricePoints: 100, stockQuantity: 5, isVisible: false },
].map((i) => ({ ...i, priceEffectiveFrom: "2026-11-01T00:00:00Z", createdAt: "2026-11-01T00:00:00Z", updatedAt: "2026-11-01T00:00:00Z" }));

const items = () => read(IKEY, null) ?? (write(IKEY, SEED), SEED);
const withStock = (i) => ({ ...i, inStock: i.stockQuantity > 0 });
const orders = () => read(OKEY, []);
const keysSeen = new Map(); // Idempotency-Key -> { sig, result }

// Strip the internal pickup code before returning any order (the real API never returns it after checkout).
const publicOrder = ({ _tokenHash, ...rest }) => rest;

// Farmer balance = approved deposits - orders - bet stakes. Same source the passbook uses.
const balanceOf = (userId) =>
  read("hp_mock_deposits", [])
    .filter((d) => d.farmerUserId === userId && d.status === "APPROVED")
    .reduce((s, d) => s + d.estimatedPoints, 0) -
  orders().filter((o) => o.farmerUserId === userId).reduce((s, o) => s + o.totalPoints, 0) -
  read("hp_mock_bets", []).filter((b) => b.farmerUserId === userId).reduce((s, b) => s + b.stakePoints, 0);

// Used by the passbook route: purchases as ledger events (balanceAfter is added there).
export const shopLedgerEvents = (userId) =>
  orders().filter((o) => o.farmerUserId === userId).map((o) => ({
    id: `e-${o.id}`, date: o.createdAt, type: "SHOP_PURCHASE",
    description: `Shop purchase · ${o.items.map((l) => l.name).join(", ")}`,
    direction: "OUT", amount: o.totalPoints,
  }));

const token = () => {
  const part = () => Math.random().toString(36).slice(2, 6).toUpperCase().padEnd(4, "0");
  return `HP-${part()}-${part()}-${part()}-${part()}`;
};

const normToken = (t) => String(t ?? "").trim().toUpperCase();

export const SHOP_ROUTES = [
  {
    method: "GET", path: "/api/products/items",
    handle: ({ user }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      const list = items().filter((i) => user.role === "MODERATOR" || i.isVisible).map(withStock);
      return reply(200, { items: list });
    },
  },
  {
    method: "POST", path: "/api/products/items",
    handle: ({ user, body }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      if (user.role !== "MODERATOR") return fail(403, "FORBIDDEN", "Moderators only.");

      const bad = (path, message) => fail(400, "VALIDATION_ERROR", "Check the item fields.", [{ path, message }]);
      const name = String(body?.name ?? "").trim();
      if (!name || name.length > 80) return bad("name", "Item name is required (1 to 80 characters).");

      const description = body?.description != null ? String(body.description).trim() : null;
      if (description && description.length > 500) return bad("description", "Description must be 500 characters or fewer.");

      const pricePoints = Number(body?.pricePoints);
      if (!Number.isInteger(pricePoints) || pricePoints < 1) {
        return bad("pricePoints", "Price must be a whole number of at least 1.");
      }

      const stockQuantity = Number(body?.stockQuantity ?? 0);
      if (!Number.isInteger(stockQuantity) || stockQuantity < 0) {
        return bad("stockQuantity", "Stock quantity must be a whole number of 0 or more.");
      }

      const list = items();
      if (list.some((i) => i.name.toLowerCase() === name.toLowerCase())) {
        return fail(409, "CONFLICT", "An item with that name already exists.");
      }

      const now = new Date().toISOString();
      const created = {
        id: `i-${Date.now()}`,
        name,
        description: description || null,
        pricePoints,
        stockQuantity,
        isVisible: body?.isVisible !== false,
        priceEffectiveFrom: now,
        createdAt: now,
        updatedAt: now,
      };
      write(IKEY, [created, ...list]);
      return reply(201, withStock(created));
    },
  },
  {
    // Stock changes only through restock (adds to stock). PATCH cannot set stock.
    method: "POST", path: "/api/products/items/:id/restock",
    handle: ({ user, params, body }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      if (user.role !== "MODERATOR") return fail(403, "FORBIDDEN", "Moderators only.");
      const list = items();
      const it = list.find((x) => x.id === params.id);
      if (!it) return fail(404, "NOT_FOUND", "Item not found.");
      const q = Number(body?.quantity);
      if (!Number.isInteger(q) || q < 1 || q > 1000000) {
        return fail(400, "VALIDATION_ERROR", "Check the quantity.", [{ path: "quantity", message: "Quantity must be a whole number from 1 to 1,000,000" }]);
      }
      it.stockQuantity += q;
      it.updatedAt = new Date().toISOString();
      write(IKEY, list);
      return reply(201, withStock(it));
    },
  },
  {
    // Like the real API: only name, description and isVisible. Price and stock have their own endpoints.
    method: "PATCH", path: "/api/products/items/:id",
    handle: ({ user, params, body }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      if (user.role !== "MODERATOR") return fail(403, "FORBIDDEN", "Moderators only.");

      const list = items();
      const it = list.find((x) => x.id === params.id);
      if (!it) return fail(404, "NOT_FOUND", "Item not found.");

      const bad = (path, message) => fail(400, "VALIDATION_ERROR", "Check the item fields.", [{ path, message }]);
      const allowed = ["name", "description", "isVisible"];
      const extra = Object.keys(body ?? {}).find((k) => !allowed.includes(k));
      if (extra) return bad(extra, "Unknown field");
      if (!Object.keys(body ?? {}).length) return bad("body", "Send at least one field");

      if ("name" in body) {
        const name = String(body.name ?? "").trim();
        if (!name || name.length > 80) return bad("name", "Name must be 1 to 80 characters.");
        if (list.some((x) => x.id !== it.id && x.name.toLowerCase() === name.toLowerCase())) {
          return fail(409, "CONFLICT", "An item with that name already exists.");
        }
        it.name = name;
      }
      if ("description" in body) {
        const desc = body.description == null ? "" : String(body.description).trim();
        if (desc.length > 500) return bad("description", "Description must be 500 characters or fewer.");
        it.description = desc || null;
      }
      if ("isVisible" in body) {
        it.isVisible = Boolean(body.isVisible);
      }

      it.updatedAt = new Date().toISOString();
      write(IKEY, list);
      return reply(200, withStock(it));
    },
  },
  {
    method: "POST", path: "/api/barter/orders",
    handle: ({ user, body, headers }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      if (user.role !== "FARMER") return fail(403, "FORBIDDEN", "Farmers only.");
      const key = headers["Idempotency-Key"];
      if (!key) return fail(400, "BAD_REQUEST", "Idempotency-Key header is required.");
      const sig = JSON.stringify(body);
      const prev = keysSeen.get(key);
      if (prev) {
        return prev.sig === sig
          ? reply(200, { ...prev.result, replayed: true })
          : fail(409, "CONFLICT", "This key was already used for a different request.");
      }

      const lines = body?.items;
      const bad = (path, message) => fail(400, "VALIDATION_ERROR", "Check your cart.", [{ path, message }]);
      if (!Array.isArray(lines) || lines.length < 1 || lines.length > 50) return bad("items", "Send 1 to 50 lines");
      for (const [n, l] of lines.entries()) {
        if (Object.keys(l).some((k) => k !== "itemId" && k !== "quantity")) return bad(`items.${n}`, "Unknown field");
        if (!Number.isInteger(l.quantity) || l.quantity < 1 || l.quantity > 1000000) return bad(`items.${n}.quantity`, "Quantity must be a whole number, 1 or more");
      }
      const merged = new Map(); // the server merges duplicate lines
      for (const l of lines) merged.set(l.itemId, (merged.get(l.itemId) ?? 0) + l.quantity);

      const stock = items();
      const built = [];
      for (const [itemId, quantity] of merged) {
        const it = stock.find((i) => i.id === itemId);
        if (!it) return fail(404, "ITEM_NOT_FOUND", "An item in your cart no longer exists.");
        if (!it.isVisible) return fail(422, "ITEM_UNAVAILABLE", `${it.name} is not available.`);
        if (it.stockQuantity < quantity) {
          return fail(409, "OUT_OF_STOCK", `Not enough stock for ${it.name}.`, { itemId, name: it.name, requested: quantity, available: it.stockQuantity });
        }
        built.push({ itemId, name: it.name, quantity, unitPricePoints: it.pricePoints, lineTotalPoints: it.pricePoints * quantity });
      }
      const totalPoints = built.reduce((s, l) => s + l.lineTotalPoints, 0);
      const available = balanceOf(user.id);
      if (available < totalPoints) {
        return fail(422, "INSUFFICIENT_FUNDS", "You do not have enough points.", { accountType: "FARMER", required: totalPoints, available });
      }
      // Stock only drops after every check passed
      built.forEach((l) => { stock.find((i) => i.id === l.itemId).stockQuantity -= l.quantity; });
      write(IKEY, stock);

      const rawToken = token();
      const storedOrder = {
        id: `o-${Date.now()}`,
        farmerUserId: user.id,
        status: "PENDING_DELIVERY",
        totalPoints,
        items: built,
        createdAt: new Date().toISOString(),
        deliveredAt: null,
        deliveredByUserId: null,
        _tokenHash: rawToken, // mock only: the real backend stores a hash
      };
      write(OKEY, [storedOrder, ...orders()]);
      const result = { order: publicOrder(storedOrder), deliveryToken: rawToken };
      keysSeen.set(key, { sig, result });
      return reply(201, { ...result, replayed: false });
    },
  },
  {
    method: "GET", path: "/api/barter/orders/mine", // must stay before /orders/:id
    handle: ({ user, query }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      if (user.role !== "FARMER") return fail(403, "FORBIDDEN", "Farmers only.");
      const status = query.get("status") ?? "ALL";
      const limit = Number(query.get("limit")) || 20;
      const start = Number(query.get("before")) || 0; // mock cursor = offset; real ones are opaque
      const all = orders()
        .filter((o) => o.farmerUserId === user.id && (status === "ALL" || o.status === status))
        .map(publicOrder);
      const next = start + limit < all.length ? String(start + limit) : null;
      return reply(200, { orders: all.slice(start, start + limit), nextCursor: next });
    },
  },
  // ---- Moderator: Orders & Pickup Check (must stay before /orders/:id) ----
  {
    method: "GET", path: "/api/barter/orders",
    handle: ({ user, query }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      if (user.role !== "MODERATOR") return fail(403, "FORBIDDEN", "Moderators only.");
      const status = query.get("status") ?? "PENDING_DELIVERY";
      const limit = Number(query.get("limit")) || 20;
      const start = Number(query.get("before")) || 0;
      const all = orders()
        .filter((o) => status === "ALL" || o.status === status)
        .map(publicOrder);
      // Contract: pending orders are oldest first, the other lists newest first.
      if (status === "PENDING_DELIVERY") all.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      const next = start + limit < all.length ? String(start + limit) : null;
      return reply(200, { orders: all.slice(start, start + limit), nextCursor: next });
    },
  },
  {
    method: "POST", path: "/api/barter/orders/lookup",
    handle: ({ user, body }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      if (user.role !== "MODERATOR") return fail(403, "FORBIDDEN", "Moderators only.");
      const code = normToken(body?.token);
      if (!code) {
        return fail(400, "VALIDATION_ERROR", "Enter a pickup code.", [{ path: "token", message: "Pickup code is required" }]);
      }
      const match = orders().find((o) => normToken(o._tokenHash) === code);
      if (!match) return fail(404, "NOT_FOUND", "No order matches that pickup code.");
      return reply(200, publicOrder(match));
    },
  },
  {
    method: "POST", path: "/api/barter/orders/:id/deliver",
    handle: ({ user, params, body }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      if (user.role !== "MODERATOR") return fail(403, "FORBIDDEN", "Moderators only.");
      const list = orders();
      const o = list.find((x) => x.id === params.id);
      if (!o) return fail(404, "NOT_FOUND", "Order not found.");
      if (o.status === "DELIVERED") return fail(409, "CONFLICT", "This order was already delivered.");

      if (body && "token" in body && body.token != null && String(body.token).trim() !== "") {
        const code = normToken(body.token);
        if (o._tokenHash && normToken(o._tokenHash) !== code) {
          return fail(422, "DELIVERY_CODE_MISMATCH", "That pickup code does not match this order.");
        }
      }

      Object.assign(o, {
        status: "DELIVERED",
        deliveredAt: new Date().toISOString(),
        deliveredByUserId: user.id,
      });
      write(OKEY, list);
      return reply(200, publicOrder(o));
    },
  },
  {
    method: "GET", path: "/api/barter/orders/:id",
    handle: ({ user, params }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      const o = orders().find((x) => x.id === params.id);
      if (!o || (user.role === "FARMER" && o.farmerUserId !== user.id)) return fail(404, "NOT_FOUND", "Order not found.");
      return reply(200, publicOrder(o));
    },
  },
];