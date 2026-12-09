class PlaybackValidationError extends Error {
  constructor(message) {
    super(message);

    this.name = "PlaybackValidationError";
    this.statusCode = 400;
  }
}

// ==============================================
// INTEGER VALIDATION
// ==============================================

function parseInteger(value, field, min, max) {
  if (
    (typeof value !== "string" && typeof value !== "number") ||
    !/^(0|[1-9]\d*)$/.test(String(value))
  ) {
    throw new PlaybackValidationError(`${field} must be a valid integer.`);
  }

  const parsed = Number(value);

  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw new PlaybackValidationError(
      `${field} must be between ${min} and ${max}.`,
    );
  }

  return parsed;
}

// ==============================================
// PLAYBACK REQUEST
// ==============================================

function validatePlaybackRequest(params = {}, query = {}) {
  const type = params.type;

  if (type !== "movie" && type !== "tv") {
    throw new PlaybackValidationError("Playback type must be movie or tv.");
  }

  const tmdbId = parseInteger(params.tmdbId, "tmdbId", 1, 2147483647);

  // ============================================
  // MOVIE PLAYBACK
  // ============================================

  if (type === "movie") {
    return {
      type,
      tmdbId,
      season: null,
      episode: null,

      key: `movie:${tmdbId}`,

      titleKey: `movie:${tmdbId}`,
    };
  }

  // ============================================
  // TV EPISODE PLAYBACK
  // ============================================

  const season = parseInteger(query.season, "season", 0, 9999);

  const episode = parseInteger(query.episode, "episode", 1, 9999);

  return {
    type,
    tmdbId,
    season,
    episode,

    key: `tv:${tmdbId}:${season}:${episode}`,

    titleKey: `tv:${tmdbId}`,
  };
}

module.exports = {
  PlaybackValidationError,
  validatePlaybackRequest,
};
