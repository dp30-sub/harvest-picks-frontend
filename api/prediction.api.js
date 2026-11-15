// api/prediction.api.js: farmer prediction calls. Pages import from here, never from http.js.
import { get, post, pageParams } from "../shared/js/http.js";

// Events list. status: OPEN | CLOSED | RESOLVED | CANCELLED | ALL. stake quotes odds for that amount.
export const listEvents = ({ limit = 10, cursor, status, stake } = {}) =>
  get("/api/prediction/events", { query: pageParams({ limit, cursor, status, stake }) });

// One event. Pass { stake } to re-quote every option's multiplier and potential payout.
export const getEvent = (id, { stake } = {}) =>
  get(`/api/prediction/events/${encodeURIComponent(id)}`, { query: pageParams({ stake }) });

// Place a bet. Send ONLY optionId and stakePoints: the server decides odds. Key required.
export const placeBet = (eventId, { optionId, stakePoints }, key) =>
  post(`/api/prediction/events/${encodeURIComponent(eventId)}/bets`, {
    body: { optionId, stakePoints },
    idempotencyKey: key,
  });

// "My predictions" screen. status: ACTIVE | WON | LOST | REFUNDED | ALL
export const listMyBets = ({ limit = 10, cursor, status } = {}) =>
  get("/api/prediction/bets/mine", { query: pageParams({ limit, cursor, status }) });