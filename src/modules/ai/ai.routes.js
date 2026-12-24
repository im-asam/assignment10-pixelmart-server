const router = require("express").Router();
const c = require("./ai.controller");

router.post("/recommend", c.recommend);

module.exports = router;
