const { AppError } = require("../middleware/error-handler");

const COMPLETION_THRESHOLD = 0.95;
const MAX_SECONDS = 2147483647;

const hasOwn = (object, key) =>
  Object.prototype.hasOwnProperty.call(object, key);

// ============================================
// VALIDATE OPTIONAL PLAYBACK PROGRESS
// ============================================

function validateWatchProgress(body = {}) {
  const containsProgress =
    hasOwn(body, "positionSeconds") ||
    hasOwn(body, "durationSeconds") ||
    hasOwn(body, "expectedUpdatedAt");

  // Older clients only submit title metadata.
  // Their requests must continue to work.

  if (!containsProgress) {
    return null;
  }

  const { positionSeconds, durationSeconds, expectedUpdatedAt } = body;

  if (
    !Number.isSafeInteger(durationSeconds) ||
    durationSeconds <= 0 ||
    durationSeconds > MAX_SECONDS
  ) {
    throw new AppError(400, "Invalid playback duration.");
  }

  if (
    !Number.isSafeInteger(positionSeconds) ||
    positionSeconds < 0 ||
    positionSeconds > durationSeconds
  ) {
    throw new AppError(400, "Invalid playback position.");
  }

  // Every progress-writing client must provide its
  // most recently observed record timestamp.
  //
  // null means the client expects no existing record.

  if (!hasOwn(body, "expectedUpdatedAt")) {
    throw new AppError(400, "A watch history revision is required.");
  }

  if (expectedUpdatedAt !== null) {
    if (typeof expectedUpdatedAt !== "string") {
      throw new AppError(400, "Invalid watch history revision.");
    }

    const parsed = new Date(expectedUpdatedAt);

    if (
      !Number.isFinite(parsed.getTime()) ||
      parsed.toISOString() !== expectedUpdatedAt
    ) {
      throw new AppError(400, "Invalid watch history revision.");
    }
  }

  return {
    positionSeconds,
    durationSeconds,
    expectedUpdatedAt,
  };
}

// ============================================
// PREVENT STALE PROGRESS WRITES
// ============================================

function assertWatchHistoryRevision(existing, progress) {
  if (!progress) {
    return;
  }

  const currentRevision = existing ? existing.updatedAt.toISOString() : null;

  if (currentRevision !== progress.expectedUpdatedAt) {
    throw new AppError(
      409,
      "Watch history has changed on another device. Refresh before saving progress.",
    );
  }
}

// ============================================
// GENERATE A NEW RECORD REVISION
// ============================================

function nextHistoryRevision(existing, now = new Date()) {
  const previous = existing?.updatedAt?.getTime() ?? 0;

  return new Date(Math.max(now.getTime(), previous + 1));
}

// ============================================
// IDENTIFY EPISODE CHANGES
// ============================================

function isSameEpisode(existing, episodeData) {
  if (!existing) {
    return false;
  }

  return (
    existing.season === episodeData.season &&
    existing.episode === episodeData.episode
  );
}

// ============================================
// BUILD PLAYBACK PROGRESS FIELDS
// ============================================

function buildWatchProgressFields({
  existing,
  episodeData,
  progress,
  now = new Date(),
}) {
  // Actual playback progress was provided.

  if (progress) {
    const completed =
      progress.positionSeconds / progress.durationSeconds >=
      COMPLETION_THRESHOLD;

    return {
      positionSeconds: progress.positionSeconds,

      durationSeconds: progress.durationSeconds,

      progressUpdatedAt: now,

      completedAt: completed
        ? (isSameEpisode(existing, episodeData) && existing.completedAt) || now
        : null,
    };
  }

  // A legacy client opened the same movie or
  // episode. Preserve its existing progress.

  if (isSameEpisode(existing, episodeData)) {
    return {};
  }

  // A new title or different episode was opened.
  // Previous playback progress must not carry over.

  return {
    positionSeconds: null,
    durationSeconds: null,
    progressUpdatedAt: null,
    completedAt: null,
  };
}

module.exports = {
  COMPLETION_THRESHOLD,
  validateWatchProgress,
  assertWatchHistoryRevision,
  nextHistoryRevision,
  isSameEpisode,
  buildWatchProgressFields,
};
