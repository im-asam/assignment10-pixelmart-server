const router = require("express").Router();
const { verifyToken, verifyAdmin } = require("../../middleware/auth");
const c = require("./admin.controller");

router.use(verifyToken, verifyAdmin);
router.get("/overview", c.overview);
router.get("/users/:id", c.getUser);
router.patch("/users/:id/role", c.updateUserRole);
router.patch("/users/:id/block", c.blockUser);
router.get("/users", c.listUsers);
router.get("/seller-applications", c.listSellerApplications);
router.patch("/seller-applications/:userId", c.reviewSellerApplication);
router.get("/products", c.listProducts);
router.patch("/products/:id/status", c.updateProductStatus);
router.delete("/products/:id", c.deleteProduct);
router.get("/orders/:id", c.getOrder);
router.get("/orders", c.listOrders);
router.get("/payments", c.listPayments);
router.get("/reviews", c.listReviews);
router.delete("/reviews/:id", c.removeReview);

module.exports = router;
