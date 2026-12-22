const express = require("express");

// ==============================================
// AUTHENTICATION AND ENTITLEMENTS
// ==============================================

const {
  requireAuth,
  requireTVSubscription,
} = require("../middleware/auth");

// ==============================================
// FEED CONTROLLER
// ==============================================

const {
  getFeed,
} = require("../controllers/feed.controller");

// ==============================================
// SEARCH CONTROLLERS
// ==============================================

const {
  search,
  searchMovies,
  searchTv,
} = require("../controllers/search.controller");

const {
  getTrendingTitles,
} = require("../controllers/search-extras.controller");

// ==============================================
// TV PLAYBACK CONTROLLER
// ==============================================

const {
  disablePlaybackCache,
  getTVNativePlayback,
  getTVEmbeddedPlayback,
} = require("../controllers/tv-playback.controller");

// ==============================================
// ROUTER
// ==============================================

const router = express.Router();

// ==============================================
// TV HOMEPAGE CATALOGUE
// ==============================================

router.get(
  "/feed",
  requireAuth,
  requireTVSubscription,
  getFeed,
);

// ==============================================
// TV TRENDING TITLES
// ==============================================

router.get(
  "/search/trending",
  requireAuth,
  requireTVSubscription,
  getTrendingTitles,
);

// ==============================================
// TV UNIFIED SEARCH
// ==============================================

router.get(
  "/search",
  requireAuth,
  requireTVSubscription,
  search,
);

// ==============================================
// TV MOVIE SEARCH
// ==============================================

router.get(
  "/search/movies",
  requireAuth,
  requireTVSubscription,
  searchMovies,
);

// ==============================================
// TV SERIES SEARCH
// ==============================================

router.get(
  "/search/tv",
  requireAuth,
  requireTVSubscription,
  searchTv,
);

// ==============================================
// TV NATIVE PLAYBACK
// ==============================================

router.get(
  "/playback/:type/:tmdbId",
  disablePlaybackCache,
  requireAuth,
  requireTVSubscription,
  getTVNativePlayback,
);

// ==============================================
// TV EMBEDDED MOVIE PLAYBACK
// ==============================================

router.get(
  "/player/movie/:tmdbId",
  disablePlaybackCache,
  requireAuth,
  requireTVSubscription,
  getTVEmbeddedPlayback,
);

// ==============================================
// TV EMBEDDED SERIES PLAYBACK
// ==============================================

router.get(
  "/player/tv/:tmdbId",
  disablePlaybackCache,
  requireAuth,
  requireTVSubscription,
  getTVEmbeddedPlayback,
);

// ==============================================
// EXPORT ROUTER
// ==============================================

module.exports = router;