const { ObjectId } = require("mongodb");
const { money } = require("../../utils/helpers");

// Finalize a paid Stripe Checkout session — shared by the verify endpoint
// and the webhook. Idempotent: if the order is already paid, nothing is
// written again (no double payment record, no double totalSales).
// Sales/earnings only ever move after verified payment.
async function finalizePaidSession(db, session) {
  const orderId = session.metadata?.orderId;
  let order = null;
  if (orderId && ObjectId.isValid(orderId)) {
    order = await db.collection("orders").findOne({ _id: new ObjectId(orderId) });
  }
  if (!order) {
    order = await db.collection("orders").findOne({ stripeSessionId: session.id });
  }
  if (!order) return null;

  if (order.paymentStatus === "paid") {
    const payment = await db
      .collection("payments")
      .findOne({ orderId: String(order._id) });
    return { order, payment };
  }

  const now = new Date();
  await db.collection("orders").updateOne(
    { _id: order._id, paymentStatus: { $ne: "paid" } },
    {
      $set: {
        paymentStatus: "paid",
        orderStatus: "completed",
        stripeSessionId: session.id,
        paidAt: now,
      },
    },
  );

  const transactionId =
    typeof session.payment_intent === "string"
      ? session.payment_intent
      : session.payment_intent?.id || session.id;
  const payment = {
    orderId: String(order._id),
    buyerId: order.buyerId,
    buyerEmail: order.buyerEmail,
    gateway: "stripe",
    transactionId,
    amount: money((session.amount_total ?? Math.round(order.total * 100)) / 100),
    currency: session.currency || "usd",
    status: "paid",
    validation: {
      verified: true,
      method: "stripe-checkout-session",
      sessionId: session.id,
      paymentIntentId: transactionId,
    },
    validatedAt: now,
    createdAt: now,
  };
  await db
    .collection("payments")
    .updateOne(
      { transactionId },
      { $setOnInsert: payment },
      { upsert: true },
    );

  // Increment each product's totalSales exactly once (guarded above by the
  // order not having been paid before).
  for (const item of order.items || []) {
    const filter = ObjectId.isValid(item.productId)
      ? { _id: new ObjectId(item.productId) }
      : { _id: item.productId };
    await db
      .collection("products")
      .updateOne(filter, { $inc: { totalSales: item.quantity || 1 } });
  }

  const updatedOrder = await db.collection("orders").findOne({ _id: order._id });
  const savedPayment = await db
    .collection("payments")
    .findOne({ orderId: String(order._id) });
  return { order: updatedOrder, payment: savedPayment };
}

// Mark an order failed/cancelled (expired session, async payment failure).
// Never touches an already-paid order; no successful order, no downloads.
async function markSessionFailed(db, session, status = "cancelled") {
  const orderId = session.metadata?.orderId;
  let order = null;
  if (orderId && ObjectId.isValid(orderId)) {
    order = await db.collection("orders").findOne({ _id: new ObjectId(orderId) });
  }
  if (!order) {
    order = await db.collection("orders").findOne({ stripeSessionId: session.id });
  }
  if (!order || order.paymentStatus === "paid") return order;

  await db.collection("orders").updateOne(
    { _id: order._id },
    { $set: { paymentStatus: status, orderStatus: "cancelled" } },
  );
  const transactionId =
    typeof session.payment_intent === "string"
      ? session.payment_intent
      : session.payment_intent?.id || session.id;
  await db.collection("payments").updateOne(
    { transactionId },
    {
      $setOnInsert: {
        orderId: String(order._id),
        buyerId: order.buyerId,
        buyerEmail: order.buyerEmail,
        gateway: "stripe",
        transactionId,
        amount: money(order.total),
        currency: session.currency || "usd",
        status,
        validation: {
          verified: false,
          method: "stripe-checkout-session",
          sessionId: session.id,
          paymentIntentId: transactionId,
        },
        validatedAt: new Date(),
        createdAt: new Date(),
      },
    },
    { upsert: true },
  );
  return db.collection("orders").findOne({ _id: order._id });
}

module.exports = { finalizePaidSession, markSessionFailed };
