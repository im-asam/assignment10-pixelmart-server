const { getDb } = require("../../config/db");
const { sanitizeReview, findById } = require("../../utils/helpers");
const { recomputeProductRating } = require("./reviews.service");

// GET /api/reviews/featured?limit=6 — visible, rating >= 4, newest first.
async function featuredReviews(req, res, next) {
  try {
    const limit = Math.min(24, Math.max(1, parseInt(req.query.limit, 10) || 6));
    const db = await getDb();
    const reviews = await db
      .collection("reviews")
      .find({ status: "visible", rating: { $gte: 4 } })
      .sort({ createdAt: -1 })
      .limit(limit)
      .toArray();
    res.json({ reviews: reviews.map(sanitizeReview) });
  } catch (err) {
    next(err);
  }
}

function validateReviewInput(body) {
  const rating = Number(body?.rating);
  const comment = typeof body?.comment === "string" ? body.comment.trim() : "";
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    return { error: "Rating must be a whole number between 1 and 5" };
  }
  if (!comment) return { error: "Comment is required" };
  return { rating, comment };
}

// POST /api/reviews — buyer only; must own the product via a paid order,
// one visible review per product, never on your own product.
async function createReview(req, res, next) {
  try {
    const { productId } = req.body || {};
    const { rating, comment, error } = validateReviewInput(req.body);
    if (error) return res.status(400).json({ error });
    if (!productId) return res.status(400).json({ error: "productId is required" });

    const db = await getDb();
    const product = await findById(db.collection("products"), productId);
    if (!product) return res.status(404).json({ error: "Product not found" });
    if (String(product.sellerId) === String(req.userId)) {
      return res.status(403).json({ error: "You cannot review your own product" });
    }

    const paidOrder = await db.collection("orders").findOne({
      buyerId: String(req.userId),
      paymentStatus: "paid",
      "items.productId": String(product._id),
    });
    if (!paidOrder) {
      return res
        .status(403)
        .json({ error: "You can only review products you have purchased" });
    }

    const existing = await db.collection("reviews").findOne({
      productId: String(product._id),
      buyerId: String(req.userId),
      status: "visible",
    });
    if (existing) {
      return res
        .status(409)
        .json({ error: "You have already reviewed this product" });
    }

    const review = {
      productId: String(product._id),
      productName: product.name,
      buyerId: String(req.userId),
      buyerName: req.user?.name || "",
      buyerImage: req.user?.image || null,
      rating,
      comment,
      status: "visible",
      moderationReason: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const result = await db.collection("reviews").insertOne(review);
    await recomputeProductRating(db, product._id);
    res.status(201).json({ review: sanitizeReview({ ...review, _id: result.insertedId }) });
  } catch (err) {
    next(err);
  }
}

// PATCH /api/reviews/:id — owner only.
async function updateReview(req, res, next) {
  try {
    const { rating, comment, error } = validateReviewInput(req.body);
    if (error) return res.status(400).json({ error });
    const db = await getDb();
    const review = await findById(db.collection("reviews"), req.params.id);
    if (!review) return res.status(404).json({ error: "Review not found" });
    if (String(review.buyerId) !== String(req.userId)) {
      return res.status(403).json({ error: "Forbidden: this review is not yours" });
    }
    await db.collection("reviews").updateOne(
      { _id: review._id },
      { $set: { rating, comment, updatedAt: new Date() } },
    );
    await recomputeProductRating(db, review.productId);
    const updated = await db.collection("reviews").findOne({ _id: review._id });
    res.json({ review: sanitizeReview(updated) });
  } catch (err) {
    next(err);
  }
}

// DELETE /api/reviews/:id — owner only.
async function deleteReview(req, res, next) {
  try {
    const db = await getDb();
    const review = await findById(db.collection("reviews"), req.params.id);
    if (!review) return res.status(404).json({ error: "Review not found" });
    if (String(review.buyerId) !== String(req.userId)) {
      return res.status(403).json({ error: "Forbidden: this review is not yours" });
    }
    await db.collection("reviews").deleteOne({ _id: review._id });
    await recomputeProductRating(db, review.productId);
    res.json({ deleted: true });
  } catch (err) {
    next(err);
  }
}

module.exports = { featuredReviews, createReview, updateReview, deleteReview };
