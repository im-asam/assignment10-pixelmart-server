const router = require("express").Router();
const c = require("./products.controller");

// Static segments before /:id so they are not treated as ids.
router.get("/", c.listProducts);
router.get("/featured", c.featuredProducts);
router.get("/trending", c.trendingProducts);
router.get("/recent", c.recentProducts);
router.get("/:id/reviews", c.getProductReviews);
router.get("/:id", c.getProduct);

module.exports = router;
