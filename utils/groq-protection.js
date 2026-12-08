const { AppError } = require("../middleware/error-handler");

// ==============================================
// STATE
// ==============================================

const WINDOW_MS = 60_000;

const requestTimes = [];

let cooldownUntil = 0;

const metrics = {
  admitted: 0,
  rejected: 0,
  providerRateLimits: 0,
};

// ==============================================
// CONFIGURATION
// ==============================================

function readInteger(name, fallback, min, max) {
  const raw = process.env[name]?.trim();

  if (!raw || !/^\d+$/.test(raw)) {
    return fallback;
  }

  const value = Number(raw);

  return Number.isSafeInteger(value) && value >= min && value <= max
    ? value
    : fallback;
}

function getRPM() {
  return readInteger("AI_SEARCH_GROQ_RPM_LIMIT", 10, 1, 10000);
}

function getCooldownMs() {
  return readInteger("AI_SEARCH_GROQ_COOLDOWN_SECONDS", 30, 1, 3600) * 1000;
}

// ==============================================
// REMOVE EXPIRED REQUEST TIMESTAMPS
// ==============================================

function pruneRequestTimes(now) {
  while (requestTimes.length > 0 && requestTimes[0] <= now - WINDOW_MS) {
    requestTimes.shift();
  }
}

// ==============================================
// RESERVE A GROQ REQUEST
// ==============================================

function reserveGroqCall() {
  const now = Date.now();

  pruneRequestTimes(now);

  if (now < cooldownUntil || requestTimes.length >= getRPM()) {
    metrics.rejected += 1;

    throw new AppError(
      503,
      "Smart Discovery is temporarily busy. Please try again later.",
    );
  }

  requestTimes.push(now);

  metrics.admitted += 1;
}

// ==============================================
// PARSE PROVIDER RETRY-AFTER HEADER
// ==============================================

function parseRetryAfter(headers) {
  const raw =
    typeof headers?.get === "function"
      ? headers.get("retry-after")
      : headers?.["retry-after"];

  if (raw == null || String(raw).trim() === "") {
    return null;
  }

  const seconds = Number(raw);

  if (Number.isFinite(seconds) && seconds >= 0) {
    return seconds * 1000;
  }

  const retryDate = Date.parse(String(raw));

  if (Number.isFinite(retryDate)) {
    return Math.max(0, retryDate - Date.now());
  }

  return null;
}

// ==============================================
// ACTIVATE COOLDOWN
// ==============================================

function handleGroqRateLimit(error) {
  if (error?.status !== 429) {
    return;
  }

  metrics.providerRateLimits += 1;

  const retryAfter = parseRetryAfter(error.headers);

  const delay = Math.max(getCooldownMs(), retryAfter ?? 0);

  cooldownUntil = Math.max(cooldownUntil, Date.now() + delay);

  console.warn("[AI_SEARCH:GROQ_COOLDOWN]", {
    retryAfterMs: delay,

    resumesAt: new Date(cooldownUntil).toISOString(),
  });
}

// ==============================================
// OBSERVABILITY
// ==============================================

function getGroqProtectionStats() {
  const now = Date.now();

  pruneRequestTimes(now);

  return {
    ...metrics,

    requestsLastMinute: requestTimes.length,
    requestsPerMinuteLimit: getRPM(),

    cooldownActive: now < cooldownUntil,

    cooldownRemainingMs: Math.max(0, cooldownUntil - now),
  };
}

module.exports = {
  reserveGroqCall,
  handleGroqRateLimit,
  getGroqProtectionStats,
};
