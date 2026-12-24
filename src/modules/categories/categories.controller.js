const { getDb } = require("../../config/db");

// GET /api/categories — active categories with approved product counts
// (aggregation: $lookup approved products, count them per category).
async function listCategories(req, res, next) {
  try {
    const db = await getDb();
    const categories = await db
      .collection("categories")
      .aggregate([
        { $match: { status: "active" } },
        {
          $lookup: {
            from: "products",
            let: { slug: "$slug", name: "$name" },
            pipeline: [
              {
                $match: {
                  $expr: {
                    $and: [
                      { $eq: ["$status", "approved"] },
                      {
                        $or: [
                          { $eq: ["$categorySlug", "$$slug"] },
                          { $eq: ["$category", "$$name"] },
                        ],
                      },
                    ],
                  },
                },
              },
              { $count: "count" },
            ],
            as: "approved",
          },
        },
        {
          $addFields: {
            productCount: { $ifNull: [{ $first: "$approved.count" }, 0] },
          },
        },
        { $project: { approved: 0 } },
        { $sort: { name: 1 } },
      ])
      .toArray();
    res.json({
      categories: categories.map((c) => ({ ...c, _id: String(c._id) })),
    });
  } catch (err) {
    next(err);
  }
}

module.exports = { listCategories };
