const axios = require("axios");
const prisma = require("../lib/prisma");
const { AppError } = require("../middleware/error-handler");
const {
  resolvePaymentPlan,
  extendSubscription,
} = require("../utils/subscription");
const { sendPaymentReceiptEmail } = require("../utils/email");
const { earnCommissionForPayment } = require("../utils/earnCommision");
const { normalizeKenyanPhone } = require("../utils/phone");
const {
  parseDarajaCallback,
  matchesPayment,
  validateSuccessMetadata,
  classifyQueryResponse,
} = require("../utils/payment-verification");
const {
  reservePayment,
  buildInitializationResponse,
} = require("../utils/payment-initialization");
const {
  claimProviderCheck,
  INITIAL_QUERY_DELAY_MS,
} = require("../utils/payment-reconciliation");
const { SUBSCRIPTION_PRODUCTS } = require("../config/subscription-plans");

const {
  resolvePurchasePlan,
  buildPaymentPlansResponse,
  getPaymentAccountReference,
} = require("../utils/payment-products");

const CURRENCY = "KES";
const DARAJA_TIMEOUT_MS = 15000;

// ======================
// Daraja Helpers
// ======================
const isSandbox = process.env.DARAJA_ENV !== "production";
const DARAJA_BASE = isSandbox
  ? "https://sandbox.safaricom.co.ke"
  : "https://api.safaricom.co.ke";

let cachedToken = null;
let tokenExpiry = 0;

async function getAccessToken() {
  if (cachedToken && Date.now() < tokenExpiry) {
    return cachedToken;
  }

  const auth = Buffer.from(
    `${process.env.DARAJA_CONSUMER_KEY}:${process.env.DARAJA_CONSUMER_SECRET}`,
  ).toString("base64");

  const { data } = await axios.get(
    `${DARAJA_BASE}/oauth/v1/generate?grant_type=client_credentials`,
    {
      timeout: DARAJA_TIMEOUT_MS,

      headers: {
        Authorization: `Basic ${auth}`,
      },
    },
  );

  if (typeof data.access_token !== "string" || !data.access_token) {
    throw new Error("Daraja returned an invalid access token.");
  }

  cachedToken = data.access_token;
  tokenExpiry = Date.now() + (data.expires_in - 60) * 1000;
  return cachedToken;
}

function generatePassword() {
  const shortcode = process.env.DARAJA_SHORTCODE;
  const passkey = process.env.DARAJA_PASSKEY;
  const timestamp = new Date()
    .toISOString()
    .replace(/[^0-9]/g, "")
    .slice(0, 14);

  const password = Buffer.from(shortcode + passkey + timestamp).toString(
    "base64",
  );
  return { password, timestamp };
}

/**
 * Independently confirm an STK Push result
 * directly with Safaricom.
 */
async function queryDarajaPayment(payment) {
  if (
    payment.provider !== "daraja" ||
    !payment.checkoutRequestId ||
    !payment.merchantRequestId
  ) {
    return {
      status: "UNCONFIRMED",
    };
  }

  try {
    const token = await getAccessToken();

    const { password, timestamp } = generatePassword();

    const { data } = await axios.post(
      `${DARAJA_BASE}/mpesa/stkpushquery/v1/query`,
      {
        BusinessShortCode: process.env.DARAJA_SHORTCODE,

        Password: password,

        Timestamp: timestamp,

        CheckoutRequestID: payment.checkoutRequestId,
      },
      {
        timeout: DARAJA_TIMEOUT_MS,

        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
      },
    );

    const verification = classifyQueryResponse(payment, data);

    function safeProviderCode(value) {
      if (typeof value !== "string" && typeof value !== "number") {
        return null;
      }

      const code = String(value).trim();

      return /^\d+(\.\d+)*$/.test(code) && code.length <= 32 ? code : null;
    }

    console.info("[Payments] Daraja query result", {
      paymentId: payment.id,

      environment: isSandbox ? "sandbox" : "production",

      responseCode: safeProviderCode(data?.ResponseCode),

      resultCode: safeProviderCode(data?.ResultCode),

      errorCode: safeProviderCode(data?.errorCode),

      hasCheckoutRequestId: Boolean(data?.CheckoutRequestID),

      hasMerchantRequestId: Boolean(data?.MerchantRequestID),

      checkoutRequestIdMatches:
        data?.CheckoutRequestID === payment.checkoutRequestId,

      merchantRequestIdMatches:
        data?.MerchantRequestID === payment.merchantRequestId,

      classifiedStatus: verification.status,
    });

    return verification;
  } catch (error) {
    // Never interpret a provider timeout or
    // network failure as a rejected payment.

    const providerError = error.response?.data;

    console.warn("[Payments] Daraja query unavailable", {
      paymentId: payment.id,

      httpStatus: error.response?.status ?? null,

      errorCode: providerError?.errorCode ?? null,

      errorMessage:
        typeof providerError?.errorMessage === "string"
          ? providerError.errorMessage.slice(0, 300)
          : null,

      requestId: providerError?.requestId ?? null,

      transportCode: error.code ?? null,
    });

    return {
      status: "UNCONFIRMED",
    };
  }
}

/**
 * POST /api/payments/initialize
 *
 * Body:
 *
 * {
 *   product?: "STANDARD" | "TV",
 *   plan: "weekly" | "monthly",
 *   phone: string
 * }
 */
async function initialize(req, res) {
  // ============================================
  // AUTHENTICATED CUSTOMER
  // ============================================

  const user = await prisma.user.findUnique({
    where: {
      id: req.userId,
    },
  });

  if (!user) {
    throw new AppError(401, "Please sign in.");
  }

  // ============================================
  // RESOLVE SUBSCRIPTION PURCHASE
  // ============================================

  const { product, plan } = resolvePurchasePlan({
    product: req.body?.product,

    plan: req.body?.plan,
  });

  // Additional protection against accidentally
  // dispatching TV purchases in production.

  if (product === SUBSCRIPTION_PRODUCTS.TV && !isSandbox) {
    throw new AppError(
      403,
      "TV purchases are not available in production yet.",
    );
  }

  // ============================================
  // VALIDATE PHONE NUMBER
  // ============================================

  const phone = req.body?.phone;

  if (!phone) {
    throw new AppError(400, "Phone number is required for M-Pesa payment.");
  }

  const formattedPhone = normalizeKenyanPhone(phone);

  if (!formattedPhone) {
    throw new AppError(
      400,
      "Enter a valid M-Pesa number starting with 07 or 01.",
    );
  }

  // ============================================
  // RESERVE PAYMENT ATOMICALLY
  // ============================================

  const reservation = await reservePayment(prisma, {
    userId: user.id,

    product,

    plan,

    phone: formattedPhone,
  });

  const payment = reservation.payment;

  // ============================================
  // REUSE EXISTING PAYMENT
  // ============================================

  if (reservation.reused) {
    return res.status(payment.checkoutRequestId ? 200 : 202).json(
      buildInitializationResponse(payment, {
        reused: true,
      }),
    );
  }

  // Track whether the STK request may have
  // reached Safaricom.

  let requestDispatched = false;

  try {
    // ==========================================
    // PREPARE DARAJA REQUEST
    // ==========================================

    const token = await getAccessToken();

    const { password, timestamp } = generatePassword();

    const payload = {
      BusinessShortCode: process.env.DARAJA_SHORTCODE,

      Password: password,

      Timestamp: timestamp,

      TransactionType: isSandbox
        ? "CustomerPayBillOnline"
        : "CustomerBuyGoodsOnline",

      Amount: plan.amountKes,

      PartyA: formattedPhone,

      PartyB: isSandbox
        ? process.env.DARAJA_SHORTCODE
        : process.env.DARAJA_TILL_NUMBER,

      PhoneNumber: formattedPhone,

      CallBackURL: process.env.DARAJA_CALLBACK_URL,

      AccountReference: getPaymentAccountReference(product, plan.id),

      TransactionDesc: "Subscription",
    };

    // Once dispatched, a network error cannot
    // prove that Safaricom rejected the request.

    requestDispatched = true;

    const { data: stkRes } = await axios.post(
      `${DARAJA_BASE}/mpesa/stkpush/v1/processrequest`,
      payload,
      {
        timeout: DARAJA_TIMEOUT_MS,

        headers: {
          Authorization: `Bearer ${token}`,

          "Content-Type": "application/json",
        },
      },
    );

    // ==========================================
    // HANDLE EXPLICIT PROVIDER REJECTION
    // ==========================================

    const responseCode =
      stkRes?.ResponseCode == null ? null : String(stkRes.ResponseCode).trim();

    if (
      responseCode &&
      /^\d+$/.test(responseCode) &&
      responseCode !== "0" &&
      !stkRes?.CheckoutRequestID &&
      !stkRes?.MerchantRequestID
    ) {
      const failureReason =
        stkRes.errorMessage ||
        stkRes.ResponseDescription ||
        stkRes.CustomerMessage ||
        "M-Pesa rejected the payment request.";

      await prisma.payment.updateMany({
        where: {
          id: payment.id,
          status: "PENDING",
        },

        data: {
          status: "FAILED",

          failureReason: String(failureReason).slice(0, 1000),
        },
      });

      return res.status(400).json({
        success: false,

        error: "Failed to initiate M-Pesa payment.",

        reference: payment.providerPaymentId,
      });
    }

    // ==========================================
    // VALIDATE PROVIDER IDENTIFIERS
    // ==========================================

    const checkoutRequestId = stkRes?.CheckoutRequestID;

    const merchantRequestId = stkRes?.MerchantRequestID;

    if (
      responseCode !== "0" ||
      typeof checkoutRequestId !== "string" ||
      !checkoutRequestId.trim() ||
      checkoutRequestId.length > 255 ||
      typeof merchantRequestId !== "string" ||
      !merchantRequestId.trim() ||
      merchantRequestId.length > 255
    ) {
      throw new Error("Daraja returned an incomplete payment response.");
    }

    // ==========================================
    // SAVE PROVIDER PAYMENT IDENTIFIERS
    // ==========================================

    const updatedPayment = await prisma.payment.update({
      where: {
        id: payment.id,
      },

      data: {
        checkoutRequestId,

        merchantRequestId,

        failureReason: null,

        nextProviderCheckAt: new Date(Date.now() + INITIAL_QUERY_DELAY_MS),
      },
    });

    return res.status(201).json(buildInitializationResponse(updatedPayment));
  } catch (error) {
    // ==========================================
    // SAFE FAILURE HANDLING
    // ==========================================

    console.warn("[Payments] Initialization unsuccessful", {
      paymentId: payment.id,

      requestDispatched,

      httpStatus: error.response?.status,
    });

    if (!requestDispatched) {
      // Authentication or preparation failed
      // before an STK request was dispatched.
      // The customer can safely retry.

      await prisma.payment.updateMany({
        where: {
          id: payment.id,

          status: "PENDING",
        },

        data: {
          status: "FAILED",

          failureReason: "Unable to prepare the M-Pesa payment request.",
        },
      });

      return res.status(502).json({
        success: false,

        error: "Unable to connect to M-Pesa. Please try again.",

        reference: payment.providerPaymentId,
      });
    }

    // ==========================================
    // UNCERTAIN PROVIDER OUTCOME
    // ==========================================

    // Do NOT mark the payment as failed.
    //
    // Safaricom may have received the request
    // even though our backend did not receive
    // a complete response.

    try {
      await prisma.payment.updateMany({
        where: {
          id: payment.id,

          status: "PENDING",
        },

        data: {
          failureReason: "Payment request awaiting provider confirmation.",
        },
      });
    } catch (updateError) {
      console.error("[Payments] Unable to record uncertain payment", {
        paymentId: payment.id,
      });
    }

    const currentPayment = await prisma.payment.findUnique({
      where: {
        id: payment.id,
      },
    });

    if (!currentPayment) {
      throw error;
    }

    return res.status(202).json(
      buildInitializationResponse(currentPayment, {
        uncertain:
          currentPayment.status === "PENDING" &&
          !currentPayment.checkoutRequestId,
      }),
    );
  }
}

/**
 * Grant access using payment.plan duration (7d or 30d).
 * Also earns promoter commission in the same transaction when eligible.
 */
/**
 * Grant access only after independent
 * provider verification.
 *
 * Subscription extension and commission
 * creation remain transactional.
 */
async function fulfillReference(reference, extra = {}) {
  const payment = await prisma.payment.findUnique({
    where: {
      providerPaymentId: reference,
    },
  });

  if (!payment) {
    throw new AppError(404, "Payment not found.");
  }

  if (payment.status === "SUCCEEDED") {
    return payment;
  }

  // ============================================
  // SECURITY CHECKS
  // ============================================

  if (
    extra.providerVerified !== true ||
    payment.provider !== "daraja" ||
    extra.checkoutRequestId !== payment.checkoutRequestId
  ) {
    throw new AppError(400, "Payment has not been verified.");
  }

  if (payment.status !== "PENDING") {
    return payment;
  }

  const plan = resolvePaymentPlan(payment);

  const paidAt = new Date();

  let newExpiry = null;

  let userForEmail = null;

  let claimedPayment = false;

  // ============================================
  // ATOMIC FULFILLMENT
  // ============================================

  await prisma.$transaction(async (db) => {
    // Lock the user before updating the payment.
    // This matches the lock order used during
    // payment initialization.

    const lockedUsers = await db.$queryRaw`
    SELECT "id"
    FROM "User"
    WHERE "id" = ${payment.userId}
    FOR UPDATE
  `;

    if (!lockedUsers.length) {
      throw new AppError(404, "Payment account not found.");
    }

    const claimed = await db.payment.updateMany({
      where: {
        id: payment.id,
        status: "PENDING",
        checkoutRequestId: payment.checkoutRequestId,
      },

      data: {
        status: "SUCCEEDED",

        mpesaReceipt: extra.mpesaReceipt || null,

        paidAt,

        failureReason: null,

        nextProviderCheckAt: null,
      },
    });

    // Another request may have fulfilled
    // this payment already.

    if (claimed.count === 0) {
      return;
    }

    claimedPayment = true;

    const succeededPayment = await db.payment.findUnique({
      where: {
        id: payment.id,
      },
    });

    const user = await db.user.findUnique({
      where: {
        id: payment.userId,
      },

      select: {
        id: true,
        email: true,
        name: true,
        phoneNumber: true,
      },
    });

    if (!user) {
      throw new AppError(404, "Payment account not found.");
    }

    newExpiry = await extendSubscription(
      db,
      payment.userId,
      plan.durationMs,
      paidAt,
      plan.product,
    );

    userForEmail = user;

    // Preserve promoter commission logic.

    if (succeededPayment) {
      await earnCommissionForPayment(db, succeededPayment);
    }
  });

  // ============================================
  // PAYMENT RECEIPT EMAIL
  // ============================================

  if (claimedPayment && userForEmail && newExpiry) {
    sendPaymentReceiptEmail({
      to: userForEmail.email,

      name: userForEmail.name,

      planLabel: plan.label || payment.plan || "Subscription",

      amountKes: payment.amount,

      currency: payment.currency || "KES",

      expiresAt: newExpiry,

      paidAt,

      mpesaReceipt: extra.mpesaReceipt || null,

      reference: payment.providerPaymentId,

      phone: payment.phone || userForEmail.phoneNumber,
    }).catch((error) => {
      console.error("Failed to send payment receipt:", error.message);
    });
  }

  // Return the actual persisted status.
  // Never report success solely because
  // the fulfillment function was called.

  return prisma.payment.findUnique({
    where: {
      id: payment.id,
    },
  });
}

/**
 * Reconcile a pending payment directly
 * with Safaricom.
 *
 * Used by:
 * - Customer payment verification
 * - Daraja callbacks
 * - Automatic reconciliation worker
 */
async function reconcilePayment(payment) {
  if (
    !payment ||
    payment.provider !== "daraja" ||
    payment.status !== "PENDING"
  ) {
    return payment;
  }

  const claimed = await claimProviderCheck(prisma, payment);

  if (!claimed || claimed.status !== "PENDING") {
    return prisma.payment.findUnique({
      where: {
        id: payment.id,
      },
    });
  }

  try {
    const verification = await queryDarajaPayment(claimed);

    // ========================================
    // VERIFIED SUCCESS
    // ========================================

    if (verification.status === "SUCCEEDED") {
      const fulfilled = await fulfillReference(claimed.providerPaymentId, {
        providerVerified: true,

        checkoutRequestId: claimed.checkoutRequestId,

        // The STK query does not independently
        // authenticate a receipt number.

        mpesaReceipt: null,
      });

      return fulfilled;
    }

    // ========================================
    // VERIFIED FAILURE
    // ========================================

    if (verification.status === "FAILED") {
      await prisma.payment.updateMany({
        where: {
          id: claimed.id,

          status: "PENDING",

          providerCheckCount: claimed.providerCheckCount,
        },

        data: {
          status: "FAILED",

          failureReason:
            verification.reason || "Payment was rejected by M-Pesa.",

          nextProviderCheckAt: null,
        },
      });

      return prisma.payment.findUnique({
        where: {
          id: claimed.id,
        },
      });
    }

    // ========================================
    // STILL PENDING OR UNCONFIRMED
    // ========================================

    await prisma.payment.updateMany({
      where: {
        id: claimed.id,

        status: "PENDING",

        providerCheckCount: claimed.providerCheckCount,
      },

      data: {
        failureReason: "Awaiting confirmation from M-Pesa.",
      },
    });
  } catch (error) {
    console.error("[Payments] Reconciliation failed", {
      paymentId: claimed.id,

      message: error.message,
    });

    // Preserve the pending payment.
    // The next attempt will retry after
    // the reserved cooldown period.
  }

  return prisma.payment.findUnique({
    where: {
      id: payment.id,
    },
  });
}

/**
 * GET /api/payments/verify/:reference
 *
 * Verify transaction ownership and reconcile
 * pending payments when eligible.
 */
async function verify(req, res) {
  let payment = await prisma.payment.findUnique({
    where: {
      providerPaymentId: req.params.reference,
    },
  });

  // Prevent customers from accessing
  // another user's payment.

  if (!payment || payment.userId !== req.userId) {
    throw new AppError(404, "Payment not found.");
  }

  // ==========================================
  // RECONCILE PENDING PAYMENT
  // ==========================================

  if (payment.status === "PENDING" && payment.provider === "daraja") {
    payment = await reconcilePayment(payment);

    if (!payment) {
      throw new AppError(404, "Payment not found.");
    }
  }

  // Fetch the user after reconciliation
  // so the returned subscription expiry
  // includes any successful extension.

  const user = await prisma.user.findUnique({
    where: {
      id: req.userId,
    },

    select: {
      subscriptionExpiresAt: true,
      tvSubscriptionExpiresAt: true,
    },
  });

  if (!user) {
    throw new AppError(404, "User not found.");
  }

  // ==========================================
  // BUILD RESPONSE
  // ==========================================

  const pending = payment.status === "PENDING";

  const manualReviewRequired =
    pending &&
    (!payment.checkoutRequestId || !payment.merchantRequestId) &&
    Date.now() - new Date(payment.createdAt).getTime() > 5 * 60 * 1000;

  res.set("Cache-Control", "no-store");

  return res.json({
    success: true,

    reference: payment.providerPaymentId,

    status: payment.status,
    product: payment.product,

    plan: payment.plan,

    amount: Number(payment.amount),

    currency: payment.currency,

    mpesaReceipt: payment.mpesaReceipt || null,

    paidAt: payment.paidAt || null,

    subscriptionExpiresAt: user.subscriptionExpiresAt,

    tvSubscriptionExpiresAt: user.tvSubscriptionExpiresAt,

    entitlementExpiresAt:
      payment.product === SUBSCRIPTION_PRODUCTS.TV
        ? user.tvSubscriptionExpiresAt
        : user.subscriptionExpiresAt,

    failureReason: payment.status === "FAILED" ? payment.failureReason : null,

    reconciliation: {
      pending,

      manualReviewRequired,

      lastCheckedAt: payment.lastProviderCheckAt,

      nextCheckAt: payment.nextProviderCheckAt,

      attempts: payment.providerCheckCount,
    },

    message:
      payment.status === "SUCCEEDED"
        ? "Payment confirmed successfully."
        : payment.status === "FAILED"
          ? "The payment was unsuccessful."
          : manualReviewRequired
            ? "Your payment requires additional verification. Please contact support before attempting another payment."
            : "Awaiting confirmation from M-Pesa.",
  });
}

/**
 * GET /api/payments/plans
 *
 * GET /api/payments/plans?product=STANDARD
 *
 * GET /api/payments/plans?product=TV
 */
async function listPlans(req, res) {
  const response = buildPaymentPlansResponse(req.query.product);

  res.set("Cache-Control", "no-store");

  return res.json(response);
}
/**
 * POST /api/payments/daraja/callback
 *
 * Callback notifications trigger independent
 * reconciliation, but never directly grant access.
 */
async function darajaCallback(req, res) {
  res.json({
    ResultCode: 0,
    ResultDesc: "Accepted",
  });

  try {
    const callback = parseDarajaCallback(req.body);

    if (!callback) {
      console.warn("[Payments] Invalid Daraja callback");

      return;
    }

    const payment = await prisma.payment.findUnique({
      where: {
        checkoutRequestId: callback.checkoutRequestId,
      },
    });

    if (!payment || payment.status !== "PENDING") {
      return;
    }

    if (!matchesPayment(payment, callback)) {
      console.warn("[Payments] Callback identity mismatch", {
        paymentId: payment.id,
      });

      return;
    }

    // Validate callback metadata for monitoring.
    // It is not independently authenticated.

    if (callback.resultCode === "0") {
      const metadata = validateSuccessMetadata(payment, callback);

      if (!metadata.valid) {
        console.warn("[Payments] Invalid callback metadata", {
          paymentId: payment.id,

          reason: metadata.reason,
        });

        // The automatic reconciliation worker
        // can still check the original STK request.

        return;
      }
    }

    const reconciled = await reconcilePayment(payment);

    console.log("[Payments] Callback processed", {
      paymentId: payment.id,

      status: reconciled?.status || "UNKNOWN",
    });
  } catch (error) {
    console.error("[Payments] Callback processing failed", {
      message: error.message,
    });
  }
}

/**
 * GET /api/payments/history
 * Returns the current user's payment history
 */
async function history(req, res) {
  const payments = await prisma.payment.findMany({
    where: {
      userId: req.userId,
    },

    orderBy: {
      createdAt: "desc",
    },

    select: {
      id: true,
      providerPaymentId: true,
      amount: true,
      currency: true,
      product: true,
      plan: true,
      status: true,
      provider: true,
      mpesaReceipt: true,
      phone: true,
      paidAt: true,
      createdAt: true,
      failureReason: true,
    },
  });

  res.json({
    success: true,
    count: payments.length,
    payments,
  });
}

// ==============================================
// AUTOMATIC PAYMENT RECONCILIATION
// ==============================================

const RECONCILIATION_INTERVAL_MS = 30 * 1000;

const RECONCILIATION_BATCH_SIZE = 10;

let reconciliationTimer = null;

let reconciliationRunning = false;

let reconciliationEnabled = false;

async function reconcilePendingPayments() {
  if (reconciliationRunning) {
    return;
  }

  reconciliationRunning = true;

  try {
    const now = new Date();

    const payments = await prisma.payment.findMany({
      where: {
        provider: "daraja",

        currency: "KES",

        status: "PENDING",

        providerPaymentId: {
          not: null,
        },

        checkoutRequestId: {
          not: null,
        },

        merchantRequestId: {
          not: null,
        },

        OR: [
          {
            nextProviderCheckAt: null,
          },
          {
            nextProviderCheckAt: {
              lte: now,
            },
          },
        ],
      },

      orderBy: [
        {
          lastProviderCheckAt: {
            sort: "asc",
            nulls: "first",
          },
        },
        {
          createdAt: "asc",
        },
      ],

      take: RECONCILIATION_BATCH_SIZE,
    });

    for (const payment of payments) {
      try {
        await reconcilePayment(payment);
      } catch (error) {
        console.error("[Payments] Worker payment error", {
          paymentId: payment.id,

          message: error.message,
        });
      }
    }
  } catch (error) {
    console.error("[Payments] Reconciliation worker failed", {
      message: error.message,
    });
  } finally {
    reconciliationRunning = false;
  }
}

// ==============================================
// START WORKER
// ==============================================

function startPaymentReconciliation() {
  if (reconciliationEnabled) return;

  if (process.env.ENABLE_PAYMENT_RECONCILIATION !== "true") {
    console.log("[Payments] Automatic reconciliation disabled");

    return;
  }

  reconciliationEnabled = true;

  console.log("[Payments] Automatic reconciliation started");

  async function run() {
    if (!reconciliationEnabled) return;

    try {
      await reconcilePendingPayments();
    } finally {
      if (reconciliationEnabled) {
        reconciliationTimer = setTimeout(run, RECONCILIATION_INTERVAL_MS);

        reconciliationTimer.unref?.();
      }
    }
  }

  reconciliationTimer = setTimeout(run, RECONCILIATION_INTERVAL_MS);

  reconciliationTimer.unref?.();
}

// ==============================================
// STOP WORKER
// ==============================================

function stopPaymentReconciliation() {
  reconciliationEnabled = false;

  if (reconciliationTimer) {
    clearTimeout(reconciliationTimer);

    reconciliationTimer = null;
  }
}

module.exports = {
  initialize,
  verify,
  listPlans,
  darajaCallback,
  history,

  reconcilePendingPayments,

  startPaymentReconciliation,

  stopPaymentReconciliation,
};
