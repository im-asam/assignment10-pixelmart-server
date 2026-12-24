const { getDb } = require("../../config/db");
const {
  sanitizeUser,
  sanitizeProduct,
  findById,
} = require("../../utils/helpers");

// GET /api/me — current user (no secrets).
async function getMe(req, res) {
  if (!req.user) return res.status(404).json({ error: "User not found" });
  res.json({ user: sanitizeUser(req.user) });
}

// PATCH /api/me/profile — whitelisted fields only; role/status/email
// changes are ignored so a user can never promote or unblock themselves.
async function updateProfile(req, res, next) {
  try {
    if (!req.user) return res.status(404).json({ error: "User not found" });
    const allowed = ["name", "image", "phone", "bio"];
    const updates = {};
    for (const key of allowed) {
      if (req.body && req.body[key] !== undefined) {
        updates[key] = typeof req.body[key] === "string" ? req.body[key].trim() : req.body[key];
      }
    }
    if (updates.name !== undefined && !updates.name) {
      return res.status(400).json({ error: "Name cannot be empty" });
    }
    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ error: "No valid fields to update" });
    }
    updates.updatedAt = new Date();
    await req.userCollection.updateOne({ _id: req.user._id }, { $set: updates });
    const updated = await req.userCollection.findOne({ _id: req.user._id });
    res.json({ user: sanitizeUser(updated) });
  } catch (err) {
    next(err);
  }
}

// POST /api/seller/apply — buyer only. Re-applying after a rejection (or
// editing a pending application) replaces the previous application.
async function applySeller(req, res, next) {
  try {
    if (!req.user) return res.status(404).json({ error: "User not found" });
    const { storeName, storeDescription, contactEmail, contactPhone, portfolioUrl } =
      req.body || {};
    if (!storeName?.trim() || !storeDescription?.trim() || !contactEmail?.trim() || !contactPhone?.trim()) {
      return res.status(400).json({
        error: "storeName, storeDescription, contactEmail and contactPhone are required",
      });
    }
    if (req.user.sellerApplication?.status === "approved") {
      return res.status(409).json({ error: "You are already an approved seller" });
    }
    const application = {
      storeName: storeName.trim(),
      storeDescription: storeDescription.trim(),
      contactEmail: contactEmail.trim(),
      contactPhone: contactPhone.trim(),
      portfolioUrl: portfolioUrl?.trim() || "",
      status: "pending",
      appliedAt: new Date(),
      reviewedAt: null,
      rejectionReason: null,
    };
    await req.userCollection.updateOne(
      { _id: req.user._id },
      { $set: { sellerApplication: application, updatedAt: new Date() } },
    );
    res.status(201).json({ application });
  } catch (err) {
    next(err);
  }
}

// GET /api/seller/application — own application (or null) + current role.
async function getSellerApplication(req, res) {
  if (!req.user) return res.status(404).json({ error: "User not found" });
  res.json({
    application: req.user.sellerApplication || null,
    role: req.user.role || "buyer",
  });
}

// GET /api/me/wishlist — wishlisted approved products.
async function getWishlist(req, res, next) {
  try {
    if (!req.user) return res.status(404).json({ error: "User not found" });
    const ids = (req.user.wishlist || []).map(String);
    if (!ids.length) return res.json({ products: [] });
    const db = await getDb();
    const { ObjectId } = require("mongodb");
    const oidIds = ids.filter((id) => ObjectId.isValid(id)).map((id) => new ObjectId(id));
    const products = await db
      .collection("products")
      .find({ _id: { $in: [...oidIds, ...ids] }, status: "approved" })
      .toArray();
    // Preserve wishlist order.
    const byId = new Map(products.map((p) => [String(p._id), p]));
    res.json({
      products: ids.map((id) => byId.get(id)).filter(Boolean).map((p) => sanitizeProduct(p)),
    });
  } catch (err) {
    next(err);
  }
}

// POST /api/me/wishlist/:productId — buyer only, idempotent add.
async function addWishlist(req, res, next) {
  try {
    if (!req.user) return res.status(404).json({ error: "User not found" });
    const db = await getDb();
    const product = await findById(db.collection("products"), req.params.productId);
    if (!product || product.status !== "approved") {
      return res.status(404).json({ error: "Product not found" });
    }
    await req.userCollection.updateOne(
      { _id: req.user._id },
      { $addToSet: { wishlist: String(product._id) }, $set: { updatedAt: new Date() } },
    );
    const updated = await req.userCollection.findOne({ _id: req.user._id });
    res.json({ wishlist: updated.wishlist || [] });
  } catch (err) {
    next(err);
  }
}

// DELETE /api/me/wishlist/:productId — buyer only.
async function removeWishlist(req, res, next) {
  try {
    if (!req.user) return res.status(404).json({ error: "User not found" });
    await req.userCollection.updateOne(
      { _id: req.user._id },
      { $pull: { wishlist: String(req.params.productId) }, $set: { updatedAt: new Date() } },
    );
    const updated = await req.userCollection.findOne({ _id: req.user._id });
    res.json({ wishlist: updated.wishlist || [] });
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getMe,
  updateProfile,
  applySeller,
  getSellerApplication,
  getWishlist,
  addWishlist,
  removeWishlist,
};
