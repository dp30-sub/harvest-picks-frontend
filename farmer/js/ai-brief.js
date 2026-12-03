import { getBrief, generateBrief } from "../../client-api/ai-brief.api.js";

const COOLDOWN_MS = 30 * 60 * 1000;
const HIGH_DEMAND_MSG =
  "AI market brief is experiencing high demand right now. Please try it again later.";

const RISK_META = {
  "very-low": {
    level: 1,
    label: "Very Low",
    hint: "Strong evidence and steady conditions.",
  },
  low: {
    level: 2,
    label: "Low",
    hint: "Favorable signals with mild uncertainty.",
  },
  moderate: {
    level: 3,
    label: "Moderate",
    hint: "Mixed drivers — weigh both sides carefully.",
  },
  high: {
    level: 4,
    label: "High",
    hint: "Weak support or sharp swings expected.",
  },
  "very-high": {
    level: 5,
    label: "Very High",
    hint: "Highly speculative or volatile — stake cautiously.",
  },
};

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

function triggerEnterFade(node) {
  if (!node) return;
  node.classList.remove("enter-fade");
  void node.offsetWidth;
  node.classList.add("enter-fade");
}

export async function mountAiBrief(eventId, question) {
  const root = document.getElementById("ai-brief-root");
  if (!root) return;

  const section = el("section", "card ai-brief enter-fade");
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
  const btn = el("button", "btn btn--primary ai-brief__btn tap-pill", "Generate brief");
  btn.type = "button";

  section.append(head, status, body, disclaimer, btn);
  root.replaceChildren(section);

  let busy = false;
  let cooldownTimer = null;
  let currentBrief = null;

  function syncCooldown(generatedAt) {
    clearTimeout(cooldownTimer);
    const ts = generatedAt ? new Date(generatedAt).getTime() : NaN;
    if (!Number.isFinite(ts)) {
      btn.disabled = false;
      btn.textContent = "Refresh brief";
      return;
    }

    const remaining = COOLDOWN_MS - (Date.now() - ts);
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
    const rawRisk = (data.riskLevel || "Moderate").trim();
    const riskSlug = rawRisk.toLowerCase().replace(/\s+/g, "-");
    const risk = RISK_META[riskSlug] || RISK_META.moderate;
    const normalizedSlug = RISK_META[riskSlug] ? riskSlug : "moderate";

    status.textContent = `Last generated ${formatShortDate(data.generatedAt)}`;

    const devLabel = el("p", "ai-brief__section-label", "RECENT DEVELOPMENTS");
    const ul = el("ul", "ai-brief__list");
    data.brief.forEach((point) => ul.append(el("li", "", point)));

    // Risk level visual box
    const riskBox = el("div", "ai-brief__risk-box");
    riskBox.dataset.risk = normalizedSlug;

    const riskRow = el("div", "ai-brief__metric-row ai-brief__risk-row");
    const riskPill = el(
      "span",
      `pill ai-brief__risk-pill ai-brief__risk-pill--${normalizedSlug}`,
      risk.label
    );
    riskRow.append(el("span", "ai-brief__section-label", "RISK LEVEL"), riskPill);

    // 5-segment severity meter
    const meter = el("div", "ai-brief__risk-meter");
    meter.setAttribute("role", "meter");
    meter.setAttribute("aria-label", `Risk level: ${risk.label}`);
    meter.setAttribute("aria-valuemin", "1");
    meter.setAttribute("aria-valuemax", "5");
    meter.setAttribute("aria-valuenow", String(risk.level));
    meter.setAttribute("aria-valuetext", risk.label);

    for (let i = 1; i <= 5; i++) {
      const seg = el(
        "span",
        i <= risk.level ? "ai-brief__risk-seg is-active" : "ai-brief__risk-seg"
      );
      meter.append(seg);
    }

    const riskFoot = el("div", "ai-brief__risk-foot");
    riskFoot.append(
      el("span", "ai-brief__risk-hint", risk.hint),
      el("span", "ai-brief__risk-step", `${risk.level}/5`)
    );

    riskBox.append(riskRow, meter, riskFoot);

    body.replaceChildren(devLabel, ul, riskBox);
    triggerEnterFade(body);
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
      btn.className = "btn btn--primary ai-brief__btn tap-pill";
      btn.textContent = "Generate brief";
    } else if (state === "generating") {
      clearTimeout(cooldownTimer);
      statusPill.textContent = "Generating…";
      statusPill.className = "pill ai-brief__pill ai-brief__pill--generating";
      status.textContent = "";
      const loading = el("p", "text-muted ai-brief__loading", "Loading…");
      body.replaceChildren(loading);
      body.setAttribute("aria-busy", "true");
      triggerEnterFade(body);
      btn.textContent = "Generating…";
    } else if (state === "failed") {
      clearTimeout(cooldownTimer);
      statusPill.textContent = "Unavailable";
      statusPill.className = "pill ai-brief__pill ai-brief__pill--error";
      btn.className = "btn btn--outline ai-brief__btn tap-pill";
      const message = data?.message || HIGH_DEMAND_MSG;

      if (currentBrief) {
        renderGenerated(currentBrief);
        status.textContent = `${message} Showing your previous brief.`;
        const ts = currentBrief.generatedAt ? new Date(currentBrief.generatedAt).getTime() : NaN;
        if (Number.isFinite(ts) && COOLDOWN_MS - (Date.now() - ts) > 0) {
          syncCooldown(currentBrief.generatedAt);
        } else {
          btn.disabled = false;
          btn.textContent = "Try again";
        }
      } else {
        status.textContent = "";
        const err = el("div", "errbox");
        err.append(
          el("p", "errbox__title", "High demand right now"),
          el("p", "errbox__sub", message)
        );
        body.replaceChildren(err);
        triggerEnterFade(body);
        btn.disabled = false;
        btn.textContent = "Try again";
      }
    } else {
      currentBrief = data;
      statusPill.textContent = "Generated";
      statusPill.className = "pill ai-brief__pill ai-brief__pill--generated";
      btn.className = "btn btn--outline ai-brief__btn tap-pill";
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

  try {
    const saved = await getBrief(eventId);
    if (saved?.status === "GENERATED" && Array.isArray(saved.brief) && saved.brief.length) {
      show("generated", saved);
    } else {
      show("idle");
    }
  } catch {
    show("idle");
  }
}