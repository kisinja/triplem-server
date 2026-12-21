const test = require("node:test");
const assert = require("node:assert/strict");

const {
  validateWatchProgress,
  assertWatchHistoryRevision,
  nextHistoryRevision,
  buildWatchProgressFields,
} = require("../utils/watch-history-progress");

const now = new Date("2026-12-20T00:00:00.000Z");

const movie = {
  season: null,
  episode: null,
};

const existing = {
  season: null,
  episode: null,

  positionSeconds: 120,
  durationSeconds: 1000,

  progressUpdatedAt: now,
  completedAt: null,
  updatedAt: now,
};

// ============================================
// PROGRESS VALIDATION
// ============================================

test("accepts legacy metadata-only requests", () => {
  assert.equal(
    validateWatchProgress({
      title: "Development movie",
    }),
    null,
  );
});

test("accepts valid initial playback progress", () => {
  assert.deepEqual(
    validateWatchProgress({
      positionSeconds: 100,
      durationSeconds: 1000,
      expectedUpdatedAt: null,
    }),
    {
      positionSeconds: 100,
      durationSeconds: 1000,
      expectedUpdatedAt: null,
    },
  );
});

test("rejects negative playback position", () => {
  assert.throws(
    () =>
      validateWatchProgress({
        positionSeconds: -10,
        durationSeconds: 1000,
        expectedUpdatedAt: null,
      }),
    /Invalid playback position/,
  );
});

test("rejects position beyond video duration", () => {
  assert.throws(
    () =>
      validateWatchProgress({
        positionSeconds: 1100,
        durationSeconds: 1000,
        expectedUpdatedAt: null,
      }),
    /Invalid playback position/,
  );
});

test("rejects invalid duration", () => {
  assert.throws(
    () =>
      validateWatchProgress({
        positionSeconds: 0,
        durationSeconds: 0,
        expectedUpdatedAt: null,
      }),
    /Invalid playback duration/,
  );
});

test("rejects numeric strings", () => {
  assert.throws(
    () =>
      validateWatchProgress({
        positionSeconds: "100",
        durationSeconds: 1000,
        expectedUpdatedAt: null,
      }),
    /Invalid playback position/,
  );
});

test("requires a revision for actual progress writes", () => {
  assert.throws(
    () =>
      validateWatchProgress({
        positionSeconds: 100,
        durationSeconds: 1000,
      }),
    /revision is required/,
  );
});

test("rejects invalid revision timestamps", () => {
  assert.throws(
    () =>
      validateWatchProgress({
        positionSeconds: 100,
        durationSeconds: 1000,
        expectedUpdatedAt: "invalid",
      }),
    /Invalid watch history revision/,
  );
});

// ============================================
// REVISION VALIDATION
// ============================================

test("accepts a matching revision", () => {
  assert.doesNotThrow(() =>
    assertWatchHistoryRevision(existing, {
      expectedUpdatedAt: now.toISOString(),
    }),
  );
});

test("rejects a stale revision", () => {
  assert.throws(
    () =>
      assertWatchHistoryRevision(existing, {
        expectedUpdatedAt: "2026-12-19T00:00:00.000Z",
      }),
    /Watch history has changed/,
  );
});

test("rejects recreating a removed record using an old revision", () => {
  assert.throws(
    () =>
      assertWatchHistoryRevision(null, {
        expectedUpdatedAt: now.toISOString(),
      }),
    /Watch history has changed/,
  );
});

test("creates a strictly newer record revision", () => {
  const next = nextHistoryRevision(existing, now);

  assert.ok(next.getTime() > now.getTime());
});

// ============================================
// LEGACY CLIENT COMPATIBILITY
// ============================================

test("preserves progress for the same movie", () => {
  const fields = buildWatchProgressFields({
    existing,
    episodeData: movie,
    progress: null,
    now,
  });

  assert.deepEqual(fields, {});
});

test("preserves progress for the same episode", () => {
  const fields = buildWatchProgressFields({
    existing: {
      ...existing,
      season: 1,
      episode: 2,
    },

    episodeData: {
      season: 1,
      episode: 2,
    },

    progress: null,
    now,
  });

  assert.deepEqual(fields, {});
});

test("clears old progress when changing episodes", () => {
  const fields = buildWatchProgressFields({
    existing: {
      ...existing,
      season: 1,
      episode: 1,
    },

    episodeData: {
      season: 1,
      episode: 2,
    },

    progress: null,
    now,
  });

  assert.deepEqual(fields, {
    positionSeconds: null,
    durationSeconds: null,
    completedAt: null,
    progressUpdatedAt: null,
  });
});

// ============================================
// COMPLETION LOGIC
// ============================================

test("keeps an unfinished movie incomplete", () => {
  const fields = buildWatchProgressFields({
    existing,
    episodeData: movie,

    progress: {
      positionSeconds: 500,
      durationSeconds: 1000,
    },

    now,
  });

  assert.equal(fields.completedAt, null);
});

test("marks playback completed at 95 percent", () => {
  const fields = buildWatchProgressFields({
    existing,
    episodeData: movie,

    progress: {
      positionSeconds: 950,
      durationSeconds: 1000,
    },

    now,
  });

  assert.deepEqual(fields.completedAt, now);
});

test("clears completion when a movie is replayed", () => {
  const fields = buildWatchProgressFields({
    existing: {
      ...existing,
      completedAt: now,
    },

    episodeData: movie,

    progress: {
      positionSeconds: 30,
      durationSeconds: 1000,
    },

    now,
  });

  assert.equal(fields.completedAt, null);
});
