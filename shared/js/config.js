// config.js: one place for settings.
const DEFAULTS = { API_BASE_URL: "http://localhost:3000", USE_MOCKS: true, AI_BRIEF_MOCK: true };

let local = {};
try {
  local = (await import("./config.local.js")).default ?? {};
} catch {
  // no local file: keep the defaults
}

export const config = { ...DEFAULTS, ...local, AI_BRIEF_MOCK: true }; // pinned until a backend endpoint exists