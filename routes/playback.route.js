const express = require("express");

const { requireAuth, requireSubscription } = require("../middleware/auth");

const { getPlayback } = require("../controllers/playback.controller");
const {
  serveConfiguredPlayback,
} = require("../controllers/playback.controller");

const router = express.Router();

router.get(
  "/:type/:tmdbId",
  requireAuth,
  requireSubscription,
  serveConfiguredPlayback,
  getPlayback,
);

module.exports = router;
