/**
 * PixelMart seed script.
 *
 * Order matters: start the CLIENT first (BetterAuth signup lives there),
 * then run `npm run seed` here. Demo/extra users are created through the
 * client's BetterAuth signup endpoint so they can really log in; role,
 * status and store details are then set directly in MongoDB.
 *
 * Idempotent-ish: categories/products upsert by slug, users by email,
 * and seed orders/payments/reviews are tagged `seed: true` and replaced
 * on every run.
 */
require("dotenv").config({ path: require("path").join(__dirname, "..", ".env") });
const { getDb, ensureIndexes } = require("../src/config/db");
const { slugify, money } = require("../src/utils/helpers");

const CLIENT_URL = (process.env.CLIENT_URL || "http://localhost:3000").replace(/\/$/, "");

const CATEGORIES = [
  { name: "UI Kits", slug: "ui-kits", description: "Interface kits, design systems and component libraries.", icon: "LayoutGrid" },
  { name: "Templates", slug: "templates", description: "Website, dashboard and landing page templates.", icon: "LayoutTemplate" },
  { name: "Icons & Graphics", slug: "icons-graphics", description: "Icon packs, illustrations and graphic assets.", icon: "Shapes" },
  { name: "Fonts", slug: "fonts", description: "Display and text typefaces for print and screen.", icon: "Type" },
  { name: "E-books", slug: "e-books", description: "Guides and books on design, code and business.", icon: "BookOpen" },
  { name: "Courses", slug: "courses", description: "Video courses and workshop recordings.", icon: "GraduationCap" },
  { name: "Presets & LUTs", slug: "presets-luts", description: "Photo presets and video colour LUTs.", icon: "SlidersHorizontal" },
  { name: "Audio", slug: "audio", description: "Music loops, sound effects and sample packs.", icon: "AudioLines" },
];

// Demo trio (documented in README) + extra sellers/buyers so dashboards,
// charts and creator lists have real spread.
const USERS = [
  { name: "PixelMart Admin", email: "admin@pixelmart.com", password: "Admin@123", role: "admin", bio: "PixelMart platform administrator." },
  { name: "Sara Rahman", email: "seller@pixelmart.com", password: "Seller@123", role: "seller", bio: "Product designer crafting UI kits and templates.", store: { storeName: "Sara Studio", storeDescription: "Clean UI kits and templates for modern web products." } },
  { name: "Demo Buyer", email: "buyer@pixelmart.com", password: "Buyer@123", role: "buyer", bio: "Demo buyer account." },
  { name: "Tanvir Hasan", email: "tanvir@pixelmart.com", password: "Seller@123", role: "seller", bio: "Frontend developer selling production-ready templates.", store: { storeName: "Tanvir Builds", storeDescription: "Next.js and dashboard templates that ship fast." } },
  { name: "Maya Chen", email: "maya@pixelmart.com", password: "Seller@123", role: "seller", bio: "Illustrator and icon designer.", store: { storeName: "Maya Makes", storeDescription: "Hand-drawn icons, illustrations and graphic packs." } },
  { name: "Arif Chowdhury", email: "arif@pixelmart.com", password: "Seller@123", role: "seller", bio: "Photographer and colourist.", store: { storeName: "Arif Colour Lab", storeDescription: "Presets and LUTs for photo and film." } },
  { name: "Nusrat Jahan", email: "nusrat@pixelmart.com", password: "Buyer@123", role: "buyer", bio: "" },
  { name: "Imran Sheikh", email: "imran@pixelmart.com", password: "Buyer@123", role: "buyer", bio: "" },
  { name: "Lena Fischer", email: "lena@pixelmart.com", password: "Buyer@123", role: "buyer", bio: "" },
  { name: "Diego Alvarez", email: "diego@pixelmart.com", password: "Buyer@123", role: "buyer", bio: "" },
];

const img = (id) => `https://images.unsplash.com/${id}?w=900&q=80&auto=format&fit=crop`;

// sellerKey = email of the owning seller. status defaults to approved.
const PRODUCTS = [
  { name: "Nova UI Kit — 240 Components", category: "UI Kits", seller: "seller@pixelmart.com", price: 49, discountPrice: 34, fileType: "Figma", fileSize: "84 MB", tags: ["ui kit", "figma", "components", "design system"], thumbnail: img("photo-1558655146-9f40138edfeb"), previewImages: [img("photo-1561070791-2526d30994b5"), img("photo-1586717791821-3f44a563fa4c")], shortDescription: "A complete Figma UI kit with 240 components, tokens and dark mode.", description: "Nova is a production-grade Figma UI kit: 240 components, auto-layout everywhere, design tokens, light and dark themes, and 60 ready-made screens for SaaS, e-commerce and dashboards. Includes lifetime updates." },
  { name: "Atlas Dashboard Template", category: "Templates", seller: "tanvir@pixelmart.com", price: 79, discountPrice: 59, fileType: "ZIP", fileSize: "12 MB", tags: ["dashboard", "nextjs", "admin", "template"], thumbnail: img("photo-1551288049-bebda4e38f71"), previewImages: [img("photo-1498050108023-c5249f4df085")], shortDescription: "Next.js admin dashboard with charts, tables and auth screens.", description: "Atlas is a Next.js + Tailwind admin dashboard template with analytics charts, data tables, forms, settings and authentication screens. Clean code, TypeScript, and a documented component API." },
  { name: "Hand-Drawn Icon Pack — 600 Icons", category: "Icons & Graphics", seller: "maya@pixelmart.com", price: 29, discountPrice: null, fileType: "SVG", fileSize: "18 MB", tags: ["icons", "svg", "hand-drawn", "illustration"], thumbnail: img("photo-1626785774573-4b799315345d"), previewImages: [img("photo-1572044162444-ad60f128bdea")], shortDescription: "600 hand-drawn SVG icons in three weights.", description: "A warm, hand-drawn icon set: 600 icons in SVG, PNG and icon-font formats, three stroke weights, organised by category with a searchable index sheet." },
  { name: "Fraunces & Friends Type Bundle", category: "Fonts", seller: "seller@pixelmart.com", price: 39, discountPrice: 27, fileType: "OTF", fileSize: "6 MB", tags: ["font", "serif", "typography", "display"], thumbnail: img("photo-1561070791-2526d30994b5"), previewImages: [img("photo-1558655146-9f40138edfeb")], shortDescription: "Editorial serif bundle with variable weights.", description: "An editorial type bundle pairing a characterful serif display face with a neutral grotesque. Variable fonts, full Latin support, desktop and web licences included." },
  { name: "Design Systems Playbook (E-book)", category: "E-books", seller: "seller@pixelmart.com", price: 24, discountPrice: null, fileType: "PDF", fileSize: "22 MB", tags: ["ebook", "design system", "guide", "figma"], thumbnail: img("photo-1544716278-ca5e3f4abd8c"), previewImages: [img("photo-1481627834876-b7833e8f5570")], shortDescription: "A 210-page field guide to building design systems that last.", description: "From tokens to governance: a practical, example-heavy playbook for teams building their first design system. Includes checklists, audit templates and case studies." },
  { name: "Full-Stack Next.js Masterclass", category: "Courses", seller: "tanvir@pixelmart.com", price: 119, discountPrice: 79, fileType: "MP4", fileSize: "4.2 GB", tags: ["course", "nextjs", "react", "full-stack"], thumbnail: img("photo-1498050108023-c5249f4df085"), previewImages: [img("photo-1461749280684-dccba630e2f6")], shortDescription: "18 hours of project-based Next.js, auth, payments and deployment.", description: "Build and ship a real SaaS: App Router, server actions, BetterAuth, Stripe billing, MongoDB, testing and Vercel deployment. Source code for every module included." },
  { name: "Golden Hour Preset Collection", category: "Presets & LUTs", seller: "arif@pixelmart.com", price: 19, discountPrice: 12, fileType: "XMP", fileSize: "3 MB", tags: ["presets", "lightroom", "photo", "warm"], thumbnail: img("photo-1493863641943-9b68992a8d07"), previewImages: [img("photo-1452421822248-d4c2b47f0c81")], shortDescription: "40 warm Lightroom presets for portraits and travel.", description: "Forty Lightroom presets tuned for golden-hour light: skin-tone safe, with install guide and before/after examples for RAW and JPEG workflows." },
  { name: "Cinematic LUT Pack Vol. 2", category: "Presets & LUTs", seller: "arif@pixelmart.com", price: 35, discountPrice: null, fileType: "CUBE", fileSize: "9 MB", tags: ["lut", "video", "cinematic", "colour"], thumbnail: img("photo-1478720568477-152d9b164e26"), previewImages: [img("photo-1516035069371-29a1b244cc32")], shortDescription: "25 film-emulation LUTs for Premiere, Resolve and Final Cut.", description: "Twenty-five .cube LUTs emulating classic film stocks, with conversion LUTs for LOG profiles and a grading cheat sheet." },
  { name: "Lo-Fi Sample Pack — Dust & Tape", category: "Audio", seller: "maya@pixelmart.com", price: 22, discountPrice: 15, fileType: "WAV", fileSize: "640 MB", tags: ["audio", "samples", "lo-fi", "loops"], thumbnail: img("photo-1493225457124-a3eb161ffa5f"), previewImages: [img("photo-1511379938547-c1f69419868d")], shortDescription: "320 royalty-free lo-fi loops, drums and textures.", description: "Dusty drums, warped keys and tape textures: 320 royalty-free WAV loops and one-shots, key and tempo labelled, ready for any DAW." },
  { name: "Commerce Landing Template", category: "Templates", seller: "tanvir@pixelmart.com", price: 45, discountPrice: null, fileType: "ZIP", fileSize: "8 MB", tags: ["landing page", "ecommerce", "template", "tailwind"], thumbnail: img("photo-1547658719-da2b51169166"), previewImages: [img("photo-1522542550221-31fd19575a2d")], shortDescription: "High-converting product landing template with cart drawer.", description: "A conversion-focused commerce landing template: hero variants, pricing, testimonials, FAQ and a working cart drawer UI. Tailwind + vanilla JS, no build step required." },
  { name: "Gridline Wireframe Kit", category: "UI Kits", seller: "maya@pixelmart.com", price: 32, discountPrice: 24, fileType: "Figma", fileSize: "41 MB", tags: ["wireframe", "figma", "ux", "ui kit"], thumbnail: img("photo-1581291518857-4e27b48ff24e"), previewImages: [img("photo-1504868584819-f8e8b4b6d7e3")], shortDescription: "Low-fi wireframe blocks for fast UX exploration.", description: "300+ wireframe blocks and annotation components for Figma. Sketch flows in minutes, present cleanly, and hand off without pixel arguments." },
  { name: "JavaScript Patterns Field Guide", category: "E-books", seller: "tanvir@pixelmart.com", price: 28, discountPrice: null, fileType: "PDF", fileSize: "14 MB", tags: ["ebook", "javascript", "patterns", "guide"], thumbnail: img("photo-1517180102446-f3ece451e9d8"), previewImages: [img("photo-1486312338219-ce68d2c6f44d")], shortDescription: "Practical JS patterns with runnable examples.", description: "Closures to proxies: the JavaScript patterns you will actually use, each with runnable examples, pitfalls and exercises. PDF + EPUB." },
  { name: "Retro Arcade Graphics Bundle", category: "Icons & Graphics", seller: "maya@pixelmart.com", price: 18, discountPrice: null, fileType: "PNG", fileSize: "120 MB", tags: ["retro", "graphics", "game", "pixel"], thumbnail: img("photo-1550745165-9bc0b252726f"), previewImages: [img("photo-1493421419110-74f4e85ba126")], shortDescription: "Pixel-art sprites, backgrounds and UI for retro games.", description: "A retro arcade bundle: character sprites, tilesets, backgrounds and UI elements in PNG and Aseprite source, with a commercial game licence." },
  { name: "Portfolio Starter for Designers", category: "Templates", seller: "seller@pixelmart.com", price: 39, discountPrice: 29, fileType: "ZIP", fileSize: "10 MB", tags: ["portfolio", "template", "designer", "nextjs"], thumbnail: img("photo-1522542550221-31fd19575a2d"), previewImages: [img("photo-1547658719-da2b51169166")], shortDescription: "Editorial portfolio template with case-study pages.", description: "An editorial portfolio starter: case-study layouts, image galleries, about and contact pages, MDX content and perfect Lighthouse scores out of the box." },
  { name: "Mono Grotesk — Text Typeface", category: "Fonts", seller: "arif@pixelmart.com", price: 45, discountPrice: null, fileType: "OTF", fileSize: "4 MB", tags: ["font", "grotesk", "text", "typography"], thumbnail: img("photo-1586717791821-3f44a563fa4c"), previewImages: [img("photo-1561070791-2526d30994b5")], shortDescription: "A sturdy grotesque for interfaces and long-form text.", description: "Nine weights with true italics, tabular figures and extensive language support. Desktop, web and app licences included." },
  { name: "Untitled Course Draft (Pending Review)", category: "Courses", seller: "tanvir@pixelmart.com", price: 59, discountPrice: null, fileType: "MP4", fileSize: "2.1 GB", tags: ["course", "draft"], thumbnail: img("photo-1461749280684-dccba630e2f6"), previewImages: [], shortDescription: "A course awaiting admin review.", description: "Course materials submitted for marketplace review.", status: "pending" },
  { name: "Copycat Icon Set (Rejected Sample)", category: "Icons & Graphics", seller: "maya@pixelmart.com", price: 15, discountPrice: null, fileType: "SVG", fileSize: "5 MB", tags: ["icons"], thumbnail: img("photo-1572044162444-ad60f128bdea"), previewImages: [], shortDescription: "Sample rejected product for moderation demo.", description: "Submitted icon set that did not pass review.", status: "rejected", rejectionReason: "Icons are near-duplicates of an existing marketplace pack. Please submit original artwork." },
];

const REVIEWS = [
  { product: "Nova UI Kit — 240 Components", buyer: "buyer@pixelmart.com", rating: 5, comment: "The tokens and dark mode saved our team weeks. Best UI kit I have bought here." },
  { product: "Nova UI Kit — 240 Components", buyer: "nusrat@pixelmart.com", rating: 5, comment: "Clean auto-layout everywhere, easy to rebrand." },
  { product: "Atlas Dashboard Template", buyer: "buyer@pixelmart.com", rating: 4, comment: "Solid charts and tables. Docs could be deeper, but code quality is high." },
  { product: "Hand-Drawn Icon Pack — 600 Icons", buyer: "imran@pixelmart.com", rating: 5, comment: "The hand-drawn feel is exactly what our brand needed." },
  { product: "Full-Stack Next.js Masterclass", buyer: "buyer@pixelmart.com", rating: 5, comment: "Finally a course that covers payments and deployment properly." },
  { product: "Golden Hour Preset Collection", buyer: "lena@pixelmart.com", rating: 4, comment: "Beautiful warm tones, skin stays natural." },
  { product: "Design Systems Playbook (E-book)", buyer: "diego@pixelmart.com", rating: 5, comment: "Practical and honest about governance. Highly recommended." },
  { product: "Commerce Landing Template", buyer: "nusrat@pixelmart.com", rating: 4, comment: "Shipped our landing page in a weekend." },
  { product: "Gridline Wireframe Kit", buyer: "imran@pixelmart.com", rating: 5, comment: "Wireframing is twice as fast now." },
  { product: "Cinematic LUT Pack Vol. 2", buyer: "lena@pixelmart.com", rating: 5, comment: "The LOG conversions are spot on." },
  { product: "Portfolio Starter for Designers", buyer: "buyer@pixelmart.com", rating: 4, comment: "Editorial layout looks premium with almost no tweaks." },
  { product: "Lo-Fi Sample Pack — Dust & Tape", buyer: "diego@pixelmart.com", rating: 4, comment: "Great textures, well organised." },
];

// Paid orders spread over the last 6 months: [monthsAgo, buyerEmail, productNames]
const ORDERS = [
  [5, "nusrat@pixelmart.com", ["Nova UI Kit — 240 Components"]],
  [5, "imran@pixelmart.com", ["Hand-Drawn Icon Pack — 600 Icons", "Gridline Wireframe Kit"]],
  [4, "lena@pixelmart.com", ["Golden Hour Preset Collection"]],
  [4, "diego@pixelmart.com", ["Design Systems Playbook (E-book)"]],
  [4, "buyer@pixelmart.com", ["Nova UI Kit — 240 Components"]],
  [3, "nusrat@pixelmart.com", ["Commerce Landing Template"]],
  [3, "imran@pixelmart.com", ["Atlas Dashboard Template"]],
  [3, "buyer@pixelmart.com", ["Atlas Dashboard Template", "Portfolio Starter for Designers"]],
  [2, "lena@pixelmart.com", ["Cinematic LUT Pack Vol. 2", "Golden Hour Preset Collection"]],
  [2, "diego@pixelmart.com", ["Lo-Fi Sample Pack — Dust & Tape"]],
  [2, "nusrat@pixelmart.com", ["Fraunces & Friends Type Bundle"]],
  [1, "buyer@pixelmart.com", ["Full-Stack Next.js Masterclass"]],
  [1, "imran@pixelmart.com", ["JavaScript Patterns Field Guide", "Gridline Wireframe Kit"]],
  [1, "lena@pixelmart.com", ["Nova UI Kit — 240 Components"]],
  [0, "diego@pixelmart.com", ["Retro Arcade Graphics Bundle"]],
  [0, "nusrat@pixelmart.com", ["Atlas Dashboard Template"]],
  [0, "buyer@pixelmart.com", ["Hand-Drawn Icon Pack — 600 Icons"]],
  [0, "imran@pixelmart.com", ["Mono Grotesk — Text Typeface"]],
];

async function signupUser(user) {
  // BetterAuth rejects sign-ups without a matching Origin header, and its
  // auth rate limit returns 429 after a few rapid sign-ups — retry those.
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      const res = await fetch(`${CLIENT_URL}/api/auth/sign-up/email`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: CLIENT_URL },
        body: JSON.stringify({ name: user.name, email: user.email, password: user.password }),
        signal: AbortSignal.timeout(20000),
      });
      if (res.ok) return "created";
      const text = await res.text();
      if (/exist|already/i.test(text)) return "exists";
      if (res.status === 429) {
        await new Promise((r) => setTimeout(r, 11000));
        continue;
      }
      console.warn(`  signup ${user.email}: HTTP ${res.status} ${text.slice(0, 160)}`);
      return "failed";
    } catch (err) {
      console.warn(`  signup ${user.email}: ${err.message} (is the client running at ${CLIENT_URL}?)`);
      return "unreachable";
    }
  }
  console.warn(`  signup ${user.email}: still rate-limited after retries`);
  return "failed";
}

async function main() {
  const db = await getDb();
  await ensureIndexes(db);
  const now = new Date();

  // 1) Categories (upsert by slug)
  for (const cat of CATEGORIES) {
    await db.collection("categories").updateOne(
      { slug: cat.slug },
      { $set: { ...cat, status: "active" }, $setOnInsert: { createdAt: now } },
      { upsert: true },
    );
  }
  console.log(`Categories: ${CATEGORIES.length} upserted`);

  // 2) Users via BetterAuth signup, then role/store set in DB
  const usersByEmail = new Map();
  for (const user of USERS) {
    const result = await signupUser(user);
    let doc =
      (await db.collection("users").findOne({ email: user.email })) ||
      (await db.collection("user").findOne({ email: user.email }));
    if (!doc) {
      console.warn(`  ${user.email}: not in DB after signup (${result}) — skipping role setup`);
      continue;
    }
    const coll = db.collection(
      (await db.collection("users").findOne({ email: user.email })) ? "users" : "user",
    );
    const updates = {
      role: user.role,
      status: "active",
      bio: user.bio || "",
      phone: doc.phone || "",
      wishlist: doc.wishlist || [],
      downloadLog: doc.downloadLog || [],
      updatedAt: now,
    };
    if (user.store) {
      updates.sellerApplication = {
        storeName: user.store.storeName,
        storeDescription: user.store.storeDescription,
        contactEmail: user.email,
        contactPhone: "+880 1700-000000",
        portfolioUrl: "",
        status: "approved",
        appliedAt: doc.sellerApplication?.appliedAt || now,
        reviewedAt: now,
        rejectionReason: null,
      };
    } else if (!doc.sellerApplication) {
      updates.sellerApplication = null;
    }
    await coll.updateOne({ _id: doc._id }, { $set: updates });
    doc = await coll.findOne({ _id: doc._id });
    usersByEmail.set(user.email, doc);
    console.log(`  user ${user.email} (${user.role}) — signup: ${result}`);
  }

  // 3) Products (upsert by slug)
  const productsByName = new Map();
  for (const p of PRODUCTS) {
    const seller = usersByEmail.get(p.seller);
    if (!seller) {
      console.warn(`  product "${p.name}": seller ${p.seller} missing — skipped`);
      continue;
    }
    const slug = slugify(p.name);
    const doc = {
      name: p.name,
      slug,
      shortDescription: p.shortDescription,
      description: p.description,
      category: p.category,
      categorySlug: slugify(p.category),
      thumbnail: p.thumbnail,
      previewImages: p.previewImages || [],
      storageKey: `seed/${slug}.${String(p.fileType).toLowerCase()}`,
      fileType: p.fileType,
      fileSize: p.fileSize,
      price: money(p.price),
      discountPrice: p.discountPrice != null ? money(p.discountPrice) : null,
      tags: p.tags,
      sellerId: String(seller._id),
      sellerName: seller.name,
      sellerImage: seller.image || null,
      status: p.status || "approved",
      rejectionReason: p.rejectionReason || null,
      updatedAt: now,
    };
    await db.collection("products").updateOne(
      { slug },
      {
        $set: doc,
        $setOnInsert: { totalSales: 0, rating: 0, reviewCount: 0, createdAt: now },
      },
      { upsert: true },
    );
    productsByName.set(p.name, await db.collection("products").findOne({ slug }));
  }
  console.log(`Products: ${productsByName.size} upserted`);

  // 4) Replace seed orders/payments/reviews, then insert fresh ones
  await db.collection("orders").deleteMany({ seed: true });
  await db.collection("payments").deleteMany({ seed: true });
  await db.collection("reviews").deleteMany({ seed: true });

  let orderCount = 0;
  const salesByProduct = new Map();
  for (const [monthsAgo, buyerEmail, productNames] of ORDERS) {
    const buyer = usersByEmail.get(buyerEmail);
    if (!buyer) continue;
    const items = [];
    let subtotal = 0;
    let discount = 0;
    for (const name of productNames) {
      const product = productsByName.get(name);
      if (!product) continue;
      const price = product.discountPrice ?? product.price;
      items.push({
        productId: String(product._id),
        name: product.name,
        thumbnail: product.thumbnail,
        price,
        regularPrice: product.price,
        sellerId: product.sellerId,
        sellerName: product.sellerName,
        quantity: 1,
      });
      subtotal += product.price;
      discount += product.price - price;
      salesByProduct.set(name, (salesByProduct.get(name) || 0) + 1);
    }
    if (!items.length) continue;
    const date = new Date(now);
    date.setMonth(date.getMonth() - monthsAgo);
    date.setDate(Math.min(28, 3 + orderCount * 2));
    const total = money(subtotal - discount);
    const order = {
      buyerId: String(buyer._id),
      buyerEmail: buyer.email,
      buyerName: buyer.name,
      items,
      subtotal: money(subtotal),
      discount: money(discount),
      total,
      paymentStatus: "paid",
      orderStatus: "completed",
      stripeSessionId: `cs_seed_${orderCount + 1}`,
      seed: true,
      createdAt: date,
      paidAt: date,
    };
    const inserted = await db.collection("orders").insertOne(order);
    await db.collection("payments").insertOne({
      orderId: String(inserted.insertedId),
      buyerId: String(buyer._id),
      buyerEmail: buyer.email,
      gateway: "stripe",
      transactionId: `pi_seed_${orderCount + 1}`,
      amount: total,
      currency: "usd",
      status: "paid",
      validation: {
        verified: true,
        method: "seed",
        sessionId: order.stripeSessionId,
        paymentIntentId: `pi_seed_${orderCount + 1}`,
      },
      validatedAt: date,
      seed: true,
      createdAt: date,
    });
    orderCount++;
  }
  console.log(`Orders/payments: ${orderCount} paid seed orders over 6 months`);

  // totalSales = seed sales + a believable base so trending looks alive
  const baseSales = [42, 35, 28, 19, 24, 31, 26, 17, 21, 23, 15, 18, 12, 20, 9, 0, 0];
  let i = 0;
  for (const p of PRODUCTS) {
    const product = productsByName.get(p.name);
    if (product) {
      await db.collection("products").updateOne(
        { _id: product._id },
        { $set: { totalSales: (baseSales[i] || 0) + (salesByProduct.get(p.name) || 0) } },
      );
    }
    i++;
  }

  // 5) Reviews + rating recompute
  let reviewCount = 0;
  for (const r of REVIEWS) {
    const product = productsByName.get(r.product);
    const buyer = usersByEmail.get(r.buyer);
    if (!product || !buyer) continue;
    const date = new Date(now);
    date.setDate(date.getDate() - reviewCount * 3);
    await db.collection("reviews").insertOne({
      productId: String(product._id),
      productName: product.name,
      buyerId: String(buyer._id),
      buyerName: buyer.name,
      buyerImage: buyer.image || null,
      rating: r.rating,
      comment: r.comment,
      status: "visible",
      moderationReason: null,
      seed: true,
      createdAt: date,
      updatedAt: date,
    });
    reviewCount++;
  }
  const { recomputeProductRating } = require("../src/modules/reviews/reviews.service");
  for (const product of productsByName.values()) {
    await recomputeProductRating(db, product._id);
  }
  console.log(`Reviews: ${reviewCount} inserted, product ratings recomputed`);

  // 6) Demo buyer wishlist
  const demoBuyer = usersByEmail.get("buyer@pixelmart.com");
  if (demoBuyer) {
    const wishlistNames = [
      "Fraunces & Friends Type Bundle",
      "Cinematic LUT Pack Vol. 2",
      "Gridline Wireframe Kit",
    ];
    const wishlist = wishlistNames
      .map((n) => productsByName.get(n))
      .filter(Boolean)
      .map((p) => String(p._id));
    const collName = (await db.collection("users").findOne({ email: demoBuyer.email }))
      ? "users"
      : "user";
    await db
      .collection(collName)
      .updateOne({ _id: demoBuyer._id }, { $set: { wishlist, updatedAt: now } });
    console.log(`Demo buyer wishlist: ${wishlist.length} products`);
  }

  console.log("\nSeed complete. Demo accounts:");
  console.log("  admin@pixelmart.com  / Admin@123  (admin)");
  console.log("  seller@pixelmart.com / Seller@123 (seller)");
  console.log("  buyer@pixelmart.com  / Buyer@123  (buyer)");
  return { ok: true };
}

if (require.main === module) {
  main()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error("Seed failed:", err);
      process.exit(1);
    });
}

module.exports = { runSeed: main };
