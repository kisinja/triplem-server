const { AppError } = require("../middleware/error-handler");
const { isTitleBlocked } = require("../utils/blocked-titles");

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
