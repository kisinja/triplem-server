const test = require("node:test");
const assert = require("node:assert/strict");
const Module = require("node:module");

// ==============================================
// TEST CONSTANTS
// ==============================================

const USER_ID = "integration-test-user";
const PHONE = "0712345678";
const DAY_MS = 24 * 60 * 60 * 1000;

const OAUTH_PATH = "/oauth/v1/generate";
const STK_PATH = "/mpesa/stkpush/v1/processrequest";
const QUERY_PATH = "/mpesa/stkpushquery/v1/query";

// ==============================================
// IN-MEMORY PRISMA QUERY HELPERS
// ==============================================

function comparable(value) {
  return value instanceof Date ? value.getTime() : value;
}

function matchesValue(actual, expected) {
  if (
    expected === null ||
    typeof expected !== "object" ||
    expected instanceof Date
  ) {
    return comparable(actual) === comparable(expected);
  }

  return Object.entries(expected).every(([key, value]) => {
    const left = comparable(actual);
    const right = comparable(value);

    switch (key) {
      case "equals":
        return matchesValue(actual, value);

      case "in":
        return value.some((item) => matchesValue(actual, item));

      case "notIn":
        return !value.some((item) => matchesValue(actual, item));

      case "not":
        return !matchesValue(actual, value);

      case "lt":
        return actual != null && left < right;

      case "lte":
        return actual != null && left <= right;

      case "gt":
        return actual != null && left > right;

      case "gte":
        return actual != null && left >= right;

      default:
        throw new Error(`Unsupported test query operator: ${key}`);
    }
  });
}

function matches(record, where = {}) {
  return Object.entries(where).every(([key, value]) => {
    if (key === "AND") {
      return [].concat(value).every((item) => matches(record, item));
    }

    if (key === "OR") {
      return value.some((item) => matches(record, item));
    }

    if (key === "NOT") {
      return [].concat(value).every((item) => !matches(record, item));
    }

    return matchesValue(record[key], value);
  });
}

function copy(value) {
  return value == null ? value : structuredClone(value);
}

function applyUpdate(record, data) {
  for (const [key, value] of Object.entries(data)) {
    if (
      value &&
      typeof value === "object" &&
      Object.hasOwn(value, "increment")
    ) {
      record[key] = Number(record[key] || 0) + value.increment;
    } else {
      record[key] = value;
    }
  }

  record.updatedAt = new Date();

  return record;
}

// ==============================================
// IN-MEMORY DATABASE
// ==============================================

function createMockPrisma() {
  const users = [
    {
      id: USER_ID,
      email: "integration-test@triplem.test",
      name: "Integration Test User",
      role: "USER",
      phoneNumber: "254712345678",
      subscriptionExpiresAt: null,
      tvSubscriptionExpiresAt: null,
    },
  ];

  const payments = [];

  let nextPaymentId = 1;

  const db = {
    users,
    payments,

    // Simulate the existence check performed by
    // the controller's account-locking statements.
    async $queryRaw(strings, ...values) {
      return users
        .filter((user) => values.includes(user.id))
        .map((user) => ({ id: user.id }));
    },

    user: {
      async findUnique({ where }) {
        return copy(users.find((user) => matches(user, where)) || null);
      },

      async update({ where, data }) {
        const user = users.find((item) => matches(item, where));

        if (!user) {
          throw new Error("Test user not found.");
        }

        return copy(applyUpdate(user, data));
      },
    },

    payment: {
      async findUnique({ where }) {
        return copy(
          payments.find((payment) => matches(payment, where)) || null,
        );
      },

      async findFirst({ where }) {
        return copy(
          payments.find((payment) => matches(payment, where)) || null,
        );
      },

      async create({ data }) {
        const payment = {
          id: nextPaymentId++,

          checkoutRequestId: null,
          merchantRequestId: null,
          mpesaReceipt: null,
          paidAt: null,
          failureReason: null,

          lastProviderCheckAt: null,
          nextProviderCheckAt: null,
          providerCheckCount: 0,

          createdAt: new Date(),
          updatedAt: new Date(),

          ...data,
        };

        payments.push(payment);

        return copy(payment);
      },

      async update({ where, data }) {
        const payment = payments.find((item) => matches(item, where));

        if (!payment) {
          throw new Error("Test payment not found.");
        }

        return copy(applyUpdate(payment, data));
      },

      async updateMany({ where, data }) {
        const matchingPayments = payments.filter((payment) =>
          matches(payment, where),
        );

        matchingPayments.forEach((payment) => applyUpdate(payment, data));

        return {
          count: matchingPayments.length,
        };
      },
    },

    async $transaction(callback) {
      const previousUsers = copy(users);
      const previousPayments = copy(payments);
      const previousId = nextPaymentId;

      try {
        return await callback(db);
      } catch (error) {
        users.splice(0, users.length, ...previousUsers);

        payments.splice(0, payments.length, ...previousPayments);

        nextPaymentId = previousId;

        throw error;
      }
    },
  };

  return db;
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
// TEST FIXTURE
// ==============================================

function createFixture(t, options = {}) {
  const db = createMockPrisma();

  const calls = {
    authentication: 0,
    initialization: [],
    verification: [],
    emails: [],
    commissions: [],
  };

  const environment = {
    NODE_ENV: "test",

    DARAJA_ENV: options.darajaEnvironment ?? "sandbox",

    DARAJA_CONSUMER_KEY: "mock-consumer-key",
    DARAJA_CONSUMER_SECRET: "mock-consumer-secret",
    DARAJA_SHORTCODE: "174379",
    DARAJA_TILL_NUMBER: "123456",
    DARAJA_PASSKEY: "mock-passkey",

    DARAJA_CALLBACK_URL: "https://example.invalid/api/payments/daraja/callback",

    TV_SUBSCRIPTION_PAYMENTS_ENABLED: options.tvPaymentsEnabled ?? "true",

    TV_SUBSCRIPTION_PRODUCTION_APPROVED: options.productionApproved ?? "false",

    ENABLE_PAYMENT_RECONCILIATION: "false",
  };

  const expectedDarajaOrigin =
    environment.DARAJA_ENV === "production"
      ? "https://api.safaricom.co.ke"
      : "https://sandbox.safaricom.co.ke";

  const previousEnvironment = {};

  for (const [key, value] of Object.entries(environment)) {
    previousEnvironment[key] = process.env[key];
    process.env[key] = value;
  }

  // ============================================
  // MOCK DARAJA HTTP CLIENT
  // ============================================

  const axios = {
    async get(url) {
      assert.equal(new URL(url).origin, expectedDarajaOrigin);

      assert.ok(url.includes(OAUTH_PATH));

      calls.authentication++;

      if (options.authenticationError) {
        const error = new Error("Mock authentication failure");

        error.response = { status: 403 };

        throw error;
      }

      return {
        data: {
          access_token: "mock-access-token",
          expires_in: 3600,
        },
      };
    },

    async post(url, payload) {
      assert.equal(new URL(url).origin, expectedDarajaOrigin);

      // STK Push initialization
      if (url.endsWith(STK_PATH)) {
        calls.initialization.push(copy(payload));

        if (options.dispatchError) {
          throw new Error("Mock network timeout");
        }

        if (options.initializationResponse) {
          return {
            data: options.initializationResponse,
          };
        }

        return {
          data: {
            ResponseCode: "0",
            CheckoutRequestID: "ws_CO_mock_001",
            MerchantRequestID: "merchant_mock_001",
            CustomerMessage: "Mock request accepted",
          },
        };
      }

      // Transaction verification
      if (url.endsWith(QUERY_PATH)) {
        calls.verification.push(copy(payload));

        if (options.verificationError) {
          throw new Error("Mock verification unavailable");
        }

        return {
          data: {
            ResponseCode: "0",
            ResultCode: "0",
            ResultDesc: "Mock transaction successful",
            CheckoutRequestID: payload.CheckoutRequestID,
            MerchantRequestID: "merchant_mock_001",

            ...options.queryResponse,
          },
        };
      }

      throw new Error(`Unexpected HTTP request: ${url}`);
    },
  };

  // ============================================
  // REPLACE MODULES ONLY IN THIS TEST PROCESS
  // ============================================

  const replacements = [
    ["axios", axios],

    ["../lib/prisma", db],

    [
      "../utils/email",
      {
        async sendPaymentReceiptEmail(data) {
          calls.emails.push(copy(data));
        },
      },
    ],

    [
      "../utils/earnCommision",
      {
        async earnCommissionForPayment(database, payment) {
          calls.commissions.push(copy(payment));
        },
      },
    ],
  ];

  const previousModules = new Map();

  for (const [name, exports] of replacements) {
    const filename = require.resolve(name);

    previousModules.set(filename, require.cache[filename]);

    const mockedModule = new Module(filename, module);

    mockedModule.filename = filename;
    mockedModule.loaded = true;
    mockedModule.exports = exports;

    require.cache[filename] = mockedModule;
  }

  const controllerPath = require.resolve("../controllers/payment.controller");

  const previousController = require.cache[controllerPath];

  delete require.cache[controllerPath];

  // Restore all replaced modules and environment
  // variables when the test completes.
  t.after(() => {
    if (previousController) {
      require.cache[controllerPath] = previousController;
    } else {
      delete require.cache[controllerPath];
    }

    for (const [filename, previous] of previousModules) {
      if (previous) {
        require.cache[filename] = previous;
      } else {
        delete require.cache[filename];
      }
    }

    for (const [key, previous] of Object.entries(previousEnvironment)) {
      if (previous === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = previous;
      }
    }
  });

  const controller = require(controllerPath);

  // ============================================
  // INITIALIZE PAYMENT
  // ============================================

  async function initialize({ plan = "weekly", product, phone = PHONE } = {}) {
    const response = createResponse();

    const body = { plan, phone };

    if (product !== undefined) {
      body.product = product;
    }

    await controller.initialize(
      {
        userId: USER_ID,
        body,
      },
      response,
    );

    return response;
  }

  // ============================================
  // VERIFY PAYMENT
  // ============================================

  async function verify(reference, userId = USER_ID) {
    const response = createResponse();

    await controller.verify(
      {
        userId,
        params: { reference },
      },
      response,
    );

    return response;
  }

  // Simulate the reconciliation cooldown
  // having elapsed before verification.
  function makePaymentDue(reference) {
    const payment = db.payments.find(
      (item) => item.providerPaymentId === reference,
    );

    assert.ok(payment);

    payment.nextProviderCheckAt = new Date(Date.now() - 60000);

    payment.createdAt = new Date(Date.now() - 60000);
  }

  // ==============================================
  // DELIVER MOCK CALLBACK
  // ==============================================

  async function callback(body) {
    const response = createResponse();

    await controller.darajaCallback({ body }, response);

    return response;
  }

  return {
    db,
    calls,
    initialize,
    verify,
    callback,
    makePaymentDue,
  };
}

// ==============================================
// SUCCESSFUL SUBSCRIPTION PURCHASES
// ==============================================

const PLANS = [
  {
    product: "STANDARD",
    plan: "weekly",
    amount: 30,
    days: 7,
    expiryField: "subscriptionExpiresAt",
    otherField: "tvSubscriptionExpiresAt",
  },

  {
    product: "STANDARD",
    plan: "monthly",
    amount: 100,
    days: 30,
    expiryField: "subscriptionExpiresAt",
    otherField: "tvSubscriptionExpiresAt",
  },

  {
    product: "TV",
    plan: "weekly",
    amount: 100,
    days: 7,
    expiryField: "tvSubscriptionExpiresAt",
    otherField: "subscriptionExpiresAt",
  },

  {
    product: "TV",
    plan: "monthly",
    amount: 350,
    days: 30,
    expiryField: "tvSubscriptionExpiresAt",
    otherField: "subscriptionExpiresAt",
  },
];

for (const plan of PLANS) {
  test(`${plan.product} ${plan.plan}: activates only the correct subscription`, async (t) => {
    const fixture = createFixture(t);

    const initialized = await fixture.initialize(plan);

    assert.equal(initialized.statusCode, 201);
    assert.equal(initialized.body.product, plan.product);
    assert.equal(initialized.body.status, "PENDING");
    assert.equal(initialized.body.amount, plan.amount);

    assert.equal(fixture.calls.initialization[0].Amount, plan.amount);

    assert.equal(fixture.calls.initialization[0].PartyA, "254712345678");

    // Initialization must not grant access.
    assert.equal(fixture.db.users[0][plan.expiryField], null);

    fixture.makePaymentDue(initialized.body.reference);

    const verified = await fixture.verify(initialized.body.reference);

    assert.equal(verified.statusCode, 200);
    assert.equal(verified.body.status, "SUCCEEDED");
    assert.equal(verified.body.product, plan.product);

    const payment = fixture.db.payments[0];
    const user = fixture.db.users[0];

    assert.equal(payment.status, "SUCCEEDED");
    assert.ok(payment.paidAt instanceof Date);

    assert.ok(user[plan.expiryField] instanceof Date);

    assert.equal(
      user[plan.expiryField].getTime(),
      payment.paidAt.getTime() + plan.days * DAY_MS,
    );

    assert.equal(user[plan.otherField], null);

    assert.equal(fixture.calls.verification.length, 1);

    assert.equal(fixture.calls.emails.length, 1);
    assert.equal(fixture.calls.commissions.length, 1);
  });
}

// ==============================================
// LEGACY STANDARD COMPATIBILITY
// ==============================================

test("existing clients can initialize Standard without a product", async (t) => {
  const fixture = createFixture(t);

  const result = await fixture.initialize();

  assert.equal(result.statusCode, 201);
  assert.equal(result.body.product, "STANDARD");
  assert.equal(result.body.amount, 30);
});

// ==============================================
// DISABLED TV PURCHASES
// ==============================================

test("disabled TV purchases never contact Daraja", async (t) => {
  const fixture = createFixture(t);

  process.env.TV_SUBSCRIPTION_PAYMENTS_ENABLED = "false";

  await assert.rejects(() => fixture.initialize({ product: "TV" }));

  assert.equal(fixture.calls.authentication, 0);
  assert.equal(fixture.calls.initialization.length, 0);
  assert.equal(fixture.db.payments.length, 0);
});

// ==============================================
// AUTHENTICATION FAILURE
// ==============================================

test("authentication failure before dispatch marks payment failed", async (t) => {
  const fixture = createFixture(t, {
    authenticationError: true,
  });

  const result = await fixture.initialize();

  assert.equal(result.statusCode, 502);
  assert.equal(result.body.success, false);

  assert.equal(fixture.db.payments.length, 1);
  assert.equal(fixture.db.payments[0].status, "FAILED");

  assert.equal(fixture.calls.initialization.length, 0);

  assert.equal(fixture.db.users[0].subscriptionExpiresAt, null);
});

// ==============================================
// UNCERTAIN NETWORK OUTCOME
// ==============================================

test("timeout after STK dispatch preserves pending payment", async (t) => {
  const fixture = createFixture(t, {
    dispatchError: true,
  });

  const result = await fixture.initialize();

  assert.equal(result.statusCode, 202);
  assert.equal(result.body.status, "PENDING");

  assert.equal(fixture.db.payments[0].status, "PENDING");

  assert.equal(fixture.db.users[0].subscriptionExpiresAt, null);

  assert.equal(fixture.calls.emails.length, 0);
});

// ==============================================
// PROVIDER REJECTION
// ==============================================

test("explicit initialization rejection marks payment failed", async (t) => {
  const fixture = createFixture(t, {
    initializationResponse: {
      ResponseCode: "1",
      ResponseDescription: "Mock request rejected",
    },
  });

  const result = await fixture.initialize();

  assert.equal(result.statusCode, 400);
  assert.equal(fixture.db.payments[0].status, "FAILED");

  assert.equal(fixture.db.users[0].subscriptionExpiresAt, null);
});

// ==============================================
// CUSTOMER CANCELLATION
// ==============================================

test("verified customer cancellation does not grant access", async (t) => {
  const fixture = createFixture(t, {
    queryResponse: {
      ResultCode: "1032",
      ResultDesc: "Cancelled by customer",
    },
  });

  const initialized = await fixture.initialize();

  fixture.makePaymentDue(initialized.body.reference);

  const verified = await fixture.verify(initialized.body.reference);

  assert.equal(verified.body.status, "FAILED");

  assert.equal(fixture.db.users[0].subscriptionExpiresAt, null);

  assert.equal(fixture.calls.emails.length, 0);
  assert.equal(fixture.calls.commissions.length, 0);
});

// ==============================================
// VERIFICATION UNAVAILABLE
// ==============================================

test("unavailable transaction verification preserves pending status", async (t) => {
  const fixture = createFixture(t, {
    verificationError: true,
  });

  const initialized = await fixture.initialize();

  fixture.makePaymentDue(initialized.body.reference);

  const verified = await fixture.verify(initialized.body.reference);

  assert.equal(verified.body.status, "PENDING");

  assert.equal(fixture.db.users[0].subscriptionExpiresAt, null);
});

// ==============================================
// DUPLICATE INITIALIZATION
// ==============================================

test("matching pending payment does not send a second STK Push", async (t) => {
  const fixture = createFixture(t);

  const first = await fixture.initialize();
  const second = await fixture.initialize();

  assert.equal(second.body.reference, first.body.reference);
  assert.equal(second.body.reused, true);

  assert.equal(fixture.db.payments.length, 1);
  assert.equal(fixture.calls.initialization.length, 1);
});

// ==============================================
// CROSS-PRODUCT PAYMENT PROTECTION
// ==============================================

test("Standard monthly cannot be reused for TV weekly", async (t) => {
  const fixture = createFixture(t);

  await fixture.initialize({
    product: "STANDARD",
    plan: "monthly",
  });

  await assert.rejects(
    () =>
      fixture.initialize({
        product: "TV",
        plan: "weekly",
      }),
    (error) => error.statusCode === 409,
  );

  assert.equal(fixture.db.payments.length, 1);
  assert.equal(fixture.calls.initialization.length, 1);
});

// ==============================================
// IDEMPOTENT VERIFICATION
// ==============================================

test("repeated successful verification does not extend access twice", async (t) => {
  const fixture = createFixture(t);

  const initialized = await fixture.initialize();

  const reference = initialized.body.reference;

  fixture.makePaymentDue(reference);

  const first = await fixture.verify(reference);

  assert.equal(first.body.status, "SUCCEEDED");

  const originalExpiry = fixture.db.users[0].subscriptionExpiresAt.getTime();

  const second = await fixture.verify(reference);

  assert.equal(second.body.status, "SUCCEEDED");

  assert.equal(
    fixture.db.users[0].subscriptionExpiresAt.getTime(),
    originalExpiry,
  );

  assert.equal(fixture.calls.verification.length, 1);
  assert.equal(fixture.calls.emails.length, 1);
  assert.equal(fixture.calls.commissions.length, 1);
});

// ==============================================
// PAYMENT OWNERSHIP
// ==============================================

test("another account cannot verify a customer's payment", async (t) => {
  const fixture = createFixture(t);

  const initialized = await fixture.initialize();

  await assert.rejects(
    () => fixture.verify(initialized.body.reference, "unrelated-test-user"),
    (error) => error.statusCode === 404,
  );

  assert.equal(fixture.calls.verification.length, 0);
});

// ==============================================
// STANDARD RENEWAL PRESERVES TV ACCESS
// ==============================================

test("Standard renewal extends existing expiry and preserves TV access", async (t) => {
  const fixture = createFixture(t);

  const user = fixture.db.users[0];

  const standardExpiry = new Date(Date.now() + 10 * DAY_MS);

  const tvExpiry = new Date(Date.now() + 20 * DAY_MS);

  user.subscriptionExpiresAt = standardExpiry;
  user.tvSubscriptionExpiresAt = tvExpiry;

  const initialized = await fixture.initialize({
    product: "STANDARD",
    plan: "weekly",
  });

  fixture.makePaymentDue(initialized.body.reference);

  const verified = await fixture.verify(initialized.body.reference);

  assert.equal(verified.body.status, "SUCCEEDED");

  assert.equal(
    user.subscriptionExpiresAt.getTime(),
    standardExpiry.getTime() + 7 * DAY_MS,
  );

  assert.equal(user.tvSubscriptionExpiresAt.getTime(), tvExpiry.getTime());
});

// ==============================================
// TV RENEWAL PRESERVES STANDARD ACCESS
// ==============================================

test("TV renewal extends existing expiry and preserves Standard access", async (t) => {
  const fixture = createFixture(t);

  const user = fixture.db.users[0];

  const standardExpiry = new Date(Date.now() + 12 * DAY_MS);

  const tvExpiry = new Date(Date.now() + 15 * DAY_MS);

  user.subscriptionExpiresAt = standardExpiry;
  user.tvSubscriptionExpiresAt = tvExpiry;

  const initialized = await fixture.initialize({
    product: "TV",
    plan: "monthly",
  });

  fixture.makePaymentDue(initialized.body.reference);

  const verified = await fixture.verify(initialized.body.reference);

  assert.equal(verified.body.status, "SUCCEEDED");

  assert.equal(
    user.tvSubscriptionExpiresAt.getTime(),
    tvExpiry.getTime() + 30 * DAY_MS,
  );

  assert.equal(user.subscriptionExpiresAt.getTime(), standardExpiry.getTime());

  assert.equal(
    verified.body.entitlementExpiresAt.getTime(),
    user.tvSubscriptionExpiresAt.getTime(),
  );
});

// ==============================================
// EXPIRED SUBSCRIPTION RENEWAL
// ==============================================

test("expired TV subscription starts from payment confirmation date", async (t) => {
  const fixture = createFixture(t);

  const user = fixture.db.users[0];

  user.tvSubscriptionExpiresAt = new Date(Date.now() - 20 * DAY_MS);

  const initialized = await fixture.initialize({
    product: "TV",
    plan: "weekly",
  });

  fixture.makePaymentDue(initialized.body.reference);

  const verified = await fixture.verify(initialized.body.reference);

  const payment = fixture.db.payments[0];

  assert.equal(verified.body.status, "SUCCEEDED");

  assert.equal(
    user.tvSubscriptionExpiresAt.getTime(),
    payment.paidAt.getTime() + 7 * DAY_MS,
  );

  assert.equal(user.subscriptionExpiresAt, null);
});

// ==============================================
// VERIFICATION COOLDOWN
// ==============================================

test("verification before scheduled provider check does not query Daraja", async (t) => {
  const fixture = createFixture(t);

  const initialized = await fixture.initialize();

  const payment = fixture.db.payments[0];

  payment.nextProviderCheckAt = new Date(Date.now() + 60000);

  const verified = await fixture.verify(initialized.body.reference);

  assert.equal(verified.body.status, "PENDING");

  assert.equal(fixture.calls.verification.length, 0);

  assert.equal(fixture.db.users[0].subscriptionExpiresAt, null);
});

// ==============================================
// MISMATCHED PROVIDER IDENTIFIERS
// ==============================================

test("provider success with mismatched merchant ID cannot activate access", async (t) => {
  const fixture = createFixture(t, {
    queryResponse: {
      MerchantRequestID: "unrelated-merchant-id",
    },
  });

  const initialized = await fixture.initialize();

  fixture.makePaymentDue(initialized.body.reference);

  const verified = await fixture.verify(initialized.body.reference);

  assert.equal(verified.body.status, "PENDING");

  assert.equal(fixture.db.users[0].subscriptionExpiresAt, null);

  assert.equal(fixture.calls.emails.length, 0);
  assert.equal(fixture.calls.commissions.length, 0);
});

// ==============================================
// MANUAL PAYMENT REVIEW
// ==============================================

test("old uncertain payment without provider IDs requires manual review", async (t) => {
  const fixture = createFixture(t, {
    dispatchError: true,
  });

  const initialized = await fixture.initialize();

  assert.equal(initialized.body.status, "PENDING");

  const payment = fixture.db.payments[0];

  payment.createdAt = new Date(Date.now() - 6 * 60 * 1000);

  const verified = await fixture.verify(initialized.body.reference);

  assert.equal(verified.body.status, "PENDING");

  assert.equal(verified.body.reconciliation.manualReviewRequired, true);

  assert.equal(fixture.calls.verification.length, 0);

  assert.equal(fixture.db.users[0].subscriptionExpiresAt, null);
});

// ==============================================
// FAILED PAYMENT STATUS VERIFICATION
// ==============================================

test("definitively failed initialization can be verified without querying Daraja", async (t) => {
  const fixture = createFixture(t, {
    authenticationError: true,
  });

  const initialized = await fixture.initialize();

  assert.equal(initialized.statusCode, 502);

  const verified = await fixture.verify(initialized.body.reference);

  assert.equal(verified.statusCode, 200);
  assert.equal(verified.body.status, "FAILED");
  assert.equal(verified.body.product, "STANDARD");

  assert.equal(fixture.calls.verification.length, 0);

  assert.equal(verified.body.reconciliation.pending, false);

  assert.equal(fixture.db.users[0].subscriptionExpiresAt, null);
});

// ==============================================
// DARAJA CALLBACK FIXTURE
// ==============================================

function makeControllerCallback(
  payment,
  {
    amount = Number(payment.amount),
    phone = Number(payment.phone),
    receipt = "ABC1234567",
    checkoutRequestId = payment.checkoutRequestId,
    merchantRequestId = payment.merchantRequestId,
    resultCode = 0,
  } = {},
) {
  return {
    Body: {
      stkCallback: {
        CheckoutRequestID: checkoutRequestId,

        MerchantRequestID: merchantRequestId,

        ResultCode: resultCode,

        ResultDesc:
          resultCode === 0
            ? "Mock payment successful"
            : "Mock payment unsuccessful",

        CallbackMetadata: {
          Item: [
            {
              Name: "Amount",
              Value: amount,
            },
            {
              Name: "MpesaReceiptNumber",
              Value: receipt,
            },
            {
              Name: "PhoneNumber",
              Value: phone,
            },
          ],
        },
      },
    },
  };
}

// ==============================================
// VERIFIED SUCCESS CALLBACK
// ==============================================

test("valid callback activates access only after independent verification", async (t) => {
  const fixture = createFixture(t);

  const initialized = await fixture.initialize({
    product: "TV",
    plan: "weekly",
  });

  fixture.makePaymentDue(initialized.body.reference);

  const payment = fixture.db.payments[0];

  const result = await fixture.callback(makeControllerCallback(payment));

  assert.equal(result.statusCode, 200);
  assert.equal(result.body.ResultCode, 0);

  assert.equal(fixture.calls.verification.length, 1);

  assert.equal(payment.status, "SUCCEEDED");

  assert.ok(fixture.db.users[0].tvSubscriptionExpiresAt);

  assert.equal(fixture.db.users[0].subscriptionExpiresAt, null);

  // Callback receipt alone is not independently
  // authenticated by the provider query.
  assert.equal(payment.mpesaReceipt, null);
});

// ==============================================
// DUPLICATE CALLBACK DELIVERY
// ==============================================

test("duplicate successful callbacks do not activate access twice", async (t) => {
  const fixture = createFixture(t);

  const initialized = await fixture.initialize();

  fixture.makePaymentDue(initialized.body.reference);

  const body = makeControllerCallback(fixture.db.payments[0]);

  await fixture.callback(body);

  assert.equal(fixture.db.payments[0].status, "SUCCEEDED");

  const expiry = fixture.db.users[0].subscriptionExpiresAt.getTime();

  await fixture.callback(body);

  assert.equal(fixture.db.users[0].subscriptionExpiresAt.getTime(), expiry);

  assert.equal(fixture.calls.verification.length, 1);
  assert.equal(fixture.calls.emails.length, 1);
  assert.equal(fixture.calls.commissions.length, 1);
});

// ==============================================
// UNCONFIRMED SUCCESS NOTIFICATION
// ==============================================

test("successful callback cannot activate access when provider outcome is unconfirmed", async (t) => {
  const fixture = createFixture(t, {
    queryResponse: {
      ResultCode: null,
    },
  });

  const initialized = await fixture.initialize();

  fixture.makePaymentDue(initialized.body.reference);

  await fixture.callback(makeControllerCallback(fixture.db.payments[0]));

  assert.equal(fixture.calls.verification.length, 1);

  assert.equal(fixture.db.payments[0].status, "PENDING");

  assert.equal(fixture.db.users[0].subscriptionExpiresAt, null);

  assert.equal(fixture.calls.emails.length, 0);
});

// ==============================================
// CALLBACK DOES NOT OVERRIDE PROVIDER TRUTH
// ==============================================

test("failed callback cannot override independently verified success", async (t) => {
  const fixture = createFixture(t);

  const initialized = await fixture.initialize();

  fixture.makePaymentDue(initialized.body.reference);

  await fixture.callback(
    makeControllerCallback(fixture.db.payments[0], {
      resultCode: 1032,
    }),
  );

  assert.equal(fixture.calls.verification.length, 1);

  assert.equal(fixture.db.payments[0].status, "SUCCEEDED");

  assert.ok(fixture.db.users[0].subscriptionExpiresAt);
});

// ==============================================
// INVALID CALLBACK METADATA
// ==============================================

const INVALID_CALLBACK_CASES = [
  {
    description: "underpaid callback amount",
    overrides: {
      amount: 1,
    },
  },

  {
    description: "overpaid callback amount",
    overrides: {
      amount: 500,
    },
  },

  {
    description: "incorrect callback phone number",
    overrides: {
      phone: 254700000001,
    },
  },
];

for (const scenario of INVALID_CALLBACK_CASES) {
  test(`${scenario.description} cannot activate a subscription`, async (t) => {
    const fixture = createFixture(t);

    const initialized = await fixture.initialize();

    fixture.makePaymentDue(initialized.body.reference);

    const body = makeControllerCallback(
      fixture.db.payments[0],
      scenario.overrides,
    );

    const response = await fixture.callback(body);

    assert.equal(response.body.ResultCode, 0);

    assert.equal(fixture.db.payments[0].status, "PENDING");

    assert.equal(fixture.calls.verification.length, 0);

    assert.equal(fixture.db.users[0].subscriptionExpiresAt, null);

    assert.equal(fixture.calls.emails.length, 0);
    assert.equal(fixture.calls.commissions.length, 0);
  });
}

// ==============================================
// MERCHANT IDENTIFIER MISMATCH
// ==============================================

test("callback with mismatched merchant ID is ignored", async (t) => {
  const fixture = createFixture(t);

  const initialized = await fixture.initialize();

  fixture.makePaymentDue(initialized.body.reference);

  await fixture.callback(
    makeControllerCallback(fixture.db.payments[0], {
      merchantRequestId: "unrelated-merchant-reference",
    }),
  );

  assert.equal(fixture.calls.verification.length, 0);

  assert.equal(fixture.db.payments[0].status, "PENDING");

  assert.equal(fixture.db.users[0].subscriptionExpiresAt, null);
});

// ==============================================
// UNKNOWN CHECKOUT IDENTIFIER
// ==============================================

test("callback with unknown checkout ID is ignored", async (t) => {
  const fixture = createFixture(t);

  const initialized = await fixture.initialize();

  fixture.makePaymentDue(initialized.body.reference);

  await fixture.callback(
    makeControllerCallback(fixture.db.payments[0], {
      checkoutRequestId: "unknown-checkout-reference",
    }),
  );

  assert.equal(fixture.calls.verification.length, 0);

  assert.equal(fixture.db.payments[0].status, "PENDING");

  assert.equal(fixture.db.users[0].subscriptionExpiresAt, null);
});

// ==============================================
// MALFORMED CALLBACK
// ==============================================

test("malformed callback is acknowledged without creating payment records", async (t) => {
  const fixture = createFixture(t);

  const response = await fixture.callback({});

  assert.equal(response.statusCode, 200);
  assert.equal(response.body.ResultCode, 0);

  assert.equal(fixture.db.payments.length, 0);
  assert.equal(fixture.calls.verification.length, 0);

  assert.equal(fixture.db.users[0].subscriptionExpiresAt, null);
});

// ==============================================
// CALLBACK RECONCILIATION COOLDOWN
// ==============================================

test("callback received during cooldown does not trigger an early provider query", async (t) => {
  const fixture = createFixture(t);

  await fixture.initialize();

  const payment = fixture.db.payments[0];

  payment.nextProviderCheckAt = new Date(Date.now() + 60000);

  await fixture.callback(makeControllerCallback(payment));

  assert.equal(fixture.calls.verification.length, 0);

  assert.equal(payment.status, "PENDING");

  assert.equal(fixture.db.users[0].subscriptionExpiresAt, null);
});

// ==============================================
// PRODUCTION TV PAYMENT CONFIGURATION
// ==============================================

const PRODUCTION_OPTIONS = {
  darajaEnvironment: "production",
  tvPaymentsEnabled: "true",
  productionApproved: "true",
};

// ==============================================
// SUCCESSFUL PRODUCTION TV PURCHASES
// ==============================================

for (const plan of PLANS.filter((item) => item.product === "TV")) {
  test(`production TV ${plan.plan} activates only TV access`, async (t) => {
    const fixture = createFixture(t, PRODUCTION_OPTIONS);

    const initialized = await fixture.initialize({
      product: "TV",
      plan: plan.plan,
    });

    assert.equal(initialized.statusCode, 201);
    assert.equal(initialized.body.product, "TV");
    assert.equal(initialized.body.status, "PENDING");
    assert.equal(initialized.body.amount, plan.amount);

    assert.equal(fixture.calls.authentication, 1);
    assert.equal(fixture.calls.initialization.length, 1);

    const request = fixture.calls.initialization[0];

    // Validate production STK Push configuration.

    assert.equal(request.TransactionType, "CustomerBuyGoodsOnline");

    assert.equal(request.Amount, plan.amount);
    assert.equal(request.BusinessShortCode, "174379");
    assert.equal(request.PartyB, "123456");
    assert.equal(request.PartyA, "254712345678");
    assert.equal(request.PhoneNumber, "254712345678");

    // Initialization must not activate access.

    const userBeforeVerification = fixture.db.users[0];

    assert.equal(userBeforeVerification.tvSubscriptionExpiresAt, null);

    assert.equal(userBeforeVerification.subscriptionExpiresAt, null);

    // Make the payment eligible for reconciliation.

    fixture.makePaymentDue(initialized.body.reference);

    const verified = await fixture.verify(initialized.body.reference);

    assert.equal(verified.statusCode, 200);
    assert.equal(verified.body.status, "SUCCEEDED");
    assert.equal(verified.body.product, "TV");

    const user = fixture.db.users[0];
    const payment = fixture.db.payments[0];

    assert.equal(payment.status, "SUCCEEDED");
    assert.ok(payment.paidAt instanceof Date);

    assert.ok(user.tvSubscriptionExpiresAt instanceof Date);

    assert.equal(
      user.tvSubscriptionExpiresAt.getTime(),
      payment.paidAt.getTime() + plan.days * DAY_MS,
    );

    // TV payments cannot activate Standard access.

    assert.equal(user.subscriptionExpiresAt, null);

    assert.equal(fixture.calls.verification.length, 1);
    assert.equal(fixture.calls.emails.length, 1);
    assert.equal(fixture.calls.commissions.length, 1);
  });
}

// ==============================================
// PRODUCTION PURCHASE APPROVAL
// ==============================================

test("production TV purchases without approval never contact Daraja", async (t) => {
  const fixture = createFixture(t, {
    darajaEnvironment: "production",
    tvPaymentsEnabled: "true",
    productionApproved: "false",
  });

  await assert.rejects(() =>
    fixture.initialize({
      product: "TV",
      plan: "weekly",
    }),
  );

  assert.equal(fixture.calls.authentication, 0);
  assert.equal(fixture.calls.initialization.length, 0);
  assert.equal(fixture.db.payments.length, 0);
});

test("production approval cannot override disabled TV purchases", async (t) => {
  const fixture = createFixture(t, {
    darajaEnvironment: "production",
    tvPaymentsEnabled: "false",
    productionApproved: "true",
  });

  await assert.rejects(() =>
    fixture.initialize({
      product: "TV",
      plan: "weekly",
    }),
  );

  assert.equal(fixture.calls.authentication, 0);
  assert.equal(fixture.calls.initialization.length, 0);
  assert.equal(fixture.db.payments.length, 0);
});

// ==============================================
// STANDARD PRODUCTION COMPATIBILITY
// ==============================================

test("Standard production payments remain available when TV payments are disabled", async (t) => {
  const fixture = createFixture(t, {
    darajaEnvironment: "production",
    tvPaymentsEnabled: "false",
    productionApproved: "false",
  });

  const initialized = await fixture.initialize({
    product: "STANDARD",
    plan: "weekly",
  });

  assert.equal(initialized.statusCode, 201);
  assert.equal(initialized.body.product, "STANDARD");
  assert.equal(initialized.body.amount, 30);

  fixture.makePaymentDue(initialized.body.reference);

  const verified = await fixture.verify(initialized.body.reference);

  assert.equal(verified.body.status, "SUCCEEDED");

  const user = fixture.db.users[0];

  assert.ok(user.subscriptionExpiresAt instanceof Date);
  assert.equal(user.tvSubscriptionExpiresAt, null);
});

// ==============================================
// UNCONFIRMED PRODUCTION TV PAYMENT
// ==============================================

test("unconfirmed production TV payment cannot activate either subscription", async (t) => {
  const fixture = createFixture(t, {
    ...PRODUCTION_OPTIONS,

    queryResponse: {
      ResponseCode: "0",
      ResultCode: "4999",
      ResultDesc: "The transaction is still under processing",
    },
  });

  const initialized = await fixture.initialize({
    product: "TV",
    plan: "weekly",
  });

  assert.equal(initialized.statusCode, 201);

  fixture.makePaymentDue(initialized.body.reference);

  const verified = await fixture.verify(initialized.body.reference);

  assert.equal(verified.body.status, "PENDING");

  const user = fixture.db.users[0];

  assert.equal(user.tvSubscriptionExpiresAt, null);
  assert.equal(user.subscriptionExpiresAt, null);

  assert.equal(fixture.calls.emails.length, 0);
  assert.equal(fixture.calls.commissions.length, 0);
});
