const { test } = require("node:test");
const assert = require("node:assert/strict");

const {
  isTVNativePlaybackEnabled,
  getTVPlaybackConfig,
} = require("../config/playback");

const { validatePlaybackRequest } = require("../validators/playback.validator");

const { resolveFullPlayback } = require("../services/playback.service");

// ==============================================
// TEST CONFIGURATION
// ==============================================

function createEnvironment(overrides = {}) {
  return {
    NODE_ENV: "development",

    TV_NATIVE_PLAYBACK_ENABLED: "true",

    TV_NATIVE_PLAYBACK_ALLOWED_HOSTS: "test-streams.mux.dev",

    TV_NATIVE_PLAYBACK_SOURCES: JSON.stringify({
      "movie:10378": {
        title: "Big Buck Bunny",

        uri: "https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8",

        contentType: "hls",

        attribution: "Copyright 2008 Blender Foundation - CC BY 3.0",
      },
    }),

    ...overrides,
  };
}

// ==============================================
// FEATURE FLAGS
// ==============================================

test("TV playback is disabled by default", () => {
  assert.equal(isTVNativePlaybackEnabled({}), false);
});

test("TV playback can be enabled in development", () => {
  assert.equal(isTVNativePlaybackEnabled(createEnvironment()), true);
});

test("TV playback remains disabled in production", () => {
  assert.equal(
    isTVNativePlaybackEnabled(
      createEnvironment({
        NODE_ENV: "production",
      }),
    ),
    false,
  );
});

test("TV playback requires its explicit feature flag", () => {
  assert.equal(
    isTVNativePlaybackEnabled(
      createEnvironment({
        TV_NATIVE_PLAYBACK_ENABLED: "false",
      }),
    ),
    false,
  );
});

test("Standard playback flag cannot enable TV playback", () => {
  assert.equal(
    isTVNativePlaybackEnabled({
      NODE_ENV: "development",

      FULL_PLAYBACK_ENABLED: "true",
    }),
    false,
  );
});

// ==============================================
// CONFIGURATION
// ==============================================

test("disabled TV playback does not expose sources", () => {
  const config = getTVPlaybackConfig(
    createEnvironment({
      NODE_ENV: "production",
    }),
  );

  assert.equal(config.enabled, false);
  assert.deepEqual(config.sources, {});
  assert.equal(config.allowedHosts.size, 0);
});

test("loads the independent TV source registry", () => {
  const config = getTVPlaybackConfig(createEnvironment());

  assert.equal(config.enabled, true);

  assert.ok(Object.hasOwn(config.sources, "movie:10378"));
});

test("Standard sources are not inherited by TV", () => {
  const config = getTVPlaybackConfig(
    createEnvironment({
      TV_NATIVE_PLAYBACK_SOURCES: "{}",

      FULL_PLAYBACK_SOURCES: '{"movie:123":{"title":"Standard source"}}',
    }),
  );

  assert.deepEqual(config.sources, {});
});

test("malformed TV source configuration is rejected", () => {
  assert.throws(
    () =>
      getTVPlaybackConfig(
        createEnvironment({
          TV_NATIVE_PLAYBACK_SOURCES: "invalid",
        }),
      ),
    /Invalid full playback configuration/,
  );
});

test("TV playback sources require approved hosts", () => {
  assert.throws(
    () =>
      getTVPlaybackConfig(
        createEnvironment({
          TV_NATIVE_PLAYBACK_ALLOWED_HOSTS: "",
        }),
      ),
    /Playback media hosts have not been configured/,
  );
});

// ==============================================
// SOURCE RESOLUTION
// ==============================================

test("authorized TV sample resolves successfully", () => {
  const request = validatePlaybackRequest(
    {
      type: "movie",
      tmdbId: "10378",
    },
    {},
  );

  const result = resolveFullPlayback(request, {
    config: getTVPlaybackConfig(createEnvironment()),

    blockedTitles: new Set(),
  });

  assert.equal(result.status, "ready");

  assert.equal(result.data.source.contentType, "hls");

  assert.equal(result.data.source.kind, "full");
});

test("blocked titles cannot resolve TV playback", () => {
  const request = validatePlaybackRequest(
    {
      type: "movie",
      tmdbId: "10378",
    },
    {},
  );

  const result = resolveFullPlayback(request, {
    config: getTVPlaybackConfig(createEnvironment()),

    blockedTitles: new Set(["movie:10378"]),
  });

  assert.equal(result.status, "blocked");
});

test("unconfigured titles cannot resolve TV playback", () => {
  const request = validatePlaybackRequest(
    {
      type: "movie",
      tmdbId: "123",
    },
    {},
  );

  const result = resolveFullPlayback(request, {
    config: getTVPlaybackConfig(createEnvironment()),

    blockedTitles: new Set(),
  });

  assert.equal(result.status, "unavailable");
});

test("TV source on an unauthorized host is rejected", () => {
  const request = validatePlaybackRequest(
    {
      type: "movie",
      tmdbId: "10378",
    },
    {},
  );

  const config = getTVPlaybackConfig(
    createEnvironment({
      TV_NATIVE_PLAYBACK_ALLOWED_HOSTS: "example.com",
    }),
  );

  assert.throws(
    () =>
      resolveFullPlayback(request, {
        config,
        blockedTitles: new Set(),
      }),
    /Playback media host is not authorized/,
  );
});

test("TV playback requires explicit production approval", () => {
  const env = createEnvironment({
    NODE_ENV: "production",
    TV_NATIVE_PLAYBACK_PRODUCTION_ENABLED: "true",
  });

  assert.equal(isTVNativePlaybackEnabled(env), true);
});

test("production approval cannot override a disabled TV flag", () => {
  const env = createEnvironment({
    NODE_ENV: "production",
    TV_NATIVE_PLAYBACK_ENABLED: "false",
    TV_NATIVE_PLAYBACK_PRODUCTION_ENABLED: "true",
  });

  assert.equal(isTVNativePlaybackEnabled(env), false);
});

test("production loads the authorized TV source registry", () => {
  const config = getTVPlaybackConfig(
    createEnvironment({
      NODE_ENV: "production",
      TV_NATIVE_PLAYBACK_PRODUCTION_ENABLED: "true",
    }),
  );

  assert.equal(config.enabled, true);

  assert.ok(Object.hasOwn(config.sources, "movie:10378"));

  assert.ok(config.allowedHosts.has("test-streams.mux.dev"));
});

test("TV playback rejects an unsupported environment", () => {
  const env = createEnvironment({
    NODE_ENV: "test",
    TV_NATIVE_PLAYBACK_PRODUCTION_ENABLED: "true",
  });

  assert.equal(isTVNativePlaybackEnabled(env), false);
});
