const { getDb } = require("../../config/db");
const {
  escapeRegex,
  parsePagination,
  pageMeta,
  sanitizeProduct,
  sanitizeReview,
  findById,
  slugify,
} = require("../../utils/helpers");

// Price sorts use the effective (discounted) price customers actually pay,
// computed in the aggregation pipeline below.
const SORTS = {
  "price-asc": { effectivePrice: 1, createdAt: -1 },
  "price-desc": { effectivePrice: -1, createdAt: -1 },
  recent: { createdAt: -1 },
  "best-selling": { totalSales: -1 },
};

// GET /api/products — public, approved only. Server-side keyword search
// (name/description/tags), category/price/rating/fileType filters,
// sorting and pagination (Challenge 1).
async function listProducts(req, res, next) {
  try {
    const { keyword, category, minPrice, maxPrice, minRating, fileType, sort } =
      req.query;
    const query = { status: "approved" };

    if (keyword) {
      const regex = new RegExp(escapeRegex(keyword), "i");
      query.$or = [{ name: regex }, { description: regex }, { tags: regex }];
    }
    if (category && category !== "all") {
      query.$or = query.$or || undefined;
      const catFilter = {
        $or: [{ category: category }, { categorySlug: slugify(category) }],
      };
      if (query.$or) {
        query.$and = [{ $or: query.$or }, catFilter];
        delete query.$or;
      } else {
        Object.assign(query, catFilter);
      }
    }
    const priceFilter = {};
    if (minPrice !== undefined && minPrice !== "" && Number.isFinite(Number(minPrice))) {
      priceFilter.$gte = Number(minPrice);
    }
    if (maxPrice !== undefined && maxPrice !== "" && Number.isFinite(Number(maxPrice))) {
      priceFilter.$lte = Number(maxPrice);
    }
    if (minRating !== undefined && minRating !== "" && Number.isFinite(Number(minRating))) {
      query.rating = { $gte: Number(minRating) };
    }
    if (fileType && fileType !== "all") query.fileType = fileType;

    const { page, limit, skip } = parsePagination(req, 9);
    const db = await getDb();
    const coll = db.collection("products");
    const pipeline = [
      { $match: query },
      {
        $addFields: {
          effectivePrice: { $ifNull: ["$discountPrice", "$price"] },
        },
      },
    ];
    if (Object.keys(priceFilter).length) {
      pipeline.push({ $match: { effectivePrice: priceFilter } });
    }
    pipeline.push(
      { $sort: SORTS[sort] || { createdAt: -1 } },
      {
        $facet: {
          data: [{ $skip: skip }, { $limit: limit }],
          meta: [{ $count: "total" }],
        },
      },
    );
    const [result] = await coll.aggregate(pipeline).toArray();
    const products = result.data;
    const total = result.meta[0]?.total || 0;
    res.json({
      products: products.map((p) => sanitizeProduct(p)),
      ...pageMeta(total, page, limit),
    });
  } catch (err) {
    next(err);
  }
}

// GET /api/products/featured — exactly up to 6, best rating then sales.
async function featuredProducts(req, res, next) {
  try {
    const db = await getDb();
    const products = await db
      .collection("products")
      .find({ status: "approved" })
      .sort({ rating: -1, totalSales: -1, createdAt: -1 })
      .limit(6)
      .toArray();
    res.json({ products: products.map((p) => sanitizeProduct(p)) });
  } catch (err) {
    next(err);
  }
}

// GET /api/products/trending?limit=8 — approved, most sold first.
async function trendingProducts(req, res, next) {
  try {
    const limit = Math.min(24, Math.max(1, parseInt(req.query.limit, 10) || 8));
    const db = await getDb();
    const products = await db
      .collection("products")
      .find({ status: "approved" })
      .sort({ totalSales: -1, rating: -1 })
      .limit(limit)
      .toArray();
    res.json({ products: products.map((p) => sanitizeProduct(p)) });
  } catch (err) {
    next(err);
  }
}

// GET /api/products/recent?limit=8 — newest approved first.
async function recentProducts(req, res, next) {
  try {
    const limit = Math.min(24, Math.max(1, parseInt(req.query.limit, 10) || 8));
    const db = await getDb();
    const products = await db
      .collection("products")
      .find({ status: "approved" })
      .sort({ createdAt: -1 })
      .limit(limit)
      .toArray();
    res.json({ products: products.map((p) => sanitizeProduct(p)) });
  } catch (err) {
    next(err);
  }
}

// GET /api/products/:id — approved only, storageKey never leaked.
async function getProduct(req, res, next) {
  try {
    const db = await getDb();
    const product = await findById(db.collection("products"), req.params.id);
    if (!product || product.status !== "approved") {
      return res.status(404).json({ error: "Product not found" });
    }
    res.json({ product: sanitizeProduct(product) });
  } catch (err) {
    next(err);
  }
}

// GET /api/products/:id/reviews — visible reviews for one product.
async function getProductReviews(req, res, next) {
  try {
    const db = await getDb();
    const reviews = await db
      .collection("reviews")
      .find({ productId: String(req.params.id), status: "visible" })
      .sort({ createdAt: -1 })
      .toArray();
    res.json({ reviews: reviews.map(sanitizeReview) });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  listProducts,
  featuredProducts,
  trendingProducts,
  recentProducts,
  getProduct,
  getProductReviews,
};
