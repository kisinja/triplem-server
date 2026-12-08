const { AppError } = require("../middleware/error-handler");

const { tmdbGet, DEFAULT_LANGUAGE } = require("../services/tmdb.service");

const { remember } = require("../utils/search-cache");

const {
  normalizeTitle,
  deduplicateResults,
} = require("../utils/normalize-catalogue");

const { getBlockedTitleSet } = require("../utils/blocked-titles");

// ==============================================
// CONFIGURATION
// ==============================================

const TRENDING_CACHE_TTL = 15 * 60 * 1000;
const MAX_RESULTS = 20;

// ==============================================
// GET TRENDING TITLES
// ==============================================

// GET /api/search/trending

const getTrendingTitles = async (req, res, next) => {
  try {
    const [data, blockedTitles] = await Promise.all([
      remember(
        "tmdb:trending:all:week:en-US",
        () =>
          tmdbGet("/trending/all/week", {
            language: DEFAULT_LANGUAGE,
          }),
        TRENDING_CACHE_TTL,
      ),

      getBlockedTitleSet(),
    ]);

    const rawResults = Array.isArray(data?.results) ? data.results : [];

    const results = deduplicateResults(
      rawResults.map((item) => normalizeTitle(item)).filter(Boolean),
    )
      .filter((item) => !blockedTitles.has(`${item.type}:${item.tmdbId}`))
      .slice(0, MAX_RESULTS);

    return res.json({
      success: true,

      source: "tmdb",
      timeWindow: "week",

      count: results.length,
      results,
    });
  } catch (error) {
    if (error?.isAxiosError) {
      return next(new AppError(502, "Unable to retrieve trending titles."));
    }

    next(error);
  }
};

// ==============================================
// EXPORTS
// ==============================================

module.exports = {
  getTrendingTitles,
};
