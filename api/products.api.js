// api/products.api.js: crops and shop items (not paginated).
import { get } from "../shared/js/http.js";

// GET /api/products/crops -> { crops: Crop[] }  (farmer sees active only)
export const listCrops = () => get("/api/products/crops");

// GET /api/products/items -> { items: Item[] }  
// Farmers see visible items only. Item: { id, name, description?, pricePoints, stockQuantity, inStock, isVisible, ... }
export const listItems = () => get("/api/products/items");