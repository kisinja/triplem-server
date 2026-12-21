const assert = require("node:assert/strict");

// ==============================================
// CONFIGURATION
// ==============================================

const BASE_URL = "http://127.0.0.1:3000";

const PASSWORD = process.env.DEV_TEST_PASSWORD;

const SEARCH_QUERY = "?q=Batman&type=movie&page=1";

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
// ACCOUNT LOGIN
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

  assert.equal(response.ok, true, `Login failed for ${email}`);

  assert.ok(data.token, `Missing token for ${email}`);

  return data.token;
}

// ==============================================
// MAKE SEARCH REQUEST
// ==============================================

async function search(path, token = null) {
  const headers = {};

  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const response = await fetch(`${BASE_URL}${path}${SEARCH_QUERY}`, {
    headers,
  });

  return {
    status: response.status,
    data: await response.json(),
  };
}

// ==============================================
// UNAUTHENTICATED REQUESTS
// ==============================================

async function testUnauthenticated() {
  const result = await search("/api/tv-app/search");

  assert.equal(result.status, 401);

  console.log("PASS: TV search rejects unauthenticated requests");
}

// ==============================================
// TEST STANDARD SEARCH ACCESS
// ==============================================

async function testStandardSearch(account, token) {
  const result = await search("/api/search", token);

  const expectedStatus = account.standard ? 200 : 402;

  assert.equal(
    result.status,
    expectedStatus,
    `Unexpected Standard search response for ${account.email}`,
  );

  if (account.standard) {
    assert.equal(result.data.success, true);

    assert.ok(Array.isArray(result.data.results));
  }

  console.log(`PASS: Standard search — ${account.email} (${result.status})`);
}

// ==============================================
// TEST TV SEARCH ACCESS
// ==============================================

async function testTVSearch(account, token) {
  const result = await search("/api/tv-app/search", token);

  const expectedStatus = account.tv ? 200 : 402;

  assert.equal(
    result.status,
    expectedStatus,
    `Unexpected TV search response for ${account.email}`,
  );

  if (account.tv) {
    assert.equal(result.data.success, true);

    assert.ok(Array.isArray(result.data.results));
  }

  console.log(`PASS: TV search — ${account.email} (${result.status})`);
}

// ==============================================
// RUN INTEGRATION TESTS
// ==============================================

async function main() {
  assert.ok(PASSWORD, "DEV_TEST_PASSWORD is not configured.");

  console.log("Testing platform-specific search access...\n");

  await testUnauthenticated();

  for (const account of accounts) {
    const token = await login(account.email);

    await testStandardSearch(account, token);

    await testTVSearch(account, token);
  }

  console.log("\nAll TV search integration tests passed.");
}

main().catch((error) => {
  console.error("\nIntegration test failed:", error.message);

  process.exitCode = 1;
});
