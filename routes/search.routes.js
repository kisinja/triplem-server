const express = require("express");

const { requireAuth, requireSubscription } = require("../middleware/auth");

const {
  search,
  searchMovies,
  searchTv,
  searchPeople,
} = require("../controllers/search.controller");

const {
  getTrendingTitles,
} = require("../controllers/search-extras.controller");

const router = express.Router();

// ==============================================
// TRENDING TITLES
// ==============================================

router.get("/trending", requireAuth, requireSubscription, getTrendingTitles);

// ==============================================
// UNIFIED SEARCH
// ==============================================

router.get("/", requireAuth, requireSubscription, search);

// ==============================================
// MOVIE SEARCH
// ==============================================

router.get("/movies", requireAuth, requireSubscription, searchMovies);

// ==============================================
// TV SEARCH
// ==============================================

router.get("/tv", requireAuth, requireSubscription, searchTv);

// ==============================================
// PEOPLE SEARCH
// ==============================================

router.get("/people", requireAuth, requireSubscription, searchPeople);

module.exports = router;
