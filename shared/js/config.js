// config.js: one place for settings.
const DEFAULTS = {
  API_BASE_URL: "http://localhost:3000",
  USE_MOCKS: true,
};

let local = {};
try {
  local = (await import("./config.local.js")).default ?? {};
} catch {
  // no local file: keep the defaults
}

export const config = { ...DEFAULTS, ...local };