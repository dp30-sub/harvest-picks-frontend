import { config } from "../shared/js/config.js";
import * as mock from "./mocks/ai-brief.mock.js";

const STORAGE_KEY = "harvest_picks_ai_briefs";
const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const WIKI_URL = "https://en.wikipedia.org/w/api.php";
const GDELT_URL = "https://api.gdeltproject.org/api/v2/doc/doc";
const VALID_RISKS = ["Very Low", "Low", "Moderate", "High", "Very High"];
const MAX_ATTEMPTS = 3;

const STOP_WORDS = new Set([
  "when", "what", "where", "who", "why", "how", "which", "will", "would", "could",
  "should", "does", "did", "can", "are", "was", "were", "the", "and", "for", "with",
  "from", "that", "this", "these", "those", "into", "about", "over", "under", "before",
  "after", "during", "between", "next", "year", "month", "week", "today", "his", "her",
  "their", "its", "have", "has", "had", "not", "yes", "reach", "exceed", "hit", "reveal",
  "happen", "become", "stay", "released", "release", "get", "make",
]);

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

function extractKeywords(ctx) {
  const raw = typeof ctx === "string" ? ctx : ctx?.question || "";
  return raw
    .replace(/[^a-zA-Z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => {
      if (!w) return false;
      if (/^\d+$/.test(w)) return true; // keep numbers like "6" in "GTA 6"
      return w.length > 2 && !STOP_WORDS.has(w.toLowerCase());
    });
}

function formatGdeltDate(seen) {
  if (!seen || seen.length < 8) return "recent";
  return `${seen.slice(0, 4)}-${seen.slice(4, 6)}-${seen.slice(6, 8)}`;
}

async function fetchWikiContext(keywords) {
  const query = keywords.slice(0, 5).join(" ");
  if (!query) return "";

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);

  try {
    const url =
      `${WIKI_URL}?action=query&generator=search&gsrsearch=${encodeURIComponent(query)}` +
      `&gsrlimit=2&prop=extracts&exintro=1&explaintext=1&exchars=750&format=json&origin=*`;

    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return "";

    const data = await res.json();
    const pages = Object.values(data?.query?.pages || {})
      .filter((p) => p?.extract)
      .sort((a, b) => (a.index ?? 99) - (b.index ?? 99));

    if (!pages.length) return "";
    return pages
      .slice(0, 2)
      .map((p) => `- ${p.title}: ${p.extract.replace(/\s+/g, " ").trim()}`)
      .join("\n");
  } catch {
    return "";
  } finally {
    clearTimeout(timer);
  }
}

async function fetchGdeltHeadlines(keywords) {
  const queryTerms = keywords.filter((w) => w.length > 2).slice(0, 4);
  if (!queryTerms.length) return "";

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);

  try {
    const query = `(${queryTerms.join(" ")}) sourcelang:english`;
    const url =
      `${GDELT_URL}?query=${encodeURIComponent(query)}` +
      `&mode=ArtList&maxrecords=5&timespan=60d&sort=HybridRel&format=json`;

    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return "";

    const data = await res.json();
    const articles = Array.isArray(data?.articles) ? data.articles : [];
    if (!articles.length) return "";

    return articles
      .slice(0, 5)
      .map((a) => `- [${formatGdeltDate(a.seendate)}] ${a.title} (${a.domain || "news"})`)
      .join("\n");
  } catch {
    return "";
  } finally {
    clearTimeout(timer);
  }
}

async function fetchLiveContext(ctx) {
  const keywords = extractKeywords(ctx);
  if (!keywords.length) return "";

  const [wiki, news] = await Promise.all([
    fetchWikiContext(keywords),
    fetchGdeltHeadlines(keywords),
  ]);

  const blocks = [];
  if (wiki) blocks.push(`UP-TO-DATE REFERENCE SUMMARIES:\n${wiki}`);
  if (news) blocks.push(`RECENT NEWS HEADLINES:\n${news}`);

  const combined = blocks.join("\n\n");
  console.info("[ai-brief] Live grounding:", combined ? "loaded" : "none", { keywords });
  return combined;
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

async function callOpenRouterOnce(model, eventContext, liveContext) {
  if (!config.OPENROUTER_API_KEY) {
    throw new Error("Missing OPENROUTER_API_KEY in config");
  }

  const now = new Date();
  const currentYear = now.getFullYear();
  const today = now.toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });

  const groundingBlock = liveContext
    ? `\n\nLIVE GROUNDING DATA (retrieved ${today} — trust this over your training memory):\n${liveContext}`
    : `\n\nNo live articles were retrieved; rely strictly on general structural factors valid after ${today} and NEVER cite ${currentYear - 1} or earlier as upcoming.`;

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
      temperature: 0.4,
      max_tokens: 4096,
      reasoning: { effort: "low", exclude: true },
      messages: [
        {
          role: "system",
          content:
            `You are a concise, objective forecast analyst covering agriculture, politics, gaming, tech, social trends, and economics. Today's date is ${today}. ` +
            'Respond ONLY with a valid raw JSON object (no markdown, no explanation): {"brief": ["point 1", "point 2", "point 3"], "riskLevel": "Very Low" | "Low" | "Moderate" | "High" | "Very High"}. ' +
            "Rules for the 3 brief points: " +
            `1) Trust the LIVE GROUNDING DATA over your own memory. Extract exact current dates, delays, or statuses from it when present. ` +
            `2) Today is ${today}. Any date before ${today} (including ${currentYear - 1} or earlier) is ALREADY IN THE PAST—NEVER describe past years or passed months as upcoming, future, or "unconfirmed". ` +
            "3) Write in present tense as timely, actionable factors under 20 words each, directly helping weigh the listed answer choices. " +
            "4) Never invent fake dates, prices, poll numbers, or percentages. " +
            'Rules for riskLevel (measures prediction downside risk, volatility, and evidence weakness—NOT how easy it is to bet "No"): ' +
            '"Very Low" (strong, verified support and steady conditions), "Low" (favorable evidence with minor uncertainty), "Moderate" (mixed or balanced drivers), ' +
            '"High" (odds stacked against the question, weak evidence, tight margins, or delay/swing risk), "Very High" (unverified rumors, speculative/unlikely premise, heavy headwinds, or extreme volatility).',
        },
        {
          role: "user",
          content: `As of ${today}, generate a timely 3-point research brief for users deciding on this forecast event:\n${eventContext}${groundingBlock}`,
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

async function callOpenRouter(model, eventContext, liveContext) {
  let lastErr;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      return await callOpenRouterOnce(model, eventContext, liveContext);
    } catch (err) {
      lastErr = err;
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

    const liveContext = await fetchLiveContext(question);
    const parsed = await callOpenRouter(model, eventContext, liveContext);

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