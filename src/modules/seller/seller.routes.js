const router = require("express").Router();
const { verifyToken, verifySeller } = require("../../middleware/auth");
const c = require("./seller.controller");

// Note: POST /api/seller/apply + GET /api/seller/application live in the
// users module (buyer-facing) and are mounted before this router.
router.use(verifyToken, verifySeller);
router.get("/overview", c.overview);
router.get("/products/:id", c.getMyProduct);
router.patch("/products/:id", c.updateProduct);
router.delete("/products/:id", c.archiveProduct);
router.get("/products", c.listMyProducts);
router.post("/products", c.createProduct);
router.get("/sales", c.sales);
router.get("/earnings", c.earnings);
router.get("/reviews", c.myReviews);

module.exports = router;
