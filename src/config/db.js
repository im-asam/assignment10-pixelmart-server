const { MongoClient } = require("mongodb");

// Lazy, cached MongoClient — connects on first use and reuses the same
// client across calls (serverless-safe: survives warm invocations).
let client = null;
let clientPromise = null;
let indexesPromise = null;
let lastIndexAttempt = 0;

function getClient() {
  if (!process.env.MONGODB_URI) {
    throw new Error("MONGODB_URI is not set");
  }
  if (!clientPromise) {
    client = new MongoClient(process.env.MONGODB_URI);
    clientPromise = client.connect().then(() => client);
  }
  return clientPromise;
}

// Database name comes from the connection string path (e.g. /pixelmart);
// fall back to "pixelmart" when the URI has no db segment.
async function getDb() {
  const connectedClient = await getClient();
  let dbName = "pixelmart";
  try {
    const pathname = new URL(process.env.MONGODB_URI).pathname.replace(/^\//, "");
    if (pathname) dbName = decodeURIComponent(pathname);
  } catch {
    // keep fallback
  }
  const db = connectedClient.db(dbName);
  // Create indexes once per process, in the background of the first call.
  // On failure, retry at most once a minute instead of on every request.
  if (!indexesPromise && Date.now() - lastIndexAttempt > 60 * 1000) {
    lastIndexAttempt = Date.now();
    indexesPromise = ensureIndexes(db).catch((err) => {
      console.error("Index creation failed:", err.message);
      indexesPromise = null;
    });
  }
  return db;
}

async function ensureIndexes(db) {
  await Promise.all([
    db.collection("products").createIndex({ status: 1, categorySlug: 1 }),
    db.collection("products").createIndex({ status: 1, category: 1 }),
    db.collection("products").createIndex({ tags: 1 }),
    db.collection("products").createIndex({ totalSales: -1 }),
    db.collection("products").createIndex({ sellerId: 1, status: 1 }),
    db.collection("products").createIndex({ createdAt: -1 }),
    db.collection("products").createIndex({ slug: 1 }, { unique: true, sparse: true }),
    db.collection("orders").createIndex({ buyerId: 1, createdAt: -1 }),
    db.collection("orders").createIndex({ createdAt: -1 }),
    db.collection("orders").createIndex({ paymentStatus: 1 }),
    db.collection("orders").createIndex({ stripeSessionId: 1 }, { sparse: true }),
    db.collection("reviews").createIndex({ productId: 1, status: 1 }),
    db.collection("reviews").createIndex({ buyerId: 1 }),
    db.collection("users").createIndex({ email: 1 }),
    db.collection("users").createIndex({ role: 1 }),
    db.collection("payments").createIndex({ transactionId: 1 }, { sparse: true }),
    db.collection("payments").createIndex({ status: 1 }),
    db.collection("payments").createIndex({ orderId: 1 }),
    db.collection("categories").createIndex({ slug: 1 }, { unique: true, sparse: true }),
  ]);
}

module.exports = { getDb, ensureIndexes };
