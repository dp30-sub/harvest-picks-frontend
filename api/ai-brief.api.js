import { config } from "../shared/js/config.js";
import * as mock from "./mocks/ai-brief.mock.js";

const STORAGE_KEY = "harvest_picks_ai_briefs";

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

// Turns the event into the text Gemini reads. A plain string (old callers) still works.
function describeEvent(ctx, eventId) {
  if (!ctx) return `Agricultural market forecast event: ${eventId}`;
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
      ? `Closes: ${new Date(ctx.closesAt).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}`
      : "",
  ]
    .filter(Boolean)
    .join("\n");
}

async function callGemini(model, eventContext) {
  if (!config.GEMINI_API_KEY) {
    throw new Error("Missing GEMINI_API_KEY in config");
  }

  const today = new Date().toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": config.GEMINI_API_KEY,
    },
    body: JSON.stringify({
      systemInstruction: {
        parts: [
          {
            text:
              `Today's date is ${today}. ` +
              'Respond ONLY with a valid JSON object: {"brief": ["point 1", "point 2", "point 3"], "sentimentScore": 0-100, "riskLevel": "Very Low" | "Low" | "Moderate" | "High" | "Very High"}. ' +
              "Rules for the 3 brief points: " +
              "1) Anchor every point to the current month and season (harvest cycles, planting windows, monsoon/typhoon risk, holiday demand, or import timing relevant right now). Also include current geopolitical events and news articles/ mention which only talks about the specific product/question/event using real world sources. Make sure to mention that topic at the ai brief " +
              "2) Write in present tense as timely, actionable market factors under 18 words each. " +
              "3) Never reference past years or invent fake specific prices, percentages, or breaking news you cannot verify. " +
              "4) Every point must be about the commodity and question the user gives, and must help weigh the listed answer choices. Never discuss other crops. " +
              "Rules for sentimentScore (integer 0 to 100): 0 = strongly bearish/unfavorable, 50 = truly split, 100 = strongly bullish/favorable. " +
              "Do NOT default to 50—lean toward whichever seasonal driver is stronger right now (e.g., holiday demand surge -> 65-85, peak harvest oversupply or storm damage -> 15-35). " +
              'Avoid defaulting to "Moderate". Pick riskLevel strictly by volatility: ' +
              '"Very Low" (locked-in trends), "Low" (stable seasonal patterns), "Moderate" (balanced factors), "High" (tight targets or weather/supply swings), "Very High" (extreme volatility or imminent storms).',
          },
        ],
      },
      contents: [
        {
          role: "user",
          parts: [
            {
              text: `As of ${today}, generate a timely 3-point market brief for farmers deciding on this forecast event:\n${eventContext}`,
            },
          ],
        },
      ],
      generationConfig: {
        temperature: 0.6,
        maxOutputTokens: 4096,
        thinkingConfig: { thinkingBudget: 0 },
        responseMimeType: "application/json",
        responseSchema: {
          type: "OBJECT",
          properties: {
            brief: {
              type: "ARRAY",
              items: { type: "STRING" },
            },
            sentimentScore: { type: "INTEGER" },
            riskLevel: {
              type: "STRING",
              enum: ["Very Low", "Low", "Moderate", "High", "Very High"],
            },
          },
          required: ["brief", "sentimentScore", "riskLevel"],
        },
      },
    }),
  });

  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    console.error("Gemini HTTP", res.status, errBody);
    const err = new Error(errBody?.error?.message || "Gemini request failed");
    err.status = res.status;
    throw err;
  }

  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error("Empty Gemini response content");
  return JSON.parse(text);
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

  try {
    if (isForcedFail()) throw new Error("Forced AI failure (?ai=fail)");

    const parsed = await callGemini("gemini-3.8-flash", eventContext);

    const lines = Array.isArray(parsed?.brief) ? parsed.brief.slice(0, 3) : [];
    if (!lines.length) throw new Error("Empty brief returned");

    const rawScore = Number(parsed.sentimentScore);
    const sentimentScore = Number.isFinite(rawScore)
      ? Math.max(0, Math.min(100, Math.round(rawScore)))
      : 50;
    const sentiment =
      sentimentScore >= 58 ? "Positive" : sentimentScore <= 42 ? "Negative" : "Mixed";

    const result = {
      eventId,
      status: "GENERATED",
      brief: lines,
      sentiment,
      sentimentScore,
      riskLevel: parsed.riskLevel || "Moderate",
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