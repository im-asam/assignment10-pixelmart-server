const { ObjectId } = require("mongodb");

// Escape regex metacharacters so a search like "(" cannot throw.
function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function slugify(str) {
  return String(str || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function money(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

// Shared pagination parsing: page >= 1, limit clamped to [1, 100].
function parsePagination(req, defaultLimit = 9) {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(
    100,
    Math.max(1, parseInt(req.query.limit, 10) || defaultLimit),
  );
  return { page, limit, skip: (page - 1) * limit };
}

function pageMeta(total, page, limit) {
  return { total, page, totalPages: Math.max(1, Math.ceil(total / limit)), pageSize: limit };
}

// Stringify _id for API JSON; optionally strip the private storageKey.
function sanitizeProduct(product, { includePrivate = false } = {}) {
  if (!product) return product;
  const { storageKey, ...rest } = product;
  const out = { ...rest, _id: String(product._id) };
  if (includePrivate) out.storageKey = storageKey || "";
  return out;
}

// Public-safe user shape — never leaks secrets or internal fields.
function sanitizeUser(user) {
  if (!user) return null;
  return {
    _id: String(user._id),
    id: String(user._id),
    name: user.name || "",
    email: user.email || "",
    emailVerified: Boolean(user.emailVerified),
    image: user.image || null,
    role: user.role || "buyer",
    phone: user.phone || "",
    bio: user.bio || "",
    status: user.status || "active",
    sellerApplication: user.sellerApplication || null,
    wishlist: user.wishlist || [],
    createdAt: user.createdAt || null,
    updatedAt: user.updatedAt || null,
  };
}

function sanitizeOrder(order) {
  if (!order) return order;
  return { ...order, _id: String(order._id) };
}

function sanitizeReview(review) {
  if (!review) return review;
  return { ...review, _id: String(review._id) };
}

function sanitizePayment(payment) {
  if (!payment) return payment;
  return { ...payment, _id: String(payment._id) };
}

// Find a doc by id whether it was stored as ObjectId or string.
async function findById(collection, id) {
  if (!id) return null;
  if (ObjectId.isValid(id)) {
    const byOid = await collection.findOne({ _id: new ObjectId(id) });
    if (byOid) return byOid;
  }
  return collection.findOne({ _id: String(id) });
}

// The client sets BetterAuth's user model name to "users", but if that
// ever fails the adapter falls back to its default "user" collection.
// Look in `users` first, then `user`, so either layout works.
async function findUser(db, query) {
  for (const name of ["users", "user"]) {
    const doc = await db.collection(name).findOne(query);
    if (doc) return { collection: db.collection(name), doc };
  }
  return { collection: db.collection("users"), doc: null };
}

async function findUserById(db, id) {
  if (!id) return { collection: db.collection("users"), doc: null };
  if (ObjectId.isValid(id)) {
    const found = await findUser(db, { _id: new ObjectId(id) });
    if (found.doc) return found;
  }
  return findUser(db, { _id: String(id) });
}

// The collection that actually holds user docs (for list/aggregate queries).
async function usersCollection(db) {
  const count = await db.collection("users").estimatedDocumentCount();
  if (count > 0) return db.collection("users");
  const fallback = await db.collection("user").estimatedDocumentCount();
  return fallback > 0 ? db.collection("user") : db.collection("users");
}

// Last N month keys ("2026-07") ending with the current month, oldest first.
function lastMonthKeys(n = 6) {
  const keys = [];
  const now = new Date();
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    keys.push(
      `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`,
    );
  }
  return keys;
}

function monthLabel(key) {
  const [y, m] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-US", {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}

module.exports = {
  escapeRegex,
  slugify,
  money,
  parsePagination,
  pageMeta,
  sanitizeProduct,
  sanitizeUser,
  sanitizeOrder,
  sanitizeReview,
  sanitizePayment,
  findById,
  findUser,
  findUserById,
  usersCollection,
  lastMonthKeys,
  monthLabel,
};
