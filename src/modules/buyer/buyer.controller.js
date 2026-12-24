const { ObjectId } = require("mongodb");
const { getDb } = require("../../config/db");
const {
  parsePagination,
  pageMeta,
  sanitizeOrder,
  sanitizeReview,
  sanitizePayment,
  findById,
  money,
} = require("../../utils/helpers");

function paidOrdersQuery(req) {
  return { buyerId: String(req.userId), paymentStatus: "paid" };
}

// GET /api/buyer/overview — stats via aggregation + recent activity.
async function overview(req, res, next) {
  try {
    const db = await getDb();
    const buyerId = String(req.userId);
    const [agg] = await db
      .collection("orders")
      .aggregate([
        { $match: { buyerId, paymentStatus: "paid" } },
        {
          $group: {
            _id: null,
            totalPurchases: { $sum: 1 },
            totalSpent: { $sum: "$total" },
            itemCount: { $sum: { $size: "$items" } },
          },
        },
      ])
      .toArray();
    const totalReviews = await db
      .collection("reviews")
      .countDocuments({ buyerId, status: "visible" });
    const recentPurchases = await db
      .collection("orders")
      .find(paidOrdersQuery(req))
      .sort({ createdAt: -1 })
      .limit(5)
      .toArray();
    const recentDownloads = [...(req.user?.downloadLog || [])]
      .sort((a, b) => new Date(b.at) - new Date(a.at))
      .slice(0, 5);
    res.json({
      stats: {
        totalPurchases: agg?.totalPurchases || 0,
        totalSpent: money(agg?.totalSpent || 0),
        downloadableCount: agg?.itemCount || 0,
        totalReviews,
      },
      recentPurchases: recentPurchases.map(sanitizeOrder),
      recentDownloads,
    });
  } catch (err) {
    next(err);
  }
}

// GET /api/buyer/purchases?page&limit — own paid orders, newest first.
async function purchases(req, res, next) {
  try {
    const { page, limit, skip } = parsePagination(req, 10);
    const db = await getDb();
    const query = paidOrdersQuery(req);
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

// GET /api/buyer/purchases/:id — own order + its payment record.
async function purchaseDetail(req, res, next) {
  try {
    const db = await getDb();
    const order = await findById(db.collection("orders"), req.params.id);
    if (!order || String(order.buyerId) !== String(req.userId)) {
      return res.status(404).json({ error: "Order not found" });
    }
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

// GET /api/buyer/reviews — own reviews.
async function myReviews(req, res, next) {
  try {
    const db = await getDb();
    const reviews = await db
      .collection("reviews")
      .find({ buyerId: String(req.userId) })
      .sort({ createdAt: -1 })
      .toArray();
    res.json({ reviews: reviews.map(sanitizeReview) });
  } catch (err) {
    next(err);
  }
}

// Flatten paid orders into one download entry per purchased product.
async function downloadEntries(db, req) {
  const orders = await db
    .collection("orders")
    .find(paidOrdersQuery(req))
    .sort({ createdAt: -1 })
    .toArray();
  const seen = new Map();
  for (const order of orders) {
    for (const item of order.items || []) {
      if (!seen.has(item.productId)) {
        seen.set(item.productId, {
          productId: item.productId,
          name: item.name,
          thumbnail: item.thumbnail,
          purchasedAt: order.paidAt || order.createdAt,
          orderId: String(order._id),
        });
      }
    }
  }
  // Enrich with current file metadata from the product docs.
  const ids = [...seen.keys()];
  if (ids.length) {
    const oidIds = ids.filter((id) => ObjectId.isValid(id)).map((id) => new ObjectId(id));
    const products = await db
      .collection("products")
      .find({ _id: { $in: [...oidIds, ...ids] } })
      .project({ fileType: 1, fileSize: 1 })
      .toArray();
    for (const p of products) {
      const entry = seen.get(String(p._id));
      if (entry) {
        entry.fileType = p.fileType || "";
        entry.fileSize = p.fileSize || "";
      }
    }
  }
  return [...seen.values()].map((e) => ({
    fileType: "",
    fileSize: "",
    ...e,
  }));
}

// GET /api/buyer/downloads — everything the buyer can download.
async function downloads(req, res, next) {
  try {
    const db = await getDb();
    res.json({ downloads: await downloadEntries(db, req) });
  } catch (err) {
    next(err);
  }
}

// GET /api/buyer/downloads/:productId — license/receipt file attachment,
// only when a paid order contains the product. Logs the download.
async function downloadFile(req, res, next) {
  try {
    const db = await getDb();
    const productId = String(req.params.productId);
    const order = await db.collection("orders").findOne({
      buyerId: String(req.userId),
      paymentStatus: "paid",
      "items.productId": productId,
    });
    if (!order) {
      return res
        .status(403)
        .json({ error: "You have not purchased this product" });
    }
    const product = await findById(db.collection("products"), productId);
    const item = (order.items || []).find((i) => i.productId === productId);
    const productName = product?.name || item?.name || "PixelMart product";

    if (req.user && req.userCollection) {
      await req.userCollection.updateOne(
        { _id: req.user._id },
        {
          $push: {
            downloadLog: { productId, productName, at: new Date() },
          },
        },
      );
    }

    const body = [
      "PixelMart — Digital Product License & Receipt",
      "==============================================",
      "",
      `Product: ${productName}`,
      `File type: ${product?.fileType || "digital download"}`,
      `File size: ${product?.fileSize || "n/a"}`,
      `Seller: ${product?.sellerName || item?.sellerName || ""}`,
      "",
      `Buyer: ${req.user?.name || order.buyerName || ""} <${order.buyerEmail || ""}>`,
      `Order ID: ${order._id}`,
      `Purchased: ${new Date(order.paidAt || order.createdAt).toISOString()}`,
      `Price paid: $${money(item?.price || 0).toFixed(2)}`,
      "",
      "License: single-user license for personal and commercial projects.",
      "Redistribution or resale of the source files is not permitted.",
      "",
      "Thank you for shopping on PixelMart.",
    ].join("\n");

    const filename = `${productName.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-license.txt`;
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
    res.send(body);
  } catch (err) {
    next(err);
  }
}

module.exports = {
  overview,
  purchases,
  purchaseDetail,
  myReviews,
  downloads,
  downloadFile,
};
