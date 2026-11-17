// ai-brief.js: the four states of wireframes 11a to 11d, built inside #ai-brief-root.
import { getBrief, generateBrief } from "../../api/ai-brief.api.js";
import { formatDateTime } from "../../shared/js/format.js";

function el(tag, className, text) {
  const n = document.createElement(tag);
  if (className) n.className = className;
  if (text !== undefined) n.textContent = text; // textContent only
  return n;
}

// Three shimmering placeholder lines (reuses .skeleton from components.css)
const skeletonLines = () => [1, 2, 3].map((n) => el("div", `skeleton ai-brief__line ai-brief__line--${n}`));

export async function mountAiBrief(eventId) {
  const root = document.getElementById("ai-brief-root");
  if (!root) return;

  const section = el("section", "card ai-brief");
  section.setAttribute("aria-labelledby", "ai-title");
  const title = el("h2", "label", "AI brief");
  title.id = "ai-title";
  const head = el("div", "ai-brief__head");
  head.append(title, el("span", "pill pill--warning", "Simulated")); // always labelled
  const text = el("div", "ai-brief__text");
  const status = el("p", "text-muted");
  status.setAttribute("aria-live", "polite");
  const btn = el("button", "btn btn--outline", "Generate brief");
  btn.type = "button";
  section.append(head, text, status, btn);
  root.replaceChildren(section);

  let busy = false;

  function show(state, data) {
    section.dataset.state = state;
    text.removeAttribute("aria-busy");
    btn.disabled = state === "generating";
    if (state === "idle") {
      text.replaceChildren();
      status.textContent = "No brief yet. Generate a short summary of this event.";
      btn.textContent = "Generate brief";
    } else if (state === "generating") {
      text.replaceChildren(...skeletonLines());
      text.setAttribute("aria-busy", "true");
      status.textContent = "Generating…";
      btn.textContent = "Generating…";
    } else if (state === "failed") {
      text.replaceChildren(); // remove the skeleton
      status.textContent = data?.message || "The brief could not be generated.";
      btn.textContent = "Try again";
    } else {
      text.replaceChildren(...data.brief.map((t) => el("p", "", t)));
      status.textContent = `Simulated · generated ${formatDateTime(data.generatedAt)}`;
      btn.textContent = "Regenerate";
    }
  }

  async function generate() {
    if (busy) return; // double-click guard
    busy = true;
    show("generating");
    try {
      show("generated", await generateBrief(eventId));
    } catch (err) {
      show("failed", err);
    }
    busy = false;
  }

  btn.addEventListener("click", generate);

  // Starting state comes from getBrief. If reading fails, fall back to "not generated".
  try {
    const saved = await getBrief(eventId);
    show(saved?.status === "GENERATED" ? "generated" : "idle", saved);
  } catch {
    show("idle");
  }
}