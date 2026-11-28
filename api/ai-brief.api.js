import { config } from "../shared/js/config.js";
import * as mock from "./mocks/ai-brief.mock.js";

const STORAGE_KEY = "harvest_picks_ai_briefs";
const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const VALID_RISKS = ["Very Low", "Low", "Moderate", "High", "Very High"];
const MAX_ATTEMPTS = 3;

const loadStore = () => {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY)) || {};
  } catch {
    return {};
  }
};

const saveBrief = (eventId, brief) => {
  try {
    const store = loadStore();
    store[eventId] = brief;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
  } catch {
    // storage blocked or full: ignore
  }
};

const isForcedFail = () => {
  try {
    return new URLSearchParams(window.location.search).get("ai") === "fail";
  } catch {
    return false;
  }
};

// Turns the event into the text the AI reads. A plain string (old callers) still works.
function describeEvent(ctx, eventId) {
  if (!ctx) return `Forecast event: ${eventId}`;
  if (typeof ctx === "string") return `Question: ${ctx}`;
  const choices =
    Array.isArray(ctx.options) && ctx.options.length
      ? `Answer choices: ${ctx.options.join(" | ")}`
      : "";
  return [
    `Question: ${ctx.question}`,
    ctx.description ? `Context: ${ctx.description}` : "",
    choices,
    ctx.closesAt
      ? `Closes: ${new Date(ctx.closesAt).toLocaleDateString("en-US", {
          month: "long",
          day: "numeric",
          year: "numeric",
        })}`
      : "",
  ]
    .filter(Boolean)
    .join("\n");
}

function extractMessageText(message) {
  if (!message) return "";
  if (typeof message.content === "string") return message.content.trim();
  if (Array.isArray(message.content)) {
    return message.content
      .map((part) => (typeof part === "string" ? part : part?.text || ""))
      .join("")
      .trim();
  }
  return "";
}

function parseJsonReply(rawText) {
  const cleaned = String(rawText || "")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");

  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end === -1) {
    throw new Error("OpenRouter response did not contain valid JSON");
  }
  return JSON.parse(cleaned.slice(start, end + 1));
}

function normalizeRiskLevel(rawRisk) {
  return VALID_RISKS.includes(rawRisk) ? rawRisk : "Moderate";
}

async function callOpenRouterOnce(model, eventContext) {
  if (!config.OPENROUTER_API_KEY) {
    throw new Error("Missing OPENROUTER_API_KEY in config");
  }

  const today = new Date().toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });

  const res = await fetch(OPENROUTER_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.OPENROUTER_API_KEY}`,
      "HTTP-Referer": window.location.origin,
      "X-OpenRouter-Title": "Harvest Picks",
    },
    body: JSON.stringify({
      model,
      temperature: 0.6,
      max_tokens: 4096,
      reasoning: { effort: "low", exclude: true },
      messages: [
        {
          role: "system",
          content:
            `You are a concise, objective forecast analyst covering agriculture, politics, social trends, economics, and current affairs. Today's date is ${today}. ` +
            'Respond ONLY with a valid raw JSON object (no markdown, no explanation): {"brief": ["point 1", "point 2", "point 3"], "riskLevel": "Very Low" | "Low" | "Moderate" | "High" | "Very High"}. ' +
            "Rules for the 3 brief points: " +
            "1) Identify the event's domain from the question and tailor every point to its current timeframe and real-world drivers (e.g., harvest cycles, weather, and supply for agriculture; policy, legislation, polls, and geopolitics for politics; public mood, viral momentum, and demographics for social events; macro trends for economics). " +
            "2) Write in present tense as timely, actionable factors under 18 words each. " +
            "3) Never treat past years as current, and never invent fake prices, poll numbers, percentages, or unverified breaking news articles. " +
            "4) Every point must directly address the event's exact subject and help weigh the listed answer choices—never drift to unrelated topics. " +
            'Rules for riskLevel (measures prediction downside risk, volatility, and evidence weakness—NOT how easy it is to bet "No"): ' +
            '"Very Low" (strong, verified support and steady conditions), "Low" (favorable evidence with minor uncertainty), "Moderate" (mixed or balanced drivers), ' +
            '"High" (odds stacked against the question, weak evidence, tight margins, or sharp swings), "Very High" (unverified rumors, speculative/unlikely premise, heavy headwinds, or extreme volatility). ' +
            'Never output "Very Low" or "Low" when evidence is weak or stacked against the question.',
        },
        {
          role: "user",
          content: `As of ${today}, generate a timely 3-point research brief for users deciding on this forecast event:\n${eventContext}`,
        },
      ],
    }),
  });

  const data = await res.json().catch(() => ({}));

  if (!res.ok || data?.error) {
    console.error("OpenRouter error", res.status, data);
    const err = new Error(data?.error?.message || `OpenRouter HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }

  const choice = data?.choices?.[0];
  if (choice?.finish_reason === "error") {
    throw new Error(`OpenRouter provider error on ${data?.model || model}`);
  }

  const text = extractMessageText(choice?.message);
  if (!text) {
    console.warn("[ai-brief] Empty reply from model:", data?.model, choice?.finish_reason, data);
    throw new Error(`Empty OpenRouter response content (${data?.model || model})`);
  }

  return parseJsonReply(text);
}

async function callOpenRouter(model, eventContext) {
  let lastErr;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      return await callOpenRouterOnce(model, eventContext);
    } catch (err) {
      lastErr = err;
      // Don't retry auth errors or missing keys
      if (err?.status === 401 || err?.status === 402 || err?.status === 403) throw err;
      if (attempt < MAX_ATTEMPTS) {
        console.warn(`[ai-brief] Attempt ${attempt} failed, retrying OpenRouter...`, err.message);
      }
    }
  }
  throw lastErr;
}

export async function getBrief(eventId) {
  if (config.AI_BRIEF_MOCK) return mock.getBrief(eventId);
  const saved = loadStore()[eventId];
  if (saved && Array.isArray(saved.brief)) return saved;
  return mock.getBrief(eventId);
}

// question: { question, description, options, closesAt } from event-detail.js (a string still works)
export async function generateBrief(eventId, question) {
  if (config.AI_BRIEF_MOCK) return mock.generateBrief(eventId, question);

  const eventContext = describeEvent(question, eventId);
  const model = config.OPENROUTER_MODEL || "openrouter/free";

  try {
    if (isForcedFail()) throw new Error("Forced AI failure (?ai=fail)");

    const parsed = await callOpenRouter(model, eventContext);

    const lines = Array.isArray(parsed?.brief) ? parsed.brief.slice(0, 3) : [];
    if (!lines.length) throw new Error("Empty brief returned");

    const riskLevel = normalizeRiskLevel(parsed.riskLevel);

    const result = {
      eventId,
      status: "GENERATED",
      brief: lines,
      riskLevel,
      generatedAt: new Date().toISOString(),
    };

    saveBrief(eventId, result);
    return result;
  } catch (err) {
    if (isForcedFail()) {
      throw new Error("We couldn't generate the brief. You can still place a prediction.");
    }

    console.warn("[ai-brief] AI API connection failed, falling back to mock brief:", err);
    const fallback = await mock.generateBrief(eventId, question);
    saveBrief(eventId, fallback);
    return fallback;
  }
}