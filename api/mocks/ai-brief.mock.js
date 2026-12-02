// SIMULATED: the backend has no AI endpoint. The shape below is the contract the UI relies on:
//   { eventId, status: "NOT_GENERATED" | "GENERATED", brief?: string[], generatedAt? }
const KEY = "hp_mock_ai_briefs"; // hp_mock_ prefix: the mock-reset snippet clears it
const delay = (ms) => new Promise((r) => setTimeout(r, ms));

function readStore() {
  try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; }
}

export const getBrief = async (eventId) => {
  const saved = readStore()[eventId];
  return saved ?? { eventId, status: "NOT_GENERATED" };
};

// ctx is { question, description, options, closesAt }, or a plain string from an old caller
export const generateBrief = async (eventId, ctx) => {
  await delay(1500); // long enough to see the "generating" state
  if (new URLSearchParams(location.search).get("ai") === "fail") {
    const err = new Error("The brief could not be generated. Please try again.");
    err.code = "AI_UNAVAILABLE";
    throw err;
  }
  const q = typeof ctx === "string" ? ctx : ctx?.question;
  const result = {
    eventId,
    status: "GENERATED",
    brief: [
      `Simulated summary: this event asks "${q ?? "you to predict an outcome"}" before it closes.`,
      "Odds move as other farmers place predictions, so the quote can change before you confirm.",
      "Only stake points you are comfortable losing. A prediction cannot be cancelled.",
    ],
    generatedAt: new Date().toISOString(),
  };
  const store = readStore();
  store[eventId] = result;
  try { localStorage.setItem(KEY, JSON.stringify(store)); } catch { /* storage blocked: ignore */ }
  return result;
};