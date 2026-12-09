const { test } = require("node:test");
const assert = require("node:assert/strict");

const { getPlaybackConfig } = require("../config/playback");

const { validatePlaybackRequest } = require("../validators/playback.validator");

const { resolveFullPlayback } = require("../services/playback.service");

// ==============================================
// TEST CONFIGURATION
// ==============================================

// These are mock sources.
// Tests do not connect to the media server.

function createConfig() {
  return getPlaybackConfig({
    FULL_PLAYBACK_ENABLED: "true",

    FULL_PLAYBACK_ALLOWED_HOSTS: "media.example.com",

    FULL_PLAYBACK_SOURCES: JSON.stringify({
      "movie:12345": {
        title: "Test Movie",

        uri: "https://media.example.com/movie/master.m3u8",

        contentType: "hls",
      },

      "tv:67890:1:2": {
        title: "Test Series",

        uri: "https://media.example.com/series/s01e02.mp4",

        contentType: "progressive",
      },
    }),
  });
}

// ==============================================
// TEST 1 — MOVIE VALIDATION
// ==============================================

test("validates movie playback requests", () => {
  const request = validatePlaybackRequest({
    type: "movie",
    tmdbId: "12345",
  });

  assert.equal(request.key, "movie:12345");

  assert.equal(request.season, null);
  assert.equal(request.episode, null);
});

// ==============================================
// TEST 2 — TV EPISODE VALIDATION
// ==============================================

test("validates TV episode playback requests", () => {
  const request = validatePlaybackRequest(
    {
      type: "tv",
      tmdbId: "67890",
    },
    {
      season: "1",
      episode: "2",
    },
  );

  assert.equal(request.key, "tv:67890:1:2");

  assert.equal(request.season, 1);
  assert.equal(request.episode, 2);
});

// ==============================================
// TEST 3 — INVALID MEDIA TYPE
// ==============================================

test("rejects unsupported media types", () => {
  assert.throws(
    () =>
      validatePlaybackRequest({
        type: "person",
        tmdbId: "12345",
      }),

    /movie or tv/,
  );
});

// ==============================================
// TEST 4 — INVALID TMDB ID
// ==============================================

test("rejects invalid TMDB IDs", () => {
  assert.throws(
    () =>
      validatePlaybackRequest({
        type: "movie",
        tmdbId: "-10",
      }),

    /tmdbId/,
  );
});

// ==============================================
// TEST 5 — MISSING EPISODE
// ==============================================

test("rejects TV requests without an episode", () => {
  assert.throws(
    () =>
      validatePlaybackRequest(
        {
          type: "tv",
          tmdbId: "67890",
        },
        {
          season: "1",
        },
      ),

    /episode/,
  );
});

// ==============================================
// TEST 6 — RESOLVE MOVIE
// ==============================================

test("resolves configured full movie playback", () => {
  const request = validatePlaybackRequest({
    type: "movie",
    tmdbId: "12345",
  });

  const result = resolveFullPlayback(request, {
    config: createConfig(),
    blockedTitles: new Set(),
  });

  assert.equal(result.status, "ready");

  assert.equal(result.data.source.kind, "full");

  assert.equal(result.data.source.contentType, "hls");

  assert.equal(result.data.tmdbId, 12345);
});

// ==============================================
// TEST 7 — RESOLVE TV EPISODE
// ==============================================

test("resolves the requested TV episode", () => {
  const request = validatePlaybackRequest(
    {
      type: "tv",
      tmdbId: "67890",
    },
    {
      season: "1",
      episode: "2",
    },
  );

  const result = resolveFullPlayback(request, {
    config: createConfig(),
    blockedTitles: new Set(),
  });

  assert.equal(result.status, "ready");

  assert.equal(result.data.season, 1);
  assert.equal(result.data.episode, 2);

  assert.equal(result.data.source.contentType, "progressive");

  assert.match(result.data.source.uri, /s01e02\.mp4$/);
});

// ==============================================
// TEST 8 — BLOCKED SERIES
// ==============================================

test("blocked series prevents episode playback", () => {
  const request = validatePlaybackRequest(
    {
      type: "tv",
      tmdbId: "67890",
    },
    {
      season: "1",
      episode: "2",
    },
  );

  const result = resolveFullPlayback(request, {
    config: createConfig(),

    blockedTitles: new Set(["tv:67890"]),
  });

  assert.equal(result.status, "blocked");
});

// ==============================================
// TEST 9 — UNAVAILABLE SOURCE
// ==============================================

test("unconfigured titles are unavailable", () => {
  const request = validatePlaybackRequest({
    type: "movie",
    tmdbId: "99999",
  });

  const result = resolveFullPlayback(request, {
    config: createConfig(),
    blockedTitles: new Set(),
  });

  assert.equal(result.status, "unavailable");
});

// ==============================================
// TEST 10 — UNAUTHORIZED HOST
// ==============================================

test("rejects unauthorized media hosts", () => {
  const config = createConfig();

  config.sources["movie:12345"].uri =
    "https://unapproved.example.com/video.mp4";

  const request = validatePlaybackRequest({
    type: "movie",
    tmdbId: "12345",
  });

  assert.throws(
    () =>
      resolveFullPlayback(request, {
        config,
        blockedTitles: new Set(),
      }),

    /not authorized/,
  );
});

// ==============================================
// TEST 11 — INSECURE SOURCE
// ==============================================

test("rejects non-HTTPS media sources", () => {
  const config = createConfig();

  config.sources["movie:12345"].uri = "http://media.example.com/video.mp4";

  const request = validatePlaybackRequest({
    type: "movie",
    tmdbId: "12345",
  });

  assert.throws(
    () =>
      resolveFullPlayback(request, {
        config,
        blockedTitles: new Set(),
      }),

    /HTTPS/,
  );
});

// ==============================================
// TEST 12 — FEATURE TOGGLE
// ==============================================

test("disabled full playback preserves fallback", () => {
  const request = validatePlaybackRequest({
    type: "movie",
    tmdbId: "12345",
  });

  const config = getPlaybackConfig({
    FULL_PLAYBACK_ENABLED: "false",
  });

  const result = resolveFullPlayback(request, {
    config,
    blockedTitles: new Set(),
  });

  assert.equal(result.status, "disabled");
});

// ==============================================
// TEST 13 — INVALID CONFIGURATION
// ==============================================

test("rejects invalid source configuration", () => {
  assert.throws(
    () =>
      getPlaybackConfig({
        FULL_PLAYBACK_ENABLED: "true",
        FULL_PLAYBACK_SOURCES: "{invalid",
      }),

    /Invalid full playback configuration/,
  );
});
