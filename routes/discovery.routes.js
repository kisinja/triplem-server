const express = require("express");

const { requireAuth, requireSubscription } = require("../middleware/auth");

const {
  getGenres,
  getLanguages,
  discover,
} = require("../controllers/discovery.controller");

const router = express.Router();

// ==============================================
// GENRES
// ==============================================

router.get("/genres", requireAuth, requireSubscription, getGenres);

// ==============================================
// LANGUAGES
// ==============================================

router.get(
  "/discover/languages",
  requireAuth,
  requireSubscription,
  getLanguages,
);

// ==============================================
// CONTENT DISCOVERY
// ==============================================

router.get("/discover", requireAuth, requireSubscription, discover);

module.exports = router;
