const assert = require("node:assert/strict");

// ==============================================
// TEST CONFIGURATION
// ==============================================

const BASE_URL = "http://127.0.0.1:3000";

const PASSWORD = process.env.DEV_TEST_PASSWORD;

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
// AUTHENTICATE DEVELOPMENT ACCOUNT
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
    `Login failed for ${email}: ${data.error || response.status}`,
  );

  assert.ok(data.token, `Missing authentication token for ${email}`);

  return data.token;
}

// ==============================================
// GET ACCOUNT SUBSCRIPTIONS
// ==============================================

async function getAccount(token) {
  const response = await fetch(`${BASE_URL}/api/me`, {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  const data = await response.json();

  assert.equal(response.ok, true, `Unable to load account: ${response.status}`);

  assert.ok(data.subscriptions, "Missing subscription entitlements.");

  return data;
}

// ==============================================
// TEST ACCOUNT ENTITLEMENTS
// ==============================================

async function testAccount(account) {
  const token = await login(account.email);

  const data = await getAccount(token);

  assert.equal(
    data.subscriptions.standard.active,
    account.standard,
    `Unexpected Standard entitlement for ${account.email}`,
  );

  assert.equal(
    data.subscriptions.tv.active,
    account.tv,
    `Unexpected TV entitlement for ${account.email}`,
  );

  assert.deepEqual(
    data.subscription,
    data.subscriptions.standard,
    "Legacy subscription response must match Standard.",
  );

  console.log(`PASS: ${account.email}`, {
    standard: data.subscriptions.standard.active,
    tv: data.subscriptions.tv.active,
  });
}

// ==============================================
// RUN INTEGRATION TESTS
// ==============================================

async function main() {
  assert.ok(PASSWORD, "DEV_TEST_PASSWORD is not configured.");

  console.log("Testing subscription entitlements...\n");

  for (const account of accounts) {
    await testAccount(account);
  }

  console.log("\nAll entitlement integration tests passed.");
}

main().catch((error) => {
  console.error("\nIntegration test failed:", error.message);

  process.exitCode = 1;
});
