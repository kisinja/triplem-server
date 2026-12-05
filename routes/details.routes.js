const express = require("express");
const {
  getMovieDetails,
  getTvDetails,
  getSeasonDetails,
} = require("../controllers/details.controller");

const router = express.Router();

// Public, read-only title info (needed for SEO and logged-out visitors)
router.get("/details/movie/:tmdbId", getMovieDetails);
router.get("/details/tv/:tmdbId", getTvDetails);
router.get("/details/tv/:tmdbId/season/:seasonNumber", getSeasonDetails);

module.exports = router;
