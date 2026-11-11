# API Contracts: First Slice

> **Source:** `Frontend_text`. A row becomes **Verified live** only after it is seen in the browser Network tab.
> **Status labels:** `Per hand-off` (from the document only) · `Verified live` (seen in the Network tab).

## Rules that apply to every row

- Base URL: `API_BASE_URL` from `shared/js/config.js` (safe default, `USE_MOCKS: true`), overridden per machine by the gitignored `shared/js/config.local.js`. Every path starts with `/api`.
- Auth: `Authorization: Bearer <jwt>` on everything except login. `401` clears the session and goes to login.
- Errors look like `{ error: { code, message, details? } }`. Show `message`. Use `code` for logic.
- `VALIDATION_ERROR` has `details: [{ path, message }]` (see open item 1).
- Idempotency-Key (`<uuid>`) is required on **deposit submit** in this slice. Reuse it on retry. Use a new one for a new action. `replayed: true` (HTTP 200) is success.
- Points are whole numbers. `quantity`, `pointsPerUnit` are strings. Format only, never calculate.
- Pagination: `limit` (1 to 100, default 20), `before` = `nextCursor` passed back unchanged.

## Endpoints

| # | Method and path | Role | Request | Response | Errors | Status |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | `POST /api/users/login` | PUBLIC | body `{ name, password }` (both non-empty) | `200 { user: { id, name, role }, token }` | 400 `VALIDATION_ERROR`, 401 `UNAUTHORIZED` (wrong name or password), 403 `FORBIDDEN` (suspended, show `message`) | Per hand-off |
| 2 | `GET /api/users/me` | ANY | No body | `200 { id, name, role, status, createdAt, lastLoginAt, profile: { email?, phoneNumber?, address? } }` | 401 | Per hand-off |
| 3 | `GET /api/products/crops` | FARMER (active only), MODERATOR (all) | No body | `200 { crops: Crop[] }` (not paginated) | 401 | Per hand-off |
| 4 | `GET /api/barter/deposits/estimate` | FARMER | query `cropId` (required), `quantity` (required, above 0, max 3 decimals) | `200 { cropId, cropName, unit, quantity, pointsPerUnit, estimatedPoints, meetsMinimum }` | 400 `VALIDATION_ERROR`, 401, 403, 404, 422 `CROP_NOT_ACCEPTED` | Per hand-off |
| 5 | `POST /api/barter/deposits` | FARMER | body `{ cropId, quantity }` (quantity is a number) + `Idempotency-Key` | `201 { deposit, replayed: false }` (`200` with `replayed: true` on repeat) | 400 `VALIDATION_ERROR` / `BAD_REQUEST` (missing key), 401, 403, 404, 409 `CONFLICT` (key reused), 422 `DEPOSIT_TOO_SMALL` / `CROP_NOT_ACCEPTED` | Per hand-off |
| 6 | `GET /api/barter/deposits/mine` | FARMER | query `status?` (`PENDING`, `APPROVED`, `REJECTED`, `ALL`; default `ALL`), `limit?`, `before?` | `200 { deposits: Deposit[], nextCursor }` (newest first) | 400, 401, 403 | Per hand-off |
| 7 | `GET /api/barter/deposits` | MODERATOR | query `status?` (default `PENDING`), `limit?`, `before?` | `200 { deposits: Deposit[], nextCursor }` (pending oldest first, `farmerUserId` only, no names) | 400, 401, 403 | Per hand-off |
| 8 | `GET /api/barter/deposits/:id` | FARMER (own only), MODERATOR | No body | `200 Deposit` | 400 (bad id), 401, 404 (also someone else's) | Per hand-off |
| 9 | `POST /api/barter/deposits/:id/confirm` | MODERATOR | No body | `200 Deposit` (`APPROVED`, `ledgerTransferId` set) | 400, 401, 403, 404, 409 `CONFLICT` (already decided), 422 `INSUFFICIENT_FUNDS` (`details.accountType = MODERATOR_FUND`; deposit stays pending) | Per hand-off |
| 10 | `POST /api/barter/deposits/:id/reject` | MODERATOR | body `{ reason }` (string, 3 to 200 chars) | `200 Deposit` (`REJECTED`, `rejectionReason` set) | 400 `VALIDATION_ERROR`, 401, 403, 404, 409 `CONFLICT` | Per hand-off |
| 11 | `GET /api/ledger/passbook` | FARMER | query `limit?`, `before?` | `200 { balance, entries: Entry[], nextCursor }` (newest first) | 400, 401, 403 | Per hand-off |

## Shapes used by this slice

```
User     { id, name, role: FARMER|MODERATOR }
Crop     { id, name, unit, category?, isActive, pointsPerUnit (string), rateEffectiveFrom, createdAt, updatedAt }
Deposit  { id, farmerUserId, cropId, cropName, unit, quantity (string), pointsPerUnit (string),
           estimatedPoints, status: PENDING|APPROVED|REJECTED, rejectionReason?,
           reviewedByUserId?, reviewedAt?, ledgerTransferId?, createdAt }
Entry    { id, date, type, description, direction: IN|OUT, amount, balanceAfter }
```

Date fields differ: deposits use `createdAt`, passbook entries use `date`.

## Behaviour notes (frontend)

- Estimate: disable Submit when `meetsMinimum` is false. Show the server `estimatedPoints`.
- Fund `INSUFFICIENT_FUNDS` has **no `available`**. Only `required` is safe to show.
- Status labels: `PENDING` = Pending Verification, `APPROVED` = Approved, `REJECTED` = Rejected.
- After a deposit approval, refetch the passbook for the new balance.

## Open items

1. `details[].path` type (string or array). Handled by `toFieldErrors` in `http.js`. Confirm in Network tab.
2. `/users/me` `status` values are unknown. Do not branch on them.
3. Estimate rounding: the frontend shows the server `estimatedPoints`. Only the mock uses `Math.floor`.
4. Local base URL, CORS for `127.0.0.1:5500` and `localhost:5500`, and seed data are waiting on the teammate. Once received, the URL goes in `config.local.js` with `USE_MOCKS: false` (never committed).
