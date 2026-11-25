// shared/js/item-media.js: client-side item image/asset mapping (keeps API payloads strictly contract-compliant).
export const IMAGE_STORAGE_KEY = "hp_mod_item_images_v1";

export const SHOP_IMAGE_PRESETS = [
  { key: "", label: "Auto (by category / fallback)" },
  { key: "../shared/assets/shop/grains.svg", label: "Grains / Rice / Corn" },
  { key: "../shared/assets/shop/vegetables.svg", label: "Vegetables" },
  { key: "../shared/assets/shop/fruits.svg", label: "Fruits" },
  { key: "../shared/assets/shop/seeds.svg", label: "Seeds & Seedlings" },
  { key: "../shared/assets/shop/fertilizer.svg", label: "Fertilizer & Soil" },
  { key: "../shared/assets/shop/tools.svg", label: "Farming Tools" },
];

const CATEGORY_DEFAULT_ASSET = {
  grains: "../shared/assets/shop/grains.svg",
  vegetables: "../shared/assets/shop/vegetables.svg",
  fruits: "../shared/assets/shop/fruits.svg",
  seeds: "../shared/assets/shop/seeds.svg",
};

export const FALLBACK_ASSET = "../shared/assets/shop/fallback.svg";

function normalizeAssetPath(src) {
  if (typeof src !== "string") return "";
  if (src.startsWith("../assets/shop/")) {
    return src.replace("../assets/shop/", "../shared/assets/shop/");
  }
  return src;
}

export function loadImageMap() {
  try {
    const raw = localStorage.getItem(IMAGE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    const normalized = {};
    for (const [id, val] of Object.entries(parsed)) {
      normalized[id] = normalizeAssetPath(val);
    }
    return normalized;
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

// Resolves explicit moderator choice -> category asset -> fallback asset
export function resolveItemImage(item, categoryKey = "", imageMap = loadImageMap()) {
  const saved = item?.id ? normalizeAssetPath(imageMap[item.id]) : "";
  if (saved) return saved;
  if (categoryKey && CATEGORY_DEFAULT_ASSET[categoryKey]) {
    return CATEGORY_DEFAULT_ASSET[categoryKey];
  }
  return FALLBACK_ASSET;
}

// Downscales an uploaded file to a lightweight WebP/PNG data URL so localStorage stays small.
export function fileToCompactDataUrl(file, maxSize = 240) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type.startsWith("image/")) {
      reject(new Error("Please choose a valid image file."));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read image file."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Invalid image."));
      img.onload = () => {
        const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        canvas.getContext("2d").drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/webp", 0.82));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}