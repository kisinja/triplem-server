const { AppError } = require("../middleware/error-handler");
const { getExpiryField } = require("./subscription");

// ==============================================
// LOCK PAYMENT ACCOUNT
// ==============================================

/**
 * Acquire the account lock before modifying a payment.
 *
 * Must be called inside a Prisma transaction.
 *
 * Lock order:
 *
 * 1. User
 * 2. Payment
 * 3. Subscription / commission
 *
 * This matches payment initialization and
 * automatic payment fulfilment.
 */
async function getLockedPayment(db, paymentId, select) {
  const initialPayment = await db.payment.findUnique({
    where: {
      id: paymentId,
    },

    select: {
      userId: true,
    },
  });

  if (!initialPayment) {
    throw new AppError(404, "Payment not found.");
  }

  // ============================================
  // LOCK THE CUSTOMER ACCOUNT
  // ============================================

  const lockedUsers = await db.$queryRaw`
    SELECT "id"
    FROM "User"
    WHERE "id" = ${initialPayment.userId}
    FOR UPDATE
  `;

  if (!lockedUsers.length) {
    throw new AppError(404, "Payment account not found.");
  }

  // ============================================
  // READ CURRENT PAYMENT STATE
  // ============================================

  const payment = await db.payment.findUnique({
    where: {
      id: paymentId,
    },

    select: {
      ...select,

      userId: true,
    },
  });

  if (!payment) {
    throw new AppError(404, "Payment not found.");
  }

  if (payment.userId !== initialPayment.userId) {
    throw new AppError(409, "Payment ownership changed. Please retry.");
  }

  return payment;
}

// ==============================================
// REVOKE PRODUCT-SPECIFIC ENTITLEMENT
// ==============================================

/**
 * Revoke only the subscription product associated
 * with the refunded payment.
 *
 * The customer account must already be locked.
 */
async function revokePaymentAccess(db, payment, now = new Date()) {
  const expiryField = getExpiryField(payment.product);

  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new AppError(400, "Invalid revocation date.");
  }

  await db.user.update({
    where: {
      id: payment.userId,
    },

    data: {
      [expiryField]: now,
    },
  });

  return {
    product: payment.product,
    expiryField,
    expiresAt: now,
  };
}

module.exports = {
  getLockedPayment,
  revokePaymentAccess,
};
