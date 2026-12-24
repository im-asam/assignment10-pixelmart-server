# PixelMart — Server

Express + MongoDB API server for **PixelMart**, a digital products
marketplace (UI kits, templates, icons, fonts, e-books, courses, presets
and audio) built for Programming Hero Assignment 10 (CAT_0006). Buyers
browse, wishlist, purchase via Stripe Checkout and download licensed
files; sellers apply for a store, publish products and track sales and
earnings; admins moderate users, seller applications, products, orders,
payments and reviews.

- **Live server URL:** https://assignment10-pixelmart-server.vercel.app (Vercel)
- **Client:** Next.js app with BetterAuth (separate repo), default
  `http://localhost:3000`
- **This server:** `http://localhost:5050`

## Key features

- Public catalogue: server-side keyword search (name/description/tags),
  category / price / rating / file-type filters, sorting
  (price, recent, best-selling) and pagination — approved products only,
  private `storageKey` never exposed publicly
- Featured (6), trending, recent products; categories with approved
  product counts; featured creators; public seller profiles; featured
  reviews
- AI product recommendations (`POST /api/ai/recommend`): Gemini or Groq
  when a key is configured, keyword/tag scoring fallback otherwise —
  always returns real approved products
- Role-based access (buyer / seller / admin) with ownership checks on
  every mutation; blocked users get `403` on all authenticated actions
- Buyer dashboard: overview stats, purchase history, reviews, wishlist,
  licensed file downloads (logged)
- Stripe Checkout with server-side price verification, idempotent
  finalize shared by the verify endpoint and the webhook — sales and
  earnings only move after verified payment; failed/cancelled sessions
  never create a successful order
- Seller dashboard: overview with 6-month sales/earnings chart data,
  product CRUD (new/important edits go back to `pending`, delete
  archives), per-item sales with 10% platform commission, earnings,
  reviews on own products
- Admin dashboard: platform overview (revenue, monthly orders,
  registrations, category distribution — aggregation pipelines), user
  role/block management (self and last-admin protected), seller
  application approval, product approve/reject/archive/delete, orders,
  payments, review moderation with reason
- MongoDB indexes on the hot query paths (products status/category,
  tags, sales, seller; orders buyer/date/payment status; reviews;
  users; payments)

## Tech / npm packages

- `express` — HTTP server and routing (modular: `src/modules/*` with
  routes + controller, services where logic is shared)
- `mongodb` — native MongoDB driver (no ODM)
- `cors` — client-origin CORS with credentials
- `dotenv` — environment configuration
- `stripe` — Stripe Checkout sessions, verification and webhooks
- `jsonwebtoken` — HS256 fallback verification (see Challenge 4 below);
  EdDSA verification uses Node's built-in `crypto`

## Environment variables

Copy `.env.example` to `.env` and fill in (never commit `.env`):

| Variable | Purpose |
| --- | --- |
| `PORT` | Server port (default `5050`) |
| `MONGODB_URI` | MongoDB connection string (db name in the path, e.g. `/pixelmart`) |
| `BETTER_AUTH_SECRET` | Shared secret — must match the client's; used for the HS256 JWT fallback |
| `CLIENT_URL` | Client origin for CORS, Stripe redirects and the JWKS endpoint (default `http://localhost:3000`) |
| `STRIPE_SECRET_KEY` | Stripe secret key (test mode) |
| `STRIPE_WEBHOOK_SECRET` | Stripe webhook signing secret (optional locally) |
| `GEMINI_API_KEY` | Optional — enables Gemini AI recommendations |
| `GROQ_API_KEY` | Optional — enables Groq AI recommendations if no Gemini key |

## Run locally

```bash
npm install
npm run dev     # node --watch, port 5050
# or
npm start
```

Health check: `GET /health` → `{ "ok": true, ... }`.

## Seed data

The seed creates demo users through the **client's** BetterAuth signup
endpoint (so they can really log in), then sets role/store directly in
MongoDB. Order matters:

1. Start the client (`http://localhost:3000`)
2. Start this server (optional for seeding, needed to browse)
3. `npm run seed`

Seeded: 8 categories, 17 products (15 approved across categories and
4 sellers, 1 pending, 1 rejected with reason), 12 reviews, 18 paid
orders + payments spread over the last 6 months, demo buyer purchases
and wishlist. Re-running is safe: categories/products upsert by slug,
users by email, seed orders/payments/reviews are tagged and replaced.

Demo accounts:

| Role | Email | Password |
| --- | --- | --- |
| Admin | `admin@pixelmart.com` | `Admin@123` |
| Seller | `seller@pixelmart.com` | `Seller@123` |
| Buyer | `buyer@pixelmart.com` | `Buyer@123` |

## Deployment (Vercel)

`vercel.json` routes all traffic to `api/index.js`, which exports the
Express app without calling `listen()` (the server only listens when
`index.js` is run directly). Set the environment variables above in the
Vercel project, with `CLIENT_URL` pointing at the deployed client.

## Challenge 4 — BetterAuth JWT verification in Express

Authentication lives in the Next.js client (BetterAuth with the JWT
plugin). This Express server never handles passwords or sessions; it
only verifies the short-lived JWT the client sends as
`Authorization: Bearer <token>` (obtained client-side via
`authClient.token()`).

How verification works (`src/middleware/auth.js`):

1. **EdDSA + JWKS (primary path).** BetterAuth's JWT plugin signs tokens
   with EdDSA (Ed25519) using a key pair it manages itself — *not* with
   `BETTER_AUTH_SECRET`. The public keys are published at the client's
   `/api/auth/jwks` endpoint (derived from `CLIENT_URL`). The server
   fetches and caches that JWKS (10-minute TTL), selects the key by the
   token header's `kid` (refreshing the cache once on an unknown `kid`,
   e.g. after key rotation), and verifies the signature plus `exp`/`nbf`
   claims. `jsonwebtoken` 9.x cannot verify EdDSA tokens, so this step
   uses Node's built-in `crypto.verify` with a JWK-imported public key.
2. **HS256 fallback.** If a token is HS256-signed, it is verified with
   the shared `BETTER_AUTH_SECRET` via `jsonwebtoken`, so either client
   configuration keeps working.
3. **User resolution.** The token's `sub` claim is the user id. The full
   user document (role, status, wishlist, seller application) is loaded
   from the `users` collection (falling back to BetterAuth's default
   `user` collection) and attached as `req.user` — role and block status
   always come from the database, never from token claims, so role
   changes and blocks take effect immediately.
4. **Guards.** `verifyToken` returns `401` for a missing/invalid token
   and `403` for blocked accounts; `verifyBuyer` / `verifySeller` /
   `verifyAdmin` then enforce the role per route, and controllers check
   resource ownership before every read/write.
