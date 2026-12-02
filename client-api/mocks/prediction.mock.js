// api/mocks/prediction.mock.js: prediction routes for USE_MOCKS (farmer + moderator).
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
const mk = (id, o) => ({
  description: null,
  winningOptionId: null,
  cancelReason: null,
  houseMargin: "0",
  noWinnerPolicy: "REFUND_ALL",
  createdAt: "2026-11-10T00:00:00Z",
  ...o,
  id,
});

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
  const margin = Number(e.houseMargin) || 0;
  const raw = ((total(e) + s) * (1 - margin)) / (pool(o) + s);
  const m = Math.max(1, raw);
  return { multiplier: m.toFixed(2), potentialPayoutPoints: Math.floor(s * m) };
};

function view(e, stakeParam, isMod = false) {
  const quotedStake = stakeParam ?? Math.min(100, e.maxBetPoints);
  const base = {
    id: e.id,
    question: e.question,
    description: e.description,
    status: e.status,
    bettingOpen: bettingOpen(e),
    maxBetPoints: e.maxBetPoints,
    closesAt: e.closesAt,
    winningOptionId: e.winningOptionId,
    cancelReason: e.cancelReason ?? null,
    createdAt: e.createdAt,
    totalPoolPoints: total(e),
    quotedStake,
    options: e.options.map((o) => ({
      id: o.id,
      label: o.label,
      displayOrder: o.displayOrder,
      seedPoints: o.seedPoints,
      stakedPoints: o.stakedPoints,
      poolPoints: pool(o),
      ...quote(e, o, quotedStake),
    })),
  };
  if (isMod) {
    base.houseMargin = String(e.houseMargin ?? "0");
    base.noWinnerPolicy = e.noWinnerPolicy ?? "REFUND_ALL";
  }
  return base;
}

// Balance = approved deposits - shop orders - bet stakes + settled payouts + refunds
const balanceOf = (userId) => {
  const userBets = bets().filter((b) => b.farmerUserId === userId);
  const stakes = userBets.reduce((s, b) => s + b.stakePoints, 0);
  const credits = userBets.reduce((s, b) => {
    if (b.status === "WON") return s + (b.payoutPoints ?? b.potentialPayoutPoints ?? 0);
    if (b.status === "REFUNDED") return s + b.stakePoints;
    return s;
  }, 0);

  return (
    read("hp_mock_deposits", []).filter((d) => d.farmerUserId === userId && d.status === "APPROVED").reduce((s, d) => s + d.estimatedPoints, 0) -
    read("hp_mock_orders", []).filter((o) => o.farmerUserId === userId).reduce((s, o) => s + o.totalPoints, 0) -
    stakes +
    credits
  );
};

// Used by the passbook route: stakes, payouts, and refunds as ledger events.
export const betLedgerEvents = (userId) =>
  bets()
    .filter((b) => b.farmerUserId === userId)
    .flatMap((b) => {
      const items = [
        {
          id: `e-${b.id}`,
          date: b.createdAt,
          type: "BET_STAKE",
          description: `Prediction stake · ${b.question}`,
          direction: "OUT",
          amount: b.stakePoints,
        },
      ];
      if (b.status === "WON") {
        items.push({
          id: `e-${b.id}-win`,
          date: b.settledAt || b.createdAt,
          type: "BET_PAYOUT",
          description: `Prediction payout · ${b.question}`,
          direction: "IN",
          amount: b.payoutPoints ?? b.potentialPayoutPoints ?? 0,
        });
      } else if (b.status === "REFUNDED") {
        items.push({
          id: `e-${b.id}-ref`,
          date: b.settledAt || b.createdAt,
          type: "BET_REFUND",
          description: `Prediction refund · ${b.question}`,
          direction: "IN",
          amount: b.stakePoints,
        });
      }
      return items;
    });

const page = (all, query, key, limit0 = 20) => {
  const limit = Number(query.get("limit")) || limit0;
  const start = Number(query.get("before")) || 0; // mock cursor = offset; real ones are opaque
  return { [key]: all.slice(start, start + limit), nextCursor: start + limit < all.length ? String(start + limit) : null };
};
const stakeOf = (query) => { const s = query.get("stake"); return s && Number.isInteger(Number(s)) && Number(s) >= 1 ? Number(s) : undefined; };
const farmerBet = ({ farmerUserId, backingPoints, ...rest }) => rest; // farmer view hides farmerUserId & backingPoints

export const PREDICTION_ROUTES = [
  {
    method: "GET", path: "/api/prediction/events",
    handle: ({ user, query }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      const isMod = user.role === "MODERATOR";
      const status = query.get("status") ?? (user.role === "FARMER" ? "OPEN" : "ALL");
      const all = events()
        .filter((e) => status === "ALL" || e.status === status)
        .map((e) => view(e, stakeOf(query), isMod));
      return reply(200, page(all, query, "events"));
    },
  },
  {
    method: "GET", path: "/api/prediction/events/:id",
    handle: ({ user, params, query }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      const e = events().find((x) => x.id === params.id);
      return e ? reply(200, view(e, stakeOf(query), user.role === "MODERATOR")) : fail(404, "NOT_FOUND", "Event not found.");
    },
  },
  {
    method: "POST", path: "/api/prediction/events",
    handle: ({ user, body }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      if (user.role !== "MODERATOR") return fail(403, "FORBIDDEN", "Moderators only.");

      const bad = (path, message) => fail(400, "VALIDATION_ERROR", "Check the event fields.", [{ path, message }]);
      const question = String(body?.question ?? "").trim();
      if (question.length < 5 || question.length > 200) return bad("question", "Question must be 5 to 200 characters.");

      const description = body?.description != null ? String(body.description).trim() : null;
      if (description && description.length > 1000) return bad("description", "Description must be 1,000 characters or fewer.");

      const rawOpts = Array.isArray(body?.options) ? body.options : [];
      if (rawOpts.length < 2 || rawOpts.length > 10) return bad("options", "Provide 2 to 10 options.");

      const seen = new Set();
      const builtOpts = [];
      for (let i = 0; i < rawOpts.length; i += 1) {
        const label = String(rawOpts[i]?.label ?? "").trim();
        const seedPoints = Number(rawOpts[i]?.seedPoints ?? 0);
        if (!label || label.length > 60) return bad("options", `Option ${i + 1} label must be 1 to 60 characters.`);
        if (seen.has(label.toLowerCase())) return bad("options", `Duplicate option label "${label}".`);
        if (!Number.isFinite(seedPoints) || seedPoints < 0) return bad("options", "Seed points must be 0 or more.");
        seen.add(label.toLowerCase());
        builtOpts.push({
          id: `opt-${i + 1}`,
          label,
          displayOrder: i + 1,
          seedPoints,
          stakedPoints: 0,
        });
      }

      const maxBetPoints = Number(body?.maxBetPoints);
      if (!Number.isInteger(maxBetPoints) || maxBetPoints < 1) return bad("maxBetPoints", "Max bet points must be a whole number >= 1.");

      const closesAt = String(body?.closesAt ?? "").trim();
      const closesDate = new Date(closesAt);
      if (!closesAt || !/[+-]\d{2}:\d{2}|Z$/.test(closesAt) || Number.isNaN(closesDate.getTime()) || closesDate <= new Date()) {
        return bad("closesAt", "Closing time must be in the future and include a time-zone offset.");
      }

      const houseMargin = body?.houseMargin == null ? 0 : Number(body.houseMargin);
      if (!Number.isFinite(houseMargin) || houseMargin < 0 || houseMargin >= 1) {
        return bad("houseMargin", "House margin must be from 0 up to (but below) 1.");
      }

      const noWinnerPolicy = body?.noWinnerPolicy ?? "REFUND_ALL";
      if (noWinnerPolicy !== "REFUND_ALL" && noWinnerPolicy !== "FUND_TAKES_POOL") {
        return bad("noWinnerPolicy", "Policy must be REFUND_ALL or FUND_TAKES_POOL.");
      }

      const created = mk(`ev-${Date.now()}`, {
        question,
        description: description || null,
        status: "OPEN",
        maxBetPoints,
        closesAt,
        houseMargin: String(houseMargin),
        noWinnerPolicy,
        createdAt: new Date().toISOString(),
        options: builtOpts,
      });

      const list = events();
      write(EKEY, [created, ...list]);
      return reply(201, view(created, undefined, true));
    },
  },
  {
    method: "POST", path: "/api/prediction/events/:id/close",
    handle: ({ user, params }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      if (user.role !== "MODERATOR") return fail(403, "FORBIDDEN", "Moderators only.");

      const list = events();
      const e = list.find((x) => x.id === params.id);
      if (!e) return fail(404, "NOT_FOUND", "Event not found.");
      if (e.status !== "OPEN") return fail(409, "CONFLICT", "Event is already closed or resolved.");

      e.status = "CLOSED";
      write(EKEY, list);
      return reply(200, view(e, undefined, true));
    },
  },
  {
    method: "POST", path: "/api/prediction/events/:id/resolve",
    handle: ({ user, params, body }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      if (user.role !== "MODERATOR") return fail(403, "FORBIDDEN", "Moderators only.");

      const list = events();
      const e = list.find((x) => x.id === params.id);
      if (!e) return fail(404, "NOT_FOUND", "Event not found.");
      if (e.status === "RESOLVED" || e.status === "CANCELLED") {
        return fail(409, "CONFLICT", "This event is already resolved.");
      }
      if (e.status !== "CLOSED") {
        return fail(409, "EVENT_NOT_CLOSED", "Close betting before resolving this event.");
      }

      const winningOptionId = String(body?.winningOptionId ?? "").trim();
      const winOpt = e.options.find((o) => o.id === winningOptionId);
      if (!winOpt) {
        return fail(400, "VALIDATION_ERROR", "Choose a valid winning option.", [{ path: "winningOptionId", message: "Option not found" }]);
      }

      const now = new Date().toISOString();
      const allBets = bets();
      const eventActiveBets = allBets.filter((b) => b.eventId === e.id && b.status === "ACTIVE");
      const hasWinners = eventActiveBets.some((b) => b.optionId === winningOptionId);
      const policy = e.noWinnerPolicy || "REFUND_ALL";

      let winners = 0;
      let losers = 0;
      let refunded = 0;
      let pointsPaidOut = 0;
      let pointsReturnedToFund = 0;
      let noWinnerPolicyApplied = null;

      allBets.forEach((b) => {
        if (b.eventId !== e.id || b.status !== "ACTIVE") return;
        b.eventStatus = "RESOLVED";
        b.settledAt = now;

        if (!hasWinners) {
          noWinnerPolicyApplied = policy;
          if (policy === "FUND_TAKES_POOL") {
            b.status = "LOST";
            b.payoutPoints = 0;
            losers += 1;
            pointsReturnedToFund += b.stakePoints;
          } else {
            b.status = "REFUNDED";
            b.payoutPoints = b.stakePoints;
            refunded += 1;
          }
        } else if (b.optionId === winningOptionId) {
          const payout = b.potentialPayoutPoints ?? Math.floor(b.stakePoints * Number(b.lockedMultiplier || 1));
          b.status = "WON";
          b.payoutPoints = payout;
          winners += 1;
          pointsPaidOut += payout;
        } else {
          b.status = "LOST";
          b.payoutPoints = 0;
          losers += 1;
          pointsReturnedToFund += b.stakePoints;
        }
      });

      e.status = "RESOLVED";
      e.winningOptionId = winningOptionId;
      write(EKEY, list);
      write(BKEY, allBets);

      return reply(200, {
        event: view(e, undefined, true),
        settlement: {
          winners,
          losers,
          refunded,
          pointsPaidOut,
          pointsReturnedToFund,
          noWinnerPolicyApplied,
        },
      });
    },
  },
  {
    method: "POST", path: "/api/prediction/events/:id/cancel",
    handle: ({ user, params, body }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      if (user.role !== "MODERATOR") return fail(403, "FORBIDDEN", "Moderators only.");

      const reason = String(body?.reason ?? "").trim();
      if (reason.length < 3 || reason.length > 200) {
        return fail(400, "VALIDATION_ERROR", "Cancellation reason must be 3 to 200 characters.", [
          { path: "reason", message: "Reason must be 3 to 200 characters." },
        ]);
      }

      const list = events();
      const e = list.find((x) => x.id === params.id);
      if (!e) return fail(404, "NOT_FOUND", "Event not found.");
      if (e.status === "RESOLVED" || e.status === "CANCELLED") {
        return fail(409, "CONFLICT", "This event is already resolved or cancelled.");
      }

      const now = new Date().toISOString();
      const allBets = bets();
      let refunded = 0;
      allBets.forEach((b) => {
        if (b.eventId !== e.id || b.status !== "ACTIVE") return;
        b.status = "REFUNDED";
        b.eventStatus = "CANCELLED";
        b.payoutPoints = b.stakePoints;
        b.settledAt = now;
        refunded += 1;
      });

      e.status = "CANCELLED";
      e.cancelReason = reason;
      write(EKEY, list);
      write(BKEY, allBets);

      return reply(200, { event: view(e, undefined, true), refunded });
    },
  },
  {
    method: "GET", path: "/api/prediction/events/:id/bets",
    handle: ({ user, params, query }) => {
      if (!user) return fail(401, "UNAUTHORIZED", "Please log in.");
      if (user.role !== "MODERATOR") return fail(403, "FORBIDDEN", "Moderators only.");

      const e = events().find((x) => x.id === params.id);
      if (!e) return fail(404, "NOT_FOUND", "Event not found.");

      const status = query.get("status") ?? "ALL";
      const rows = bets()
        .filter((b) => b.eventId === params.id && (status === "ALL" || b.status === status))
        .map((b) => ({
          ...b,
          backingPoints: b.backingPoints ?? Math.max(0, (b.potentialPayoutPoints ?? 0) - b.stakePoints),
        }));

      return reply(200, page(rows, query, "bets"));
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
        id: `b-${Date.now()}`,
        eventId: e.id,
        question: e.question,
        eventStatus: e.status,
        optionId: o.id,
        optionLabel: o.label,
        stakePoints: body.stakePoints,
        lockedMultiplier: q.multiplier,
        potentialPayoutPoints: q.potentialPayoutPoints,
        backingPoints: Math.max(0, q.potentialPayoutPoints - body.stakePoints),
        status: "ACTIVE",
        createdAt: new Date().toISOString(),
        farmerUserId: user.id,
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