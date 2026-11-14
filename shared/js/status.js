// shared/js/status.js: display labels for backend statuses. Never colour alone: the pill always has text.
// short = table label (wireframe 03), long = details label (wireframe 04).
export const DEPOSIT_STATUS = {
  PENDING: { short: "Pending", long: "Pending verification", cls: "pill--warning" },
  APPROVED: { short: "Approved", long: "Approved", cls: "pill--success" },
  REJECTED: { short: "Rejected", long: "Rejected", cls: "pill--error" },
};

export function depositPill(status, { long = false } = {}) {
  const s = DEPOSIT_STATUS[status] ?? { short: status, long: status, cls: "" };
  const el = document.createElement("span");
  el.className = `pill ${s.cls}`;
  el.textContent = long ? s.long : s.short;
  return el;
}

export const ORDER_STATUS = {
  PENDING_DELIVERY: { short: "For delivery", cls: "pill--warning" },
  DELIVERED: { short: "Delivered", cls: "pill--success" },
};

export function orderPill(status) {
  const s = ORDER_STATUS[status] ?? { short: status, cls: "" };
  const el = document.createElement("span");
  el.className = `pill ${s.cls}`;
  el.textContent = s.short; // the pill always carries text
  return el;
}

// Moderator screens only get opaque ids. Show a short form, keep the full id in a title attribute.
export const shortId = (id) => String(id).slice(0, 8).toUpperCase();