const test = require("node:test");

const assert = require("node:assert/strict");

const {
  QUERY_COOLDOWN_MS,
  MAX_RETRY_DELAY_MS,
  canReconcilePayment,
  getRetryDelayMs,
  claimProviderCheck,
} = require("../utils/payment-reconciliation");

// ==============================================
// FIXTURES
// ==============================================

const NOW = new Date("2026-12-15T00:00:00.000Z");

const PAYMENT = {
  id: 1,

  provider: "daraja",

  status: "PENDING",

  currency: "KES",

  providerPaymentId: "mw_test_reference",

  checkoutRequestId: "ws_CO_test_123",

  merchantRequestId: "merchant_test_123",

  providerCheckCount: 0,

  lastProviderCheckAt: null,

  nextProviderCheckAt: null,
};

// ==============================================
// ELIGIBILITY TESTS
// ==============================================

test("pending payment is eligible for reconciliation", () => {
  assert.equal(canReconcilePayment(PAYMENT, NOW), true);
});

test("successful payment is not eligible", () => {
  assert.equal(
    canReconcilePayment(
      {
        ...PAYMENT,
        status: "SUCCEEDED",
      },
      NOW,
    ),
    false,
  );
});

test("failed payment is not eligible", () => {
  assert.equal(
    canReconcilePayment(
      {
        ...PAYMENT,
        status: "FAILED",
      },
      NOW,
    ),
    false,
  );
});

test("missing payment is not eligible", () => {
  assert.equal(canReconcilePayment(null, NOW), false);
});

test("non-Daraja payments are excluded", () => {
  assert.equal(
    canReconcilePayment(
      {
        ...PAYMENT,
        provider: "paystack",
      },
      NOW,
    ),
    false,
  );
});

test("non-KES payments are excluded", () => {
  assert.equal(
    canReconcilePayment(
      {
        ...PAYMENT,
        currency: "USD",
      },
      NOW,
    ),
    false,
  );
});

test("missing checkout ID is excluded", () => {
  assert.equal(
    canReconcilePayment(
      {
        ...PAYMENT,

        checkoutRequestId: null,
      },
      NOW,
    ),
    false,
  );
});

test("missing merchant ID is excluded", () => {
  assert.equal(
    canReconcilePayment(
      {
        ...PAYMENT,

        merchantRequestId: null,
      },
      NOW,
    ),
    false,
  );
});

test("missing internal reference is excluded", () => {
  assert.equal(
    canReconcilePayment(
      {
        ...PAYMENT,

        providerPaymentId: null,
      },
      NOW,
    ),
    false,
  );
});

test("future scheduled payments cannot be queried", () => {
  assert.equal(
    canReconcilePayment(
      {
        ...PAYMENT,

        nextProviderCheckAt: new Date(NOW.getTime() + 60000),
      },
      NOW,
    ),
    false,
  );
});

test("scheduled payments become eligible when due", () => {
  assert.equal(
    canReconcilePayment(
      {
        ...PAYMENT,

        nextProviderCheckAt: NOW,
      },
      NOW,
    ),
    true,
  );
});

test("overdue payments are eligible", () => {
  assert.equal(
    canReconcilePayment(
      {
        ...PAYMENT,

        nextProviderCheckAt: new Date(NOW.getTime() - 60000),
      },
      NOW,
    ),
    true,
  );
});

// ==============================================
// RETRY BACKOFF TESTS
// ==============================================

test("first attempt uses normal cooldown", () => {
  assert.equal(getRetryDelayMs(1), QUERY_COOLDOWN_MS);
});

test("second attempt doubles retry delay", () => {
  assert.equal(getRetryDelayMs(2), QUERY_COOLDOWN_MS * 2);
});

test("third attempt increases retry delay", () => {
  assert.equal(getRetryDelayMs(3), QUERY_COOLDOWN_MS * 4);
});

test("retry delay is capped", () => {
  assert.equal(getRetryDelayMs(100), MAX_RETRY_DELAY_MS);
});

test("zero attempts use minimum delay", () => {
  assert.equal(getRetryDelayMs(0), QUERY_COOLDOWN_MS);
});

// ==============================================
// DATABASE CLAIM TESTS
// ==============================================

function createMockPrisma({ claimed = true } = {}) {
  const calls = {
    updates: 0,
    reads: 0,
    lastUpdate: null,
  };

  return {
    calls,

    payment: {
      async updateMany(args) {
        calls.updates++;

        calls.lastUpdate = args;

        return {
          count: claimed ? 1 : 0,
        };
      },

      async findUnique() {
        calls.reads++;

        return {
          ...PAYMENT,

          providerCheckCount: 1,

          lastProviderCheckAt: NOW,

          nextProviderCheckAt: new Date(NOW.getTime() + QUERY_COOLDOWN_MS),
        };
      },
    },
  };
}

test("successfully reserves provider verification", async () => {
  const prisma = createMockPrisma();

  const result = await claimProviderCheck(prisma, PAYMENT, NOW);

  assert.ok(result);

  assert.equal(prisma.calls.updates, 1);

  assert.equal(prisma.calls.reads, 1);
});

test("claim increments provider check count", async () => {
  const prisma = createMockPrisma();

  await claimProviderCheck(prisma, PAYMENT, NOW);

  assert.deepEqual(
    prisma.calls.lastUpdate.data.providerCheckCount,

    {
      increment: 1,
    },
  );
});

test("claim requires payment to remain pending", async () => {
  const prisma = createMockPrisma();

  await claimProviderCheck(prisma, PAYMENT, NOW);

  assert.equal(prisma.calls.lastUpdate.where.status, "PENDING");
});

test("claim preserves transaction identity", async () => {
  const prisma = createMockPrisma();

  await claimProviderCheck(prisma, PAYMENT, NOW);

  assert.equal(
    prisma.calls.lastUpdate.where.checkoutRequestId,

    PAYMENT.checkoutRequestId,
  );
});

test("claim schedules the next verification", async () => {
  const prisma = createMockPrisma();

  await claimProviderCheck(prisma, PAYMENT, NOW);

  assert.equal(
    prisma.calls.lastUpdate.data.nextProviderCheckAt.getTime(),

    NOW.getTime() + QUERY_COOLDOWN_MS,
  );
});

test("lost claim does not query provider", async () => {
  const prisma = createMockPrisma({
    claimed: false,
  });

  const result = await claimProviderCheck(prisma, PAYMENT, NOW);

  assert.equal(result, null);

  assert.equal(prisma.calls.reads, 0);
});

test("ineligible payments do not access database claim", async () => {
  const prisma = createMockPrisma();

  const result = await claimProviderCheck(
    prisma,
    {
      ...PAYMENT,

      status: "SUCCEEDED",
    },
    NOW,
  );

  assert.equal(result, null);

  assert.equal(prisma.calls.updates, 0);
});
