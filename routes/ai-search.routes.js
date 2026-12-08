const express = require("express");

const { requireAuth, requireSubscription } = require("../middleware/auth");

const { aiSearchRateLimit } = require("../middleware/ai-search-rate-limit");

const { aiSearch } = require("../controllers/ai-search.controller");

const router = express.Router();

// ==============================================
// SMART DISCOVERY
// ==============================================

// POST /api/search/ai

router.post(
  "/ai",
  requireAuth,
  requireSubscription,
  aiSearchRateLimit,
  aiSearch,
);

module.exports = router;
