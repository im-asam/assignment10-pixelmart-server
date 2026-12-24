const express = require("express");
const cors = require("cors");

const productsRoutes = require("./modules/products/products.routes");
const categoriesRoutes = require("./modules/categories/categories.routes");
const creatorsRoutes = require("./modules/creators/creators.routes");
const reviewsRoutes = require("./modules/reviews/reviews.routes");
const usersRoutes = require("./modules/users/users.routes");
const buyerRoutes = require("./modules/buyer/buyer.routes");
const sellerRoutes = require("./modules/seller/seller.routes");
const adminRoutes = require("./modules/admin/admin.routes");
const checkoutRoutes = require("./modules/checkout/checkout.routes");
const aiRoutes = require("./modules/ai/ai.routes");
const { getSeller } = require("./modules/creators/creators.controller");
const { stripeWebhook } = require("./modules/checkout/checkout.controller");

const app = express();

// CORS: allow the client origin if configured, otherwise allow all (dev).
app.use(
  cors({
    origin: process.env.CLIENT_URL || true,
    credentials: true,
  }),
);

// Stripe webhook needs the RAW body for signature verification, so it is
// registered before express.json().
app.post(
  "/api/payments/webhook",
  express.raw({ type: "application/json" }),
  stripeWebhook,
);
app.use(express.json());

// Health checks — must NOT touch the DB, so they work even before seeding.
app.get("/", (req, res) => {
  res.json({ ok: true, status: "ok", message: "PixelMart server is running" });
});
app.get("/health", (req, res) => {
  res.json({ ok: true, status: "ok", service: "pixelmart-server" });
});

// One-time production seed, guarded by the shared auth secret header.
// Lets the deployed server (which can reach MongoDB) seed demo data.
app.post("/api/seed", async (req, res) => {
  if (!process.env.BETTER_AUTH_SECRET || req.get("x-seed-secret") !== process.env.BETTER_AUTH_SECRET) {
    return res.status(403).json({ error: "Forbidden" });
  }
  try {
    const { runSeed } = require("../scripts/seed");
    const result = await runSeed();
    res.json(result);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: err.message || "Seed failed" });
  }
});

// Public catalogue
app.use("/api/categories", categoriesRoutes);
app.use("/api/products", productsRoutes);
app.use("/api/creators", creatorsRoutes);
app.get("/api/sellers/:id", getSeller);
app.use("/api/reviews", reviewsRoutes);
app.use("/api/ai", aiRoutes);

// Authenticated: /api/me, profile, wishlist, seller application.
// Mounted before the seller router so /api/seller/apply and
// /api/seller/application (buyer-facing) win over seller-only guards.
app.use("/api", usersRoutes);

// Role dashboards + checkout
app.use("/api/buyer", buyerRoutes);
app.use("/api/seller", sellerRoutes);
app.use("/api/admin", adminRoutes);
app.use("/api/checkout", checkoutRoutes);

// 404 for unknown routes.
app.use((req, res) => {
  res.status(404).json({ error: "Route not found" });
});

// Central error handler — always return JSON, never crash the process.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error(err);
  res
    .status(err.status || 500)
    .json({ error: err.message || "Internal server error" });
});

module.exports = app;
