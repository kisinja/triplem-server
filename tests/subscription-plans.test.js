const { test } = require("node:test");
const assert = require("node:assert/strict");

const {
  SUBSCRIPTION_PRODUCTS,
  SUBSCRIPTION_PLANS,
  getSubscriptionPlan,
  getSubscriptionPlans,
  getLegacyStandardPlans,
  isValidSubscriptionProduct,
  isValidSubscriptionPlan,
} = require("../config/subscription-plans");

// ==============================================
// STANDARD SUBSCRIPTIONS
// ==============================================

test("Standard weekly plan costs KES 30", () => {
  const plan = getSubscriptionPlan("STANDARD", "weekly");

  assert.equal(plan.amountKes, 30);
  assert.equal(plan.durationDays, 7);
  assert.equal(plan.currency, "KES");
  assert.equal(plan.product, "STANDARD");
});

test("Standard monthly plan costs KES 100", () => {
  const plan = getSubscriptionPlan("STANDARD", "monthly");

  assert.equal(plan.amountKes, 100);
  assert.equal(plan.durationDays, 30);
  assert.equal(plan.savingsKes, 20);
});

// ==============================================
// TV SUBSCRIPTIONS
// ==============================================

test("TV weekly plan costs KES 100", () => {
  const plan = getSubscriptionPlan("TV", "weekly");

  assert.equal(plan.amountKes, 100);
  assert.equal(plan.durationDays, 7);
  assert.equal(plan.currency, "KES");
  assert.equal(plan.product, "TV");
});

test("TV monthly plan costs KES 350", () => {
  const plan = getSubscriptionPlan("TV", "monthly");

  assert.equal(plan.amountKes, 350);
  assert.equal(plan.durationDays, 30);
  assert.equal(plan.savingsKes, 50);
});

test("TV plans remain independent from Standard plans", () => {
  const standard = getSubscriptionPlan("STANDARD", "weekly");

  const tv = getSubscriptionPlan("TV", "weekly");

  assert.notEqual(standard.amountKes, tv.amountKes);
  assert.notEqual(standard.product, tv.product);
});

// ==============================================
// VALIDATION
// ==============================================

test("accepts supported subscription products", () => {
  assert.equal(isValidSubscriptionProduct("STANDARD"), true);
  assert.equal(isValidSubscriptionProduct("TV"), true);
});

test("rejects unsupported subscription products", () => {
  for (const value of [
    "MOBILE",
    "ANDROID",
    "PREMIUM",
    "",
    null,
    undefined,
    "__proto__",
    "constructor",
  ]) {
    assert.equal(isValidSubscriptionProduct(value), false);
  }
});

test("accepts supported plan identifiers", () => {
  assert.equal(isValidSubscriptionPlan("weekly"), true);
  assert.equal(isValidSubscriptionPlan("monthly"), true);
});

test("rejects invalid plan identifiers", () => {
  for (const value of [
    "daily",
    "yearly",
    "lifetime",
    "",
    null,
    undefined,
    "__proto__",
  ]) {
    assert.equal(isValidSubscriptionPlan(value), false);
  }
});

test("invalid product cannot resolve a plan", () => {
  assert.equal(getSubscriptionPlan("UNKNOWN", "weekly"), null);
});

test("invalid plan cannot resolve a subscription", () => {
  assert.equal(getSubscriptionPlan("TV", "yearly"), null);
});

test("missing product does not default to Standard", () => {
  assert.equal(getSubscriptionPlan(undefined, "weekly"), null);
});

test("invalid product returns no subscription plans", () => {
  assert.deepEqual(getSubscriptionPlans("UNKNOWN"), []);
});

// ==============================================
// PLAN COLLECTIONS
// ==============================================

test("returns two Standard subscription plans", () => {
  const plans = getSubscriptionPlans(SUBSCRIPTION_PRODUCTS.STANDARD);

  assert.equal(plans.length, 2);

  assert.ok(plans.every((plan) => plan.product === "STANDARD"));
});

test("returns two TV subscription plans", () => {
  const plans = getSubscriptionPlans(SUBSCRIPTION_PRODUCTS.TV);

  assert.equal(plans.length, 2);

  assert.ok(plans.every((plan) => plan.product === "TV"));
});

// ==============================================
// LEGACY CLIENT COMPATIBILITY
// ==============================================

test("preserves existing Standard plans API format", () => {
  assert.deepEqual(getLegacyStandardPlans(), [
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
  ]);
});

test("every plan has a positive price and duration", () => {
  for (const product of Object.values(SUBSCRIPTION_PRODUCTS)) {
    for (const plan of getSubscriptionPlans(product)) {
      assert.ok(Number.isSafeInteger(plan.amountKes));
      assert.ok(plan.amountKes > 0);

      assert.ok(Number.isSafeInteger(plan.durationDays));
      assert.ok(plan.durationDays > 0);
    }
  }
});

// ==============================================
// CONFIGURATION IMMUTABILITY
// ==============================================

test("subscription configuration cannot be mutated", () => {
  assert.equal(Object.isFrozen(SUBSCRIPTION_PLANS), true);

  assert.equal(Object.isFrozen(SUBSCRIPTION_PLANS.STANDARD), true);

  assert.equal(Object.isFrozen(SUBSCRIPTION_PLANS.TV), true);

  const plan = getSubscriptionPlan("TV", "monthly");

  assert.equal(Object.isFrozen(plan), true);
  assert.equal(Reflect.set(plan, "amountKes", 1), false);
  assert.equal(plan.amountKes, 350);
});

// ==============================================
// STANDARD PAYMENT COMPATIBILITY
// ==============================================

const { getStandardPaymentPlan } = require("../config/subscription-plans");

const { resolvePaymentPlan } = require("../utils/subscription");

test("Standard weekly payment duration is seven days", () => {
  const plan = getStandardPaymentPlan("weekly");

  assert.equal(plan.durationMs, 7 * 24 * 60 * 60 * 1000);

  assert.equal(plan.amountKes, 30);
});

test("Standard monthly payment duration is thirty days", () => {
  const plan = getStandardPaymentPlan("monthly");

  assert.equal(plan.durationMs, 30 * 24 * 60 * 60 * 1000);

  assert.equal(plan.amountKes, 100);
});

test("compatibility adapter rejects an invalid plan", () => {
  assert.equal(getStandardPaymentPlan("yearly"), null);
});

test("resolves an existing Standard weekly payment", () => {
  const plan = resolvePaymentPlan({
    product: "STANDARD",
    plan: "weekly",
    amount: 30,
  });

  assert.equal(plan.id, "weekly");
  assert.equal(plan.amountKes, 30);
});

test("resolves an existing Standard monthly payment", () => {
  const plan = resolvePaymentPlan({
    product: "STANDARD",
    plan: "monthly",
    amount: 100,
  });

  assert.equal(plan.id, "monthly");
  assert.equal(plan.amountKes, 100);
});

test("supports legacy Standard payment objects", () => {
  const plan = resolvePaymentPlan({
    plan: "monthly",
    amount: 100,
  });

  assert.equal(plan.id, "monthly");
});

test("preserves legacy Standard amount fallback", () => {
  const plan = resolvePaymentPlan({
    product: "STANDARD",
    amount: 100,
  });

  assert.equal(plan.id, "monthly");
});

test("TV weekly payment cannot resolve as Standard", () => {
  const plan = resolvePaymentPlan({
    product: "TV",

    plan: "weekly",

    amount: 100,

    currency: "KES",
  });

  assert.equal(plan.product, "TV");

  assert.equal(plan.id, "weekly");

  assert.equal(plan.amountKes, 100);

  assert.equal(plan.durationMs, 7 * 24 * 60 * 60 * 1000);
});

test("unknown payment product is rejected", () => {
  assert.throws(
    () =>
      resolvePaymentPlan({
        product: "UNKNOWN",
        plan: "monthly",
        amount: 100,
      }),
    /cannot be fulfilled yet/,
  );
});

test("invalid legacy payment amount is rejected", () => {
  assert.throws(
    () =>
      resolvePaymentPlan({
        product: "STANDARD",
        amount: -100,
      }),
    /Invalid payment amount/,
  );
});

test("resolves a TV monthly payment", () => {
  const plan = resolvePaymentPlan({
    product: "TV",

    plan: "monthly",

    amount: 350,

    currency: "KES",
  });

  assert.equal(plan.product, "TV");

  assert.equal(plan.amountKes, 350);

  assert.equal(plan.durationMs, 30 * 24 * 60 * 60 * 1000);
});

test("equal payment prices resolve different products and durations", () => {
  const standard = resolvePaymentPlan({
    product: "STANDARD",

    plan: "monthly",

    amount: 100,

    currency: "KES",
  });

  const tv = resolvePaymentPlan({
    product: "TV",

    plan: "weekly",

    amount: 100,

    currency: "KES",
  });

  assert.equal(standard.amountKes, tv.amountKes);

  assert.notEqual(standard.product, tv.product);

  assert.notEqual(standard.durationMs, tv.durationMs);
});

test("rejects an underpaid TV subscription", () => {
  assert.throws(
    () =>
      resolvePaymentPlan({
        product: "TV",

        plan: "weekly",

        amount: 30,

        currency: "KES",
      }),

    /does not match/,
  );
});

test("rejects an overpaid TV subscription with mismatched plan", () => {
  assert.throws(
    () =>
      resolvePaymentPlan({
        product: "TV",

        plan: "weekly",

        amount: 350,

        currency: "KES",
      }),

    /does not match/,
  );
});

test("rejects TV payment with invalid currency", () => {
  assert.throws(
    () =>
      resolvePaymentPlan({
        product: "TV",

        plan: "weekly",

        amount: 100,

        currency: "USD",
      }),

    /does not match/,
  );
});

test("does not infer a TV subscription plan from the payment amount", () => {
  assert.throws(
    () =>
      resolvePaymentPlan({
        product: "TV",

        amount: 350,

        currency: "KES",
      }),

    /Invalid TV subscription plan/,
  );
});

test("rejects unsupported TV subscription duration", () => {
  assert.throws(
    () =>
      resolvePaymentPlan({
        product: "TV",

        plan: "yearly",

        amount: 350,

        currency: "KES",
      }),

    /Invalid TV subscription plan/,
  );
});

test("legacy payment resolution retains Standard product", () => {
  const plan = resolvePaymentPlan({
    plan: "monthly",

    amount: 100,
  });

  assert.equal(plan.product, "STANDARD");
});
