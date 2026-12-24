const router = require("express").Router();
const { verifyToken, verifyBuyer } = require("../../middleware/auth");
const c = require("./buyer.controller");

router.use(verifyToken, verifyBuyer);
router.get("/overview", c.overview);
router.get("/purchases/:id", c.purchaseDetail);
router.get("/purchases", c.purchases);
router.get("/reviews", c.myReviews);
router.get("/downloads/:productId", c.downloadFile);
router.get("/downloads", c.downloads);

module.exports = router;
