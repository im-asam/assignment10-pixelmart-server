// Stripe is optional at boot: if STRIPE_SECRET_KEY is unset, checkout
// endpoints return a clean 503 instead of crashing the server.
let stripe = null;
if (process.env.STRIPE_SECRET_KEY) {
  stripe = require("stripe")(process.env.STRIPE_SECRET_KEY);
}

function getClientUrl() {
  return (process.env.CLIENT_URL || "http://localhost:3000").replace(/\/$/, "");
}

module.exports = { stripe, getClientUrl };
