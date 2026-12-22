const assert = require("node:assert/strict");

// ==============================================
// CONFIGURATION
// ==============================================

const BASE_URL = "http://127.0.0.1:3000";

const PASSWORD = process.env.DEV_TEST_PASSWORD;

// ==============================================
// DEVELOPMENT ACCOUNTS
// ==============================================

const accounts = [
  {
    email: "free@triplem.test",
    standard: false,
    tv: false,
  },

  {
    email: "premium@triplem.test",
    standard: true,
    tv: false,
  },

  {
    email: "expired@triplem.test",
    standard: false,
    tv: true,
  },

  {
    email: "admin@triplem.test",
    standard: true,
    tv: true,
  },
];

// ==============================================
// LOGIN
// ==============================================

async function login(email) {
  const response = await fetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",

    headers: {
      "Content-Type": "application/json",
    },

    body: JSON.stringify({
      email,
      password: PASSWORD,
    }),
  });

  const data = await response.json();

  assert.equal(
    response.ok,
    true,
    `Login failed for ${email}: ${response.status}`,
  );

  assert.ok(data.token, `Missing authentication token for ${email}`);

  return data.token;
}

// ==============================================
// API REQUEST HELPER
// ==============================================

async function request(path, token = null) {
  const headers = {};

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const response = await fetch(`${BASE_URL}${path}`, {
    headers,
    signal: AbortSignal.timeout(60000),
  });

  return {
    status: response.status,
    data: await response.json(),
  };
}

// ==============================================
// VALIDATE FEED RESPONSE
// ==============================================

function validateFeed(data) {
  assert.equal(data.success, true, "Feed request did not succeed.");

  assert.ok(data.sections, "Catalogue sections are missing.");

  assert.ok(
    Array.isArray(data.sections.trendingMovies),
    "Trending movies must be an array.",
  );

  assert.ok(
    Array.isArray(data.sections.trendingTv),
    "Trending TV series must be an array.",
  );

  assert.ok(
    Array.isArray(data.sections.popularMovies),
    "Popular movies must be an array.",
  );
}

// ==============================================
// TEST PUBLIC PREVIEW
// ==============================================

async function testPublicPreview() {
  const result = await request("/api/public/trending");

  assert.equal(result.status, 200);
  assert.equal(result.data.success, true);

  assert.ok(
    Array.isArray(result.data.items),
    "Invalid public preview response.",
  );

  console.log("PASS: Public catalogue preview remains accessible");
}

// ==============================================
// TEST UNAUTHENTICATED TV FEED
// ==============================================

async function testUnauthenticated() {
  const result = await request("/api/tv-app/feed?limit=12");

  assert.equal(result.status, 401);

  console.log("PASS: TV feed rejects unauthenticated requests");
}

// ==============================================
// TEST STANDARD FEED
// ==============================================

async function testStandardFeed(account, token) {
  const result = await request("/api/feed?limit=12", token);

  const expectedStatus = account.standard ? 200 : 402;

  assert.equal(
    result.status,
    expectedStatus,
    `Unexpected Standard feed access for ${account.email}`,
  );

  if (account.standard) {
    validateFeed(result.data);
  }

  console.log(`PASS: Standard feed — ${account.email} (${result.status})`);
}

// ==============================================
// TEST TV FEED
// ==============================================

async function testTVFeed(account, token) {
  const result = await request("/api/tv-app/feed?limit=12", token);

  const expectedStatus = account.tv ? 200 : 402;

  assert.equal(
    result.status,
    expectedStatus,
    `Unexpected TV feed access for ${account.email}`,
  );

  if (account.tv) {
    validateFeed(result.data);
  }

  console.log(`PASS: TV feed — ${account.email} (${result.status})`);
}

// ==============================================
// RUN INTEGRATION TESTS
// ==============================================

async function main() {
  assert.ok(PASSWORD, "DEV_TEST_PASSWORD is not configured.");

  console.log("Testing platform-specific catalogue access...\n");

  await testPublicPreview();

  await testUnauthenticated();

  for (const account of accounts) {
    const token = await login(account.email);

    await testStandardFeed(account, token);

    await testTVFeed(account, token);
  }

  console.log("\nAll TV catalogue integration tests passed.");
}

main().catch((error) => {
  console.error("\nIntegration test failed:", error.message);

  process.exitCode = 1;
});
