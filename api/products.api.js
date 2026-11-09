// api/products.api.js: crops (not paginated).
import { get } from "../shared/js/http.js";

// GET /api/products/crops -> { crops: Crop[] }  (farmer sees active only)
export const listCrops = () => get("/api/products/crops");