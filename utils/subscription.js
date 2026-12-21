const {
  SUBSCRIPTION_PRODUCTS,
  getStandardPaymentPlan,
} = require("../config/subscription-plans");

const { AppError } = require("../middleware/error-handler");

// ==============================================
// RESOLVE EXISTING STANDARD PAYMENT PLAN
// ==============================================

function resolvePaymentPlan(payment) {
  if (!payment || typeof payment !== "object") {
    throw new AppError(400, "Invalid payment information.");
  }

  // Preserve compatibility with legacy internal
  // objects that do not contain a product field.

  const product =
    payment.product === undefined
      ? SUBSCRIPTION_PRODUCTS.STANDARD
      : payment.product;

  // TV fulfillment is deliberately disabled until
  // product-specific activation is implemented.

  if (product !== SUBSCRIPTION_PRODUCTS.STANDARD) {
    throw new AppError(409, "This payment product cannot be fulfilled yet.");
  }

  const configuredPlan = getStandardPaymentPlan(payment.plan);

  if (configuredPlan) {
    return configuredPlan;
  }

  // Legacy Standard-only payment compatibility.
  // Never use this amount-based fallback for TV.

  const amount = Number(payment.amount);

  if (!Number.isFinite(amount) || amount <= 0) {
    throw new AppError(400, "Invalid payment amount.");
  }

  const monthlyPlan = getStandardPaymentPlan("monthly");

  return amount >= monthlyPlan.amountKes
    ? monthlyPlan
    : getStandardPaymentPlan("weekly");
}

// ==============================================
// EXTEND STANDARD SUBSCRIPTION
// ==============================================

async function extendSubscription(db, userId, durationMs, now = new Date()) {
  if (!Number.isSafeInteger(durationMs) || durationMs <= 0) {
    throw new AppError(400, "Invalid subscription duration.");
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
      subscriptionExpiresAt: true,
    },
  });

  if (!user) {
    throw new AppError(404, "User not found.");
  }

  // ============================================
  // CALCULATE EXPIRATION
  // ============================================

  const base =
    user.subscriptionExpiresAt && user.subscriptionExpiresAt > now
      ? user.subscriptionExpiresAt
      : now;

  const subscriptionExpiresAt = new Date(base.getTime() + durationMs);

  // ============================================
  // UPDATE STANDARD SUBSCRIPTION
  // ============================================

  await db.user.update({
    where: {
      id: userId,
    },

    data: {
      subscriptionExpiresAt,
    },
  });

  return subscriptionExpiresAt;
}

// ==============================================
// EXPORTS
// ==============================================

module.exports = {
  resolvePaymentPlan,
  extendSubscription,
};
