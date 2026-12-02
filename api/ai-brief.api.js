import { config } from "../shared/js/config.js";
import * as mock from "./mocks/ai-brief.mock.js";

const STORAGE_KEY = "harvest_picks_ai_briefs";
const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const GDELT_URL = "https://api.gdeltproject.org/api/v2/doc/doc";
const WIKI_URL = "https://en.wikipedia.org/w/api.php";
const WIKI_TL_URL = "https://tl.wikipedia.org/w/api.php";
const HN_URL = "https://hn.algolia.com/api/v1/search_by_date";
const OPEN_METEO_URL = "https://api.open-meteo.com/v1/forecast";
const COINGECKO_SEARCH_URL = "https://api.coingecko.com/api/v3/search";
const COINGECKO_MARKETS_URL = "https://api.coingecko.com/api/v3/coins/markets";

// Free keyless RSS bridges for Google News (failed ones are skipped for the session)
const deadBridges = new Set();

const VALID_RISKS = ["Very Low", "Low", "Moderate", "High", "Very High"];
const MAX_ATTEMPTS = 3;

// ---- Freshness settings --------------------------------------------------
const DAY_MS = 24 * 60 * 60 * 1000;
const CACHE_TTL_MS = 30 * 60 * 1000; // a saved brief is "fresh" for 30 minutes
const PRIMARY_WINDOW_DAYS = 7; // first choice: news from the last week
const FALLBACK_WINDOW_DAYS = 30; // only used if the first window is nearly empty
const MIN_FRESH_ITEMS = 3; // below this, evidence is considered thin
const MAX_NEWS_ITEMS = 10;

const DEFAULT_COORDS = { lat: 13.7565, lon: 121.0583, place: "Batangas / PH" };

const STOP_WORDS = new Set([
  "when", "what", "where", "who", "why", "how", "which", "many", "much", "will",
  "would", "could", "should", "does", "did", "can", "are", "was", "were", "the",
  "and", "for", "with", "from", "that", "this", "these", "those", "into", "about",
  "over", "under", "before", "after", "during", "between", "next", "year", "month",
  "week", "today", "his", "her", "their", "its", "have", "has", "had", "not", "yes",
  "reach", "exceed", "hit", "reveal", "revealed", "happen", "become", "stay",
  "released", "release", "get", "make", "price", "prices", "trillion", "billion",
  "million", "pesos", "peso", "dollars", "percent",
]);

// ---- Storage -------------------------------------------------------------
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

// ---- Fetch helpers -------------------------------------------------------
async function fetchJsonWithTimeout(url, timeoutMs = 4000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal, cache: "no-store" });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// ---- Date helpers --------------------------------------------------------
function ageInDays(date, now = Date.now()) {
  return (now - date.getTime()) / DAY_MS;
}

function ageLabel(date, now = Date.now()) {
  const hours = (now - date.getTime()) / (60 * 60 * 1000);
  if (hours < 1) return "just now";
  if (hours < 24) return `${Math.round(hours)}h ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? "1 day ago" : `${days} days ago`;
}

// GDELT format: 20261130T123000Z
function parseGdeltDate(seen) {
  if (!seen || seen.length < 8) return null;
  const iso = `${seen.slice(0, 4)}-${seen.slice(4, 6)}-${seen.slice(6, 8)}T${
    seen.length >= 15 ? `${seen.slice(9, 11)}:${seen.slice(11, 13)}:${seen.slice(13, 15)}` : "00:00:00"
  }Z`;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

// ---- Event description ---------------------------------------------------
function describeEvent(ctx, eventId) {
  if (!ctx) return `Forecast event: ${eventId}`;
  if (typeof ctx === "string") return `Question: ${ctx}`;

  const choices =
    Array.isArray(ctx.options) && ctx.options.length
      ? `Answer choices: ${ctx.options.join(" | ")}`
      : "";

  let closes = "";
  if (ctx.closesAt) {
    const closeDate = new Date(ctx.closesAt);
    if (!Number.isNaN(closeDate.getTime())) {
      const daysLeft = Math.ceil((closeDate.getTime() - Date.now()) / DAY_MS);
      closes =
        `Closes: ${closeDate.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}` +
        (daysLeft >= 0 ? ` (${daysLeft} day${daysLeft === 1 ? "" : "s"} left)` : " (already closed)");
    }
  }

  return [
    `Question: ${ctx.question}`,
    ctx.description ? `Context: ${ctx.description}` : "",
    choices,
    closes,
  ]
    .filter(Boolean)
    .join("\n");
}

// ---- Keyword extraction --------------------------------------------------
function singularize(word) {
  if (word.length > 4 && word.endsWith("ies")) return word.slice(0, -3) + "y";
  if (word.length > 4 && word.endsWith("s") && !word.endsWith("ss")) return word.slice(0, -1);
  return word;
}

function extractSearchKeywords(ctx) {
  const raw = typeof ctx === "string" ? ctx : ctx?.question || "";
  const seen = new Set();
  const result = [];

  for (const token of raw
    .replace(/['’]s\b/gi, "")
    .replace(/[^a-zA-Z0-9\s]/g, " ")
    .split(/\s+/)) {
    if (!token) continue;
    if (/^20\d{2}$/.test(token)) continue;
    if (/^\d+$/.test(token) && token.length > 2) continue;

    const lower = token.toLowerCase();
    if (STOP_WORDS.has(lower)) continue;

    const clean = /^\d+$/.test(token) ? token : singularize(token);
    if (clean.length <= 2 && !/^\d+$/.test(clean)) continue;

    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(clean);
    }
  }
  return result;
}

function isPhilippinesTopic(text) {
  return /\b(philippines|philippine|pinoy|filipino|manila|cebu|davao|batangas|nasugbu|luzon|visayas|mindanao|bsp|peso|php|pogo|nfa|da|pbb|big brother|kapamilya|kapuso|showtime|eat bulaga|binibining|pba|uaap|pvl|btr|treasury)\b/i.test(
    text
  );
}

// ---- News sources (each returns [{title, date, source, origin}]) ---------
function parseRssItems(xmlText, maxItems = 12) {
  if (!xmlText || typeof DOMParser === "undefined") return [];
  try {
    const doc = new DOMParser().parseFromString(xmlText, "application/xml");
    if (doc.querySelector("parsererror")) return [];
    return Array.from(doc.querySelectorAll("item"))
      .slice(0, maxItems)
      .map((el) => {
        const pubDate = el.querySelector("pubDate")?.textContent || "";
        const date = pubDate ? new Date(pubDate) : null;
        return {
          title: (el.querySelector("title")?.textContent || "").replace(/\s+/g, " ").trim(),
          date: date && !Number.isNaN(date.getTime()) ? date : null,
          source: el.querySelector("source")?.textContent || "news",
          origin: "google",
        };
      })
      .filter((i) => i.title && i.date);
  } catch {
    return [];
  }
}

async function fetchViaRss2Json(rssUrl) {
  if (deadBridges.has("rss2json")) return [];
  const data = await fetchJsonWithTimeout(
    `https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent(rssUrl)}`,
    3800
  );
  if (data?.status !== "ok" || !Array.isArray(data.items)) {
    deadBridges.add("rss2json");
    return [];
  }
  return data.items
    .map((item) => {
      const rawDate = item.pubDate ? item.pubDate.replace(" ", "T") + "Z" : "";
      const date = rawDate ? new Date(rawDate) : null;
      const title = String(item.title || "").replace(/\s+/g, " ").trim();
      const dashIdx = title.lastIndexOf(" - ");
      return {
        title: dashIdx > 0 ? title.slice(0, dashIdx) : title,
        date: date && !Number.isNaN(date.getTime()) ? date : null,
        source: dashIdx > 0 ? title.slice(dashIdx + 3) : "news",
        origin: "google",
      };
    })
    .filter((i) => i.title && i.date);
}

async function fetchViaAllOrigins(rssUrl) {
  if (deadBridges.has("allorigins")) return [];
  const data = await fetchJsonWithTimeout(
    `https://api.allorigins.win/get?url=${encodeURIComponent(rssUrl)}`,
    3800
  );
  const items = parseRssItems(data?.contents || "");
  if (!items.length && !data?.contents) deadBridges.add("allorigins");
  return items;
}

async function fetchGoogleNews(keywords, phTopic, windowDays) {
  if (!keywords.length) return [];

  const geo = phTopic ? "hl=en-PH&gl=PH&ceid=PH:en" : "hl=en-US&gl=US&ceid=US:en";
  // "when:Nd" is Google News' own recency operator; no year is needed in the query.
  const queries = [
    `${keywords.slice(0, 4).join(" ")} when:${windowDays}d`,
    `${keywords.slice(0, 2).join(" ")} when:${windowDays}d`,
  ];

  for (const q of queries) {
    const rssUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&${geo}`;
    const fromJson = await fetchViaRss2Json(rssUrl);
    if (fromJson.length) return fromJson;

    const fromOrigins = await fetchViaAllOrigins(rssUrl);
    if (fromOrigins.length) return fromOrigins;
  }
  return [];
}

async function fetchGdelt(keywords, phTopic, windowDays) {
  const queryTerms = keywords.filter((w) => w.length > 2).slice(0, 3);
  if (!queryTerms.length) return [];

  const phBoost =
    phTopic && !queryTerms.some((w) => /^philippine/i.test(w)) ? " (Philippines OR Manila)" : "";
  const query = `(${queryTerms.join(" ")})${phBoost} sourcelang:english`;
  const url =
    `${GDELT_URL}?query=${encodeURIComponent(query)}` +
    `&mode=ArtList&maxrecords=15&timespan=${windowDays}d&sort=DateDesc&format=json`;

  const data = await fetchJsonWithTimeout(url, 3500);
  const articles = Array.isArray(data?.articles) ? data.articles : [];
  return articles
    .map((a) => ({
      title: String(a.title || "").replace(/\s+/g, " ").trim(),
      date: parseGdeltDate(a.seendate),
      source: a.domain || "news",
      origin: "gdelt",
    }))
    .filter((i) => i.title && i.date);
}

async function fetchNewsItems(keywords, phTopic, windowDays) {
  const [google, gdelt] = await Promise.all([
    fetchGoogleNews(keywords, phTopic, windowDays),
    fetchGdelt(keywords, phTopic, windowDays),
  ]);
  return [...google, ...gdelt];
}

function cleanNews(items, maxAgeDays) {
  const now = Date.now();
  const seen = new Set();
  return items
    .filter((i) => i.date && ageInDays(i.date, now) <= maxAgeDays && ageInDays(i.date, now) >= -1)
    .sort((a, b) => b.date - a.date)
    .filter((i) => {
      const key = i.title.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 60);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, MAX_NEWS_ITEMS);
}

async function fetchFreshNews(keywords, phTopic) {
  let items = cleanNews(await fetchNewsItems(keywords, phTopic, PRIMARY_WINDOW_DAYS), PRIMARY_WINDOW_DAYS);
  let windowUsed = PRIMARY_WINDOW_DAYS;

  if (items.length < MIN_FRESH_ITEMS) {
    const wider = cleanNews(
      await fetchNewsItems(keywords, phTopic, FALLBACK_WINDOW_DAYS),
      FALLBACK_WINDOW_DAYS
    );
    if (wider.length > items.length) {
      items = wider;
      windowUsed = FALLBACK_WINDOW_DAYS;
    }
  }
  return { items, windowUsed };
}

// ---- Secondary sources ---------------------------------------------------
async function fetchHackerNews(keywords) {
  const query = keywords.slice(0, 4).join(" ");
  if (!query) return "";

  const since = Math.floor((Date.now() - FALLBACK_WINDOW_DAYS * DAY_MS) / 1000);
  const url =
    `${HN_URL}?query=${encodeURIComponent(query)}&tags=story&hitsPerPage=5` +
    `&numericFilters=created_at_i>${since}`;
  const data = await fetchJsonWithTimeout(url, 2500);
  const hits = Array.isArray(data?.hits) ? data.hits : [];

  return hits
    .filter((h) => h?.title && h.created_at)
    .slice(0, 5)
    .map((h) => `- [${ageLabel(new Date(h.created_at))}] ${h.title} (${h.points ?? 0} pts)`)
    .join("\n");
}

async function fetchWikiWithFreshness(baseUrl, query, limit = 2, chars = 1600) {
  if (!query) return "";
  const url =
    `${baseUrl}?action=query&generator=search&gsrsearch=${encodeURIComponent(query)}` +
    `&gsrlimit=${limit}&prop=extracts|revisions&rvprop=timestamp&explaintext=1&exchars=${chars}&format=json&origin=*`;

  const data = await fetchJsonWithTimeout(url, 3500);
  const pages = Object.values(data?.query?.pages || {})
    .filter((p) => p?.extract)
    .sort((a, b) => (a.index ?? 99) - (b.index ?? 99));

  return pages
    .slice(0, limit)
    .map((p) => {
      const ts = p.revisions?.[0]?.timestamp;
      const edited = ts ? ageLabel(new Date(ts)) : "unknown age";
      return `- [${p.title} | last updated ${edited}]: ${p.extract.replace(/\s+/g, " ").trim()}`;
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
      `- Live now (${DEFAULT_COORDS.place}): ${cur.temperature_2m}°C, rain ${cur.rain ?? 0} mm, wind ${cur.wind_speed_10m} km/h`
    );
  }
  if (Array.isArray(daily?.precipitation_sum)) {
    const rain7d = daily.precipitation_sum.reduce((s, v) => s + (Number(v) || 0), 0).toFixed(1);
    lines.push(`- Next 7-day forecast precipitation sum: ${rain7d} mm`);
  }
  return lines.join("\n");
}

async function fetchCryptoContext(keywords, text) {
  if (!/\b(crypto|bitcoin|btc|ethereum|eth|solana|sol|token|coin|market cap)\b/i.test(text)) {
    return "";
  }

  const candidate =
    keywords.find((w) => !/^(price|coin|crypto|token|market|cap)$/i.test(w)) || "bitcoin";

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

  return `- ${coin.name} (${String(coin.symbol || "").toUpperCase()}): $${coin.current_price} USD (24h: ${chg24h}, 7d: ${chg7d}) [live]`;
}

// ---- Build grounding -----------------------------------------------------
async function fetchLiveContext(ctx) {
  const keywords = extractSearchKeywords(ctx);
  if (!keywords.length) return { text: "", freshCount: 0, newestAgeDays: null };

  const fullText =
    typeof ctx === "string" ? ctx : [ctx?.question, ctx?.description].filter(Boolean).join(" ");
  const phTopic = isPhilippinesTopic(fullText);
  const wikiQuery = keywords.slice(0, 4).join(" ");

  const [news, hn, wiki, wikiTl, weather, crypto] = await Promise.all([
    fetchFreshNews(keywords, phTopic),
    fetchHackerNews(keywords),
    fetchWikiWithFreshness(WIKI_URL, wikiQuery, 2, 1600),
    phTopic ? fetchWikiWithFreshness(WIKI_TL_URL, wikiQuery, 1, 900) : Promise.resolve(""),
    fetchWeatherContext(fullText),
    fetchCryptoContext(keywords, fullText),
  ]);

  const now = Date.now();
  const newsLines = news.items.map(
    (i) => `- [${ageLabel(i.date, now)} | ${i.date.toISOString().slice(0, 10)}] ${i.title} (${i.source})`
  );

  const sections = [
    newsLines.length
      ? `NEWS REPORTS (newest first, last ${news.windowUsed} days only):\n${newsLines.join("\n")}`
      : "",
    weather ? `LIVE WEATHER DATA:\n${weather}` : "",
    crypto ? `LIVE MARKET DATA:\n${crypto}` : "",
    hn ? `TECH & COMMUNITY DISCUSSIONS (last 30 days):\n${hn}` : "",
    wiki
      ? `BACKGROUND REFERENCE (may be outdated; NEVER override newer news with this):\n${wiki}`
      : "",
    wikiTl ? `LOCAL BACKGROUND REFERENCE (may be outdated):\n${wikiTl}` : "",
  ].filter(Boolean);

  const freshCount = news.items.length + (weather ? 1 : 0) + (crypto ? 1 : 0);
  const newestAgeDays = news.items.length ? ageInDays(news.items[0].date, now) : null;

  console.info("[ai-brief] Live grounding:", {
    keywords,
    phTopic,
    newsItems: news.items.length,
    windowUsed: news.windowUsed,
    newestAgeDays: newestAgeDays?.toFixed?.(1),
    hn: Boolean(hn),
    wiki: Boolean(wiki),
    weather: Boolean(weather),
    crypto: Boolean(crypto),
  });

  return { text: sections.join("\n\n"), freshCount, newestAgeDays };
}

// ---- Third-person enforcement -------------------------------------------
// Briefs must read as "Sources say that ..." and never as "I think ...".
const FIRST_PERSON_CAPS = /\b(I|I'm|I've|I'd|I'll)\b/; // case-sensitive so it never hits "i" in other contexts
const FIRST_PERSON_WORDS = /\b(my|mine|we|we're|we've|our|ours)\b/i; // "US" (United States) is deliberately NOT matched
const ATTRIBUTION =
  /^(sources|reports|current coverage|available data|coverage|data|analysts|early reports|latest reports)\b/i;
const COMMON_STARTERS = /^(the|a|an|it|this|that|there|these|those|they|he|she)\b/i;

function toThirdPerson(line) {
  let out = line
    .replace(/\bI (think|believe|expect|predict|feel|guess|reckon|see)\b,?\s*(that )?/g, "Sources say that ")
    .replace(/\b(in my (view|opinion)|personally|my take is)\b[,:]?\s*/gi, "")
    .trim();

  // Add attribution if the model skipped it
  if (!ATTRIBUTION.test(out)) {
    // Only lowercase common starters so proper nouns (e.g. "Gilas") stay intact
    const body = COMMON_STARTERS.test(out) ? out.charAt(0).toLowerCase() + out.slice(1) : out;
    out = `Sources say that ${body}`;
  }
  return out.charAt(0).toUpperCase() + out.slice(1);
}

function isThirdPerson(line) {
  return ATTRIBUTION.test(line) && !FIRST_PERSON_CAPS.test(line) && !FIRST_PERSON_WORDS.test(line);
}

// ---- OpenRouter ----------------------------------------------------------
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
  const parsed = JSON.parse(cleaned.slice(start, end + 1));

  const lines = Array.isArray(parsed?.brief)
    ? parsed.brief
        .filter((l) => typeof l === "string" && l.trim())
        .map((l) => toThirdPerson(l.trim()))
    : [];
  if (lines.length < 3) throw new Error("Model returned fewer than 3 valid brief points");

  // Still first-person after cleanup: throw so callOpenRouter retries
  if (!lines.every(isThirdPerson)) {
    throw new Error("Brief was not written in third person");
  }

  return { brief: lines.slice(0, 3), riskLevel: parsed.riskLevel };
}

function normalizeRiskLevel(rawRisk, evidenceThin) {
  let risk = VALID_RISKS.includes(rawRisk) ? rawRisk : "Moderate";
  // Thin or stale evidence can never produce a "safe" rating.
  if (evidenceThin && VALID_RISKS.indexOf(risk) < VALID_RISKS.indexOf("High")) {
    risk = "High";
  }
  return risk;
}

async function callOpenRouterOnce(model, eventContext, live) {
  if (!config.OPENROUTER_API_KEY) {
    throw new Error("Missing OPENROUTER_API_KEY in config");
  }

  const now = new Date();
  const currentYear = now.getFullYear();
  const today = now.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
  const evidenceThin = live.freshCount < MIN_FRESH_ITEMS;

  const groundingBlock = live.text
    ? `\n\nSOURCES RETRIEVED ${today} (each item shows its age; newer always beats older):\n${live.text}` +
      (evidenceThin
        ? `\n\nEVIDENCE WARNING: only ${live.freshCount} fresh source(s) found. Say plainly that evidence is thin and keep the stance cautious.`
        : "")
    : `\n\nNO FRESH SOURCES WERE FOUND. Do not rely on memory of past events or numbers. Write cautious points such as "Sources do not yet confirm..." that openly say current evidence is missing, and set riskLevel to "High" or "Very High".`;

  const body = {
    model,
    temperature: 0.3,
    max_tokens: 4096,
    reasoning: { effort: "medium", exclude: true },
    messages: [
      {
        role: "system",
        content:
          `You are a decisive, evidence-driven forecast brief writer covering Philippine and global events (economy, politics, agriculture, entertainment, gaming, tech, crypto). Right now it is ${today}. ` +
          'Respond ONLY with a valid raw JSON object (no markdown, no explanation): {"brief": ["point 1", "point 2", "point 3"], "riskLevel": "Very Low" | "Low" | "Moderate" | "High" | "Very High"}. ' +
          "Rules for the 3 brief points: " +
          "1) VOICE: write every point in the THIRD PERSON, as what the sources say. NEVER use first person or personal opinion words: no 'I', 'my', 'we', 'our', 'I think', 'I believe', 'in my view'. " +
          "Start each point with an attribution such as 'Sources say that...', 'Reports indicate that...', 'Current coverage suggests that...', or 'Available data points to...'. " +
          "State the outcome directly, e.g. 'Sources say that Team A will win' or 'Reports indicate that prices will keep rising', not 'I think it will be Team A'. " +
          "If the sources disagree or say nothing, write 'Sources are split on...' or 'Sources do not yet confirm...'. " +
          "2) Anchor every point strictly in what the provided sources show. Never invent facts, numbers, dates, or quotes, and never fill gaps from your own memory or training data. " +
          "3) FRESHNESS: the newest source wins any conflict. Treat anything older than 7 days as possibly outdated, and anything from before " +
          `${currentYear} as history, never as current reality. If the latest source contradicts an older one, follow the latest. ` +
          "4) If the sources do not actually answer the question, say so in the point instead of guessing. " +
          "5) Consider the closing date and days left: if little time remains, weigh the latest developments more heavily. " +
          "6) NEVER name specific platforms, websites, or databases (do NOT say Wikipedia, Google News, GDELT, Hacker News, Reddit, Open-Meteo, CoinGecko, or 'edits'). Attribute generically with phrases like 'Sources say', 'Reports indicate', 'Current coverage suggests', or 'Available data points to'. " +
          "7) Keep each point under 25 words, in present or future tense, and make it a clear call on which outcome the sources favor. " +
          'Rules for riskLevel (measures prediction downside risk, volatility, and evidence weakness, NOT how easy it is to bet "No"): ' +
          '"Very Low" (strong, fresh, verified support), "Low" (favorable fresh evidence with minor uncertainty), "Moderate" (mixed or balanced drivers), ' +
          '"High" (odds stacked against the question, weak or stale evidence, tight margins, or swing risk), "Very High" (unverified rumors, speculative premise, heavy headwinds, or extreme volatility).',
      },
      {
        role: "user",
        content: `Today is ${today}. Write a 3-point brief in the third person ("Sources say...") on what the sources below indicate for this forecast event:\n${eventContext}${groundingBlock}`,
      },
    ],
  };

  // Optional: let OpenRouter add its own live web search on top of our sources.
  // Set OPENROUTER_WEB_SEARCH: true in config (adds per-request cost).
  if (config.OPENROUTER_WEB_SEARCH) {
    body.plugins = [{ id: "web", max_results: 5 }];
  }

  const res = await fetch(OPENROUTER_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.OPENROUTER_API_KEY}`,
      "HTTP-Referer": window.location.origin,
      "X-OpenRouter-Title": "Harvest Picks",
    },
    body: JSON.stringify(body),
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

  return { ...parseJsonReply(text), evidenceThin };
}

async function callOpenRouter(model, eventContext, live) {
  let lastErr;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      return await callOpenRouterOnce(model, eventContext, live);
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

// ---- Public API ----------------------------------------------------------
export async function getBrief(eventId) {
  if (config.AI_BRIEF_MOCK) return mock.getBrief(eventId);

  const saved = loadStore()[eventId];
  if (saved && Array.isArray(saved.brief)) {
    const age = saved.generatedAt ? Date.now() - new Date(saved.generatedAt).getTime() : Infinity;
    // UI should call generateBrief() again when isStale is true.
    return { ...saved, isStale: !(age < CACHE_TTL_MS) };
  }
  return mock.getBrief(eventId);
}

// question: { question, description, options, closesAt } from event-detail.js (a string still works)
export async function generateBrief(eventId, question) {
  if (config.AI_BRIEF_MOCK) return mock.generateBrief(eventId, question);

  const eventContext = describeEvent(question, eventId);
  const model = config.OPENROUTER_MODEL || "openrouter/free";

  try {
    if (isForcedFail()) throw new Error("Forced AI failure (?ai=fail)");

    const live = await fetchLiveContext(question);
    const parsed = await callOpenRouter(model, eventContext, live);

    const result = {
      eventId,
      status: "GENERATED",
      brief: parsed.brief,
      riskLevel: normalizeRiskLevel(parsed.riskLevel, parsed.evidenceThin),
      evidence: {
        freshSources: live.freshCount,
        newestSourceAgeDays: live.newestAgeDays === null ? null : Number(live.newestAgeDays.toFixed(1)),
        thin: parsed.evidenceThin,
      },
      generatedAt: new Date().toISOString(),
      isStale: false,
    };

    saveBrief(eventId, result);
    return result;
  } catch (err) {
    if (isForcedFail()) {
      throw new Error("We couldn't generate the brief. You can still place a prediction.");
    }

    console.warn("[ai-brief] AI API connection failed, falling back to mock brief:", err);
    // Do NOT cache the mock: otherwise it would be served as a "real" brief forever.
    const fallback = await mock.generateBrief(eventId, question);
    return { ...fallback, isFallback: true };
  }
}