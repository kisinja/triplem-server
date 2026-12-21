// ==============================================
// SUBSCRIPTION PRODUCTS
// ==============================================

const SUBSCRIPTION_PRODUCTS = Object.freeze({
  STANDARD: "STANDARD",
  TV: "TV",
});

// ==============================================
// SUBSCRIPTION PLAN TYPES
// ==============================================

const SUBSCRIPTION_PLAN_TYPES = Object.freeze({
  WEEKLY: "weekly",
  MONTHLY: "monthly",
});

// ==============================================
// STANDARD SUBSCRIPTION PLANS
// ==============================================

const STANDARD_PLANS = Object.freeze({
  weekly: Object.freeze({
    id: "weekly",
    product: SUBSCRIPTION_PRODUCTS.STANDARD,
    amountKes: 30,
    currency: "KES",
    label: "Weekly pass",
    description: "KES 30 per week",
    durationDays: 7,
    savingsKes: 0,
  }),

  monthly: Object.freeze({
    id: "monthly",
    product: SUBSCRIPTION_PRODUCTS.STANDARD,
    amountKes: 100,
    currency: "KES",
    label: "Monthly pass",
    description: "KES 100 per month · Save KES 20",
    durationDays: 30,
    savingsKes: 20,
  }),
});

// ==============================================
// ANDROID TV SUBSCRIPTION PLANS
// ==============================================

const TV_PLANS = Object.freeze({
  weekly: Object.freeze({
    id: "weekly",
    product: SUBSCRIPTION_PRODUCTS.TV,
    amountKes: 100,
    currency: "KES",
    label: "TV Weekly pass",
    description: "KES 100 per week",
    durationDays: 7,
    savingsKes: 0,
  }),

  monthly: Object.freeze({
    id: "monthly",
    product: SUBSCRIPTION_PRODUCTS.TV,
    amountKes: 350,
    currency: "KES",
    label: "TV Monthly pass",
    description: "KES 350 per month · Save KES 50",
    durationDays: 30,
    savingsKes: 50,
  }),
});

// ==============================================
// COMPLETE SUBSCRIPTION CONFIGURATION
// ==============================================

const SUBSCRIPTION_PLANS = Object.freeze({
  [SUBSCRIPTION_PRODUCTS.STANDARD]: STANDARD_PLANS,
  [SUBSCRIPTION_PRODUCTS.TV]: TV_PLANS,
});

// ==============================================
// VALIDATE SUBSCRIPTION PRODUCT
// ==============================================

function isValidSubscriptionProduct(product) {
  return (
    typeof product === "string" && Object.hasOwn(SUBSCRIPTION_PLANS, product)
  );
}

// ==============================================
// VALIDATE SUBSCRIPTION PLAN
// ==============================================

function isValidSubscriptionPlan(plan) {
  return (
    plan === SUBSCRIPTION_PLAN_TYPES.WEEKLY ||
    plan === SUBSCRIPTION_PLAN_TYPES.MONTHLY
  );
}

// ==============================================
// RESOLVE A SPECIFIC SUBSCRIPTION PLAN
// ==============================================

function getSubscriptionPlan(product, plan) {
  if (!isValidSubscriptionProduct(product) || !isValidSubscriptionPlan(plan)) {
    return null;
  }

  return SUBSCRIPTION_PLANS[product][plan];
}

// ==============================================
// GET ALL PLANS FOR A PRODUCT
// ==============================================

function getSubscriptionPlans(product) {
  if (!isValidSubscriptionProduct(product)) {
    return [];
  }

  return Object.values(SUBSCRIPTION_PLANS[product]);
}

// ==============================================
// LEGACY STANDARD PLAN RESPONSE
// ==============================================

function getLegacyStandardPlans() {
  return getSubscriptionPlans(SUBSCRIPTION_PRODUCTS.STANDARD).map((plan) => ({
    id: plan.id,
    amountKes: plan.amountKes,
    label: plan.label,
    description: plan.description,
    durationDays: plan.durationDays,

    ...(plan.savingsKes > 0 ? { savingsKes: plan.savingsKes } : {}),
  }));
}

// ==============================================
// STANDARD PAYMENT COMPATIBILITY
// ==============================================

function getStandardPaymentPlan(planId) {
  const plan = getSubscriptionPlan(SUBSCRIPTION_PRODUCTS.STANDARD, planId);

  if (!plan) {
    return null;
  }

  return {
    id: plan.id,
    amountKes: plan.amountKes,
    durationMs: plan.durationDays * 24 * 60 * 60 * 1000,
    label: plan.label,
  };
}

// ==============================================
// EXPORTS
// ==============================================

module.exports = {
  SUBSCRIPTION_PRODUCTS,
  SUBSCRIPTION_PLAN_TYPES,
  SUBSCRIPTION_PLANS,
  isValidSubscriptionProduct,
  isValidSubscriptionPlan,
  getSubscriptionPlan,
  getSubscriptionPlans,
  getLegacyStandardPlans,
  getStandardPaymentPlan,
};
