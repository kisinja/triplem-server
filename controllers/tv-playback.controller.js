const {
  isTVNativePlaybackEnabled,
  getTVPlaybackConfig,
} = require("../config/playback");

const {
  PlaybackValidationError,
  validatePlaybackRequest,
} = require("../validators/playback.validator");

const {
  resolveFullPlayback,
} = require("../services/playback.service");

const {
  getBlockedTitleSet,
} = require("../utils/blocked-titles");

// ==============================================
// PRIVATE PLAYBACK RESPONSES
// ==============================================

function disablePlaybackCache(req, res, next) {
  res.set("Cache-Control", "private, no-store");

  return next();
}

// ==============================================
// ANDROID TV NATIVE PLAYBACK
// ==============================================

async function getTVNativePlayback(req, res) {
  const startedAt = Date.now();

  // ============================================
  // DEVELOPMENT FEATURE TOGGLE
  // ============================================

  if (!isTVNativePlaybackEnabled()) {
    return res.status(503).json({
      success: false,

      message:
        "TV playback is not enabled in this environment.",
    });
  }

  try {
    // ==========================================
    // VALIDATE PLAYBACK REQUEST
    // ==========================================

    const request = validatePlaybackRequest(
      req.params,
      req.query,
    );

    // ==========================================
    // LOAD TV PLAYBACK CONFIGURATION
    // ==========================================

    const config = getTVPlaybackConfig();

    const blockedTitles =
      await getBlockedTitleSet();

    // ==========================================
    // RESOLVE AUTHORIZED SOURCE
    // ==========================================

    const result = resolveFullPlayback(
      request,
      {
        config,
        blockedTitles,
      },
    );

    // ==========================================
    // BLOCKED TITLE
    // ==========================================

    if (result.status === "blocked") {
      return res.status(404).json({
        success: false,

        message:
          "This title is unavailable for playback.",
      });
    }

    // ==========================================
    // SOURCE NOT AVAILABLE
    // ==========================================

    if (result.status === "unavailable") {
      return res.status(404).json({
        success: false,

        message:
          "No authorized TV playback source is available for this title.",
      });
    }

    // ==========================================
    // PLAYBACK DISABLED
    // ==========================================

    if (result.status === "disabled") {
      return res.status(503).json({
        success: false,

        message:
          "TV playback is currently disabled.",
      });
    }

    if (result.status !== "ready") {
      throw new Error(
        "Unexpected TV playback resolution status.",
      );
    }

    // ==========================================
    // SUCCESS
    // ==========================================

    console.info("[TV_PLAYBACK:RESOLVED]", {
      type: request.type,

      tmdbId: request.tmdbId,

      season: request.season,

      episode: request.episode,

      contentType:
        result.data.source.contentType,

      durationMs:
        Date.now() - startedAt,
    });

    return res.status(200).json(result.data);
  } catch (error) {
    if (
      error instanceof PlaybackValidationError
    ) {
      return res.status(400).json({
        success: false,

        message: error.message,
      });
    }

    // Do not expose source URLs, credentials,
    // signed tokens or private provider details.

    console.error("[TV_PLAYBACK:FAILED]", {
      name: error?.name,
      durationMs: Date.now() - startedAt,
    });

    return res.status(503).json({
      success: false,

      message:
        "TV playback is temporarily unavailable.",
    });
  }
}

// ==============================================
// EMBEDDED TV PLAYBACK
// ==============================================

function getTVEmbeddedPlayback(req, res) {
  return res.status(503).json({
    success: false,

    message:
      "Embedded playback is not enabled for Android TV.",
  });
}

// ==============================================
// EXPORTS
// ==============================================

module.exports = {
  disablePlaybackCache,
  getTVNativePlayback,
  getTVEmbeddedPlayback,
};