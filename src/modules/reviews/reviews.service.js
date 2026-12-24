const { ObjectId } = require("mongodb");

// Recompute a product's rating + reviewCount from its visible reviews
// (aggregation pipeline) and persist them on the product doc.
async function recomputeProductRating(db, productId) {
  const [agg] = await db
    .collection("reviews")
    .aggregate([
      { $match: { productId: String(productId), status: "visible" } },
      { $group: { _id: null, avg: { $avg: "$rating" }, count: { $sum: 1 } } },
    ])
    .toArray();
  const rating = agg ? Math.round(agg.avg * 10) / 10 : 0;
  const reviewCount = agg ? agg.count : 0;
  const filter = ObjectId.isValid(productId)
    ? { _id: new ObjectId(productId) }
    : { _id: String(productId) };
  await db
    .collection("products")
    .updateOne(filter, { $set: { rating, reviewCount, updatedAt: new Date() } });
  return { rating, reviewCount };
}

module.exports = { recomputeProductRating };
