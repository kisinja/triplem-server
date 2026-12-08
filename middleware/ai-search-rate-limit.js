const { AppError } = require("../middleware/error-handler");

const { getAIConfig, ensureAIEnabled } = require("../config/groq");

const {
  validateAISearchRequest,
} = require("../validators/ai-search.validator");

// ==============================================
// IN-MEMORY USAGE STATE
// ==============================================

let currentDay = "";

let globalRequestCount = 0;

const dailyUsage = new Map();

const activeUsers = new Set();

let activeRequests = 0;

// ==============================================
// DAILY RESET
// ==============================================

function resetDailyUsageIfNeeded() {
  const today = new Date().toISOString().slice(0, 10);

  if (currentDay !== today) {
    currentDay = today;

    dailyUsage.clear();

    globalRequestCount = 0;
  }
}

function getResetTime() {
  const date = new Date();

  date.setUTCHours(24, 0, 0, 0);

  return date;
}

function getResetSeconds() {
  return Math.max(1, Math.ceil((getResetTime().getTime() - Date.now()) / 1000));
}

// ==============================================
// AI SEARCH RATE LIMIT
// ==============================================

function aiSearchRateLimit(req, res, next) {
  try {
    res.set("Cache-Control", "no-store");

    ensureAIEnabled();

    // Validate before consuming the user's quota.
    req.aiSearchRequest = validateAISearchRequest(req.body);

    const userId = req.userId;

    if (!userId) {
      throw new AppError(401, "Please sign in to use Smart Discovery.");
    }

    const config = getAIConfig();

    resetDailyUsageIfNeeded();

    const used = dailyUsage.get(userId) ?? 0;

    const remaining = Math.max(0, config.dailyLimit - used);

    res.set("X-AI-Search-Limit", String(config.dailyLimit));

    res.set("X-AI-Search-Remaining", String(remaining));

    res.set("X-AI-Search-Reset", getResetTime().toISOString());

    // ============================================
    // PER-USER DAILY LIMIT
    // ============================================

    if (used >= config.dailyLimit) {
      res.set("Retry-After", String(getResetSeconds()));

      throw new AppError(
        429,
        "You've reached your daily Smart Discovery limit.",
      );
    }

    // ============================================
    // GLOBAL DAILY LIMIT
    // ============================================

    if (globalRequestCount >= config.globalDailyLimit) {
      res.set("Retry-After", String(getResetSeconds()));

      throw new AppError(
        429,
        "Smart Discovery has reached its daily service limit.",
      );
    }

    // ============================================
    // PREVENT CONCURRENT REQUESTS FROM SAME USER
    // ============================================

    if (activeUsers.has(userId)) {
      res.set("Retry-After", "5");

      throw new AppError(429, "You already have an AI search in progress.");
    }

    // ============================================
    // GLOBAL CONCURRENCY LIMIT
    // ============================================

    if (activeRequests >= config.maxConcurrent) {
      res.set("Retry-After", "5");

      throw new AppError(
        503,
        "Smart Discovery is busy. Please try again shortly.",
      );
    }

    // ============================================
    // RESERVE REQUEST
    // ============================================

    dailyUsage.set(userId, used + 1);

    globalRequestCount += 1;

    activeRequests += 1;

    activeUsers.add(userId);

    req.aiSearchUsage = {
      limit: config.dailyLimit,
      used: used + 1,

      remaining: Math.max(0, config.dailyLimit - used - 1),

      resetsAt: getResetTime().toISOString(),
    };

    res.set("X-AI-Search-Remaining", String(req.aiSearchUsage.remaining));

    // Release the concurrency slot only when
    // the backend operation actually finishes.

    let released = false;

    req.releaseAISearch = () => {
      if (released) return;

      released = true;

      activeRequests = Math.max(0, activeRequests - 1);

      activeUsers.delete(userId);
    };

    next();
  } catch (error) {
    next(error);
  }
}

module.exports = {
  aiSearchRateLimit,
};
