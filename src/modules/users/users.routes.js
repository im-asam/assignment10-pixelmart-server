const router = require("express").Router();
const { verifyToken, verifyBuyer } = require("../../middleware/auth");
const c = require("./users.controller");

// Mounted at /api — paths are spelled out in full.
router.get("/me", verifyToken, c.getMe);
router.patch("/me/profile", verifyToken, c.updateProfile);
router.get("/me/wishlist", verifyToken, verifyBuyer, c.getWishlist);
router.post("/me/wishlist/:productId", verifyToken, verifyBuyer, c.addWishlist);
router.delete("/me/wishlist/:productId", verifyToken, verifyBuyer, c.removeWishlist);
router.post("/seller/apply", verifyToken, verifyBuyer, c.applySeller);
router.get("/seller/application", verifyToken, c.getSellerApplication);

module.exports = router;
