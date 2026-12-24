const { getDb } = require("../../config/db");
const {
  sanitizeProduct,
  findUserById,
  usersCollection,
} = require("../../utils/helpers");

// Seller product stats (approved count + total sales) keyed by sellerId.
async function sellerStats(db) {
  const rows = await db
    .collection("products")
    .aggregate([
      { $match: { status: "approved" } },
      {
        $group: {
          _id: "$sellerId",
          publishedCount: { $sum: 1 },
          totalSales: { $sum: "$totalSales" },
        },
      },
    ])
    .toArray();
  return new Map(rows.map((r) => [String(r._id), r]));
}

// GET /api/creators/featured?limit=4 — top sellers by sales.
async function featuredCreators(req, res, next) {
  try {
    const limit = Math.min(12, Math.max(1, parseInt(req.query.limit, 10) || 4));
    const db = await getDb();
    const users = await usersCollection(db);
    const sellers = await users
      .find({ role: "seller", status: { $ne: "blocked" } })
      .toArray();
    const stats = await sellerStats(db);
    const creators = sellers
      .map((s) => {
        const st = stats.get(String(s._id)) || { publishedCount: 0, totalSales: 0 };
        return {
          id: String(s._id),
          name: s.name || "",
          image: s.image || null,
          storeName: s.sellerApplication?.storeName || s.name || "",
          bio: s.bio || s.sellerApplication?.storeDescription || "",
          publishedCount: st.publishedCount,
          totalSales: st.totalSales,
        };
      })
      .sort((a, b) => b.totalSales - a.totalSales || b.publishedCount - a.publishedCount)
      .slice(0, limit);
    res.json({ creators });
  } catch (err) {
    next(err);
  }
}

// GET /api/sellers/:id — public seller profile + their approved products.
async function getSeller(req, res, next) {
  try {
    const db = await getDb();
    const { doc: seller } = await findUserById(db, req.params.id);
    if (!seller || seller.role !== "seller") {
      return res.status(404).json({ error: "Seller not found" });
    }
    const products = await db
      .collection("products")
      .find({ sellerId: String(seller._id), status: "approved" })
      .sort({ createdAt: -1 })
      .toArray();
    res.json({
      seller: {
        id: String(seller._id),
        name: seller.name || "",
        image: seller.image || null,
        bio: seller.bio || "",
        storeName: seller.sellerApplication?.storeName || seller.name || "",
        storeDescription: seller.sellerApplication?.storeDescription || "",
        joinedAt: seller.createdAt || null,
      },
      products: products.map((p) => sanitizeProduct(p)),
    });
  } catch (err) {
    next(err);
  }
}

module.exports = { featuredCreators, getSeller };
