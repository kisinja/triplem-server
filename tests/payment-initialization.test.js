const test = require("node:test");

const assert = require("node:assert/strict");

const {
  reservePayment,
  buildInitializationResponse,
} = require("../utils/payment-initialization");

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
