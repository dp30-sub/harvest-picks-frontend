import { config } from "../shared/js/config.js";
import * as mock from "./mocks/ai-brief.mock.js";

const STORAGE_KEY = "harvest_picks_ai_briefs";
const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const WIKI_URL = "https://en.wikipedia.org/w/api.php";
const WIKI_TL_URL = "https://tl.wikipedia.org/w/api.php";
const WIKINEWS_URL = "https://en.wikinews.org/w/api.php";
const GDELT_URL = "https://api.gdeltproject.org/api/v2/doc/doc";
const REDDIT_SEARCH_URL = "https://www.reddit.com/search.json";
const HN_URL = "https://hn.algolia.com/api/v1/search_by_date";
const OPEN_METEO_URL = "https://api.open-meteo.com/v1/forecast";
const WORLD_BANK_PH_URL = "https://api.worldbank.org/v2/country/PHL/indicator";
const COINGECKO_SEARCH_URL = "https://api.coingecko.com/api/v3/search";
const COINGECKO_MARKETS_URL = "https://api.coingecko.com/api/v3/coins/markets";

const VALID_RISKS = ["Very Low", "Low", "Moderate", "High", "Very High"];
const MAX_ATTEMPTS = 3;

const DEFAULT_COORDS = { lat: 13.7565, lon: 121.0583, place: "Batangas / PH" };

const STOP_WORDS = new Set([
  "when", "what", "where", "who", "why", "how", "which", "will", "would", "could",
  "should", "does", "did", "can", "are", "was", "were", "the", "and", "for", "with",
  "from", "that", "this", "these", "those", "into", "about", "over", "under", "before",
  "after", "during", "between", "next", "year", "month", "week", "today", "his", "her",
  "their", "its", "have", "has", "had", "not", "yes", "reach", "exceed", "hit", "reveal",
  "happen", "become", "stay", "released", "release", "get", "make", "price", "prices",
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

async function fetchJsonWithTimeout(url, timeoutMs = 3000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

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
      if (/^\d+$/.test(w)) return true;
      return w.length > 2 && !STOP_WORDS.has(w.toLowerCase());
    });
}

function isPhilippinesTopic(text) {
  return /\b(philippines|philippine|pinoy|filipino|manila|cebu|davao|batangas|nasugbu|luzon|visayas|mindanao|bsp|peso|php|pogo|nfa|da|pbb|big brother|kapamilya|kapuso|showtime|eat bulaga|binibining|pba|uaap|pvl)\b/i.test(
    text
  );
}

function formatGdeltDate(seen) {
  if (!seen || seen.length < 8) return "recent";
  return `${seen.slice(0, 4)}-${seen.slice(4, 6)}-${seen.slice(6, 8)}`;
}

async function fetchMediaWikiSummary(baseUrl, query, limit = 2, chars = 1500) {
  if (!query) return "";
  const url =
    `${baseUrl}?action=query&generator=search&gsrsearch=${encodeURIComponent(query)}` +
    `&gsrlimit=${limit}&prop=extracts&explaintext=1&exchars=${chars}&format=json&origin=*`;

  const data = await fetchJsonWithTimeout(url, 3200);
  const pages = Object.values(data?.query?.pages || {})
    .filter((p) => p?.extract)
    .sort((a, b) => (a.index ?? 99) - (b.index ?? 99));

  if (!pages.length) return "";
  return pages
    .slice(0, limit)
    .map((p) => `- ${p.title}: ${p.extract.replace(/\s+/g, " ").trim()}`)
    .join("\n");
}

async function fetchGdeltHeadlines(keywords, phTopic = false) {
  const queryTerms = keywords.filter((w) => w.length > 2).slice(0, 3);
  if (!queryTerms.length) return "";

  const phBoost = phTopic ? " (Philippines OR Pinoy OR Manila)" : "";
  const query = `(${queryTerms.join(" ")})${phBoost} sourcelang:english`;
  const url =
    `${GDELT_URL}?query=${encodeURIComponent(query)}` +
    `&mode=ArtList&maxrecords=6&timespan=14d&sort=DateDesc&format=json`;

  const data = await fetchJsonWithTimeout(url, 3000);
  const articles = Array.isArray(data?.articles) ? data.articles : [];
  if (!articles.length) return "";

  return articles
    .slice(0, 6)
    .map((a) => `- [${formatGdeltDate(a.seendate)}] ${a.title} (${a.domain || "news"})`)
    .join("\n");
}

async function fetchRedditDiscussions(keywords) {
  const query = keywords.slice(0, 4).join(" ");
  if (!query) return "";

  const url = `${REDDIT_SEARCH_URL}?q=${encodeURIComponent(query)}&sort=new&t=month&limit=5`;
  const data = await fetchJsonWithTimeout(url, 2800);
  const posts = Array.isArray(data?.data?.children) ? data.data.children : [];
  if (!posts.length) return "";

  return posts
    .map((item) => item?.data)
    .filter((p) => p?.title && !p.over_18)
    .slice(0, 5)
    .map((p) => {
      const date = p.created_utc
        ? new Date(p.created_utc * 1000).toISOString().slice(0, 10)
        : "recent";
      return `- [${date}] r/${p.subreddit}: ${p.title} (${p.score ?? 0} pts)`;
    })
    .join("\n");
}

async function fetchHackerNews(keywords) {
  const query = keywords.slice(0, 4).join(" ");
  if (!query) return "";

  const url = `${HN_URL}?query=${encodeURIComponent(query)}&tags=story&hitsPerPage=6`;
  const data = await fetchJsonWithTimeout(url, 2500);
  const hits = Array.isArray(data?.hits) ? data.hits : [];
  if (!hits.length) return "";

  return hits
    .filter((h) => h?.title)
    .slice(0, 6)
    .map((h) => {
      const date = h.created_at ? h.created_at.slice(0, 10) : "recent";
      return `- [${date}] ${h.title} (${h.points ?? 0} pts)`;
    })
    .join("\n");
}

async function fetchWeatherContext(text) {
  if (!/\b(weather|rain|rainfall|typhoon|bagyo|storm|flood|drought|crop|crops|harvest|climate|heat)\b/i.test(text)) {
    return "";
  }

  const url =
    `${OPEN_METEO_URL}?latitude=${DEFAULT_COORDS.lat}&longitude=${DEFAULT_COORDS.lon}` +
    `&current=temperature_2m,precipitation,rain,wind_speed_10m` +
    `&daily=precipitation_sum,temperature_2m_max,temperature_2m_min&forecast_days=7&timezone=auto`;

  const data = await fetchJsonWithTimeout(url, 2500);
  const cur = data?.current;
  const daily = data?.daily;
  if (!cur && !daily) return "";

  const lines = [];
  if (cur) {
    lines.push(
      `- Current (${DEFAULT_COORDS.place}): ${cur.temperature_2m}°C, rain ${cur.rain ?? 0} mm, wind ${cur.wind_speed_10m} km/h`
    );
  }
  if (Array.isArray(daily?.precipitation_sum)) {
    const rain7d = daily.precipitation_sum
      .reduce((sum, v) => sum + (Number(v) || 0), 0)
      .toFixed(1);
    lines.push(`- Next 7-day forecast precipitation sum: ${rain7d} mm`);
  }
  return lines.join("\n");
}

async function fetchWorldBankPhContext(text) {
  if (!/\b(economy|economic|gdp|inflation|cpi|trade|export|import|growth|agriculture|agric|philippines|ph)\b/i.test(text)) {
    return "";
  }

  const indicators = [
    { code: "NY.GDP.MKTP.KD.ZG", label: "PH GDP growth (%)" },
    { code: "FP.CPI.TOTL.ZG", label: "PH inflation CPI (%)" },
  ];

  const results = await Promise.all(
    indicators.map(async ({ code, label }) => {
      const url = `${WORLD_BANK_PH_URL}/${code}?format=json&per_page=3`;
      const data = await fetchJsonWithTimeout(url, 2500);
      const rows = Array.isArray(data?.[1]) ? data[1] : [];
      const latest = rows.find((r) => r?.value !== null && r?.value !== undefined);
      if (!latest) return "";
      return `- ${label} (${latest.date}): ${Number(latest.value).toFixed(2)}%`;
    })
  );

  return results.filter(Boolean).join("\n");
}

async function fetchCryptoContext(keywords, text) {
  if (!/\b(crypto|bitcoin|btc|ethereum|eth|solana|sol|token|coin|market cap)\b/i.test(text)) {
    return "";
  }

  const candidate = keywords.find(
    (w) => !/^(price|coin|crypto|token|market|cap)$/i.test(w)
  ) || "bitcoin";

  const searchData = await fetchJsonWithTimeout(
    `${COINGECKO_SEARCH_URL}?query=${encodeURIComponent(candidate)}`,
    2500
  );
  const coinId = searchData?.coins?.[0]?.id || "bitcoin";

  const marketData = await fetchJsonWithTimeout(
    `${COINGECKO_MARKETS_URL}?vs_currency=usd&ids=${encodeURIComponent(coinId)}&price_change_percentage=24h,7d`,
    2500
  );
  const coin = Array.isArray(marketData) ? marketData[0] : null;
  if (!coin) return "";

  const chg24h = Number.isFinite(coin.price_change_percentage_24h)
    ? `${coin.price_change_percentage_24h.toFixed(2)}%`
    : "n/a";
  const chg7d = Number.isFinite(coin.price_change_percentage_7d_in_currency)
    ? `${coin.price_change_percentage_7d_in_currency.toFixed(2)}%`
    : "n/a";

  return `- ${coin.name} (${String(coin.symbol || "").toUpperCase()}): $${coin.current_price} USD (24h: ${chg24h}, 7d: ${chg7d})`;
}

async function fetchLiveContext(ctx) {
  const keywords = extractKeywords(ctx);
  if (!keywords.length) return "";

  const fullText = typeof ctx === "string"
    ? ctx
    : [ctx?.question, ctx?.description].filter(Boolean).join(" ");
  const phTopic = isPhilippinesTopic(fullText);
  const query = keywords.slice(0, 5).join(" ");

  const [wiki, wikiTl, wikinews, gdelt, reddit, hn, weather, worldBankPh, crypto] =
    await Promise.all([
      fetchMediaWikiSummary(WIKI_URL, query, 2, 1500),
      phTopic ? fetchMediaWikiSummary(WIKI_TL_URL, query, 2, 1000) : Promise.resolve(""),
      fetchMediaWikiSummary(WIKINEWS_URL, query, 2, 1000),
      fetchGdeltHeadlines(keywords, phTopic),
      fetchRedditDiscussions(keywords),
      fetchHackerNews(keywords),
      fetchWeatherContext(fullText),
      fetchWorldBankPhContext(fullText),
      fetchCryptoContext(keywords, fullText),
    ]);

  const sections = [
    gdelt ? `GDELT RECENT HEADLINES (${phTopic ? "PH-boosted, " : ""}last 14d, newest first):\n${gdelt}` : "",
    reddit ? `REDDIT DISCUSSIONS (recent threads):\n${reddit}` : "",
    hn ? `HACKER NEWS (recent stories):\n${hn}` : "",
    wikinews ? `WIKINEWS:\n${wikinews}` : "",
    wiki ? `WIKIPEDIA (EN):\n${wiki}` : "",
    wikiTl ? `WIKIPEDIA (TL):\n${wikiTl}` : "",
    weather ? `OPEN-METEO WEATHER:\n${weather}` : "",
    worldBankPh ? `WORLD BANK PHILIPPINES INDICATORS:\n${worldBankPh}` : "",
    crypto ? `COINGECKO MARKET DATA:\n${crypto}` : "",
  ].filter(Boolean);

  const combined = sections.join("\n\n");
  console.info("[ai-brief] Live grounding sources:", sections.length, { keywords, phTopic });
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
    ? `\n\nLIVE GROUNDING DATA (retrieved ${today} — prioritize newest items over older memory):\n${liveContext}`
    : `\n\nNo live items were retrieved; rely strictly on general structural factors valid after ${today} and NEVER cite ${currentYear - 1} or earlier as upcoming.`;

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
            `You are a concise, objective forecast analyst covering agriculture, politics, entertainment, reality TV, gaming, tech, crypto, economics, and current affairs (both Philippine and global). Today's date is ${today}. ` +
            'Respond ONLY with a valid raw JSON object (no markdown, no explanation): {"brief": ["point 1", "point 2", "point 3"], "riskLevel": "Very Low" | "Low" | "Moderate" | "High" | "Very High"}. ' +
            "Rules for the 3 brief points: " +
            "1) Lead with the freshest developments from LIVE GROUNDING DATA (newest headlines/posts first) rather than stale background facts. " +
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