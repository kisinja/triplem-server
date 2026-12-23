const test = require("node:test");

const assert = require("node:assert/strict");

const {
  reservePayment,
  buildInitializationResponse,
} = require("../utils/payment-initialization");

const { SUBSCRIPTION_PRODUCTS } = require("../config/subscription-plans");

const INPUT = {
  userId: "test-user",

  plan: {
    id: "weekly",
    amountKes: 30,
  },

  phone: "254712345678",
};

const PAYMENT = {
  id: 1,

  userId: INPUT.userId,

  provider: "daraja",

  providerPaymentId: "mw_test_reference",

  amount: "30.00",

  currency: "KES",

  plan: "weekly",

  phone: INPUT.phone,

  status: "PENDING",

  checkoutRequestId: "ws_CO_test_123",

  merchantRequestId: "merchant_test_123",
};

// ==============================================
// MOCK DATABASE
// ==============================================

function createMockPrisma({
  pending = null,
  recentSuccess = null,
  userExists = true,
} = {}) {
  const calls = {
    locks: 0,
    creates: 0,
    transactions: 0,
  };

  const db = {
    async $queryRaw() {
      calls.locks++;

      return userExists ? [{ id: INPUT.userId }] : [];
    },

    payment: {
      async findFirst({ where }) {
        if (where.status === "PENDING") {
          return pending;
        }

        if (where.status === "SUCCEEDED") {
          return recentSuccess;
        }

        return null;
      },

      async create({ data }) {
        calls.creates++;

        return {
          id: 2,
          ...data,
          checkoutRequestId: null,
          merchantRequestId: null,
        };
      },
    },
  };

  return {
    calls,

    async $transaction(callback) {
      calls.transactions++;

      return callback(db);
    },
  };
}

// ==============================================
// RESERVATION TESTS
// ==============================================

test("creates payment for first request", async () => {
  const prisma = createMockPrisma();

  const result = await reservePayment(prisma, INPUT);

  assert.equal(result.reused, false);
  assert.equal(result.payment.status, "PENDING");
  assert.equal(result.payment.amount, 30);
  assert.equal(prisma.calls.creates, 1);
});

test("locks customer account before creating payment", async () => {
  const prisma = createMockPrisma();

  await reservePayment(prisma, INPUT);

  assert.equal(prisma.calls.transactions, 1);
  assert.equal(prisma.calls.locks, 1);
});

test("reuses matching pending payment", async () => {
  const prisma = createMockPrisma({
    pending: PAYMENT,
  });

  const result = await reservePayment(prisma, INPUT);

  assert.equal(result.reused, true);

  assert.equal(result.payment.providerPaymentId, PAYMENT.providerPaymentId);

  assert.equal(prisma.calls.creates, 0);
});

test("does not duplicate payment without checkout ID", async () => {
  const prisma = createMockPrisma({
    pending: {
      ...PAYMENT,
      checkoutRequestId: null,
    },
  });

  const result = await reservePayment(prisma, INPUT);

  assert.equal(result.reused, true);
  assert.equal(prisma.calls.creates, 0);
});

test("rejects different plan while payment is pending", async () => {
  const prisma = createMockPrisma({
    pending: PAYMENT,
  });

  await assert.rejects(
    () =>
      reservePayment(prisma, {
        ...INPUT,

        plan: {
          id: "monthly",
          amountKes: 100,
        },
      }),
    (error) => error.statusCode === 409,
  );

  assert.equal(prisma.calls.creates, 0);
});

test("rejects different phone while payment is pending", async () => {
  const prisma = createMockPrisma({
    pending: PAYMENT,
  });

  await assert.rejects(
    () =>
      reservePayment(prisma, {
        ...INPUT,

        phone: "254798765432",
      }),
    (error) => error.statusCode === 409,
  );

  assert.equal(prisma.calls.creates, 0);
});

test("rejects pending payment without reference", async () => {
  const prisma = createMockPrisma({
    pending: {
      ...PAYMENT,

      providerPaymentId: null,
    },
  });

  await assert.rejects(
    () => reservePayment(prisma, INPUT),
    (error) => error.statusCode === 409,
  );
});

test("rejects immediate repeat purchase after success", async () => {
  const prisma = createMockPrisma({
    recentSuccess: {
      ...PAYMENT,
      status: "SUCCEEDED",
      paidAt: new Date(),
    },
  });

  await assert.rejects(
    () => reservePayment(prisma, INPUT),
    (error) => error.statusCode === 409,
  );

  assert.equal(prisma.calls.creates, 0);
});

test("rejects nonexistent customer account", async () => {
  const prisma = createMockPrisma({
    userExists: false,
  });

  await assert.rejects(
    () => reservePayment(prisma, INPUT),
    (error) => error.statusCode === 401,
  );

  assert.equal(prisma.calls.creates, 0);
});

test("generates unique references", async () => {
  const first = await reservePayment(createMockPrisma(), INPUT);

  const second = await reservePayment(createMockPrisma(), INPUT);

  assert.notEqual(
    first.payment.providerPaymentId,
    second.payment.providerPaymentId,
  );
});

// ==============================================
// RESPONSE TESTS
// ==============================================

test("returns normal initialization response", () => {
  const response = buildInitializationResponse(PAYMENT);

  assert.equal(response.success, true);
  assert.equal(response.amount, 30);
  assert.equal(response.reused, false);
  assert.equal(response.awaitingConfirmation, false);

  assert.equal(response.reference, PAYMENT.providerPaymentId);
});

test("returns reused payment response", () => {
  const response = buildInitializationResponse(PAYMENT, {
    reused: true,
  });

  assert.equal(response.reused, true);

  assert.match(response.message, /existing payment/i);
});

test("returns uncertain payment response", () => {
  const response = buildInitializationResponse(PAYMENT, {
    uncertain: true,
  });

  assert.equal(response.awaitingConfirmation, true);
});

test("supports pending payment without checkout ID", () => {
  const response = buildInitializationResponse({
    ...PAYMENT,

    checkoutRequestId: null,
  });

  assert.equal(response.awaitingConfirmation, true);

  assert.equal(response.checkoutRequestId, null);

  assert.equal(response.reference, PAYMENT.providerPaymentId);
});

test("does not claim a new STK Push was sent when reusing payment", () => {
  const response = buildInitializationResponse(PAYMENT, {
    reused: true,
  });

  assert.doesNotMatch(response.message, /STK Push sent/i);
});

test("preserves persisted payment status", () => {
  const response = buildInitializationResponse({
    ...PAYMENT,
    status: "SUCCEEDED",
  });

  assert.equal(response.status, "SUCCEEDED");
});

// ==============================================
// PRODUCT-SPECIFIC PAYMENT TESTS
// ==============================================

const TV_WEEKLY_INPUT = {
  ...INPUT,

  product: SUBSCRIPTION_PRODUCTS.TV,

  plan: {
    id: "weekly",

    amountKes: 100,
  },
};

const TV_MONTHLY_INPUT = {
  ...INPUT,

  product: SUBSCRIPTION_PRODUCTS.TV,

  plan: {
    id: "monthly",

    amountKes: 350,
  },
};

const TV_PAYMENT = {
  ...PAYMENT,

  product: SUBSCRIPTION_PRODUCTS.TV,

  amount: "100.00",
};

// ==============================================
// LEGACY CLIENT COMPATIBILITY
// ==============================================

test("defaults existing payment requests to Standard", async () => {
  const prisma = createMockPrisma();

  const result = await reservePayment(prisma, INPUT);

  assert.equal(result.payment.product, SUBSCRIPTION_PRODUCTS.STANDARD);

  assert.equal(result.payment.amount, 30);
});

// ==============================================
// TV PAYMENT RESERVATIONS
// ==============================================

test("creates a TV weekly payment reservation", async () => {
  const prisma = createMockPrisma();

  const result = await reservePayment(prisma, TV_WEEKLY_INPUT);

  assert.equal(result.reused, false);

  assert.equal(result.payment.product, SUBSCRIPTION_PRODUCTS.TV);

  assert.equal(result.payment.plan, "weekly");

  assert.equal(result.payment.amount, 100);

  assert.equal(prisma.calls.creates, 1);
});

test("creates a TV monthly payment reservation", async () => {
  const prisma = createMockPrisma();

  const result = await reservePayment(prisma, TV_MONTHLY_INPUT);

  assert.equal(result.payment.product, SUBSCRIPTION_PRODUCTS.TV);

  assert.equal(result.payment.plan, "monthly");

  assert.equal(result.payment.amount, 350);
});

test("rejects an unsupported payment product", async () => {
  const prisma = createMockPrisma();

  await assert.rejects(
    () =>
      reservePayment(prisma, {
        ...INPUT,

        product: "UNKNOWN",
      }),

    (error) => error.statusCode === 400,
  );

  assert.equal(prisma.calls.transactions, 0);

  assert.equal(prisma.calls.creates, 0);
});

test("rejects a null payment product", async () => {
  const prisma = createMockPrisma();

  await assert.rejects(
    () =>
      reservePayment(prisma, {
        ...INPUT,

        product: null,
      }),

    (error) => error.statusCode === 400,
  );

  assert.equal(prisma.calls.creates, 0);
});

// ==============================================
// CROSS-PRODUCT PAYMENT PROTECTION
// ==============================================

test("cannot reuse Standard payment for a TV purchase", async () => {
  const prisma = createMockPrisma({
    pending: {
      ...PAYMENT,

      product: SUBSCRIPTION_PRODUCTS.STANDARD,
    },
  });

  await assert.rejects(
    () => reservePayment(prisma, TV_WEEKLY_INPUT),

    (error) => error.statusCode === 409,
  );

  assert.equal(prisma.calls.creates, 0);
});

test("cannot reuse TV payment for a Standard purchase", async () => {
  const prisma = createMockPrisma({
    pending: TV_PAYMENT,
  });

  await assert.rejects(
    () => reservePayment(prisma, INPUT),

    (error) => error.statusCode === 409,
  );

  assert.equal(prisma.calls.creates, 0);
});

test("equal payment amounts do not allow cross-product reuse", async () => {
  const prisma = createMockPrisma({
    pending: {
      ...PAYMENT,

      product: SUBSCRIPTION_PRODUCTS.STANDARD,

      plan: "monthly",

      amount: "100.00",
    },
  });

  await assert.rejects(
    () => reservePayment(prisma, TV_WEEKLY_INPUT),

    (error) => error.statusCode === 409,
  );

  assert.equal(prisma.calls.creates, 0);
});

test("reuses matching TV payment reservation", async () => {
  const prisma = createMockPrisma({
    pending: TV_PAYMENT,
  });

  const result = await reservePayment(prisma, TV_WEEKLY_INPUT);

  assert.equal(result.reused, true);

  assert.equal(result.payment.product, SUBSCRIPTION_PRODUCTS.TV);

  assert.equal(prisma.calls.creates, 0);
});

test("rejects pending payment with mismatched amount", async () => {
  const prisma = createMockPrisma({
    pending: {
      ...TV_PAYMENT,

      amount: "30.00",
    },
  });

  await assert.rejects(
    () => reservePayment(prisma, TV_WEEKLY_INPUT),

    (error) => error.statusCode === 409,
  );

  assert.equal(prisma.calls.creates, 0);
});

test("preserves TV payment awaiting provider confirmation", async () => {
  const prisma = createMockPrisma({
    pending: {
      ...TV_PAYMENT,

      checkoutRequestId: null,
    },
  });

  const result = await reservePayment(prisma, TV_WEEKLY_INPUT);

  assert.equal(result.reused, true);

  assert.equal(prisma.calls.creates, 0);
});

// ==============================================
// ACCOUNT-WIDE PAYMENT COOLDOWN
// ==============================================

test("preserves payment cooldown across subscription products", async () => {
  const prisma = createMockPrisma({
    recentSuccess: {
      ...PAYMENT,

      product: SUBSCRIPTION_PRODUCTS.STANDARD,

      status: "SUCCEEDED",

      paidAt: new Date(),
    },
  });

  await assert.rejects(
    () => reservePayment(prisma, TV_WEEKLY_INPUT),

    (error) => error.statusCode === 409,
  );

  assert.equal(prisma.calls.creates, 0);
});

// ==============================================
// PRODUCT-SPECIFIC RESPONSE TESTS
// ==============================================

test("includes Standard product in legacy initialization responses", () => {
  const response = buildInitializationResponse(PAYMENT);

  assert.equal(response.product, SUBSCRIPTION_PRODUCTS.STANDARD);

  assert.equal(response.amount, 30);
});

test("includes TV product in initialization responses", () => {
  const response = buildInitializationResponse(TV_PAYMENT);

  assert.equal(response.product, SUBSCRIPTION_PRODUCTS.TV);

  assert.equal(response.amount, 100);
});

test("preserves TV product when confirmation is uncertain", () => {
  const response = buildInitializationResponse(TV_PAYMENT, {
    uncertain: true,
  });

  assert.equal(response.product, SUBSCRIPTION_PRODUCTS.TV);

  assert.equal(response.awaitingConfirmation, true);
});
