const { resolveProviderSource } = require("./providers/playback.provider");

// ==============================================
// RESOLVE FULL PLAYBACK
// ==============================================

function resolveFullPlayback(request, { config, blockedTitles }) {
  if (!config.enabled) {
    return {
      status: "disabled",
    };
  }

  // ============================================
  // BLOCKED TITLE PROTECTION
  // ============================================

  if (!(blockedTitles instanceof Set)) {
    throw new Error("Unable to verify title restrictions.");
  }

  if (blockedTitles.has(request.titleKey)) {
    return {
      status: "blocked",
    };
  }

  // ============================================
  // PROVIDER SOURCE RESOLUTION
  // ============================================

  const resolved = resolveProviderSource(request, config);

  if (!resolved) {
    return {
      status: "unavailable",
    };
  }

  // ============================================
  // NORMALIZED API RESPONSE
  // ============================================

  return {
    status: "ready",

    data: {
      success: true,

      type: request.type,
      tmdbId: request.tmdbId,

      season: request.season,
      episode: request.episode,

      title: resolved.title,

      source: resolved.source,

      attribution: resolved.attribution,
    },
  };
}

module.exports = {
  resolveFullPlayback,
};
