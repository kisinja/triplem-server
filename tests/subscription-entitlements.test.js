const { test } = require("node:test");
const assert = require("node:assert/strict");

const {
  getSubscriptionExpiryField,
  getSubscriptionEntitlement,
  getAccountEntitlements,
} = require("../utils/subscription-entitlements");

const {
  createRequireTVSubscription,
} = require("../middleware/tv-subscription");

// ==============================================
// TEST FIXTURES
// ==============================================

const NOW = new Date("2026-12-22T00:00:00.000Z");

const FUTURE = new Date("2027-01-22T00:00:00.000Z");

const PAST = new Date("2026-12-01T00:00:00.000Z");

function createUser(overrides = {}) {
  return {
    role: "USER",
    subscriptionExpiresAt: null,
    tvSubscriptionExpiresAt: null,
    ...overrides,
  };
}

// ==============================================
// EXPIRY FIELD RESOLUTION
// ==============================================

test("Standard uses its own expiry field", () => {
  assert.equal(getSubscriptionExpiryField("STANDARD"), "subscriptionExpiresAt");
});

test("TV uses its own expiry field", () => {
  assert.equal(getSubscriptionExpiryField("TV"), "tvSubscriptionExpiresAt");
});

test("rejects an unsupported product", () => {
  assert.throws(
    () => getSubscriptionExpiryField("UNKNOWN"),
    /Invalid subscription product/,
  );
});

// ==============================================
// ACCOUNT ENTITLEMENTS
// ==============================================

test("free account has no subscriptions", () => {
  const result = getAccountEntitlements(createUser(), NOW);

  assert.equal(result.standard.active, false);
  assert.equal(result.tv.active, false);
});

test("Standard subscriber cannot access TV", () => {
  const result = getAccountEntitlements(
    createUser({
      subscriptionExpiresAt: FUTURE,
    }),
    NOW,
  );

  assert.equal(result.standard.active, true);
  assert.equal(result.tv.active, false);
});

test("TV subscriber cannot access Standard", () => {
  const result = getAccountEntitlements(
    createUser({
      tvSubscriptionExpiresAt: FUTURE,
    }),
    NOW,
  );

  assert.equal(result.standard.active, false);
  assert.equal(result.tv.active, true);
});

test("both subscriptions can be active", () => {
  const result = getAccountEntitlements(
    createUser({
      subscriptionExpiresAt: FUTURE,
      tvSubscriptionExpiresAt: FUTURE,
    }),
    NOW,
  );

  assert.equal(result.standard.active, true);
  assert.equal(result.tv.active, true);
});

test("expired Standard subscription is inactive", () => {
  const result = getAccountEntitlements(
    createUser({
      subscriptionExpiresAt: PAST,
      tvSubscriptionExpiresAt: FUTURE,
    }),
    NOW,
  );

  assert.equal(result.standard.active, false);
  assert.equal(result.tv.active, true);
});

test("expired TV subscription is inactive", () => {
  const result = getAccountEntitlements(
    createUser({
      subscriptionExpiresAt: FUTURE,
      tvSubscriptionExpiresAt: PAST,
    }),
    NOW,
  );

  assert.equal(result.standard.active, true);
  assert.equal(result.tv.active, false);
});

test("subscription expires at the exact expiry timestamp", () => {
  const result = getSubscriptionEntitlement(
    createUser({
      tvSubscriptionExpiresAt: NOW,
    }),
    "TV",
    NOW,
  );

  assert.equal(result.active, false);
});

test("administrator retains both entitlements", () => {
  const result = getAccountEntitlements(
    createUser({
      role: "ADMIN",
    }),
    NOW,
  );

  assert.equal(result.standard.active, true);
  assert.equal(result.tv.active, true);
  assert.equal(result.standard.admin, true);
  assert.equal(result.tv.admin, true);
});

test("missing account has no entitlements", () => {
  const result = getAccountEntitlements(null, NOW);

  assert.equal(result.standard.active, false);
  assert.equal(result.tv.active, false);
});

test("invalid expiry date is rejected", () => {
  const result = getSubscriptionEntitlement(
    createUser({
      tvSubscriptionExpiresAt: new Date("invalid"),
    }),
    "TV",
    NOW,
  );

  assert.equal(result.active, false);
  assert.equal(result.expiresAt, null);
});

test("rejects an invalid evaluation date", () => {
  assert.throws(
    () => getAccountEntitlements(createUser(), new Date("invalid")),
    /Invalid entitlement evaluation date/,
  );
});

// ==============================================
// MIDDLEWARE TEST HELPERS
// ==============================================

function createMiddlewareTest(user) {
  const queries = [];

  const prisma = {
    user: {
      async findUnique(query) {
        queries.push(query);
        return user;
      },
    },
  };

  return {
    queries,
    middleware: createRequireTVSubscription(prisma),
  };
}

async function executeMiddleware(middleware, req) {
  const calls = [];

  await middleware(req, {}, (error) => {
    calls.push(error);
  });

  assert.equal(calls.length, 1);

  return calls[0];
}

// ==============================================
// TV MIDDLEWARE
// ==============================================

test("TV middleware rejects unauthenticated requests", async () => {
  const { middleware, queries } = createMiddlewareTest(null);

  const error = await executeMiddleware(middleware, {});

  assert.match(error.message, /Please sign in/);
  assert.equal(queries.length, 0);
});

test("TV middleware rejects deleted accounts", async () => {
  const { middleware } = createMiddlewareTest(null);

  const error = await executeMiddleware(middleware, { userId: "missing-user" });

  assert.match(error.message, /Please sign in/);
});

test("TV middleware rejects Standard-only accounts", async () => {
  const { middleware } = createMiddlewareTest(
    createUser({
      subscriptionExpiresAt: new Date(Date.now() + 86400000),
    }),
  );

  const error = await executeMiddleware(middleware, {
    userId: "standard-user",
  });

  assert.match(error.message, /An active TV subscription is required/);
});

test("TV middleware allows active TV subscribers", async () => {
  const { middleware } = createMiddlewareTest(
    createUser({
      tvSubscriptionExpiresAt: new Date(Date.now() + 86400000),
    }),
  );

  const req = {
    userId: "tv-user",
  };

  const error = await executeMiddleware(middleware, req);

  assert.equal(error, undefined);
  assert.equal(req.tvSubscription.active, true);
});

test("TV middleware rejects expired TV subscriptions", async () => {
  const { middleware } = createMiddlewareTest(
    createUser({
      tvSubscriptionExpiresAt: new Date(Date.now() - 86400000),
    }),
  );

  const error = await executeMiddleware(middleware, {
    userId: "expired-tv-user",
  });

  assert.match(error.message, /An active TV subscription is required/);
});

test("TV middleware permits administrators", async () => {
  const { middleware } = createMiddlewareTest(
    createUser({
      role: "ADMIN",
    }),
  );

  const req = {
    userId: "admin-user",
  };

  const error = await executeMiddleware(middleware, req);

  assert.equal(error, undefined);
  assert.equal(req.tvSubscription.active, true);
  assert.equal(req.tvSubscription.admin, true);
});
