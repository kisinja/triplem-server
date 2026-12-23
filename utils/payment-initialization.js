const crypto = require("node:crypto");

const { AppError } = require("../middleware/error-handler");

const { SUBSCRIPTION_PRODUCTS } = require("../config/subscription-plans");

// ==============================================
// PAYMENT CONFIGURATION
// ==============================================

const SUCCESS_COOLDOWN_MS = 60 * 1000;

// ==============================================
// VALIDATE SUBSCRIPTION PRODUCT
// ==============================================

function validateProduct(product) {
  if (
    product !== SUBSCRIPTION_PRODUCTS.STANDARD &&
    product !== SUBSCRIPTION_PRODUCTS.TV
  ) {
    throw new AppError(400, "Invalid subscription product.");
  }

  return product;
}

// ==============================================
// RESERVE PAYMENT
// ==============================================

/**
 * Reserve a payment before contacting Daraja.
 *
 * The user row lock prevents concurrent requests
 * from reserving duplicate payments for an account.
 *
 * Existing callers default to STANDARD.
 */

async function reservePayment(
  prisma,
  { userId, plan, phone, product = SUBSCRIPTION_PRODUCTS.STANDARD },
) {
  const paymentProduct = validateProduct(product);

  return prisma.$transaction(
    async (db) => {
      // ========================================
      // LOCK THE CUSTOMER ACCOUNT
      // ========================================

      const lockedUsers = await db.$queryRaw`
        SELECT "id"
        FROM "User"
        WHERE "id" = ${userId}
        FOR UPDATE
      `;

      if (!lockedUsers.length) {
        throw new AppError(401, "Please sign in.");
      }

      // ========================================
      // CHECK EXISTING PENDING PAYMENT
      // ========================================

      const pendingPayment = await db.payment.findFirst({
        where: {
          userId,

          provider: "daraja",

          status: "PENDING",
        },

        orderBy: {
          id: "desc",
        },
      });

      if (pendingPayment) {
        // Existing payment objects without an
        // explicit product are treated as Standard.

        const pendingProduct =
          pendingPayment.product ?? SUBSCRIPTION_PRODUCTS.STANDARD;

        const sameProduct = pendingProduct === paymentProduct;

        const samePlan = pendingPayment.plan === plan.id;

        const samePhone = pendingPayment.phone === phone;

        const sameAmount = Number(pendingPayment.amount) === plan.amountKes;

        if (!sameProduct || !samePlan || !samePhone || !sameAmount) {
          throw new AppError(
            409,
            "You already have a pending M-Pesa payment. Check its status before starting another payment.",
          );
        }

        // Never create another payment when an
        // earlier payment requires verification.

        if (!pendingPayment.providerPaymentId) {
          throw new AppError(
            409,
            "Your previous payment requires verification. Please contact support if the payment remains pending.",
          );
        }

        return {
          reused: true,

          payment: pendingPayment,
        };
      }

      // ========================================
      // PREVENT ACCIDENTAL REPEAT PURCHASES
      // ========================================

      const recentSuccessfulPayment = await db.payment.findFirst({
        where: {
          userId,

          provider: "daraja",

          status: "SUCCEEDED",

          paidAt: {
            gte: new Date(Date.now() - SUCCESS_COOLDOWN_MS),
          },
        },

        orderBy: {
          paidAt: "desc",
        },
      });

      if (recentSuccessfulPayment) {
        throw new AppError(
          409,
          "Your previous payment was successful. Please check your subscription before purchasing another.",
        );
      }

      // ========================================
      // GENERATE UNIQUE PAYMENT REFERENCE
      // ========================================

      const reference = `mw_${userId}_${Date.now()}_${crypto
        .randomBytes(8)
        .toString("hex")}`;

      // ========================================
      // CREATE PAYMENT RESERVATION
      // ========================================

      const payment = await db.payment.create({
        data: {
          userId,

          provider: "daraja",

          providerPaymentId: reference,

          product: paymentProduct,

          amount: plan.amountKes,

          currency: "KES",

          plan: plan.id,

          phone,

          status: "PENDING",
        },
      });

      return {
        reused: false,

        payment,
      };
    },

    {
      isolationLevel: "ReadCommitted",

      maxWait: 5000,

      timeout: 10000,
    },
  );
}

// ==============================================
// INITIALIZATION RESPONSE
// ==============================================

function buildInitializationResponse(
  payment,
  { reused = false, uncertain = false } = {},
) {
  const awaitingConfirmation = uncertain || !payment.checkoutRequestId;

  let message;

  if (awaitingConfirmation) {
    message =
      "Your payment request is awaiting confirmation. Check your phone and payment status before trying again.";
  } else if (reused) {
    message =
      "An existing payment is already in progress. Check your phone or payment status.";
  } else {
    message =
      "STK Push sent. Please check your phone and enter your M-Pesa PIN.";
  }

  return {
    success: true,

    reference: payment.providerPaymentId,

    product: payment.product ?? SUBSCRIPTION_PRODUCTS.STANDARD,

    plan: payment.plan,

    amount: Number(payment.amount),

    status: payment.status,

    reused,

    awaitingConfirmation,

    message,

    checkoutRequestId: payment.checkoutRequestId || null,
  };
}

// ==============================================
// EXPORTS
// ==============================================

module.exports = {
  reservePayment,

  buildInitializationResponse,

  SUCCESS_COOLDOWN_MS,
};
