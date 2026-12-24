const { getDb } = require("../../config/db");
const {
  parsePagination,
  pageMeta,
  sanitizeProduct,
  sanitizeReview,
  findById,
  slugify,
  money,
  lastMonthKeys,
  monthLabel,
} = require("../../utils/helpers");

// Platform commission: 10% of each successful sale (requirement doc).
const COMMISSION_RATE = 0.1;

function commissionSplit(gross) {
  const commission = money(gross * COMMISSION_RATE);
  return { gross: money(gross), commission, net: money(gross - commission) };
}

// Paid order items belonging to this seller, flattened (aggregation).
async function sellerSaleRows(db, sellerId) {
  return db
    .collection("orders")
    .aggregate([
      { $match: { paymentStatus: "paid", "items.sellerId": sellerId } },
      { $unwind: "$items" },
      { $match: { "items.sellerId": sellerId } },
      { $sort: { createdAt: -1 } },
      {
        $project: {
          _id: 0,
          orderId: { $toString: "$_id" },
          productId: "$items.productId",
          productName: "$items.name",
          purchaseDate: { $ifNull: ["$paidAt", "$createdAt"] },
          quantity: "$items.quantity",
          gross: { $multiply: ["$items.price", "$items.quantity"] },
        },
      },
    ])
    .toArray();
}

// GET /api/seller/overview — product counts, sales, earnings, rating,
// last-6-months sales/earnings series and best sellers (aggregations).
async function overview(req, res, next) {
  try {
    const db = await getDb();
    const sellerId = String(req.userId);

    const statusRows = await db
      .collection("products")
      .aggregate([
        { $match: { sellerId } },
        { $group: { _id: "$status", count: { $sum: 1 } } },
      ])
      .toArray();
    const byStatus = Object.fromEntries(statusRows.map((r) => [r._id, r.count]));

    const [salesAgg] = await db
      .collection("orders")
      .aggregate([
        { $match: { paymentStatus: "paid", "items.sellerId": sellerId } },
        { $unwind: "$items" },
        { $match: { "items.sellerId": sellerId } },
        {
          $group: {
            _id: null,
            totalSales: { $sum: "$items.quantity" },
            gross: { $sum: { $multiply: ["$items.price", "$items.quantity"] } },
          },
        },
      ])
      .toArray();

    const [ratingAgg] = await db
      .collection("products")
      .aggregate([
        { $match: { sellerId, status: "approved", reviewCount: { $gt: 0 } } },
        {
          $group: {
            _id: null,
            weighted: { $sum: { $multiply: ["$rating", "$reviewCount"] } },
            reviews: { $sum: "$reviewCount" },
          },
        },
      ])
      .toArray();

    const monthlyRows = await db
      .collection("orders")
      .aggregate([
        { $match: { paymentStatus: "paid", "items.sellerId": sellerId } },
        { $unwind: "$items" },
        { $match: { "items.sellerId": sellerId } },
        {
          $group: {
            _id: {
              $dateToString: {
                format: "%Y-%m",
                date: { $ifNull: ["$paidAt", "$createdAt"] },
              },
            },
            sales: { $sum: "$items.quantity" },
            gross: { $sum: { $multiply: ["$items.price", "$items.quantity"] } },
          },
        },
      ])
      .toArray();
    const monthlyMap = new Map(monthlyRows.map((r) => [r._id, r]));
    const monthly = lastMonthKeys(6).map((key) => {
      const row = monthlyMap.get(key);
      const gross = row?.gross || 0;
      return {
        month: monthLabel(key),
        sales: row?.sales || 0,
        earnings: commissionSplit(gross).net,
      };
    });

    const bestSelling = await db
      .collection("products")
      .find({ sellerId, status: "approved" })
      .sort({ totalSales: -1 })
      .limit(5)
      .toArray();

    const gross = salesAgg?.gross || 0;
    res.json({
      stats: {
        totalProducts: statusRows.reduce((sum, r) => sum + r.count, 0),
        approved: byStatus.approved || 0,
        pending: byStatus.pending || 0,
        rejected: byStatus.rejected || 0,
        archived: byStatus.archived || 0,
        totalSales: salesAgg?.totalSales || 0,
        estimatedEarnings: commissionSplit(gross).net,
        averageRating: ratingAgg?.reviews
          ? Math.round((ratingAgg.weighted / ratingAgg.reviews) * 10) / 10
          : 0,
      },
      monthly,
      bestSelling: bestSelling.map((p) => sanitizeProduct(p)),
    });
  } catch (err) {
    next(err);
  }
}

// GET /api/seller/products?status&page&limit — own products, all statuses.
async function listMyProducts(req, res, next) {
  try {
    const { page, limit, skip } = parsePagination(req, 10);
    const query = { sellerId: String(req.userId) };
    if (req.query.status && req.query.status !== "all") {
      query.status = req.query.status;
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
      products: products.map((p) => sanitizeProduct(p, { includePrivate: true })),
      ...pageMeta(total, page, limit),
    });
  } catch (err) {
    next(err);
  }
}

function validateProductInput(body, { partial = false } = {}) {
  const out = {};
  const strFields = [
    "name",
    "category",
    "shortDescription",
    "description",
    "thumbnail",
    "storageKey",
    "fileType",
    "fileSize",
  ];
  for (const key of strFields) {
    if (body?.[key] !== undefined) out[key] = String(body[key]).trim();
  }
  if (body?.previewImages !== undefined) {
    out.previewImages = Array.isArray(body.previewImages)
      ? body.previewImages.filter((u) => typeof u === "string" && u.trim())
      : [];
  }
  if (body?.tags !== undefined) {
    out.tags = Array.isArray(body.tags)
      ? body.tags.map((t) => String(t).trim().toLowerCase()).filter(Boolean)
      : String(body.tags).split(",").map((t) => t.trim().toLowerCase()).filter(Boolean);
  }
  if (body?.price !== undefined) out.price = Number(body.price);
  if (body?.discountPrice !== undefined) {
    out.discountPrice =
      body.discountPrice === null || body.discountPrice === ""
        ? null
        : Number(body.discountPrice);
  }

  if (!partial) {
    for (const key of ["name", "category", "shortDescription", "description", "thumbnail", "fileType"]) {
      if (!out[key]) return { error: `${key} is required` };
    }
    if (out.price === undefined) return { error: "price is required" };
  }
  if (out.price !== undefined && (!Number.isFinite(out.price) || out.price < 0)) {
    return { error: "price must be a valid number" };
  }
  if (
    out.discountPrice !== undefined &&
    out.discountPrice !== null &&
    (!Number.isFinite(out.discountPrice) || out.discountPrice < 0)
  ) {
    return { error: "discountPrice must be a valid number" };
  }
  if (
    out.price !== undefined &&
    out.discountPrice != null &&
    out.discountPrice >= out.price
  ) {
    return { error: "discountPrice must be lower than price" };
  }
  return { values: out };
}

async function uniqueSlug(db, name, excludeId = null) {
  const base = slugify(name) || "product";
  let slug = base;
  let n = 2;
  for (;;) {
    const existing = await db.collection("products").findOne({ slug });
    if (!existing || String(existing._id) === String(excludeId)) return slug;
    slug = `${base}-${n++}`;
  }
}

// POST /api/seller/products — new products always start as pending.
async function createProduct(req, res, next) {
  try {
    const { values, error } = validateProductInput(req.body);
    if (error) return res.status(400).json({ error });
    const db = await getDb();
    const now = new Date();
    const product = {
      name: values.name,
      slug: await uniqueSlug(db, values.name),
      shortDescription: values.shortDescription,
      description: values.description,
      category: values.category,
      categorySlug: slugify(values.category),
      thumbnail: values.thumbnail,
      previewImages: values.previewImages || [],
      storageKey: values.storageKey || "",
      fileType: values.fileType,
      fileSize: values.fileSize || "",
      price: money(values.price),
      discountPrice: values.discountPrice != null ? money(values.discountPrice) : null,
      tags: values.tags || [],
      sellerId: String(req.userId),
      sellerName: req.user?.name || "",
      sellerImage: req.user?.image || null,
      status: "pending",
      rejectionReason: null,
      totalSales: 0,
      rating: 0,
      reviewCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    const result = await db.collection("products").insertOne(product);
    res
      .status(201)
      .json({ product: sanitizeProduct({ ...product, _id: result.insertedId }, { includePrivate: true }) });
  } catch (err) {
    next(err);
  }
}

async function findOwnProduct(req, res) {
  const db = await getDb();
  const product = await findById(db.collection("products"), req.params.id);
  if (!product) {
    res.status(404).json({ error: "Product not found" });
    return { db, product: null };
  }
  if (String(product.sellerId) !== String(req.userId)) {
    res.status(403).json({ error: "Forbidden: this product is not yours" });
    return { db, product: null };
  }
  return { db, product };
}

// GET /api/seller/products/:id — own product (incl. storageKey for editing).
async function getMyProduct(req, res, next) {
  try {
    const { product } = await findOwnProduct(req, res);
    if (!product) return;
    res.json({ product: sanitizeProduct(product, { includePrivate: true }) });
  } catch (err) {
    next(err);
  }
}

const IMPORTANT_FIELDS = [
  "name",
  "category",
  "shortDescription",
  "description",
  "thumbnail",
  "previewImages",
  "storageKey",
  "fileType",
  "fileSize",
  "price",
  "discountPrice",
  "tags",
];

// PATCH /api/seller/products/:id — own only. Editing important fields of
// an approved/rejected product sends it back to pending for re-review.
async function updateProduct(req, res, next) {
  try {
    const { db, product } = await findOwnProduct(req, res);
    if (!product) return;
    const { values, error } = validateProductInput(req.body, { partial: true });
    if (error) return res.status(400).json({ error });
    if (Object.keys(values).length === 0) {
      return res.status(400).json({ error: "No valid fields to update" });
    }
    // Cross-check discount against the effective price after the update.
    const effectivePrice = values.price !== undefined ? values.price : product.price;
    const effectiveDiscount =
      values.discountPrice !== undefined ? values.discountPrice : product.discountPrice;
    if (effectiveDiscount != null && effectiveDiscount >= effectivePrice) {
      return res.status(400).json({ error: "discountPrice must be lower than price" });
    }

    const updates = { ...values, updatedAt: new Date() };
    if (values.price !== undefined) updates.price = money(values.price);
    if (values.discountPrice != null) updates.discountPrice = money(values.discountPrice);
    if (values.category) updates.categorySlug = slugify(values.category);
    if (values.name && values.name !== product.name) {
      updates.slug = await uniqueSlug(db, values.name, product._id);
    }
    const touchesImportant = IMPORTANT_FIELDS.some((f) => values[f] !== undefined);
    if (touchesImportant && ["approved", "rejected"].includes(product.status)) {
      updates.status = "pending";
      updates.rejectionReason = null;
    }
    await db.collection("products").updateOne({ _id: product._id }, { $set: updates });
    const updated = await db.collection("products").findOne({ _id: product._id });
    res.json({ product: sanitizeProduct(updated, { includePrivate: true }) });
  } catch (err) {
    next(err);
  }
}

// DELETE /api/seller/products/:id — archives (soft delete), own only.
async function archiveProduct(req, res, next) {
  try {
    const { db, product } = await findOwnProduct(req, res);
    if (!product) return;
    await db
      .collection("products")
      .updateOne(
        { _id: product._id },
        { $set: { status: "archived", updatedAt: new Date() } },
      );
    res.json({ archived: true });
  } catch (err) {
    next(err);
  }
}

// GET /api/seller/sales?page&limit — per-item sales with 10% commission.
async function sales(req, res, next) {
  try {
    const { page, limit, skip } = parsePagination(req, 10);
    const db = await getDb();
    const rows = await sellerSaleRows(db, String(req.userId));
    const pageRows = rows.slice(skip, skip + limit).map((r) => ({
      orderId: r.orderId,
      productName: r.productName,
      purchaseDate: r.purchaseDate,
      quantity: r.quantity,
      ...commissionSplit(r.gross),
    }));
    res.json({ sales: pageRows, ...pageMeta(rows.length, page, limit) });
  } catch (err) {
    next(err);
  }
}

// GET /api/seller/earnings — gross/commission/net summary + history.
async function earnings(req, res, next) {
  try {
    const db = await getDb();
    const rows = await sellerSaleRows(db, String(req.userId));
    const gross = rows.reduce((sum, r) => sum + r.gross, 0);
    const totalSales = rows.reduce((sum, r) => sum + r.quantity, 0);
    res.json({
      summary: { ...commissionSplit(gross), totalSales },
      history: rows.map((r) => ({
        orderId: r.orderId,
        date: r.purchaseDate,
        productName: r.productName,
        ...commissionSplit(r.gross),
      })),
    });
  } catch (err) {
    next(err);
  }
}

// GET /api/seller/reviews?productId&rating — reviews on own products.
async function myReviews(req, res, next) {
  try {
    const db = await getDb();
    const ownProducts = await db
      .collection("products")
      .find({ sellerId: String(req.userId) })
      .project({ _id: 1 })
      .toArray();
    const ownIds = ownProducts.map((p) => String(p._id));
    const query = { productId: { $in: ownIds }, status: "visible" };
    if (req.query.productId) {
      if (!ownIds.includes(String(req.query.productId))) {
        return res.json({ reviews: [] });
      }
      query.productId = String(req.query.productId);
    }
    if (req.query.rating && Number.isFinite(Number(req.query.rating))) {
      query.rating = Number(req.query.rating);
    }
    const reviews = await db
      .collection("reviews")
      .find(query)
      .sort({ createdAt: -1 })
      .toArray();
    res.json({ reviews: reviews.map(sanitizeReview) });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  overview,
  listMyProducts,
  createProduct,
  getMyProduct,
  updateProduct,
  archiveProduct,
  sales,
  earnings,
  myReviews,
  COMMISSION_RATE,
};
