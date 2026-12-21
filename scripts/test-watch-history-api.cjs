const assert = require("node:assert/strict");
const { randomInt } = require("node:crypto");

const BASE_URL = "http://127.0.0.1:3000";

const HISTORY_PATH = "/api/library/continue-watching";

const PASSWORD = process.env.DEV_TEST_PASSWORD;

// Use a random synthetic TMDB ID to avoid
// modifying any existing watch history.

const TEST_ID = randomInt(2000000000, 2100000000);

const TEST_PATH = `${HISTORY_PATH}/tv/${TEST_ID}`;

const METADATA = {
  title: "Development Playback Integration Test",
  year: "2026",
  poster: null,
  voteAverage: null,
  season: 1,
  episode: 1,
};

// ============================================
// HTTP REQUEST
// ============================================

async function request(path, { method = "GET", token, body } = {}) {
  const headers = {
    Accept: "application/json",
  };

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  const response = await fetch(`${BASE_URL}${path}`, {
    method,
    headers,

    body: body === undefined ? undefined : JSON.stringify(body),

    signal: AbortSignal.timeout(20000),
  });

  const data = await response.json().catch(() => null);

  return {
    status: response.status,
    data,
  };
}

// ============================================
// DEVELOPMENT LOGIN
// ============================================

async function login(email) {
  const response = await request("/api/auth/login", {
    method: "POST",

    body: {
      email,
      password: PASSWORD,
    },
  });

  assert.equal(response.status, 200, `Login failed for ${email}`);

  const token =
    response.data?.token ??
    response.data?.accessToken ??
    response.data?.data?.token ??
    response.data?.data?.accessToken;

  assert.ok(
    typeof token === "string" && token.length > 0,
    "Login response did not include an access token.",
  );

  return token;
}

// ============================================
// SAVE PLAYBACK PROGRESS
// ============================================

function save(token, fields = {}) {
  return request(TEST_PATH, {
    token,
    method: "PUT",

    body: {
      ...METADATA,
      ...fields,
    },
  });
}

function passed(message) {
  console.log(`PASS: ${message}`);
}

// ============================================
// INTEGRATION TESTS
// ============================================

async function main() {
  if (!PASSWORD) {
    throw new Error("DEV_TEST_PASSWORD must be configured.");
  }

  let premiumToken;
  let freeToken;
  let fixtureCreated = false;

  try {
    // ========================================
    // AUTHENTICATION
    // ========================================

    const unauthorized = await request(HISTORY_PATH);

    assert.equal(unauthorized.status, 401);

    passed("Unauthenticated requests rejected");

    premiumToken = await login("premium@triplem.test");

    freeToken = await login("free@triplem.test");

    passed("Development accounts authenticated");

    // ========================================
    // CONFIRM UNIQUE TEST RECORD
    // ========================================

    for (const token of [premiumToken, freeToken]) {
      const result = await request(TEST_PATH, {
        token,
      });

      assert.equal(result.status, 200);
      assert.equal(result.data.item, null);
    }

    passed("Test history record does not exist");

    // ========================================
    // INITIAL PROGRESS
    // ========================================

    const initial = await save(premiumToken, {
      positionSeconds: 120,
      durationSeconds: 1000,
      expectedUpdatedAt: null,
    });

    fixtureCreated = initial.status === 200;

    assert.equal(initial.status, 200);
    assert.equal(initial.data.item.positionSeconds, 120);
    assert.equal(initial.data.item.durationSeconds, 1000);

    let revision = initial.data.item.updatedAt;

    assert.ok(revision);

    passed("Initial playback progress saved");

    // ========================================
    // ACCOUNT ISOLATION
    // ========================================

    const isolated = await request(TEST_PATH, {
      token: freeToken,
    });

    assert.equal(isolated.status, 200);
    assert.equal(isolated.data.item, null);

    passed("Watch history isolated between accounts");

    // ========================================
    // UPDATE PROGRESS
    // ========================================

    const updated = await save(premiumToken, {
      positionSeconds: 400,
      durationSeconds: 1000,
      expectedUpdatedAt: revision,
    });

    assert.equal(updated.status, 200);
    assert.equal(updated.data.item.positionSeconds, 400);

    const oldRevision = revision;

    revision = updated.data.item.updatedAt;

    assert.notEqual(revision, oldRevision);

    passed("Playback progress updated");

    // ========================================
    // STALE REVISION
    // ========================================

    const stale = await save(premiumToken, {
      positionSeconds: 150,
      durationSeconds: 1000,
      expectedUpdatedAt: oldRevision,
    });

    assert.equal(stale.status, 409);

    passed("Stale playback update rejected");

    // ========================================
    // CONCURRENT UPDATES
    // ========================================

    const concurrent = await Promise.all([
      save(premiumToken, {
        positionSeconds: 500,
        durationSeconds: 1000,
        expectedUpdatedAt: revision,
      }),

      save(premiumToken, {
        positionSeconds: 600,
        durationSeconds: 1000,
        expectedUpdatedAt: revision,
      }),
    ]);

    assert.deepEqual(
      concurrent.map((result) => result.status).sort((a, b) => a - b),

      [200, 409],
    );

    const winner = concurrent.find((result) => result.status === 200);

    revision = winner.data.item.updatedAt;

    const savedPosition = winner.data.item.positionSeconds;

    passed("Concurrent updates resolved correctly");

    // ========================================
    // LEGACY CLIENT COMPATIBILITY
    // ========================================

    const legacy = await save(premiumToken);

    assert.equal(legacy.status, 200);

    assert.equal(legacy.data.item.positionSeconds, savedPosition);

    revision = legacy.data.item.updatedAt;

    passed("Legacy metadata preserves playback progress");

    // ========================================
    // INVALID PROGRESS
    // ========================================

    const invalid = await save(premiumToken, {
      positionSeconds: 5000,
      durationSeconds: 1000,
      expectedUpdatedAt: revision,
    });

    assert.equal(invalid.status, 400);

    passed("Invalid playback progress rejected");

    // ========================================
    // COMPLETION
    // ========================================

    const completed = await save(premiumToken, {
      positionSeconds: 950,
      durationSeconds: 1000,
      expectedUpdatedAt: revision,
    });

    assert.equal(completed.status, 200);
    assert.ok(completed.data.item.completedAt);

    assert.ok(!completed.data.items.some((item) => item.tmdbId === TEST_ID));

    passed("Completed title hidden from Continue Watching");

    // ========================================
    // EPISODE CHANGE
    // ========================================

    const nextEpisode = await save(premiumToken, {
      episode: 2,
    });

    assert.equal(nextEpisode.status, 200);
    assert.equal(nextEpisode.data.item.episode, 2);
    assert.equal(nextEpisode.data.item.positionSeconds, null);
    assert.equal(nextEpisode.data.item.durationSeconds, null);
    assert.equal(nextEpisode.data.item.completedAt, null);

    revision = nextEpisode.data.item.updatedAt;

    passed("New episode resets previous progress");

    // ========================================
    // REMOVE TEST HISTORY
    // ========================================

    const removed = await request(TEST_PATH, {
      token: premiumToken,
      method: "DELETE",
    });

    assert.equal(removed.status, 200);

    fixtureCreated = false;

    const afterRemoval = await request(TEST_PATH, {
      token: premiumToken,
    });

    assert.equal(afterRemoval.status, 200);
    assert.equal(afterRemoval.data.item, null);

    passed("History record removed successfully");

    // ========================================
    // PREVENT STALE RESURRECTION
    // ========================================

    const resurrected = await save(premiumToken, {
      positionSeconds: 200,
      durationSeconds: 1000,
      expectedUpdatedAt: revision,
    });

    assert.equal(resurrected.status, 409);

    passed("Stale progress cannot recreate deleted history");

    console.log("\nAll integration tests passed.");
  } finally {
    // Remove only the synthetic record created
    // by this test, never the user's entire history.

    if (premiumToken && fixtureCreated) {
      try {
        const cleanup = await request(TEST_PATH, {
          token: premiumToken,
          method: "DELETE",
        });

        if (cleanup.status !== 200) {
          console.warn("Test cleanup failed:", TEST_ID);
        }
      } catch {
        console.warn("Test cleanup failed:", TEST_ID);
      }
    }
  }
}

main().catch((error) => {
  console.error("\nIntegration test failed:", {
    message: error.message,
    cause: error.cause?.message,
    code: error.cause?.code,
  });

  process.exitCode = 1;
});
