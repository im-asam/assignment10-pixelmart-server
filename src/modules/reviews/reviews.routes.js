const router = require("express").Router();
const { verifyToken, verifyBuyer } = require("../../middleware/auth");
const c = require("./reviews.controller");

router.get("/featured", c.featuredReviews);
router.post("/", verifyToken, verifyBuyer, c.createReview);
router.patch("/:id", verifyToken, verifyBuyer, c.updateReview);
router.delete("/:id", verifyToken, verifyBuyer, c.deleteReview);

module.exports = router;
