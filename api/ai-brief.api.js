import { config } from "../shared/js/config.js";
import { get, post } from "../shared/js/http.js";
import * as mock from "./mocks/ai-brief.mock.js";

const path = (id) => `/api/ai-brief/events/${encodeURIComponent(id)}`; // TODO: endpoint does not exist, dormant
export const getBrief = (eventId) => (config.AI_BRIEF_MOCK ? mock.getBrief(eventId) : get(path(eventId)));
export const generateBrief = (eventId) => (config.AI_BRIEF_MOCK ? mock.generateBrief(eventId) : post(`${path(eventId)}/generate`));