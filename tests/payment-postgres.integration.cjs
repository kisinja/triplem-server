const test = require("node:test");
const { before, after } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const Module = require("node:module");

// ==============================================
// STRICT DATABASE SAFETY GUARD
// ==============================================

const EXPECTED_DATABASE_URL =
  "postgresql://triplem_test:triplem_local_test" +
  "@127.0.0.1:55432/triplem_payment_test?schema=public";

if (process.env.PAYMENT_TEST_DATABASE_URL !== EXPECTED_DATABASE_URL) {
  throw new Error(
    "Integration tests require the dedicated local payment test database.",
  );
}

// Override the database connection before
// importing Prisma or the payment controller.

Object.assign(process.env, {
  DATABASE_URL: EXPECTED_DATABASE_URL,

  NODE_ENV: "test",

  DARAJA_ENV: "sandbox",

  DARAJA_CONSUMER_KEY: "mock-consumer-key",

  DARAJA_CONSUMER_SECRET: "mock-consumer-secret",

  DARAJA_SHORTCODE: "174379",

  DARAJA_PASSKEY: "mock-passkey",

  DARAJA_CALLBACK_URL: "https://example.invalid/api/payments/daraja/callback",

  TV_SUBSCRIPTION_PAYMENTS_ENABLED: "true",

  ENABLE_PAYMENT_RECONCILIATION: "false",
});

// ==============================================
// REAL DATABASE CONNECTION
// ==============================================

const prisma = require("../lib/prisma");

const DAY_MS = 24 * 60 * 60 * 1000;

const PHONE = "0712345678";

// ==============================================
// MOCK EXTERNAL PROVIDER
// ==============================================

const providerPayments = new Map();

const calls = {
  initialization: [],
  verification: [],
  emails: [],
  commissions: [],
};

const axiosMock = {
  async get(url) {
    assert.ok(url.startsWith("https://sandbox.safaricom.co.ke"));

    assert.ok(url.includes("/oauth/v1/generate"));

    return {
      data: {
        access_token: "mock-access-token",
        expires_in: 3600,
      },
    };
  },

  async post(url, payload) {
    assert.ok(url.startsWith("https://sandbox.safaricom.co.ke"));

    // ==========================================
    // MOCK PAYMENT INITIALIZATION
    // ==========================================

    if (url.endsWith("/mpesa/stkpush/v1/processrequest")) {
      const identifier = randomUUID();

      const checkoutRequestId = `ws_CO_test_${identifier}`;

      const merchantRequestId = `merchant_test_${identifier}`;

      providerPayments.set(checkoutRequestId, {
        merchantRequestId,
        amount: payload.Amount,
        phone: payload.PhoneNumber,
      });

      calls.initialization.push({
        checkoutRequestId,
        merchantRequestId,
        amount: payload.Amount,
        phone: payload.PhoneNumber,
      });

      // Simulate a short provider response delay.
      await new Promise((resolve) => setTimeout(resolve, 50));

      return {
        data: {
          ResponseCode: "0",
          CheckoutRequestID: checkoutRequestId,
          MerchantRequestID: merchantRequestId,
          CustomerMessage: "Mock request accepted",
        },
      };
    }

    // ==========================================
    // MOCK TRANSACTION QUERY
    // ==========================================

    if (url.endsWith("/mpesa/stkpushquery/v1/query")) {
      const checkoutRequestId = payload.CheckoutRequestID;

      const payment = providerPayments.get(checkoutRequestId);

      assert.ok(payment, "Unexpected provider transaction identifier");

      calls.verification.push({
        checkoutRequestId,
      });

      // Keep verification active briefly so that
      // competing database requests overlap.
      await new Promise((resolve) => setTimeout(resolve, 75));

      return {
        data: {
          ResponseCode: "0",

          ResultCode: "0",

          ResultDesc: "Mock payment confirmed",

          CheckoutRequestID: checkoutRequestId,

          MerchantRequestID: payment.merchantRequestId,
        },
      };
    }

    throw new Error(`Unexpected external HTTP request: ${url}`);
  },
};

// ==============================================
// SUBSTITUTE EXTERNAL SERVICES
// ==============================================

function replaceModule(name, exports) {
  const filename = require.resolve(name);

  const mock = new Module(filename, module);

  mock.filename = filename;
  mock.loaded = true;
  mock.exports = exports;

  require.cache[filename] = mock;
}

replaceModule("axios", axiosMock);

replaceModule("../utils/email", {
  async sendPaymentReceiptEmail(data) {
    calls.emails.push(data);
  },
});

replaceModule("../utils/earnCommision", {
  async earnCommissionForPayment(db, payment) {
    calls.commissions.push(payment.id);
  },
});

// ==============================================
// REAL PAYMENT IMPLEMENTATION
// ==============================================

const controller = require("../controllers/payment.controller");

const { extendSubscription } = require("../utils/subscription");

// ==============================================
// ENSURE WE CONNECTED TO THE TEST DATABASE
// ==============================================

before(async () => {
  const [identity] = await prisma.$queryRaw`
    SELECT
      current_database() AS database,
      current_user AS username
  `;

  assert.equal(identity.database, "triplem_payment_test");

  assert.equal(identity.username, "triplem_test");

  console.log("PASS: Dedicated PostgreSQL test database verified");
});

after(async () => {
  await prisma.$disconnect();
});

// ==============================================
// CREATE AN ISOLATED TEST ACCOUNT
// ==============================================

async function createTestUser(t, overrides = {}) {
  const user = await prisma.user.create({
    data: {
      email: `payment-test-${randomUUID()}@triplem.test`,

      name: "PostgreSQL Integration Test",

      role: "USER",

      phoneNumber: PHONE,

      ...overrides,
    },
  });

  // Only delete records created by this test.
  // Payment.user uses onDelete: Restrict.

  t.after(async () => {
    await prisma.payment.deleteMany({
      where: {
        userId: user.id,
      },
    });

    await prisma.user.delete({
      where: {
        id: user.id,
      },
    });
  });

  return user;
}

// ==============================================
// MOCK EXPRESS RESPONSE
// ==============================================

function createResponse() {
  return {
    statusCode: 200,
    body: null,
    headers: {},

    status(code) {
      this.statusCode = code;
      return this;
    },

    set(name, value) {
      this.headers[name] = value;
      return this;
    },

    json(body) {
      this.body = body;
      return this;
    },
  };
}

// ==============================================
// INITIALIZE PAYMENT
// ==============================================

async function initialize(
  userId,
  { product = "STANDARD", plan = "weekly" } = {},
) {
  const response = createResponse();

  await controller.initialize(
    {
      userId,

      body: {
        product,
        plan,
        phone: PHONE,
      },
    },
    response,
  );

  return response;
}

// ==============================================
// VERIFY PAYMENT
// ==============================================

async function verify(userId, reference) {
  const response = createResponse();

  await controller.verify(
    {
      userId,

      params: {
        reference,
      },
    },
    response,
  );

  return response;
}

// ==============================================
// ADVANCE RECONCILIATION SCHEDULE
// ==============================================

async function makePaymentDue(reference) {
  return prisma.payment.update({
    where: {
      providerPaymentId: reference,
    },

    data: {
      nextProviderCheckAt: new Date(Date.now() - 60000),
    },
  });
}

// ==============================================
// TEST-ONLY CALLBACK DELIVERY
// ==============================================

async function callback(payment) {
  const response = createResponse();

  await controller.darajaCallback(
    {
      body: {
        Body: {
          stkCallback: {
            CheckoutRequestID: payment.checkoutRequestId,

            MerchantRequestID: payment.merchantRequestId,

            ResultCode: 0,

            ResultDesc: "Mock successful payment",

            CallbackMetadata: {
              Item: [
                {
                  Name: "Amount",
                  Value: Number(payment.amount),
                },

                {
                  Name: "PhoneNumber",
                  Value: Number(payment.phone),
                },

                {
                  Name: "MpesaReceiptNumber",
                  Value: "ABC1234567",
                },
              ],
            },
          },
        },
      },
    },
    response,
  );

  return response;
}

// ==============================================
// HELPER: COUNT PROVIDER VERIFICATIONS
// ==============================================

function countVerifications(checkoutRequestId) {
  return calls.verification.filter(
    (item) => item.checkoutRequestId === checkoutRequestId,
  ).length;
}

// ==============================================
// TEST 1: SIMULTANEOUS MATCHING PURCHASES
// ==============================================

test("concurrent matching purchases reserve only one payment", async (t) => {
  const user = await createTestUser(t);

  const previousCalls = calls.initialization.length;

  const results = await Promise.all([initialize(user.id), initialize(user.id)]);

  const payments = await prisma.payment.findMany({
    where: {
      userId: user.id,
    },
  });

  assert.equal(payments.length, 1);

  assert.equal(calls.initialization.length - previousCalls, 1);

  assert.equal(results[0].body.reference, results[1].body.reference);

  assert.equal(payments[0].status, "PENDING");
});

// ==============================================
// TEST 2: SIMULTANEOUS CROSS-PRODUCT PURCHASES
// ==============================================

test("concurrent Standard and TV purchases cannot reserve competing payments", async (t) => {
  const user = await createTestUser(t);

  const previousCalls = calls.initialization.length;

  const results = await Promise.allSettled([
    initialize(user.id, {
      product: "STANDARD",
      plan: "monthly",
    }),

    initialize(user.id, {
      product: "TV",
      plan: "weekly",
    }),
  ]);

  const accepted = results.filter((result) => result.status === "fulfilled");

  const rejected = results.filter((result) => result.status === "rejected");

  assert.equal(accepted.length, 1);
  assert.equal(rejected.length, 1);

  assert.equal(rejected[0].reason.statusCode, 409);

  const payments = await prisma.payment.findMany({
    where: {
      userId: user.id,
    },
  });

  assert.equal(payments.length, 1);

  assert.equal(calls.initialization.length - previousCalls, 1);

  assert.equal(Number(payments[0].amount), 100);
});

// ==============================================
// TEST 3: CONCURRENT VERIFICATION
// ==============================================

test("simultaneous verification activates subscription only once", async (t) => {
  const user = await createTestUser(t);

  const initialized = await initialize(user.id);

  const reference = initialized.body.reference;

  const payment = await makePaymentDue(reference);

  await Promise.all([verify(user.id, reference), verify(user.id, reference)]);

  const finalPayment = await prisma.payment.findUnique({
    where: {
      id: payment.id,
    },
  });

  const finalUser = await prisma.user.findUnique({
    where: {
      id: user.id,
    },
  });

  assert.equal(finalPayment.status, "SUCCEEDED");

  assert.equal(
    finalUser.subscriptionExpiresAt.getTime(),
    finalPayment.paidAt.getTime() + 7 * DAY_MS,
  );

  assert.equal(countVerifications(payment.checkoutRequestId), 1);

  assert.equal(
    calls.emails.filter((item) => item.reference === reference).length,
    1,
  );

  assert.equal(calls.commissions.filter((id) => id === payment.id).length, 1);
});

// ==============================================
// TEST 4: CALLBACK AND VERIFICATION RACE
// ==============================================

test("concurrent callback and verification fulfill TV payment only once", async (t) => {
  const user = await createTestUser(t);

  const initialized = await initialize(
    user.id,

    {
      product: "TV",
      plan: "monthly",
    },
  );

  const reference = initialized.body.reference;

  const payment = await makePaymentDue(reference);

  await Promise.all([callback(payment), verify(user.id, reference)]);

  const finalPayment = await prisma.payment.findUnique({
    where: {
      id: payment.id,
    },
  });

  const finalUser = await prisma.user.findUnique({
    where: {
      id: user.id,
    },
  });

  assert.equal(finalPayment.status, "SUCCEEDED");

  assert.equal(
    finalUser.tvSubscriptionExpiresAt.getTime(),
    finalPayment.paidAt.getTime() + 30 * DAY_MS,
  );

  assert.equal(finalUser.subscriptionExpiresAt, null);

  assert.equal(countVerifications(payment.checkoutRequestId), 1);

  assert.equal(
    calls.emails.filter((item) => item.reference === reference).length,
    1,
  );

  assert.equal(calls.commissions.filter((id) => id === payment.id).length, 1);
});

// ==============================================
// TEST 5: CONCURRENT SUBSCRIPTION EXTENSIONS
// ==============================================

test("concurrent subscription extensions do not lose purchased duration", async (t) => {
  const now = new Date();

  const originalExpiry = new Date(now.getTime() + 10 * DAY_MS);

  const user = await createTestUser(t, {
    subscriptionExpiresAt: originalExpiry,
  });

  await Promise.all([
    prisma.$transaction((db) =>
      extendSubscription(db, user.id, 7 * DAY_MS, now, "STANDARD"),
    ),

    prisma.$transaction((db) =>
      extendSubscription(db, user.id, 7 * DAY_MS, now, "STANDARD"),
    ),
  ]);

  const finalUser = await prisma.user.findUnique({
    where: {
      id: user.id,
    },
  });

  assert.equal(
    finalUser.subscriptionExpiresAt.getTime(),
    originalExpiry.getTime() + 14 * DAY_MS,
  );
});

// ==============================================
// TEST 6: INDEPENDENT CONCURRENT ENTITLEMENTS
// ==============================================

test("concurrent Standard and TV extensions preserve both entitlements", async (t) => {
  const user = await createTestUser(t);

  const now = new Date();

  await Promise.all([
    prisma.$transaction((db) =>
      extendSubscription(db, user.id, 7 * DAY_MS, now, "STANDARD"),
    ),

    prisma.$transaction((db) =>
      extendSubscription(db, user.id, 30 * DAY_MS, now, "TV"),
    ),
  ]);

  const finalUser = await prisma.user.findUnique({
    where: {
      id: user.id,
    },
  });

  assert.equal(
    finalUser.subscriptionExpiresAt.getTime(),
    now.getTime() + 7 * DAY_MS,
  );

  assert.equal(
    finalUser.tvSubscriptionExpiresAt.getTime(),
    now.getTime() + 30 * DAY_MS,
  );
});

// ==============================================
// TEST 7: DATABASE TRANSACTION ROLLBACK
// ==============================================

test("failed database transaction rolls back subscription extension", async (t) => {
  const user = await createTestUser(t);

  await assert.rejects(
    () =>
      prisma.$transaction(async (db) => {
        await extendSubscription(db, user.id, 7 * DAY_MS, new Date(), "TV");

        throw new Error("Simulated transaction failure");
      }),

    /Simulated transaction failure/,
  );

  const finalUser = await prisma.user.findUnique({
    where: {
      id: user.id,
    },
  });

  assert.equal(finalUser.tvSubscriptionExpiresAt, null);

  assert.equal(finalUser.subscriptionExpiresAt, null);
});
