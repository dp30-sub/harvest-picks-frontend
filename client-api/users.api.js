// users.api.js: every /api/users call. Pages import from here, never from http.js.
import { get, post, patch } from "../shared/js/http.js";

// auth: false -> a wrong password (401) must not trigger the session-expired logout.
export const login = (name, password) =>
  post("/api/users/login", { body: { name, password }, auth: false });

export const getMe = () => get("/api/users/me");

export const register = (name, password) =>
  post("/api/users/register", { body: { name, password }, auth: false });


export const updateMe = (fields) => patch("/api/users/me", { body: fields });