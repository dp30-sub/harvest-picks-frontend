// shared/js/item-media.js: item icon/asset mapping synced via item.description metadata tags
// (keeps POST/PATCH /api/products/items payloads strictly contract-compliant).
export const IMAGE_STORAGE_KEY = "hp_mod_item_images_v1";

export const SHOP_IMAGE_PRESETS = [
  { key: "", slug: "", label: "Auto (by category / fallback)" },
  { key: "../shared/assets/shop/grains.svg", slug: "grains", label: "Grains / Rice / Corn" },
  { key: "../shared/assets/shop/vegetables.svg", slug: "vegetables", label: "Vegetables" },
  { key: "../shared/assets/shop/fruits.svg", slug: "fruits", label: "Fruits" },
  { key: "../shared/assets/shop/seeds.svg", slug: "seeds", label: "Seeds & Seedlings" },
  { key: "../shared/assets/shop/fertilizer.svg", slug: "fertilizer", label: "Fertilizer & Soil" },
  { key: "../shared/assets/shop/tools.svg", slug: "tools", label: "Farming Tools" },
];

const CATEGORY_DEFAULT_ASSET = {
  grains: "../shared/assets/shop/grains.svg",
  vegetables: "../shared/assets/shop/vegetables.svg",
  fruits: "../shared/assets/shop/fruits.svg",
  seeds: "../shared/assets/shop/seeds.svg",
  fertilizer: "../shared/assets/shop/fertilizer.svg",
  tools: "../shared/assets/shop/tools.svg",
};

export const FALLBACK_ASSET = "../shared/assets/shop/fallback.svg";

const SLUG_TO_ASSET = new Map(
  SHOP_IMAGE_PRESETS.filter((p) => p.slug).map((p) => [p.slug, p.key]),
);
const ASSET_TO_SLUG = new Map(
  SHOP_IMAGE_PRESETS.filter((p) => p.key).map((p) => [p.key, p.slug]),
);
const ALLOWED_KEYS = new Set(SHOP_IMAGE_PRESETS.map((p) => p.key).filter(Boolean));
const ICON_TAG_RE = /\s*\[icon:([a-z0-9-]+)\]\s*/gi;

function normalizeAssetPath(src) {
  if (typeof src !== "string") return "";
  const normalized = src.startsWith("../assets/shop/")
    ? src.replace("../assets/shop/", "../shared/assets/shop/")
    : src;
  return ALLOWED_KEYS.has(normalized) ? normalized : "";
}

/** Removes any `[icon:...]` metadata tag from a product description before display/search. */
export function stripItemMeta(description) {
  return String(description ?? "").replace(ICON_TAG_RE, " ").trim();
}

/** Extracts the icon slug (e.g. "vegetables") embedded in `description`, or "" if none. */
export function extractIconSlug(description) {
  const match = String(description ?? "").match(/\[icon:([a-z0-9-]+)\]/i);
  if (!match) return "";
  const slug = match[1].toLowerCase();
  return SLUG_TO_ASSET.has(slug) ? slug : "";
}

/** Extracts the preset asset path embedded in `description`, or "" if none. */
export function extractIconAsset(description) {
  const slug = extractIconSlug(description);
  return slug ? SLUG_TO_ASSET.get(slug) || "" : "";
}

/** Encodes a clean description + optional preset asset path into a contract-valid `description` string. */
export function encodeItemDescription(cleanDescription, presetAssetPath = "") {
  const base = stripItemMeta(cleanDescription);
  const normalized = normalizeAssetPath(presetAssetPath);
  const slug = normalized ? ASSET_TO_SLUG.get(normalized) : "";
  if (!slug) return base;
  return base ? `${base} [icon:${slug}]` : `[icon:${slug}]`;
}

export function loadImageMap() {
  try {
    const raw = localStorage.getItem(IMAGE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    const clean = {};
    for (const [id, val] of Object.entries(parsed)) {
      const path = normalizeAssetPath(val);
      if (path) clean[id] = path;
    }
    return clean;
  } catch {
    return {};
  }
}

export function saveImageMap(map) {
  try {
    localStorage.setItem(IMAGE_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

// Resolves: backend-synced description tag -> localStorage override -> category asset -> fallback asset
export function resolveItemImage(item, categoryKey = "", imageMap = loadImageMap()) {
  const fromBackend = extractIconAsset(item?.description);
  if (fromBackend) return fromBackend;

  const saved = item?.id ? normalizeAssetPath(imageMap[item.id]) : "";
  if (saved) return saved;

  if (categoryKey && CATEGORY_DEFAULT_ASSET[categoryKey]) {
    return CATEGORY_DEFAULT_ASSET[categoryKey];
  }
  return FALLBACK_ASSET;
}