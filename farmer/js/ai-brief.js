import { getBrief, generateBrief } from "../../api/ai-brief.api.js";

const COOLDOWN_MS = 30 * 60 * 1000;

function el(tag, className, text) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined) n.textContent = text;
  return n;
}

const formatShortDate = (iso) => {
  try {
    return new Date(iso).toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return "";
  }
};

const skeletonLines = () =>
  [1, 2, 3].map((n) => el("div", `skeleton ai-brief__line ai-brief__line--${n}`));

export async function mountAiBrief(eventId, question) {
  const root = document.getElementById("ai-brief-root");
  if (!root) return;

  const section = el("section", "card ai-brief");
  section.setAttribute("aria-labelledby", "ai-title");

  const head = el("div", "ai-brief__head");
  const titleWrap = el("div", "ai-brief__title-wrap");
  const aiBadge = el("span", "ai-brief__ai-tag", "AI");
  const title = el("h2", "ai-brief__title", "AI market brief");
  title.id = "ai-title";
  titleWrap.append(aiBadge, title);

  const statusPill = el("span", "pill ai-brief__pill", "Ready");
  head.append(titleWrap, statusPill);

  const body = el("div", "ai-brief__body");
  const status = el("p", "text-muted ai-brief__status");
  status.setAttribute("aria-live", "polite");

  const disclaimer = el("p", "ai-brief__disclaimer", "AI analysis is informational, not a guarantee.");
  const btn = el("button", "btn btn--primary ai-brief__btn", "Generate brief");
  btn.type = "button";

  section.append(head, status, body, disclaimer, btn);
  root.replaceChildren(section);

  let busy = false;
  let cooldownTimer = null;
  let currentBrief = null;

  function syncCooldown(generatedAt) {
    clearTimeout(cooldownTimer);
    if (!generatedAt) return;

    const remaining = COOLDOWN_MS - (Date.now() - new Date(generatedAt).getTime());
    if (remaining > 0) {
      const totalSecs = Math.ceil(remaining / 1000);
      const mins = String(Math.floor(totalSecs / 60)).padStart(2, "0");
      const secs = String(totalSecs % 60).padStart(2, "0");
      btn.disabled = true;
      btn.textContent = `Refresh available in ${mins}:${secs}`;
      cooldownTimer = setTimeout(() => syncCooldown(generatedAt), 1000);
    } else {
      btn.disabled = false;
      btn.textContent = "Refresh brief";
    }
  }

  function renderGenerated(data) {
    const sentiment = data.sentiment || "Mixed";
    const riskLevel = data.riskLevel || "Moderate";

    status.textContent = `Last generated ${formatShortDate(data.generatedAt)}`;

    const devLabel = el("p", "ai-brief__section-label", "RECENT DEVELOPMENTS");
    const ul = el("ul", "ai-brief__list");
    data.brief.forEach((point) => ul.append(el("li", "", point)));

    const sentRow = el("div", "ai-brief__metric-row");
    sentRow.append(
      el("span", "ai-brief__section-label", "MARKET SENTIMENT"),
      el("strong", "ai-brief__metric-value", sentiment)
    );

    const bar = el("div", "ai-brief__sentiment-bar");
    bar.dataset.sentiment = sentiment.toLowerCase();
    const marker = el("span", "ai-brief__sentiment-marker");

    const fallbackScore = sentiment === "Positive" ? 80 : sentiment === "Negative" ? 20 : 50;
    const score = Number.isFinite(data.sentimentScore) ? data.sentimentScore : fallbackScore;
    marker.style.left = `${95 - (score / 100) * 90}%`;

    bar.append(marker);

    const riskRow = el("div", "ai-brief__metric-row ai-brief__risk-row");
    const riskSlug = riskLevel.toLowerCase().replace(/\s+/g, "-");
    const riskPill = el(
      "span",
      `pill ai-brief__risk-pill ai-brief__risk-pill--${riskSlug}`,
      riskLevel
    );
    riskRow.append(el("span", "ai-brief__section-label", "RISK LEVEL"), riskPill);

    body.replaceChildren(devLabel, ul, sentRow, bar, riskRow);
  }

  function show(state, data) {
    section.dataset.state = state;
    body.removeAttribute("aria-busy");
    btn.disabled = state === "generating";
    disclaimer.hidden = state !== "generated" && !(state === "failed" && currentBrief);

    if (state === "idle") {
      clearTimeout(cooldownTimer);
      statusPill.textContent = "Ready";
      statusPill.className = "pill ai-brief__pill";
      status.textContent = "";
      const empty = el("div", "empty-box");
      empty.append(
        el("p", "errbox__title", "No brief yet"),
        el("p", "errbox__sub", "Press Generate brief to create a summary from today's events.")
      );
      body.replaceChildren(empty);
      btn.className = "btn btn--primary ai-brief__btn";
      btn.textContent = "Generate brief";
    } else if (state === "generating") {
      clearTimeout(cooldownTimer);
      statusPill.textContent = "Generating…";
      statusPill.className = "pill ai-brief__pill";
      status.textContent = "Analyzing market signals…";
      body.replaceChildren(...skeletonLines());
      body.setAttribute("aria-busy", "true");
      btn.textContent = "Generating…";
    } else if (state === "failed") {
      clearTimeout(cooldownTimer);
      statusPill.textContent = "Unavailable";
      statusPill.className = "pill ai-brief__pill ai-brief__pill--error";
      if (currentBrief) {
        renderGenerated(currentBrief);
        status.textContent = data?.message || "Couldn't refresh. Showing previous brief.";
      } else {
        status.textContent = "";
        const err = el("div", "errbox");
        err.append(
          el("p", "errbox__title", "Couldn't reach the server"),
          el("p", "errbox__sub", data?.message || "Your request didn't go through.")
        );
        body.replaceChildren(err);
      }
      btn.className = "btn btn--outline ai-brief__btn";
      btn.textContent = "Try again";
    } else {
      currentBrief = data;
      statusPill.textContent = "Generated";
      statusPill.className = "pill ai-brief__pill ai-brief__pill--generated";
      btn.className = "btn btn--outline ai-brief__btn";
      renderGenerated(data);
      syncCooldown(data.generatedAt);
    }
  }

  async function generate() {
    if (busy) return;
    busy = true;
    show("generating");
    try {
      const q = typeof question === "function" ? question() : question;
      show("generated", await generateBrief(eventId, q));
    } catch (err) {
      show("failed", err);
    }
    busy = false;
  }

  btn.addEventListener("click", generate);
  show("idle");
}