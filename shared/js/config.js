// config.js: one place for settings.
const DEFAULTS = {
  API_BASE_URL: "https://harvest-picks-backend.onrender.com",
  USE_MOCKS: false,
  AI_BRIEF_MOCK: false,
};

let local = {};
try {
  // Optional local overrides (gitignored): shared/js/config.local.js
  const mod = await import("./config.local.js");
  local = mod.default ?? mod;
} catch {
  // no local file: keep the defaults
}

export const config = { ...DEFAULTS, ...local}; 