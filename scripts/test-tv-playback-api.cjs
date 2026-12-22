const assert = require("node:assert/strict");

// ==============================================
// CONFIGURATION
// ==============================================

const BASE_URL = "http://127.0.0.1:3000";

const PASSWORD = process.env.DEV_TEST_PASSWORD;

const EXPECT_ENABLED =
  process.argv.includes("--enabled");

const SAMPLE_PATH =
  "/api/tv-app/playback/movie/10378";

// ==============================================
// DEVELOPMENT ACCOUNTS
// ==============================================

const accounts = [
  {
    email: "free@triplem.test",
    active: false,
  },

  {
    email: "premium@triplem.test",
    active: false,
  },

  {
    email: "expired@triplem.test",
    active: true,
  },

  {
    email: "admin@triplem.test",
    active: true,
  },
];

// ==============================================
// LOGIN
// ==============================================

async function login(email) {
  const response = await fetch(
    `${BASE_URL}/api/auth/login`,
    {
      method: "POST",

      headers: {
        "Content-Type": "application/json",
      },

      body: JSON.stringify({
        email,
        password: PASSWORD,
      }),
    },
  );

  const data = await response.json();

  assert.equal(
    response.ok,
    true,
    `Login failed for ${email}`,
  );

  assert.ok(data.token);

  return data.token;
}

// ==============================================
// PLAYBACK REQUEST
// ==============================================

async function request(path, token = null) {
  const headers = {};

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const response = await fetch(
    `${BASE_URL}${path}`,
    {
      headers,

      signal: AbortSignal.timeout(30000),
    },
  );

  return {
    status: response.status,

    cacheControl:
      response.headers.get("cache-control"),

    data: await response.json(),
  };
}

// ==============================================
// TEST NATIVE PLAYBACK ACCESS
// ==============================================

async function testNativePlayback(
  account,
  token,
) {
  const result = await request(
    SAMPLE_PATH,
    token,
  );

  const expectedStatus =
    !account.active
      ? 402
      : EXPECT_ENABLED
        ? 200
        : 503;

  assert.equal(
    result.status,
    expectedStatus,

    `Unexpected playback response for ${account.email}`,
  );

  assert.match(
    result.cacheControl || "",
    /no-store/,
  );

  if (expectedStatus === 200) {
    assert.equal(result.data.success, true);

    assert.equal(result.data.tmdbId, 10378);

    assert.equal(
      result.data.source.kind,
      "full",
    );

    assert.equal(
      result.data.source.contentType,
      "hls",
    );

    assert.equal(
      new URL(result.data.source.uri).hostname,
      "test-streams.mux.dev",
    );
  } else {
    assert.equal(
      result.data.source,
      undefined,
    );
  }

  console.log(
    `PASS: Native TV playback — ${account.email} (${result.status})`,
  );
}

// ==============================================
// TEST EMBEDDED PLAYBACK RESTRICTION
// ==============================================

async function testEmbeddedPlayback(
  account,
  token,
) {
  const result = await request(
    "/api/tv-app/player/movie/10378",
    token,
  );

  const expectedStatus =
    account.active ? 503 : 402;

  assert.equal(
    result.status,
    expectedStatus,
  );

  assert.equal(
    result.data.player,
    undefined,
  );

  console.log(
    `PASS: Embedded TV playback restricted — ${account.email}`,
  );
}

// ==============================================
// TEST VALIDATION
// ==============================================

async function testInvalidRequest(token) {
  const result = await request(
    "/api/tv-app/playback/movie/invalid",
    token,
  );

  assert.equal(result.status, 400);

  console.log(
    "PASS: Invalid playback request rejected",
  );
}

async function testMissingSource(token) {
  const result = await request(
    "/api/tv-app/playback/movie/2147483647",
    token,
  );

  assert.equal(result.status, 404);

  assert.equal(
    result.data.source,
    undefined,
  );

  console.log(
    "PASS: Unconfigured TV source rejected",
  );
}

// ==============================================
// RUN TESTS
// ==============================================

async function main() {
  assert.ok(
    PASSWORD,
    "DEV_TEST_PASSWORD is not configured.",
  );

  console.log(
    `Testing TV playback (expected enabled: ${EXPECT_ENABLED})\n`,
  );

  const unauthenticated = await request(
    SAMPLE_PATH,
  );

  assert.equal(
    unauthenticated.status,
    401,
  );

  console.log(
    "PASS: TV playback requires authentication",
  );

  for (const account of accounts) {
    const token = await login(account.email);

    await testNativePlayback(
      account,
      token,
    );

    await testEmbeddedPlayback(
      account,
      token,
    );

    if (
      EXPECT_ENABLED &&
      account.email === "expired@triplem.test"
    ) {
      await testInvalidRequest(token);

      await testMissingSource(token);
    }
  }

  console.log(
    "\nAll TV playback integration tests passed.",
  );
}

main().catch((error) => {
  console.error(
    "\nIntegration test failed:",
    error.message,
  );

  process.exitCode = 1;
});