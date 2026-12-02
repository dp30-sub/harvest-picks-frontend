// api/products.api.js: crops and shop items (not paginated).
import { get, post, patch, pageParams } from "../shared/js/http.js";

// GET /api/products/crops -> { crops: Crop[] }  (farmer sees active only; moderator sees all)
export const listCrops = () => get("/api/products/crops");

// ---- Moderator (Crops & rates) ----
// POST /api/products/crops -> 201 Crop (unit cannot be edited afterwards)
export const createCrop = ({ name, unit, category, pointsPerUnit }) =>
  post("/api/products/crops", {
    body: {
      name,
      unit,
      ...(category ? { category } : {}),
      pointsPerUnit: Number(pointsPerUnit),
    },
  });

// PATCH /api/products/crops/:id -> 200 Crop (name, category, isActive only)
export const updateCrop = (id, body) =>
  patch(`/api/products/crops/${encodeURIComponent(id)}`, { body });

// POST /api/products/crops/:id/rates -> 201 Crop (new rate applies to future deposits only)
export const setCropRate = (id, pointsPerUnit) =>
  post(`/api/products/crops/${encodeURIComponent(id)}/rates`, {
    body: { pointsPerUnit: Number(pointsPerUnit) },
  });

// GET /api/products/crops/:id/rates -> 200 { rates: [...] } (newest first; effectiveTo: null = current)
export const listCropRates = (id, { limit = 50 } = {}) =>
  get(`/api/products/crops/${encodeURIComponent(id)}/rates`, {
    query: pageParams({ limit }),
  });

// ---- Shop items ----
// GET /api/products/items -> { items: Item[] }
// Farmers see visible items only. Item: { id, name, description?, pricePoints, stockQuantity, inStock, isVisible, ... }
export const listItems = () => get("/api/products/items");

// ---- Moderator (Shop inventory) ----
// POST /api/products/items -> 201 Item
export const createItem = ({ name, description, pricePoints, stockQuantity, isVisible = true }) =>
  post("/api/products/items", {
    body: {
      name,
      ...(description ? { description } : {}),
      pricePoints: Number(pricePoints),
      stockQuantity: Number(stockQuantity),
      isVisible: Boolean(isVisible),
    },
  });

// PATCH /api/products/items/:id -> 200 Item. Only name, description, isVisible (price and stock have own endpoints).
export const updateItem = (id, body) =>
  patch(`/api/products/items/${encodeURIComponent(id)}`, { body });

// POST /api/products/items/:id/restock { quantity: 1..1000000 } -> 201 Item. ADDS to stock. No double-click protection.
export const restockItem = (id, quantity) =>
  post(`/api/products/items/${encodeURIComponent(id)}/restock`, { body: { quantity: Number(quantity) } });

// POST /api/products/items/:id/prices { pricePoints } -> 201 Item
export const setItemPrice = (id, pricePoints) =>
  post(`/api/products/items/${encodeURIComponent(id)}/prices`, { body: { pricePoints: Number(pricePoints) } });