// format.js: display only. No money math: the backend decides every number.
const points = new Intl.NumberFormat("en-PH");
const dateTime = new Intl.DateTimeFormat("en-PH", { dateStyle: "medium", timeStyle: "short" });
const date = new Intl.DateTimeFormat("en-PH", { dateStyle: "medium" });

export const formatPoints = (n) => `${points.format(n)} AP`;

// quantity and rates arrive as strings: show them exactly as received.
export const formatQuantity = (value, unit) => (unit ? `${value} ${unit}` : String(value));
export const formatRate = (value, unit) => `${value} AP per ${unit}`;

export const formatDateTime = (iso) => dateTime.format(new Date(iso));
export const formatDate = (iso) => date.format(new Date(iso));