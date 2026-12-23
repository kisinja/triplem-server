const { AppError } = require("../middleware/error-handler");

const {
  SUBSCRIPTION_PRODUCTS,
  isValidSubscriptionProduct,
  isValidSubscriptionPlan,
  getSubscriptionPlan,
  getStandardPaymentPlan,
} = require("../config/subscription-plans");

// ==============================================
// SUBSCRIPTION CONFIGURATION
// ==============================================

const DAY_MS = 24 * 60 * 60 * 1000;

// ==============================================
// RESOLVE SUBSCRIPTION EXPIRY FIELD
// ==============================================

function getExpiryField(product) {
  switch (product) {
    case SUBSCRIPTION_PRODUCTS.STANDARD:
      return "subscriptionExpiresAt";

    case SUBSCRIPTION_PRODUCTS.TV:
      return "tvSubscriptionExpiresAt";

    default:
      throw new AppError(400, "Invalid subscription product.");
  }
}

// ==============================================
// RESOLVE PAYMENT PLAN
// ==============================================

function resolvePaymentPlan(payment) {
  if (!payment || typeof payment !== "object") {
    throw new AppError(400, "Invalid payment.");
  }

  // Historical payments without a product
  // belong to the Standard subscription.

  const product = payment.product ?? SUBSCRIPTION_PRODUCTS.STANDARD;

  if (!isValidSubscriptionProduct(product)) {
    throw new AppError(400, "This payment product cannot be fulfilled yet.");
  }

  const amount = Number(payment.amount);

  if (!Number.isFinite(amount) || amount <= 0) {
    throw new AppError(400, "Invalid payment amount.");
  }

  // ============================================
  // TV PAYMENT RESOLUTION
  // ============================================

  if (product === SUBSCRIPTION_PRODUCTS.TV) {
    // Never infer a TV plan from its price.
    // Both product and plan must be persisted.

    if (!isValidSubscriptionPlan(payment.plan)) {
      throw new AppError(400, "Invalid TV subscription plan.");
    }

    const plan = getSubscriptionPlan(product, payment.plan);

    if (!plan) {
      throw new AppError(400, "Unable to resolve TV subscription plan.");
    }

    if (payment.currency !== plan.currency || amount !== plan.amountKes) {
      throw new AppError(
        400,
        "Payment does not match the TV subscription plan.",
      );
    }

    return {
      id: plan.id,

      product: plan.product,

      amountKes: plan.amountKes,

      durationMs: plan.durationDays * DAY_MS,

      label: plan.label,
    };
  }

  // ============================================
  // STANDARD PAYMENT RESOLUTION
  // ============================================

  let planId = payment.plan;

  // Preserve historical Standard payments that
  // predate explicit subscription plan identifiers.

  if (planId == null || planId === "") {
    planId = amount >= 100 ? "monthly" : "weekly";
  }

  if (!isValidSubscriptionPlan(planId)) {
    throw new AppError(400, "Invalid Standard subscription plan.");
  }

  const plan = getStandardPaymentPlan(planId);

  if (!plan) {
    throw new AppError(400, "Unable to resolve Standard subscription plan.");
  }

  return {
    ...plan,

    product: SUBSCRIPTION_PRODUCTS.STANDARD,
  };
}

// ==============================================
// EXTEND SUBSCRIPTION
// ==============================================

/**
 * Extend only the selected subscription product.
 *
 * The caller must supply a Prisma transaction client.
 *
 * Existing callers retain Standard behaviour by
 * omitting the product parameter.
 */
async function extendSubscription(
  db,
  userId,
  durationMs,
  now = new Date(),
  product = SUBSCRIPTION_PRODUCTS.STANDARD,
) {
  // ============================================
  // VALIDATE INPUT
  // ============================================

  const expiryField = getExpiryField(product);

  if (!Number.isSafeInteger(durationMs) || durationMs <= 0) {
    throw new AppError(400, "Invalid subscription duration.");
  }

  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new AppError(400, "Invalid subscription date.");
  }

  // ============================================
  // LOCK USER
  // ============================================

  const lockedUsers = await db.$queryRaw`
    SELECT "id"
    FROM "User"
    WHERE "id" = ${userId}
    FOR UPDATE
  `;

  if (!lockedUsers.length) {
    throw new AppError(404, "User not found.");
  }

  // ============================================
  // LOAD CURRENT SUBSCRIPTION
  // ============================================

  const user = await db.user.findUnique({
    where: {
      id: userId,
    },

    select: {
      id: true,

      [expiryField]: true,
    },
  });

  if (!user) {
    throw new AppError(404, "User not found.");
  }

  const currentExpiry = user[expiryField];

  if (
    currentExpiry != null &&
    (!(currentExpiry instanceof Date) ||
      !Number.isFinite(currentExpiry.getTime()))
  ) {
    throw new AppError(500, "Invalid stored subscription expiry.");
  }

  // ============================================
  // CALCULATE NEW EXPIRATION
  // ============================================

  const base = currentExpiry && currentExpiry > now ? currentExpiry : now;

  const newExpiry = new Date(base.getTime() + durationMs);

  if (!Number.isFinite(newExpiry.getTime())) {
    throw new AppError(400, "Invalid subscription expiration.");
  }

  // ============================================
  // UPDATE SELECTED SUBSCRIPTION ONLY
  // ============================================

  await db.user.update({
    where: {
      id: userId,
    },

    data: {
      [expiryField]: newExpiry,
    },
  });

  return newExpiry;
}

// ==============================================
// EXPORTS
// ==============================================

module.exports = {
  resolvePaymentPlan,

  extendSubscription,

  getExpiryField,
};
