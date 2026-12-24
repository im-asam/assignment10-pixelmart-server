const router = require("express").Router();
const { verifyToken, verifyBuyer } = require("../../middleware/auth");
const c = require("./checkout.controller");

router.post("/", verifyToken, verifyBuyer, c.createCheckout);
router.post("/verify", verifyToken, verifyBuyer, c.verifyCheckout);

module.exports = router;
