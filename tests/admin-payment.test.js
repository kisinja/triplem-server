const { test } = require("node:test");

const assert = require("node:assert/strict");

const {
  getLockedPayment,
  revokePaymentAccess,
} = require("../utils/admin-payment");

// ==============================================
// TEST FIXTURES
// ==============================================

const NOW = new Date("2026-12-23T12:00:00.000Z");

const STANDARD_EXPIRY = new Date("2027-01-23T12:00:00.000Z");

const TV_EXPIRY = new Date("2027-02-23T12:00:00.000Z");

function createMockDb(options = {}) {
  const calls = [];

  const account = {
    id: "user-1",

    subscriptionExpiresAt: STANDARD_EXPIRY,

    tvSubscriptionExpiresAt: TV_EXPIRY,
  };

  const payment = {
    id: 1,

    userId: account.id,

    product: "TV",

    plan: "weekly",

    amount: 100,

    currency: "KES",

    status: "PENDING",
  };

  let reads = 0;

  const db = {
    payment: {
      async findUnique(args) {
        reads += 1;

        calls.push({
          method: "payment.findUnique",

          args,
        });

        if (options.paymentMissing) {
          return null;
        }

        if (reads === 1) {
          return {
            userId: payment.userId,
          };
        }

        if (options.paymentDeleted) {
          return null;
        }

        return {
          ...payment,

          ...options.updatedPayment,
        };
      },
    },

    async $queryRaw(strings, ...values) {
      calls.push({
        method: "$queryRaw",

        query: strings.join("?"),

        values,
      });

      if (options.accountMissing) {
        return [];
      }

      return [
        {
          id: account.id,
        },
      ];
    },

    user: {
      async update(args) {
        calls.push({
          method: "user.update",

          args,
        });

        Object.assign(account, args.data);

        return account;
      },
    },
  };

  return {
    db,

    calls,

    account,

    payment,
  };
}

// ==============================================
// ACCOUNT LOCKING TESTS
// ==============================================

test("locks the customer account before reading the current payment", async () => {
  const { db, calls } = createMockDb();

  await getLockedPayment(db, 1, {
    product: true,
    status: true,
  });

  assert.deepEqual(
    calls.map((call) => call.method),
    ["payment.findUnique", "$queryRaw", "payment.findUnique"],
  );
});

test("acquires a row-level account lock", async () => {
  const { db, calls } = createMockDb();

  await getLockedPayment(db, 1, {
    product: true,
  });

  assert.match(calls[1].query, /FOR UPDATE/i);

  assert.deepEqual(calls[1].values, ["user-1"]);
});

test("preserves requested payment fields", async () => {
  const { db, calls } = createMockDb();

  await getLockedPayment(db, 1, {
    product: true,
    currency: true,
  });

  assert.deepEqual(calls[2].args.select, {
    product: true,
    currency: true,
    userId: true,
  });
});

test("returns the current payment status after locking", async () => {
  const { db } = createMockDb({
    updatedPayment: {
      status: "SUCCEEDED",
    },
  });

  const result = await getLockedPayment(db, 1, {
    status: true,
  });

  assert.equal(result.status, "SUCCEEDED");
});

test("rejects a nonexistent payment", async () => {
  const { db } = createMockDb({
    paymentMissing: true,
  });

  await assert.rejects(() => getLockedPayment(db, 1, {}), /Payment not found/);
});

test("does not lock an account for a missing payment", async () => {
  const { db, calls } = createMockDb({
    paymentMissing: true,
  });

  await assert.rejects(() => getLockedPayment(db, 1, {}));

  assert.equal(calls.length, 1);
});

test("rejects a missing customer account", async () => {
  const { db } = createMockDb({
    accountMissing: true,
  });

  await assert.rejects(
    () => getLockedPayment(db, 1, {}),
    /Payment account not found/,
  );
});

test("rejects a payment deleted before the second read", async () => {
  const { db } = createMockDb({
    paymentDeleted: true,
  });

  await assert.rejects(() => getLockedPayment(db, 1, {}), /Payment not found/);
});

test("rejects changed payment ownership", async () => {
  const { db } = createMockDb({
    updatedPayment: {
      userId: "different-user",
    },
  });

  await assert.rejects(
    () => getLockedPayment(db, 1, {}),
    /Payment ownership changed/,
  );
});

// ==============================================
// PRODUCT-SPECIFIC REVOCATION TESTS
// ==============================================

test("revokes the Standard subscription", async () => {
  const { db, account } = createMockDb();

  await revokePaymentAccess(
    db,
    {
      userId: account.id,

      product: "STANDARD",
    },
    NOW,
  );

  assert.equal(account.subscriptionExpiresAt.getTime(), NOW.getTime());
});

test("revokes the TV subscription", async () => {
  const { db, account } = createMockDb();

  await revokePaymentAccess(
    db,
    {
      userId: account.id,

      product: "TV",
    },
    NOW,
  );

  assert.equal(account.tvSubscriptionExpiresAt.getTime(), NOW.getTime());
});

test("Standard revocation preserves the TV subscription", async () => {
  const { db, account } = createMockDb();

  await revokePaymentAccess(
    db,
    {
      userId: account.id,

      product: "STANDARD",
    },
    NOW,
  );

  assert.equal(account.tvSubscriptionExpiresAt.getTime(), TV_EXPIRY.getTime());
});

test("TV revocation preserves the Standard subscription", async () => {
  const { db, account } = createMockDb();

  await revokePaymentAccess(
    db,
    {
      userId: account.id,

      product: "TV",
    },
    NOW,
  );

  assert.equal(
    account.subscriptionExpiresAt.getTime(),
    STANDARD_EXPIRY.getTime(),
  );
});

test("TV revocation updates only the TV expiry field", async () => {
  const { db, calls } = createMockDb();

  await revokePaymentAccess(
    db,
    {
      userId: "user-1",

      product: "TV",
    },
    NOW,
  );

  assert.deepEqual(calls[0].args.data, {
    tvSubscriptionExpiresAt: NOW,
  });
});

test("Standard revocation updates only the Standard expiry field", async () => {
  const { db, calls } = createMockDb();

  await revokePaymentAccess(
    db,
    {
      userId: "user-1",

      product: "STANDARD",
    },
    NOW,
  );

  assert.deepEqual(calls[0].args.data, {
    subscriptionExpiresAt: NOW,
  });
});

test("returns product-specific revocation details", async () => {
  const { db } = createMockDb();

  const result = await revokePaymentAccess(
    db,
    {
      userId: "user-1",

      product: "TV",
    },
    NOW,
  );

  assert.deepEqual(result, {
    product: "TV",

    expiryField: "tvSubscriptionExpiresAt",

    expiresAt: NOW,
  });
});

test("rejects unsupported products without updating the account", async () => {
  const { db, calls } = createMockDb();

  await assert.rejects(() =>
    revokePaymentAccess(
      db,
      {
        userId: "user-1",

        product: "UNKNOWN",
      },
      NOW,
    ),
  );

  assert.equal(calls.length, 0);
});

test("rejects an invalid revocation date", async () => {
  const { db, calls } = createMockDb();

  await assert.rejects(
    () =>
      revokePaymentAccess(
        db,
        {
          userId: "user-1",

          product: "TV",
        },
        new Date("invalid"),
      ),
    /Invalid revocation date/,
  );

  assert.equal(calls.length, 0);
});
