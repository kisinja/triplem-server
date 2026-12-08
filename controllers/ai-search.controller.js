const { AppError } = require("../middleware/error-handler");

const { searchWithAI } = require("../services/ai-search.service");

const { getAICacheStats } = require("../utils/ai-search-cache");

const { getGroqProtectionStats } = require("../utils/groq-protection");

// ==============================================
// POST /api/search/ai
// ==============================================

async function aiSearch(req, res, next) {
  const startedAt = Date.now();

  try {
    const request = req.aiSearchRequest;

    if (!request || !req.userId) {
      throw new AppError(400, "Invalid Smart Discovery request.");
    }

    const response = await searchWithAI(request, req.userId);

    console.info("[AI_SEARCH:COMPLETED]", {
      mode: response.mode,
      status: response.status,
      ranking: response.ranking,

      count: response.count,

      durationMs: Date.now() - startedAt,

      cache: getAICacheStats(),

      provider: getGroqProtectionStats(),
    });

    return res.json({
      ...response,

      usage: req.aiSearchUsage,
    });
  } catch (error) {
    console.error("[AI_SEARCH:FAILED]", {
      name: error?.name,
      code: error?.code,

      durationMs: Date.now() - startedAt,
    });

    // Sanitize upstream TMDB errors to avoid
    // exposing credentials or request internals.

    if (error?.isAxiosError) {
      const unavailable =
        error?.response?.status === 429 ||
        error?.response?.status >= 500 ||
        error?.code === "ECONNABORTED";

      return next(
        new AppError(
          unavailable ? 503 : 502,
          "Unable to retrieve recommendation candidates.",
        ),
      );
    }

    if (error instanceof AppError) {
      return next(error);
    }

    return next(
      new AppError(500, "Smart Discovery encountered an unexpected error."),
    );
  } finally {
    req.releaseAISearch?.();
  }
}

module.exports = {
  aiSearch,
};
