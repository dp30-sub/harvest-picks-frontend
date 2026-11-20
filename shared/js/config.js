// config.js: one place for settings.
const DEFAULTS = {
  API_BASE_URL: "http://localhost:3000",
  USE_MOCKS: true,
  AI_BRIEF_MOCK: true,
};

let local = {};
try {
  // Optional local overrides (gitignored): shared/js/config.local.js
  // ({ ... } = await import("./config.local.js"));
} catch {
  // no local file: keep the defaults
}

export const config = { ...DEFAULTS, ...local, AI_BRIEF_MOCK: true }; // pinned while no AI backend exists