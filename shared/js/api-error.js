// api-error.js: one error type for everything the backend (or the network) can refuse.
export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = "ApiError";
    this.status = status; // HTTP status, 0 = never reached the server
    this.code = code;     // use this for logic: "INSUFFICIENT_FUNDS"
    this.details = details; // list of { path, message } or an object
  }
}