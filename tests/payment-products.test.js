const { test } = require("node:test");

const assert = require("node:assert/strict");

const {
  isTVPurchaseEnabled,
  isProductPurchaseEnabled,
  resolvePaymentProduct,
  resolvePurchasePlan,
  buildPaymentPlansResponse,
  getPaymentAccountReference,
} = require("../utils/payment-products");

// ==============================================
// TEST ENVIRONMENTS
// ==============================================

const DISABLED = Object.freeze({
  TV_SUBSCRIPTION_PAYMENTS_ENABLED: "false",

  DARAJA_ENV: "sandbox",
});

const ENABLED = Object.freeze({
  TV_SUBSCRIPTION_PAYMENTS_ENABLED: "true",

  DARAJA_ENV: "sandbox",
});

const PRODUCTION = Object.freeze({
  TV_SUBSCRIPTION_PAYMENTS_ENABLED: "true",

  DARAJA_ENV: "production",
});

// ==============================================
// FEATURE FLAG TESTS
// ==============================================

test("TV purchases are disabled by default", () => {
  assert.equal(isTVPurchaseEnabled({}), false);
});

test("TV purchases respect the disabled feature flag", () => {
  assert.equal(isTVPurchaseEnabled(DISABLED), false);
});

test("TV purchases can be enabled in sandbox", () => {
  assert.equal(isTVPurchaseEnabled(ENABLED), true);
});

test("TV purchases remain disabled in production", () => {
  assert.equal(isTVPurchaseEnabled(PRODUCTION), false);
});

test("missing Daraja environment cannot enable TV purchases", () => {
  assert.equal(
    isTVPurchaseEnabled({
      TV_SUBSCRIPTION_PAYMENTS_ENABLED: "true",
    }),
    false,
  );
});

test("invalid feature flag cannot enable TV purchases", () => {
  assert.equal(
    isTVPurchaseEnabled({
      TV_SUBSCRIPTION_PAYMENTS_ENABLED: "yes",

      DARAJA_ENV: "sandbox",
    }),
    false,
  );
});

test("Standard purchases remain enabled", () => {
  assert.equal(isProductPurchaseEnabled("STANDARD", DISABLED), true);
});

test("unknown products are not purchasable", () => {
  assert.equal(isProductPurchaseEnabled("UNKNOWN", ENABLED), false);
});

// ==============================================
// PRODUCT VALIDATION
// ==============================================

test("omitted product defaults to Standard", () => {
  assert.equal(resolvePaymentProduct(undefined), "STANDARD");
});

test("accepts explicit Standard product", () => {
  assert.equal(resolvePaymentProduct("STANDARD"), "STANDARD");
});

test("accepts explicit TV product", () => {
  assert.equal(resolvePaymentProduct("TV"), "TV");
});

test("rejects unsupported products", () => {
  assert.throws(
    () => resolvePaymentProduct("PREMIUM"),
    /valid subscription product/,
  );
});

test("rejects null product", () => {
  assert.throws(
    () => resolvePaymentProduct(null),
    /valid subscription product/,
  );
});

test("rejects repeated query parameters", () => {
  assert.throws(
    () => resolvePaymentProduct(["STANDARD", "TV"]),
    /valid subscription product/,
  );
});

test("rejects empty product", () => {
  assert.throws(() => resolvePaymentProduct(""), /valid subscription product/);
});

// ==============================================
// PURCHASE PLAN RESOLUTION
// ==============================================

test("legacy weekly purchase costs KES 30", () => {
  const result = resolvePurchasePlan(
    {
      plan: "weekly",
    },
    DISABLED,
  );

  assert.equal(result.product, "STANDARD");

  assert.equal(result.plan.amountKes, 30);

  assert.equal(result.plan.durationDays, 7);
});

test("Standard monthly purchase costs KES 100", () => {
  const result = resolvePurchasePlan(
    {
      product: "STANDARD",

      plan: "monthly",
    },
    DISABLED,
  );

  assert.equal(result.plan.amountKes, 100);

  assert.equal(result.plan.durationDays, 30);
});

test("TV weekly purchase costs KES 100", () => {
  const result = resolvePurchasePlan(
    {
      product: "TV",

      plan: "weekly",
    },
    ENABLED,
  );

  assert.equal(result.product, "TV");

  assert.equal(result.plan.amountKes, 100);

  assert.equal(result.plan.durationDays, 7);
});

test("TV monthly purchase costs KES 350", () => {
  const result = resolvePurchasePlan(
    {
      product: "TV",

      plan: "monthly",
    },
    ENABLED,
  );

  assert.equal(result.plan.amountKes, 350);

  assert.equal(result.plan.durationDays, 30);
});

test("same price can represent different durations", () => {
  const standard = resolvePurchasePlan(
    {
      product: "STANDARD",

      plan: "monthly",
    },
    ENABLED,
  );

  const tv = resolvePurchasePlan(
    {
      product: "TV",

      plan: "weekly",
    },
    ENABLED,
  );

  assert.equal(standard.plan.amountKes, tv.plan.amountKes);

  assert.notEqual(standard.plan.durationMs, tv.plan.durationMs);

  assert.notEqual(standard.product, tv.product);
});

test("client cannot override subscription amount", () => {
  const result = resolvePurchasePlan(
    {
      product: "TV",

      plan: "monthly",

      amountKes: 1,

      durationDays: 365,
    },
    ENABLED,
  );

  assert.equal(result.plan.amountKes, 350);

  assert.equal(result.plan.durationDays, 30);
});

test("rejects disabled TV purchase", () => {
  assert.throws(
    () =>
      resolvePurchasePlan(
        {
          product: "TV",

          plan: "weekly",
        },
        DISABLED,
      ),
    /not available for purchase/,
  );
});

test("rejects production TV purchase", () => {
  assert.throws(
    () =>
      resolvePurchasePlan(
        {
          product: "TV",

          plan: "monthly",
        },
        PRODUCTION,
      ),
    /not available for purchase/,
  );
});

test("rejects invalid subscription plan", () => {
  assert.throws(
    () =>
      resolvePurchasePlan(
        {
          product: "TV",

          plan: "yearly",
        },
        ENABLED,
      ),
    /valid subscription plan/,
  );
});

test("rejects missing subscription plan", () => {
  assert.throws(
    () => resolvePurchasePlan({}, ENABLED),
    /valid subscription plan/,
  );
});

// ==============================================
// PUBLIC PLANS API
// ==============================================

test("legacy plans response preserves existing format", () => {
  const result = buildPaymentPlansResponse(undefined, DISABLED);

  assert.deepEqual(result, {
    success: true,

    plans: [
      {
        id: "weekly",

        amountKes: 30,

        label: "Weekly pass",

        description: "KES 30 per week",

        durationDays: 7,
      },
      {
        id: "monthly",

        amountKes: 100,

        label: "Monthly pass",

        description: "KES 100 per month · Save KES 20",

        durationDays: 30,

        savingsKes: 20,
      },
    ],
  });
});

test("explicit Standard response includes product", () => {
  const result = buildPaymentPlansResponse("STANDARD", DISABLED);

  assert.equal(result.product, "STANDARD");

  assert.equal(result.purchaseEnabled, true);

  assert.equal(result.plans.length, 2);
});

test("returns TV plans while purchasing is disabled", () => {
  const result = buildPaymentPlansResponse("TV", DISABLED);

  assert.equal(result.product, "TV");

  assert.equal(result.purchaseEnabled, false);

  assert.equal(result.plans.length, 2);

  assert.equal(result.plans[0].amountKes, 100);

  assert.equal(result.plans[1].amountKes, 350);
});

test("returns enabled TV plans in sandbox", () => {
  const result = buildPaymentPlansResponse("TV", ENABLED);

  assert.equal(result.purchaseEnabled, true);

  assert.ok(result.plans.every((plan) => plan.product === "TV"));
});

test("rejects invalid product in plans API", () => {
  assert.throws(
    () => buildPaymentPlansResponse("UNKNOWN", DISABLED),
    /valid subscription product/,
  );
});

// ==============================================
// PAYMENT ACCOUNT REFERENCES
// ==============================================

test("preserves Standard weekly reference", () => {
  assert.equal(
    getPaymentAccountReference("STANDARD", "weekly"),
    "TripleMWeekly",
  );
});

test("preserves Standard monthly reference", () => {
  assert.equal(
    getPaymentAccountReference("STANDARD", "monthly"),
    "TripleMMonthly",
  );
});

test("generates TV weekly reference", () => {
  assert.equal(getPaymentAccountReference("TV", "weekly"), "TripleMTVW");
});

test("generates TV monthly reference", () => {
  assert.equal(getPaymentAccountReference("TV", "monthly"), "TripleMTVM");
});

test("rejects invalid reference product", () => {
  assert.throws(
    () => getPaymentAccountReference("UNKNOWN", "weekly"),
    /Invalid subscription payment reference/,
  );
});

// ==============================================
// PRODUCTION TV PURCHASE APPROVAL
// ==============================================

const APPROVED_PRODUCTION = Object.freeze({
  DARAJA_ENV: "production",

  TV_SUBSCRIPTION_PAYMENTS_ENABLED: "true",

  TV_SUBSCRIPTION_PRODUCTION_APPROVED: "true",
});

test("explicit approval enables TV purchases in production", () => {
  assert.equal(isTVPurchaseEnabled(APPROVED_PRODUCTION), true);
});

test("production TV purchases require explicit approval", () => {
  assert.equal(
    isTVPurchaseEnabled({
      DARAJA_ENV: "production",

      TV_SUBSCRIPTION_PAYMENTS_ENABLED: "true",
    }),
    false,
  );
});

test("production approval cannot override a disabled TV payment flag", () => {
  assert.equal(
    isTVPurchaseEnabled({
      ...APPROVED_PRODUCTION,

      TV_SUBSCRIPTION_PAYMENTS_ENABLED: "false",
    }),
    false,
  );
});

test("production rejects invalid approval values", () => {
  for (const approval of [undefined, "false", "yes", "TRUE", "1"]) {
    assert.equal(
      isTVPurchaseEnabled({
        ...APPROVED_PRODUCTION,

        TV_SUBSCRIPTION_PRODUCTION_APPROVED: approval,
      }),
      false,
    );
  }
});

test("production approval cannot enable an unsupported payment environment", () => {
  assert.equal(
    isTVPurchaseEnabled({
      ...APPROVED_PRODUCTION,

      DARAJA_ENV: "unknown",
    }),
    false,
  );
});

test("approved production TV weekly plan costs KES 100", () => {
  const result = resolvePurchasePlan(
    {
      product: "TV",

      plan: "weekly",
    },
    APPROVED_PRODUCTION,
  );

  assert.equal(result.product, "TV");

  assert.equal(result.plan.amountKes, 100);

  assert.equal(result.plan.durationDays, 7);
});

test("approved production TV monthly plan costs KES 350", () => {
  const result = resolvePurchasePlan(
    {
      product: "TV",

      plan: "monthly",
    },
    APPROVED_PRODUCTION,
  );

  assert.equal(result.product, "TV");

  assert.equal(result.plan.amountKes, 350);

  assert.equal(result.plan.durationDays, 30);
});

test("TV plans advertise purchase availability after production approval", () => {
  const response = buildPaymentPlansResponse("TV", APPROVED_PRODUCTION);

  assert.equal(response.product, "TV");

  assert.equal(response.purchaseEnabled, true);
});

test("Standard purchases remain enabled independently of TV production approval", () => {
  assert.equal(
    isProductPurchaseEnabled("STANDARD", {
      DARAJA_ENV: "production",

      TV_SUBSCRIPTION_PAYMENTS_ENABLED: "false",

      TV_SUBSCRIPTION_PRODUCTION_APPROVED: "false",
    }),
    true,
  );
});
