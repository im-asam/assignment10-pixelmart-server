const router = require("express").Router();
const c = require("./creators.controller");

router.get("/featured", c.featuredCreators);

module.exports = router;
