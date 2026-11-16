// api/mocks/prediction.mock.js: prediction routes for USE_MOCKS (farmer side only for now).
// Imitates the backend. Real pages never do this math.
const reply = (status, data) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
const fail = (status, code, message, details) => reply(status, { error: { code, message, details } });
const read = (key, fallback) => { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } };
const write = (key, value) => localStorage.setItem(key, JSON.stringify(value));

const EKEY = "hp_mock_events";
const BKEY = "hp_mock_bets"; // newest first
const inDays = (d) => new Date(Date.now() + d * 864e5).toISOString();
const opts = (labels) => labels.map((label, i) => ({ id: `opt-${i + 1}`, label, displayOrder: i + 1, seedPoints: 100, stakedPoints: 0 }));
const mk = (id, o) => ({ description: null, winningOptionId: null, createdAt: "2026-11-10T00:00:00Z", ...o, id });

const SEED = [
  mk("ev-rice", { question: "Will rice exceed 60 pesos per kg by Dec 31?", description: "Based on the municipal market price list.", status: "OPEN", maxBetPoints: 500, closesAt: inDays(3),
    options: opts(["Below 50", "50 to 55", "55 to 60", "Above 60"]) }),
  mk("ev-corn", { question: "Will corn harvest volume rise this quarter?", status: "OPEN", maxBetPoints: 300, closesAt: inDays(10),
    options: opts(["Rises", "Stays flat", "Falls", "Cannot tell"]) }),
  mk("ev-tomato", { question: "Will tomato prices fall next month?", status: "CLOSED", maxBetPoints: 200, closesAt: inDays(-1),
    options: opts(["Yes", "No", "Only slightly", "Sharply"]) }),
  mk("ev-onion", { question: "Did onion prices pass 120 pesos in October?", status: "RESOLVED", maxBetPoints: 200, closesAt: inDays(-20), winningOptionId: "opt-2",
    options: opts(["Yes", "No", "Almost", "Unknown"]) }),
];

const events = () => read(EKEY, null) ?? (write(EKEY, SEED), SEED);
const bets = () => read(BKEY, []);
const keysSeen = new Map(); // Idempotency-Key -> { sig, result }

const bettingOpen = (e) => e.status === "OPEN" && new Date(e.closesAt) > new Date();
const pool = (o) => o.seedPoints + o.stakedPoints;
const total = (e) => e.options.reduce((s, o) => s + pool(o), 0);
// Parimutuel-style quote for a stake of s on option o (house margin 0 in the mock)
const quote = (e, o, s) => {
  const m = (total(e) + s) / (pool(o) + s);
  return { multiplier: m.toFixed(2), potentialPayoutPoints: Math.floor(s * m) };
};

function view(e, stakeParam) {
  const quotedStake = stakeParam ?? Math.min(100, e.maxBetPoints);
  return {
    id: e.id, question: e.question, description: e.description, status: e.status,
    bettingOpen: bettingOpen(e), maxBetPoints: e.maxBetPoints, closesAt: e.closesAt,
    winningOptionId: e.winningOptionId, createdAt: e.createdAt,
    totalPoolPoints: total(e), quotedStake,
    options: e.options.map((o) => ({
      id: o.id, label: o.label, displayOrder: o.displayOrder, seedPoints: o.seedPoints,
      stakedPoints: o.stakedPoints, poolPoints: pool(o), ...quote(e, o, quotedStake),
    })),
  };
}

// Balance = approved deposits - shop orders - bet stakes (payouts come with moderator resolve)
const balanceOf = (userId) =>
  read("hp_mock_deposits", []).filter((d) => d.farmerUserId === userId && d.status === "APPROVED").reduce((s, d) => s + d.estimatedPoints, 0) -
  read("hp_mock_orders", []).filter((o) => o.farmerUserId === userId).reduce((s, o) => s + o.totalPoints, 0) -
  bets().filter((b) => b.farmerUserId === userId).reduce((s, b) => s + b.stakePoints, 0);

// Used by the passbook route: stakes as ledger events (balanceAfter is added there).
export const betLedgerEvents = (userId) =>
  bets().filter((b) => b.farmerUserId === userId).map((b) => ({
    id: `e-${b.id}`, date: b.createdAt, type: "BET_STAKE",
    description: `Prediction stake · ${b.question}`, direction: "OUT", amount: b.stakePoints,
  }));

const page = (all, query, key, limit0 = 20) => {
  const limit = Number(query.get("limit")) || limit0;
  const start = Number(query.get("before")) || 0; // mock cursor = offset; real ones are opaque
  return { [key]: all.slice(start, start + limit), nextCursor: start + limit < all.length ? String(start + limit) : null };
};
const stakeOf = (query) => { const s = query.get("stake"); return s && Number.isInteger(Number(s)) && Number(s) >= 1 ? Number(s) : undefined; };
const farmerBet = ({ farmerUserId, ...rest }) => rest; // the farmer view hides farmerUserId

export const PREDICTION_ROUTES = [
  {
    method: "GET", path: "/api/prediction/events",
    handle: ({ user, query }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      const status = query.get("status") ?? (user.role === "FARMER" ? "OPEN" : "ALL");
      const all = events().filter((e) => status === "ALL" || e.status === status).map((e) => view(e, stakeOf(query)));
      return reply(200, page(all, query, "events"));
    },
  },
  {
    method: "GET", path: "/api/prediction/events/:id",
    handle: ({ user, params, query }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      const e = events().find((x) => x.id === params.id);
      return e ? reply(200, view(e, stakeOf(query))) : fail(404, "NOT_FOUND", "Event not found.");
    },
  },
  {
    method: "POST", path: "/api/prediction/events/:id/bets",
    handle: ({ user, params, body, headers }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      if (user.role !== "FARMER") return fail(403, "FORBIDDEN", "Farmers only.");
      const key = headers["Idempotency-Key"];
      if (!key) return fail(400, "BAD_REQUEST", "Idempotency-Key header is required.");
      const sig = JSON.stringify([params.id, body]);
      const prev = keysSeen.get(key);
      if (prev) {
        return prev.sig === sig
          ? reply(200, { ...prev.result, replayed: true })
          : fail(409, "CONFLICT", "This key was already used for a different request.");
      }
      const bad = (path, message) => fail(400, "VALIDATION_ERROR", "Check your prediction.", [{ path, message }]);
      if (Object.keys(body ?? {}).some((k) => k !== "optionId" && k !== "stakePoints")) return bad("body", "Unknown field");
      if (!body?.optionId) return bad("optionId", "Choose an option");
      if (!Number.isInteger(body.stakePoints) || body.stakePoints < 1) return bad("stakePoints", "Stake must be a whole number, 1 or more");

      const events0 = events();
      const e = events0.find((x) => x.id === params.id);
      if (!e) return fail(404, "NOT_FOUND", "Event not found.");
      const o = e.options.find((x) => x.id === body.optionId);
      if (!o) return fail(404, "NOT_FOUND", "Option not found.");
      if (e.status !== "OPEN") return fail(409, "EVENT_NOT_OPEN", "This event is not open for predictions.");
      if (new Date(e.closesAt) <= new Date()) return fail(409, "EVENT_CLOSED", "This event has closed.");
      if (body.stakePoints > e.maxBetPoints) return fail(422, "STAKE_TOO_HIGH", `The most you can stake is ${e.maxBetPoints} AP.`, { maxBetPoints: e.maxBetPoints });
      const available = balanceOf(user.id);
      if (available < body.stakePoints) return fail(422, "INSUFFICIENT_FUNDS", "You do not have enough points.", { accountType: "FARMER", required: body.stakePoints, available });

      const q = quote(e, o, body.stakePoints); // locked BEFORE the stake joins the pool
      o.stakedPoints += body.stakePoints;
      write(EKEY, events0);
      const bet = {
        id: `b-${Date.now()}`, eventId: e.id, question: e.question, eventStatus: e.status, optionId: o.id, optionLabel: o.label,
        stakePoints: body.stakePoints, lockedMultiplier: q.multiplier, potentialPayoutPoints: q.potentialPayoutPoints,
        status: "ACTIVE", createdAt: new Date().toISOString(), farmerUserId: user.id,
      };
      write(BKEY, [bet, ...bets()]);
      const result = { bet: farmerBet(bet) };
      keysSeen.set(key, { sig, result });
      return reply(201, { ...result, replayed: false });
    },
  },
  {
    method: "GET", path: "/api/prediction/bets/mine",
    handle: ({ user, query }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      if (user.role !== "FARMER") return fail(403, "FORBIDDEN", "Farmers only.");
      const status = query.get("status") ?? "ALL";
      const mine = bets().filter((b) => b.farmerUserId === user.id && (status === "ALL" || b.status === status)).map(farmerBet);
      return reply(200, page(mine, query, "bets"));
    },
  },
];

