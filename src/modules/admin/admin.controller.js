const { getDb } = require("../../config/db");
const {
  parsePagination,
  pageMeta,
  sanitizeProduct,
  sanitizeUser,
  sanitizeOrder,
  sanitizePayment,
  sanitizeReview,
  findById,
  findUserById,
  usersCollection,
  escapeRegex,
  money,
  lastMonthKeys,
  monthLabel,
} = require("../../utils/helpers");
const { recomputeProductRating } = require("../reviews/reviews.service");

// GET /api/admin/overview — platform stats + chart series (aggregations).
async function overview(req, res, next) {
  try {
    const db = await getDb();
    const users = await usersCollection(db);

    const [totalUsers, totalSellers, totalBuyers, totalProducts, pendingApprovals, totalOrders] =
      await Promise.all([
        users.countDocuments({}),
        users.countDocuments({ role: "seller" }),
        users.countDocuments({ role: "buyer" }),
        db.collection("products").countDocuments({}),
        db.collection("products").countDocuments({ status: "pending" }),
        db.collection("orders").countDocuments({ paymentStatus: "paid" }),
      ]);

    const [revenueAgg] = await db
      .collection("payments")
      .aggregate([
        { $match: { status: "paid" } },
        { $group: { _id: null, total: { $sum: "$amount" } } },
      ])
      .toArray();

    const monthlyRows = await db
      .collection("orders")
      .aggregate([
        { $match: { paymentStatus: "paid" } },
        {
          $group: {
            _id: {
              $dateToString: {
                format: "%Y-%m",
                date: { $ifNull: ["$paidAt", "$createdAt"] },
              },
            },
            revenue: { $sum: "$total" },
            orders: { $sum: 1 },
          },
        },
      ])
      .toArray();
    const monthlyMap = new Map(monthlyRows.map((r) => [r._id, r]));
    const monthly = lastMonthKeys(6).map((key) => ({
      month: monthLabel(key),
      revenue: money(monthlyMap.get(key)?.revenue || 0),
      orders: monthlyMap.get(key)?.orders || 0,
    }));

    const registrationRows = await users
      .aggregate([
        { $match: { createdAt: { $type: "date" } } },
        {
          $group: {
            _id: { $dateToString: { format: "%Y-%m", date: "$createdAt" } },
            users: { $sum: 1 },
          },
        },
      ])
      .toArray();
    const regMap = new Map(registrationRows.map((r) => [r._id, r.users]));
    const registrations = lastMonthKeys(6).map((key) => ({
      month: monthLabel(key),
      users: regMap.get(key) || 0,
    }));

    const categoryDistribution = await db
      .collection("products")
      .aggregate([
        { $match: { status: "approved" } },
        { $group: { _id: "$category", count: { $sum: 1 } } },
        { $sort: { count: -1 } },
        { $project: { _id: 0, category: "$_id", count: 1 } },
      ])
      .toArray();

    res.json({
      stats: {
        totalUsers,
        totalSellers,
        totalBuyers,
        totalProducts,
        pendingApprovals,
        totalOrders,
        verifiedRevenue: money(revenueAgg?.total || 0),
      },
      monthly,
      registrations,
      categoryDistribution,
    });
  } catch (err) {
    next(err);
  }
}

// GET /api/admin/users?search&role&status&page&limit
async function listUsers(req, res, next) {
  try {
    const { page, limit, skip } = parsePagination(req, 10);
    const query = {};
    if (req.query.search) {
      const regex = new RegExp(escapeRegex(req.query.search), "i");
      query.$or = [{ name: regex }, { email: regex }];
    }
    if (req.query.role && req.query.role !== "all") query.role = req.query.role;
    if (req.query.status && req.query.status !== "all") query.status = req.query.status;
    const db = await getDb();
    const users = await usersCollection(db);
    const total = await users.countDocuments(query);
    const docs = await users
      .find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .toArray();
    res.json({ users: docs.map(sanitizeUser), ...pageMeta(total, page, limit) });
  } catch (err) {
    next(err);
  }
}

// GET /api/admin/users/:id
async function getUser(req, res, next) {
  try {
    const db = await getDb();
    const { doc } = await findUserById(db, req.params.id);
    if (!doc) return res.status(404).json({ error: "User not found" });
    res.json({ user: sanitizeUser(doc) });
  } catch (err) {
    next(err);
  }
}

async function countActiveAdmins(users) {
  return users.countDocuments({ role: "admin", status: { $ne: "blocked" } });
}

// PATCH /api/admin/users/:id/role — cannot change own role or demote the
// last active admin.
async function updateUserRole(req, res, next) {
  try {
    const { role } = req.body || {};
    if (!["buyer", "seller", "admin"].includes(role)) {
      return res.status(400).json({ error: 'role must be "buyer", "seller" or "admin"' });
    }
    const db = await getDb();
    const { collection, doc } = await findUserById(db, req.params.id);
    if (!doc) return res.status(404).json({ error: "User not found" });
    if (String(doc._id) === String(req.userId)) {
      return res.status(403).json({ error: "You cannot change your own role." });
    }
    if (doc.role === "admin" && role !== "admin") {
      const users = await usersCollection(db);
      if ((await countActiveAdmins(users)) <= 1) {
        return res
          .status(403)
          .json({ error: "Cannot demote the last active admin." });
      }
    }
    await collection.updateOne(
      { _id: doc._id },
      { $set: { role, updatedAt: new Date() } },
    );
    const updated = await collection.findOne({ _id: doc._id });
    res.json({ user: sanitizeUser(updated) });
  } catch (err) {
    next(err);
  }
}

// PATCH /api/admin/users/:id/block {blocked} — cannot block self or the
// last active admin.
async function blockUser(req, res, next) {
  try {
    const blocked = req.body?.blocked;
    if (typeof blocked !== "boolean") {
      return res.status(400).json({ error: "blocked must be true or false" });
    }
    const db = await getDb();
    const { collection, doc } = await findUserById(db, req.params.id);
    if (!doc) return res.status(404).json({ error: "User not found" });
    if (blocked && String(doc._id) === String(req.userId)) {
      return res.status(403).json({ error: "You cannot block yourself." });
    }
    if (blocked && doc.role === "admin" && doc.status !== "blocked") {
      const users = await usersCollection(db);
      if ((await countActiveAdmins(users)) <= 1) {
        return res.status(403).json({ error: "Cannot block the last active admin." });
      }
    }
    await collection.updateOne(
      { _id: doc._id },
      { $set: { status: blocked ? "blocked" : "active", updatedAt: new Date() } },
    );
    const updated = await collection.findOne({ _id: doc._id });
    res.json({ user: sanitizeUser(updated) });
  } catch (err) {
    next(err);
  }
}

// GET /api/admin/seller-applications?status=pending
async function listSellerApplications(req, res, next) {
  try {
    const status = req.query.status || "pending";
    const db = await getDb();
    const users = await usersCollection(db);
    const query =
      status === "all"
        ? { sellerApplication: { $ne: null } }
        : { "sellerApplication.status": status };
    const docs = await users.find(query).sort({ "sellerApplication.appliedAt": -1 }).toArray();
    res.json({
      applications: docs.map((u) => ({
        userId: String(u._id),
        name: u.name || "",
        email: u.email || "",
        image: u.image || null,
        ...(u.sellerApplication || {}),
      })),
    });
  } catch (err) {
    next(err);
  }
}

// PATCH /api/admin/seller-applications/:userId {action, reason}
async function reviewSellerApplication(req, res, next) {
  try {
    const { action, reason } = req.body || {};
    if (!["approve", "reject"].includes(action)) {
      return res.status(400).json({ error: 'action must be "approve" or "reject"' });
    }
    if (action === "reject" && !reason?.trim()) {
      return res.status(400).json({ error: "A rejection reason is required" });
    }
    const db = await getDb();
    const { collection, doc } = await findUserById(db, req.params.userId);
    if (!doc || !doc.sellerApplication) {
      return res.status(404).json({ error: "Seller application not found" });
    }
    const application = {
      ...doc.sellerApplication,
      status: action === "approve" ? "approved" : "rejected",
      reviewedAt: new Date(),
      rejectionReason: action === "reject" ? reason.trim() : null,
    };
    const updates = { sellerApplication: application, updatedAt: new Date() };
    if (action === "approve") updates.role = "seller";
    await collection.updateOne({ _id: doc._id }, { $set: updates });
    const updated = await collection.findOne({ _id: doc._id });
    res.json({ user: sanitizeUser(updated), application });
  } catch (err) {
    next(err);
  }
}

// GET /api/admin/products?status&search&page&limit — all statuses,
// storageKey omitted.
async function listProducts(req, res, next) {
  try {
    const { page, limit, skip } = parsePagination(req, 10);
    const query = {};
    if (req.query.status && req.query.status !== "all") query.status = req.query.status;
    if (req.query.search) {
      const regex = new RegExp(escapeRegex(req.query.search), "i");
      query.$or = [{ name: regex }, { sellerName: regex }, { category: regex }];
    }
    const db = await getDb();
    const total = await db.collection("products").countDocuments(query);
    const products = await db
      .collection("products")
      .find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .toArray();
    res.json({
      products: products.map((p) => sanitizeProduct(p)),
      ...pageMeta(total, page, limit),
    });
  } catch (err) {
    next(err);
  }
}

// PATCH /api/admin/products/:id/status {status, rejectionReason}
async function updateProductStatus(req, res, next) {
  try {
    const { status, rejectionReason } = req.body || {};
    if (!["approved", "rejected", "archived"].includes(status)) {
      return res
        .status(400)
        .json({ error: 'status must be "approved", "rejected" or "archived"' });
    }
    if (status === "rejected" && !rejectionReason?.trim()) {
      return res.status(400).json({ error: "rejectionReason is required when rejecting" });
    }
    const db = await getDb();
    const product = await findById(db.collection("products"), req.params.id);
    if (!product) return res.status(404).json({ error: "Product not found" });
    await db.collection("products").updateOne(
      { _id: product._id },
      {
        $set: {
          status,
          rejectionReason: status === "rejected" ? rejectionReason.trim() : null,
          updatedAt: new Date(),
        },
      },
    );
    const updated = await db.collection("products").findOne({ _id: product._id });
    res.json({ product: sanitizeProduct(updated) });
  } catch (err) {
    next(err);
  }
}

// DELETE /api/admin/products/:id — hard delete (admin only).
async function deleteProduct(req, res, next) {
  try {
    const db = await getDb();
    const product = await findById(db.collection("products"), req.params.id);
    if (!product) return res.status(404).json({ error: "Product not found" });
    await db.collection("products").deleteOne({ _id: product._id });
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
}

// GET /api/admin/orders?search&status&page&limit
async function listOrders(req, res, next) {
  try {
    const { page, limit, skip } = parsePagination(req, 10);
    const query = {};
    if (req.query.status && req.query.status !== "all") {
      query.paymentStatus = req.query.status;
    }
    if (req.query.search) {
      const regex = new RegExp(escapeRegex(req.query.search), "i");
      query.$or = [
        { buyerEmail: regex },
        { buyerName: regex },
        { "items.name": regex },
      ];
    }
    const db = await getDb();
    const total = await db.collection("orders").countDocuments(query);
    const orders = await db
      .collection("orders")
      .find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .toArray();
    res.json({ orders: orders.map(sanitizeOrder), ...pageMeta(total, page, limit) });
  } catch (err) {
    next(err);
  }
}

// GET /api/admin/orders/:id
async function getOrder(req, res, next) {
  try {
    const db = await getDb();
    const order = await findById(db.collection("orders"), req.params.id);
    if (!order) return res.status(404).json({ error: "Order not found" });
    const payment = await db
      .collection("payments")
      .findOne({ orderId: String(order._id) });
    res.json({
      order: sanitizeOrder(order),
      payment: payment ? sanitizePayment(payment) : null,
    });
  } catch (err) {
    next(err);
  }
}

// GET /api/admin/payments?search&status&page&limit
async function listPayments(req, res, next) {
  try {
    const { page, limit, skip } = parsePagination(req, 10);
    const query = {};
    if (req.query.status && req.query.status !== "all") query.status = req.query.status;
    if (req.query.search) {
      const regex = new RegExp(escapeRegex(req.query.search), "i");
      query.$or = [{ buyerEmail: regex }, { transactionId: regex }];
    }
    const db = await getDb();
    const total = await db.collection("payments").countDocuments(query);
    const payments = await db
      .collection("payments")
      .find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .toArray();
    res.json({
      payments: payments.map(sanitizePayment),
      ...pageMeta(total, page, limit),
    });
  } catch (err) {
    next(err);
  }
}

// GET /api/admin/reviews?page&limit — all reviews incl. removed.
async function listReviews(req, res, next) {
  try {
    const { page, limit, skip } = parsePagination(req, 10);
    const query = {};
    if (req.query.status && req.query.status !== "all") query.status = req.query.status;
    const db = await getDb();
    const total = await db.collection("reviews").countDocuments(query);
    const reviews = await db
      .collection("reviews")
      .find(query)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .toArray();
    res.json({
      reviews: reviews.map(sanitizeReview),
      ...pageMeta(total, page, limit),
    });
  } catch (err) {
    next(err);
  }
}

// DELETE /api/admin/reviews/:id {reason} — moderation removal (soft).
async function removeReview(req, res, next) {
  try {
    const reason = req.body?.reason;
    if (!reason?.trim()) {
      return res.status(400).json({ error: "A moderation reason is required" });
    }
    const db = await getDb();
    const review = await findById(db.collection("reviews"), req.params.id);
    if (!review) return res.status(404).json({ error: "Review not found" });
    await db.collection("reviews").updateOne(
      { _id: review._id },
      {
        $set: {
          status: "removed",
          moderationReason: reason.trim(),
          updatedAt: new Date(),
        },
      },
    );
    await recomputeProductRating(db, review.productId);
    const updated = await db.collection("reviews").findOne({ _id: review._id });
    res.json({ review: sanitizeReview(updated) });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  overview,
  listUsers,
  getUser,
  updateUserRole,
  blockUser,
  listSellerApplications,
  reviewSellerApplication,
  listProducts,
  updateProductStatus,
  deleteProduct,
  listOrders,
  getOrder,
  listPayments,
  listReviews,
  removeReview,
};
