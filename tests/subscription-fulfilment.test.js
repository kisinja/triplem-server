const { test } = require("node:test");

const assert = require("node:assert/strict");

const { extendSubscription, getExpiryField } = require("../utils/subscription");

// ==============================================
// TEST CONFIGURATION
// ==============================================

const USER_ID = "development-user";

const DAY_MS = 24 * 60 * 60 * 1000;

const WEEK_MS = 7 * DAY_MS;

const MONTH_MS = 30 * DAY_MS;

const NOW = new Date("2026-12-23T12:00:00.000Z");

// ==============================================
// MOCK TRANSACTION CLIENT
// ==============================================

function createMockDb({
  standardExpiry = null,
  tvExpiry = null,
  userExists = true,
} = {}) {
  const state = {
    id: USER_ID,

    subscriptionExpiresAt: standardExpiry,

    tvSubscriptionExpiresAt: tvExpiry,
  };

  const calls = {
    locks: 0,

    reads: 0,

    updates: 0,

    lastUpdate: null,
  };

  const db = {
    async $queryRaw() {
      calls.locks++;

      return userExists ? [{ id: USER_ID }] : [];
    },

    user: {
      async findUnique({ select }) {
        calls.reads++;

        if (!userExists) {
          return null;
        }

        return Object.fromEntries(
          Object.keys(select)
            .filter((key) => select[key])
            .map((key) => [key, state[key]]),
        );
      },

      async update({ data }) {
        calls.updates++;

        calls.lastUpdate = data;

        Object.assign(state, data);

        return { ...state };
      },
    },
  };

  return {
    db,

    state,

    calls,
  };
}

// ==============================================
// EXPIRY FIELD RESOLUTION
// ==============================================

test("resolves Standard expiry field", () => {
  assert.equal(
    getExpiryField("STANDARD"),

    "subscriptionExpiresAt",
  );
});

test("resolves TV expiry field", () => {
  assert.equal(
    getExpiryField("TV"),

    "tvSubscriptionExpiresAt",
  );
});

test("rejects unsupported expiry product", () => {
  assert.throws(
    () => getExpiryField("UNKNOWN"),

    /Invalid subscription product/,
  );
});

// ==============================================
// STANDARD SUBSCRIPTION FULFILMENT
// ==============================================

test("Standard payment activates only Standard subscription", async () => {
  const { db, state, calls } = createMockDb();

  const expiry = await extendSubscription(
    db,

    USER_ID,

    WEEK_MS,

    NOW,

    "STANDARD",
  );

  assert.equal(
    expiry.getTime(),

    NOW.getTime() + WEEK_MS,
  );

  assert.deepEqual(
    state.subscriptionExpiresAt,

    expiry,
  );

  assert.equal(
    state.tvSubscriptionExpiresAt,

    null,
  );

  assert.deepEqual(
    Object.keys(calls.lastUpdate),

    ["subscriptionExpiresAt"],
  );
});

test("existing subscription extension defaults to Standard", async () => {
  const { db, state } = createMockDb();

  await extendSubscription(
    db,

    USER_ID,

    WEEK_MS,

    NOW,
  );

  assert.ok(state.subscriptionExpiresAt instanceof Date);

  assert.equal(
    state.tvSubscriptionExpiresAt,

    null,
  );
});

// ==============================================
// TV SUBSCRIPTION FULFILMENT
// ==============================================

test("TV payment activates only TV subscription", async () => {
  const { db, state, calls } = createMockDb();

  const expiry = await extendSubscription(
    db,

    USER_ID,

    WEEK_MS,

    NOW,

    "TV",
  );

  assert.equal(
    expiry.getTime(),

    NOW.getTime() + WEEK_MS,
  );

  assert.deepEqual(
    state.tvSubscriptionExpiresAt,

    expiry,
  );

  assert.equal(
    state.subscriptionExpiresAt,

    null,
  );

  assert.deepEqual(
    Object.keys(calls.lastUpdate),

    ["tvSubscriptionExpiresAt"],
  );
});

test("TV payment preserves existing Standard expiry", async () => {
  const standardExpiry = new Date(NOW.getTime() + MONTH_MS);

  const { db, state } = createMockDb({
    standardExpiry,
  });

  await extendSubscription(
    db,

    USER_ID,

    WEEK_MS,

    NOW,

    "TV",
  );

  assert.equal(
    state.subscriptionExpiresAt.getTime(),

    standardExpiry.getTime(),
  );
});

test("Standard payment preserves existing TV expiry", async () => {
  const tvExpiry = new Date(NOW.getTime() + MONTH_MS);

  const { db, state } = createMockDb({
    tvExpiry,
  });

  await extendSubscription(
    db,

    USER_ID,

    WEEK_MS,

    NOW,

    "STANDARD",
  );

  assert.equal(
    state.tvSubscriptionExpiresAt.getTime(),

    tvExpiry.getTime(),
  );
});

// ==============================================
// SUBSCRIPTION RENEWAL
// ==============================================

test("active Standard subscription extends from existing expiry", async () => {
  const existingExpiry = new Date(NOW.getTime() + WEEK_MS);

  const { db } = createMockDb({
    standardExpiry: existingExpiry,
  });

  const expiry = await extendSubscription(
    db,

    USER_ID,

    MONTH_MS,

    NOW,

    "STANDARD",
  );

  assert.equal(
    expiry.getTime(),

    existingExpiry.getTime() + MONTH_MS,
  );
});

test("active TV subscription extends from existing expiry", async () => {
  const existingExpiry = new Date(NOW.getTime() + WEEK_MS);

  const { db } = createMockDb({
    tvExpiry: existingExpiry,
  });

  const expiry = await extendSubscription(
    db,

    USER_ID,

    MONTH_MS,

    NOW,

    "TV",
  );

  assert.equal(
    expiry.getTime(),

    existingExpiry.getTime() + MONTH_MS,
  );
});

test("expired TV subscription starts from current time", async () => {
  const { db } = createMockDb({
    tvExpiry: new Date(NOW.getTime() - WEEK_MS),
  });

  const expiry = await extendSubscription(
    db,

    USER_ID,

    WEEK_MS,

    NOW,

    "TV",
  );

  assert.equal(
    expiry.getTime(),

    NOW.getTime() + WEEK_MS,
  );
});

test("expired Standard subscription starts from current time", async () => {
  const { db } = createMockDb({
    standardExpiry: new Date(NOW.getTime() - WEEK_MS),
  });

  const expiry = await extendSubscription(
    db,

    USER_ID,

    WEEK_MS,

    NOW,

    "STANDARD",
  );

  assert.equal(
    expiry.getTime(),

    NOW.getTime() + WEEK_MS,
  );
});

test("both subscription products can remain active independently", async () => {
  const { db, state } = createMockDb();

  await extendSubscription(
    db,

    USER_ID,

    WEEK_MS,

    NOW,

    "STANDARD",
  );

  await extendSubscription(
    db,

    USER_ID,

    MONTH_MS,

    NOW,

    "TV",
  );

  assert.equal(
    state.subscriptionExpiresAt.getTime(),

    NOW.getTime() + WEEK_MS,
  );

  assert.equal(
    state.tvSubscriptionExpiresAt.getTime(),

    NOW.getTime() + MONTH_MS,
  );
});

// ==============================================
// TRANSACTION SAFETY
// ==============================================

test("subscription extension locks the user", async () => {
  const { db, calls } = createMockDb();

  await extendSubscription(
    db,

    USER_ID,

    WEEK_MS,

    NOW,

    "TV",
  );

  assert.equal(calls.locks, 1);

  assert.equal(calls.updates, 1);
});

test("missing user cannot receive subscription", async () => {
  const { db, calls } = createMockDb({
    userExists: false,
  });

  await assert.rejects(
    () =>
      extendSubscription(
        db,

        USER_ID,

        WEEK_MS,

        NOW,

        "TV",
      ),

    (error) => error.statusCode === 404,
  );

  assert.equal(calls.updates, 0);
});

// ==============================================
// INVALID INPUT PROTECTION
// ==============================================

test("rejects a negative subscription duration", async () => {
  const { db, calls } = createMockDb();

  await assert.rejects(
    () =>
      extendSubscription(
        db,

        USER_ID,

        -WEEK_MS,

        NOW,

        "TV",
      ),

    /Invalid subscription duration/,
  );

  assert.equal(calls.updates, 0);
});

test("rejects zero subscription duration", async () => {
  const { db, calls } = createMockDb();

  await assert.rejects(
    () =>
      extendSubscription(
        db,

        USER_ID,

        0,

        NOW,

        "STANDARD",
      ),

    /Invalid subscription duration/,
  );

  assert.equal(calls.updates, 0);
});

test("rejects invalid subscription date", async () => {
  const { db, calls } = createMockDb();

  await assert.rejects(
    () =>
      extendSubscription(
        db,

        USER_ID,

        WEEK_MS,

        new Date("invalid"),

        "TV",
      ),

    /Invalid subscription date/,
  );

  assert.equal(calls.updates, 0);
});

test("rejects invalid subscription product before database update", async () => {
  const { db, calls } = createMockDb();

  await assert.rejects(
    () =>
      extendSubscription(
        db,

        USER_ID,

        WEEK_MS,

        NOW,

        "UNKNOWN",
      ),

    /Invalid subscription product/,
  );

  assert.equal(calls.locks, 0);

  assert.equal(calls.updates, 0);
});
