const { ObjectId } = require("mongodb");
const { getDb } = require("../../config/db");
const { stripe, getClientUrl } = require("../../config/stripe");
const { sanitizeOrder, money, findById } = require("../../utils/helpers");
const { finalizePaidSession, markSessionFailed } = require("./checkout.service");

// POST /api/checkout — buyer only. Prices always come from the DB
// (discountPrice applied); the client only sends product ids + quantity.
// Creates a pending order, then a Stripe Checkout session for it.
async function createCheckout(req, res, next) {
  try {
    if (!stripe) {
      return res.status(503).json({ error: "Stripe is not configured yet" });
    }
    const items = Array.isArray(req.body?.items) ? req.body.items : [];
    if (!items.length) {
      return res.status(400).json({ error: "Cart is empty" });
    }

    const db = await getDb();
    const orderItems = [];
    const lineItems = [];
    let subtotal = 0;
    let discount = 0;

    for (const entry of items) {
      const productId = String(entry?.productId || "");
      const quantity = Math.max(1, Math.min(10, parseInt(entry?.quantity, 10) || 1));
      const product = await findById(db.collection("products"), productId);
      if (!product || product.status !== "approved") {
        return res
          .status(400)
          .json({ error: `Product ${productId} is not available for purchase` });
      }
      if (String(product.sellerId) === String(req.userId)) {
        return res
          .status(400)
          .json({ error: "You cannot purchase your own product" });
      }
      const regularPrice = money(product.price);
      const price = money(
        product.discountPrice != null && product.discountPrice < product.price
          ? product.discountPrice
          : product.price,
      );
      subtotal += regularPrice * quantity;
      discount += (regularPrice - price) * quantity;
      orderItems.push({
        productId: String(product._id),
        name: product.name,
        thumbnail: product.thumbnail,
        price,
        regularPrice,
        sellerId: String(product.sellerId),
        sellerName: product.sellerName || "",
        quantity,
      });
      lineItems.push({
        price_data: {
          currency: "usd",
          unit_amount: Math.round(price * 100),
          product_data: {
            name: product.name,
            images: product.thumbnail ? [product.thumbnail] : undefined,
          },
        },
        quantity,
      });
    }

    subtotal = money(subtotal);
    discount = money(discount);
    const total = money(subtotal - discount);

    const order = {
      buyerId: String(req.userId),
      buyerEmail: req.userEmail,
      buyerName: req.user?.name || "",
      items: orderItems,
      subtotal,
      discount,
      total,
      paymentStatus: "pending",
      orderStatus: "pending",
      stripeSessionId: null,
      createdAt: new Date(),
      paidAt: null,
    };
    const inserted = await db.collection("orders").insertOne(order);
    const orderId = String(inserted.insertedId);

    const clientUrl = getClientUrl();
    let session;
    try {
      session = await stripe.checkout.sessions.create({
        mode: "payment",
        currency: "usd",
        line_items: lineItems,
        customer_email: req.userEmail || undefined,
        metadata: { orderId, buyerId: String(req.userId) },
        success_url: `${clientUrl}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${clientUrl}/payment/cancelled`,
      });
    } catch (err) {
      await db
        .collection("orders")
        .updateOne(
          { _id: inserted.insertedId },
          { $set: { paymentStatus: "failed", orderStatus: "cancelled" } },
        );
      throw err;
    }

    await db
      .collection("orders")
      .updateOne(
        { _id: inserted.insertedId },
        { $set: { stripeSessionId: session.id } },
      );
    res.status(201).json({ url: session.url, orderId });
  } catch (err) {
    next(err);
  }
}

// POST /api/checkout/verify {sessionId} — verify with Stripe server-side
// (never trust the redirect alone); finalize idempotently when paid.
async function verifyCheckout(req, res, next) {
  try {
    if (!stripe) {
      return res.status(503).json({ error: "Stripe is not configured yet" });
    }
    const { sessionId } = req.body || {};
    if (!sessionId) return res.status(400).json({ error: "sessionId is required" });

    const session = await stripe.checkout.sessions.retrieve(sessionId);
    const db = await getDb();

    // Ownership: the session must belong to the calling buyer.
    const orderId = session.metadata?.orderId;
    let order =
      orderId && ObjectId.isValid(orderId)
        ? await db.collection("orders").findOne({ _id: new ObjectId(orderId) })
        : await db.collection("orders").findOne({ stripeSessionId: session.id });
    if (!order) return res.status(404).json({ error: "Order not found" });
    if (String(order.buyerId) !== String(req.userId)) {
      return res.status(403).json({ error: "Forbidden: this order is not yours" });
    }

    if (session.status === "complete" && session.payment_status === "paid") {
      const result = await finalizePaidSession(db, session);
      return res.json({
        order: sanitizeOrder(result.order),
        paymentStatus: "paid",
      });
    }
    if (session.status === "expired") {
      order = await markSessionFailed(db, session, "cancelled");
      return res.json({ order: sanitizeOrder(order), paymentStatus: "cancelled" });
    }
    res.json({ order: sanitizeOrder(order), paymentStatus: order.paymentStatus });
  } catch (err) {
    next(err);
  }
}

// POST /api/payments/webhook — raw body (registered before express.json).
// Signature-verified when STRIPE_WEBHOOK_SECRET is set; otherwise the JSON
// payload is parsed directly (local dev without the Stripe CLI).
async function stripeWebhook(req, res) {
  if (!stripe) {
    console.error("Stripe webhook hit but Stripe is not configured");
    return res.status(500).json({ error: "Webhook is not configured" });
  }
  let event;
  if (process.env.STRIPE_WEBHOOK_SECRET) {
    try {
      event = stripe.webhooks.constructEvent(
        req.body,
        req.headers["stripe-signature"],
        process.env.STRIPE_WEBHOOK_SECRET,
      );
    } catch (err) {
      console.error("Stripe webhook signature verification failed:", err.message);
      return res.status(400).json({ error: "Invalid webhook signature" });
    }
  } else {
    try {
      event = JSON.parse(req.body.toString("utf8"));
    } catch {
      return res.status(400).json({ error: "Invalid webhook payload" });
    }
  }

  try {
    const db = await getDb();
    const session = event.data?.object;
    if (session) {
      if (
        event.type === "checkout.session.completed" &&
        session.payment_status === "paid"
      ) {
        await finalizePaidSession(db, session);
      } else if (event.type === "checkout.session.expired") {
        await markSessionFailed(db, session, "cancelled");
      } else if (event.type === "checkout.session.async_payment_failed") {
        await markSessionFailed(db, session, "failed");
      }
    }
  } catch (err) {
    console.error("Stripe webhook handler failed:", err.message);
    // Still return 200 so Stripe does not retry a DB-side failure forever.
  }
  res.json({ received: true });
}

module.exports = { createCheckout, verifyCheckout, stripeWebhook };
