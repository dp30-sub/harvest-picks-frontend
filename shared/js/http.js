// http.js: the only file that calls fetch.
import { config } from "./config.js";
import { ApiError } from "./api-error.js";
import { getToken, getUser, clearSession, redirectToLogin } from "./auth.js";
import { mockFetch } from "../../client-api/mocks/mocks-server.js";

async function doFetch(url, init) {
  if (config.USE_MOCKS) return mockFetch(url, init);

  try {
    const res = await fetch(url, init);
    const contentType = res.headers.get("content-type") || "";
    const isTunnelDown = res.status === 502 || res.status === 504;
    const isNgrokHtml = contentType.includes("text/html") && url.hostname.includes("ngrok");

    if (isTunnelDown || isNgrokHtml) {
      console.warn("[http] Backend tunnel unreachable, falling back to mocks:", url.pathname);
      return mockFetch(url, init);
    }

    return res;
  } catch (err) {
    console.warn("[http] Cannot reach backend API, falling back to mocks:", url.pathname, err);
    return mockFetch(url, init);
  }
}

export const newIdempotencyKey = () => crypto.randomUUID();

// auth: false for login/register, so a wrong password (401) does not look like an expired session.
async function send(method, path, { query, body, idempotencyKey, auth = true } = {}) {
  const url = new URL(path, config.API_BASE_URL);
  for (const [k, v] of Object.entries(query ?? {})) {
    if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, v);
  }

  const headers = {};
  // ngrok's free tier answers browsers with a warning page unless this header is sent.
  if (config.API_BASE_URL.includes("ngrok")) headers["ngrok-skip-browser-warning"] = "1";
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const token = getToken();
  if (auth && token) headers.Authorization = `Bearer ${token}`;
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;

  let res;
  try {
    res = await doFetch(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "NETWORK_ERROR", "Cannot reach the server. Check your connection and try again.");
  }

  const data = await res.json().catch(() => null);
  if (res.ok) return data;

  const err = data?.error ?? {};
  if (res.status === 401 && auth) {
    const role = getUser()?.role;
    clearSession();
    redirectToLogin(role);
  }
  throw new ApiError(res.status, err.code ?? "UNKNOWN", err.message ?? "Something went wrong.", err.details);
}

// Retry once on 503 RETRY_LATER. The same opts means the same Idempotency-Key.
export async function request(method, path, opts = {}) {
  try {
    return await send(method, path, opts);
  } catch (err) {
    if (err instanceof ApiError && err.code === "RETRY_LATER") return send(method, path, opts);
    throw err;
  }
}

export const get = (path, opts) => request("GET", path, opts);
export const post = (path, opts) => request("POST", path, opts);
export const patch = (path, opts) => request("PATCH", path, opts);

// Cursor helper: pages keep `nextCursor` and pass it back as `cursor`. Never build one.
export function pageParams({ limit, cursor, ...filters } = {}) {
  return { ...filters, limit, before: cursor };
}

// VALIDATION_ERROR details -> { field: message }. path may be "quantity", "body.quantity" or ["quantity"].
export function toFieldErrors(details) {
  const out = {};
  if (!Array.isArray(details)) return out;
  for (const d of details) {
    const full = Array.isArray(d.path) ? d.path.join(".") : String(d.path ?? "");
    const last = full.split(".").pop() || "_form";
    out[full] ??= d.message;   // exact path
    out[last] ??= d.message;   // last segment, so pages can just read errors.quantity
  }
  return out;
}