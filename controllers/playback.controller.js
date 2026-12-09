const { AppError } = require("../middleware/error-handler");
const { isTitleBlocked } = require("../utils/blocked-titles");
const {
  isFullPlaybackEnabled,
  getPlaybackConfig,
} = require("../config/playback");

const {
  PlaybackValidationError,
  validatePlaybackRequest,
} = require("../validators/playback.validator");

const { resolveFullPlayback } = require("../services/playback.service");

const { getBlockedTitleSet } = require("../utils/blocked-titles");

// ==============================================
// PRODUCTION PLAYBACK RESOLUTION
// ==============================================

async function serveConfiguredPlayback(req, res, next) {
  const startedAt = Date.now();

  // Playback responses may contain private or
  // temporary media URLs.
  res.set("Cache-Control", "private, no-store");

  // Preserve the original playback controller
  // while full playback is disabled.

  if (!isFullPlaybackEnabled()) {
    return next();
  }

  try {
    // ==========================================
    // REQUEST VALIDATION
    // ==========================================

    const request = validatePlaybackRequest(req.params, req.query);

    // ==========================================
    // CONFIGURATION & RESTRICTIONS
    // ==========================================

    const config = getPlaybackConfig();

    const blockedTitles = await getBlockedTitleSet();

    // ==========================================
    // RESOLVE PLAYBACK
    // ==========================================

    const result = resolveFullPlayback(request, {
      config,
      blockedTitles,
    });

    // ==========================================
    // BLOCKED TITLE
    // ==========================================

    if (result.status === "blocked") {
      return res.status(404).json({
        success: false,

        message: "This title is unavailable for playback.",
      });
    }

    // ==========================================
    // NO FULL SOURCE AVAILABLE
    // ==========================================

    if (result.status === "unavailable") {
      // Continue to our existing playback
      // controller, which can serve a preview
      // when one has been configured.

      return next();
    }

    if (result.status === "disabled") {
      return next();
    }

    // ==========================================
    // SUCCESS
    // ==========================================

    console.info("[PLAYBACK:RESOLVED]", {
      type: request.type,
      tmdbId: request.tmdbId,

      season: request.season,
      episode: request.episode,

      kind: result.data.source.kind,

      contentType: result.data.source.contentType,

      durationMs: Date.now() - startedAt,
    });

    return res.status(200).json(result.data);
  } catch (error) {
    if (error instanceof PlaybackValidationError) {
      return res.status(400).json({
        success: false,
        message: error.message,
      });
    }

    // Never log media URLs, signed tokens,
    // credentials or authorization headers.

    console.error("[PLAYBACK:FAILED]", {
      name: error?.name,
      durationMs: Date.now() - startedAt,
    });

    return res.status(503).json({
      success: false,

      message: "Playback is temporarily unavailable. Please try again later.",
    });
  }
}

// ==============================================
// VALIDATION
// ==============================================

function isPositiveId(value) {
  return (
    typeof value === "string" &&
    /^[1-9]\d*$/.test(value) &&
    Number.isSafeInteger(Number(value))
  );
}

// ==============================================
// PLAYBACK SOURCE REGISTRY
// ==============================================

function getSources() {
  const raw = process.env.NATIVE_PLAYBACK_SOURCES;

  if (!raw) {
    return {};
  }

  const sources = JSON.parse(raw);

  if (!sources || typeof sources !== "object" || Array.isArray(sources)) {
    throw new Error("Invalid playback source configuration.");
  }

  return sources;
}

// ==============================================
// NATIVE PLAYBACK
// ==============================================

const getPlayback = async (req, res, next) => {
  try {
    const { type, tmdbId } = req.params;
    const { season, episode } = req.query;

    // Validate media type.

    if (type !== "movie" && type !== "tv") {
      throw new AppError(400, "Invalid media type.");
    }

    // Validate TMDB identifier.

    if (!isPositiveId(tmdbId)) {
      throw new AppError(400, "Invalid title identifier.");
    }

    // Validate TV episode parameters.

    if (type === "tv" && (!isPositiveId(season) || !isPositiveId(episode))) {
      throw new AppError(400, "A valid season and episode are required.");
    }

    if (type === "movie" && (season !== undefined || episode !== undefined)) {
      throw new AppError(400, "Movies do not have season or episode numbers.");
    }

    // Preserve blocked-title restrictions.

    if (await isTitleBlocked(type, tmdbId)) {
      throw new AppError(404, "This title is not available.");
    }

    // Resolve the configured source.

    const key =
      type === "movie"
        ? `movie:${tmdbId}`
        : `tv:${tmdbId}:${season}:${episode}`;

    const sources = getSources();

    const source = Object.hasOwn(sources, key) ? sources[key] : null;

    if (!source) {
      throw new AppError(
        404,
        "Native playback is not available for this title yet.",
      );
    }

    // Validate the configured media source.

    if (
      typeof source.uri !== "string" ||
      typeof source.title !== "string" ||
      !["progressive", "hls"].includes(source.contentType) ||
      !["full", "preview"].includes(source.kind)
    ) {
      throw new Error("Invalid configured media source.");
    }

    const url = new URL(source.uri);

    if (url.protocol !== "https:" || url.username || url.password) {
      throw new Error("Invalid playback source URL.");
    }

    // Avoid HTTP caching of playback credentials.

    res.set("Cache-Control", "private, no-store");

    return res.json({
      success: true,

      type,

      tmdbId: Number(tmdbId),

      season: type === "tv" ? Number(season) : null,

      episode: type === "tv" ? Number(episode) : null,

      title: source.title,

      source: {
        uri: url.toString(),
        contentType: source.contentType,
        kind: source.kind,
      },

      attribution: source.attribution || null,
    });
  } catch (error) {
    return next(error);
  }
};

module.exports = {
  getPlayback,
};

module.exports.serveConfiguredPlayback = serveConfiguredPlayback;
