const { AppError } = require("../middleware/error-handler");

const {
  SUBSCRIPTION_PRODUCTS,
  isValidSubscriptionProduct,
  isValidSubscriptionPlan,
  getSubscriptionPlan,
  getSubscriptionPlans,
  getLegacyStandardPlans,
} = require("../config/subscription-plans");

// ==============================================
// TV PURCHASE FEATURE FLAG
// ==============================================

function isTVPurchaseEnabled(env = process.env) {
  // TV purchases must be explicitly enabled.

  if (env.TV_SUBSCRIPTION_PAYMENTS_ENABLED !== "true") {
    return false;
  }

  // Allow controlled sandbox testing.

  if (env.DARAJA_ENV === "sandbox") {
    return true;
  }

  // Production requires separate approval.
  // This prevents accidentally activating
  // real TV subscription payments.

  if (env.DARAJA_ENV === "production") {
    return env.TV_SUBSCRIPTION_PRODUCTION_APPROVED === "true";
  }

  // Unknown or missing payment environment.

  return false;
}

// ==============================================
// PURCHASE AVAILABILITY
// ==============================================

function isProductPurchaseEnabled(product, env = process.env) {
  if (product === SUBSCRIPTION_PRODUCTS.STANDARD) {
    return true;
  }

  if (product === SUBSCRIPTION_PRODUCTS.TV) {
    return isTVPurchaseEnabled(env);
  }

  return false;
}

// ==============================================
// VALIDATE REQUESTED PRODUCT
// ==============================================

function resolvePaymentProduct(product) {
  // Preserve compatibility with existing clients.

  if (product === undefined) {
    return SUBSCRIPTION_PRODUCTS.STANDARD;
  }

  if (!isValidSubscriptionProduct(product)) {
    throw new AppError(400, "Please select a valid subscription product.");
  }

  return product;
}

// ==============================================
// RESOLVE PURCHASE PLAN
// ==============================================

function resolvePurchasePlan(
  { product: requestedProduct, plan: planId } = {},
  env = process.env,
) {
  const product = resolvePaymentProduct(requestedProduct);

  // ============================================
  // CHECK PRODUCT AVAILABILITY
  // ============================================

  if (!isProductPurchaseEnabled(product, env)) {
    throw new AppError(
      403,
      "The selected subscription product is not available for purchase yet.",
    );
  }

  // ============================================
  // VALIDATE PLAN
  // ============================================

  if (!isValidSubscriptionPlan(planId)) {
    throw new AppError(400, "Please select a valid subscription plan.");
  }

  const configuredPlan = getSubscriptionPlan(product, planId);

  if (!configuredPlan) {
    throw new AppError(400, "Subscription plan not found.");
  }

  // Prices and durations come exclusively
  // from server-side configuration.

  return {
    product,

    plan: {
      ...configuredPlan,

      durationMs: configuredPlan.durationDays * 24 * 60 * 60 * 1000,
    },
  };
}

// ==============================================
// PUBLIC PLANS API RESPONSE
// ==============================================

function buildPaymentPlansResponse(requestedProduct, env = process.env) {
  // Keep the existing response format unchanged
  // when no product parameter is supplied.

  if (requestedProduct === undefined) {
    return {
      success: true,

      plans: getLegacyStandardPlans(),
    };
  }

  const product = resolvePaymentProduct(requestedProduct);

  return {
    success: true,

    product,

    purchaseEnabled: isProductPurchaseEnabled(product, env),

    plans: getSubscriptionPlans(product).map((plan) => ({
      ...plan,
    })),
  };
}

// ==============================================
// M-PESA ACCOUNT REFERENCE
// ==============================================

function getPaymentAccountReference(product, planId) {
  if (
    !isValidSubscriptionProduct(product) ||
    !isValidSubscriptionPlan(planId)
  ) {
    throw new AppError(400, "Invalid subscription payment reference.");
  }

  if (product === SUBSCRIPTION_PRODUCTS.TV) {
    return planId === "monthly" ? "TripleMTVM" : "TripleMTVW";
  }

  // Preserve existing Standard payment references.

  return planId === "monthly" ? "TripleMMonthly" : "TripleMWeekly";
}

// ==============================================
// EXPORTS
// ==============================================

module.exports = {
  isTVPurchaseEnabled,
  isProductPurchaseEnabled,
  resolvePaymentProduct,
  resolvePurchasePlan,
  buildPaymentPlansResponse,
  getPaymentAccountReference,
};
