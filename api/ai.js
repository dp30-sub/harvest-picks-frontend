const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const MAX_MESSAGES_LENGTH = 60000;

export default async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({
      error: { code: "METHOD_NOT_ALLOWED", message: "Use POST for AI requests." },
    });
  }

  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    console.error("[api/ai] OPENROUTER_API_KEY is not configured");
    return res.status(503).json({
      error: { code: "AI_NOT_CONFIGURED", message: "AI Brief is temporarily unavailable." },
    });
  }

  const messages = req.body?.messages;
  const validMessages =
    Array.isArray(messages) &&
    messages.length === 2 &&
    messages[0]?.role === "system" &&
    messages[1]?.role === "user" &&
    messages.every((message) => typeof message.content === "string");

  const totalLength = validMessages
    ? messages.reduce((total, message) => total + message.content.length, 0)
    : 0;

  if (!validMessages || totalLength > MAX_MESSAGES_LENGTH) {
    return res.status(400).json({
      error: { code: "INVALID_AI_REQUEST", message: "The AI Brief request is invalid or too large." },
    });
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);

  try {
    const upstream = await fetch(OPENROUTER_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
        "HTTP-Referer":
          process.env.APP_URL ||
          (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "https://vercel.com"),
        "X-OpenRouter-Title": "Harvest Picks",
      },
      body: JSON.stringify({
        model: process.env.OPENROUTER_MODEL || "openrouter/free",
        temperature: 0.3,
        max_tokens: 4096,
        reasoning: { effort: "medium", exclude: true },
        messages,
      }),
      signal: controller.signal,
    });

    const data = await upstream.json().catch(() => null);
    if (!upstream.ok || data?.error || !data?.choices?.length) {
      console.error("[api/ai] OpenRouter request failed", { status: upstream.status });
      const status = [401, 402, 403, 429].includes(upstream.status) ? upstream.status : 502;
      return res.status(status).json({
        error: {
          code: "AI_PROVIDER_ERROR",
          message: "AI Brief could not be generated right now.",
        },
      });
    }

    return res.status(200).json(data);
  } catch (error) {
    const timedOut = error?.name === "AbortError";
    console.error("[api/ai] OpenRouter connection failed", { timedOut });
    return res.status(timedOut ? 504 : 502).json({
      error: {
        code: timedOut ? "AI_TIMEOUT" : "AI_PROVIDER_ERROR",
        message: "AI Brief could not be generated right now.",
      },
    });
  } finally {
    clearTimeout(timeout);
  }
}
