const { getDb } = require("../../config/db");
const { sanitizeProduct } = require("../../utils/helpers");

// POST /api/ai/recommend {query} — always 200 with real approved products.
// Uses Gemini or Groq when an API key is configured; otherwise (and on any
// AI failure) falls back to keyword/tag scoring over the live catalogue.

function scoreProduct(product, terms) {
  const haystacks = [
    { text: product.name || "", weight: 5 },
    { text: (product.tags || []).join(" "), weight: 4 },
    { text: product.category || "", weight: 3 },
    { text: product.shortDescription || "", weight: 2 },
    { text: product.description || "", weight: 1 },
  ];
  let score = 0;
  for (const term of terms) {
    for (const { text, weight } of haystacks) {
      if (text.toLowerCase().includes(term)) score += weight;
    }
  }
  // Small quality nudge so ties break toward proven products.
  score += (product.rating || 0) * 0.2 + Math.min(product.totalSales || 0, 100) * 0.01;
  return score;
}

function fallbackRecommend(products, query) {
  const terms = String(query || "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 2);
  const ranked = products
    .map((p) => ({ product: p, score: scoreProduct(p, terms) }))
    .sort((a, b) => b.score - a.score);
  const matched = ranked.filter((r) => r.score > 1).slice(0, 4);
  const picks = (matched.length ? matched : ranked.slice(0, 4)).map((r) => r.product);
  const explanation = matched.length
    ? `Based on "${query}", these products match your keywords, tags and category best, ranked by relevance, rating and sales.`
    : `No exact keyword match for "${query}", so here are our highest-rated, best-selling products to start with.`;
  return { picks, explanation };
}

function buildPrompt(query, products) {
  const catalogue = products.map((p) => ({
    id: String(p._id),
    name: p.name,
    category: p.category,
    price: p.discountPrice ?? p.price,
    rating: p.rating,
    tags: p.tags,
    shortDescription: p.shortDescription,
  }));
  return [
    "You are PixelMart's product recommendation assistant.",
    `A shopper asks: "${query}"`,
    "Pick up to 4 products from this catalogue that best fit the request.",
    "Reply with ONLY a JSON object, no markdown fences:",
    '{"ids": ["<product id>", ...], "explanation": "<one or two friendly sentences>"}',
    `Catalogue: ${JSON.stringify(catalogue)}`,
  ].join("\n");
}

function parseAiReply(text, products) {
  if (!text) return null;
  const jsonMatch = text.match(/\{[\s\S]*\}/);
  if (!jsonMatch) return null;
  let parsed;
  try {
    parsed = JSON.parse(jsonMatch[0]);
  } catch {
    return null;
  }
  const byId = new Map(products.map((p) => [String(p._id), p]));
  const picks = (Array.isArray(parsed.ids) ? parsed.ids : [])
    .map((id) => byId.get(String(id)))
    .filter(Boolean)
    .slice(0, 4);
  if (!picks.length) return null;
  return {
    picks,
    explanation:
      typeof parsed.explanation === "string" && parsed.explanation.trim()
        ? parsed.explanation.trim()
        : "Here are the products that best match your request.",
  };
}

async function callGemini(prompt) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return null;
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${key}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }),
      signal: AbortSignal.timeout(10000),
    },
  );
  if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
  const data = await res.json();
  return data.candidates?.[0]?.content?.parts?.map((p) => p.text).join("") || null;
}

async function callGroq(prompt) {
  const key = process.env.GROQ_API_KEY;
  if (!key) return null;
  const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${key}`,
    },
    body: JSON.stringify({
      model: "llama-3.3-70b-versatile",
      messages: [{ role: "user", content: prompt }],
      temperature: 0.3,
    }),
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`Groq HTTP ${res.status}`);
  const data = await res.json();
  return data.choices?.[0]?.message?.content || null;
}

async function recommend(req, res, next) {
  try {
    const query = typeof req.body?.query === "string" ? req.body.query.trim() : "";
    const db = await getDb();
    const products = await db
      .collection("products")
      .find({ status: "approved" })
      .sort({ totalSales: -1, rating: -1 })
      .limit(50)
      .toArray();

    if (!products.length) {
      return res.json({
        recommendations: [],
        explanation: "The catalogue is empty right now — please check back soon.",
        source: "fallback",
      });
    }

    if (query && (process.env.GEMINI_API_KEY || process.env.GROQ_API_KEY)) {
      try {
        const prompt = buildPrompt(query, products);
        const text = process.env.GEMINI_API_KEY
          ? await callGemini(prompt)
          : await callGroq(prompt);
        const ai = parseAiReply(text, products);
        if (ai) {
          return res.json({
            recommendations: ai.picks.map((p) => sanitizeProduct(p)),
            explanation: ai.explanation,
            source: "ai",
          });
        }
      } catch (err) {
        console.error("AI recommend failed, using fallback:", err.message);
      }
    }

    const { picks, explanation } = fallbackRecommend(products, query);
    res.json({
      recommendations: picks.map((p) => sanitizeProduct(p)),
      explanation,
      source: "fallback",
    });
  } catch (err) {
    next(err);
  }
}

module.exports = { recommend };
