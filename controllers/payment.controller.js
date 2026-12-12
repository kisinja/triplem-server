const crypto = require("crypto");
const axios = require("axios");
const prisma = require("../lib/prisma");
const { AppError } = require("../middleware/error-handler");
const { getPlan, PLANS } = require("../middleware/auth");
const {
  resolvePaymentPlan,
  extendSubscription,
} = require("../utils/subscription");
const { sendPaymentReceiptEmail } = require("../utils/email");
const { earnCommissionForPayment } = require("../utils/earnCommision");
const { normalizeKenyanPhone } = require("../utils/phone");

const CURRENCY = "KES";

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
    { headers: { Authorization: `Basic ${auth}` } },
  );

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
 * POST /api/payments/initialize
 * Body: { plan?: "weekly" | "monthly", phone: "07XXXXXXXX" }
 */
async function initialize(req, res) {
  const user = await prisma.user.findUnique({ where: { id: req.userId } });
  if (!user) throw new AppError(401, "Please sign in.");

  const planId = req.body?.plan;
  const phone = req.body?.phone;

  if (!["weekly", "monthly"].includes(planId)) {
    throw new AppError(400, "Please select a valid subscription plan.");
  }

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

  const plan = getPlan(planId);

  const reference = `mw_${user.id}_${Date.now()}_${crypto
    .randomBytes(4)
    .toString("hex")}`;

  // Create pending payment first
  const payment = await prisma.payment.create({
    data: {
      amount: plan.amountKes,
      currency: CURRENCY,
      provider: "daraja",
      providerPaymentId: reference,
      plan: plan.id,
      userId: user.id,
      status: "PENDING",
      phone: formattedPhone,
    },
  });

  try {
    const token = await getAccessToken();
    const { password, timestamp } = generatePassword();

    const payload = {
      BusinessShortCode: process.env.DARAJA_SHORTCODE,
      Password: password,
      Timestamp: timestamp,
      TransactionType: "CustomerBuyGoodsOnline",
      Amount: plan.amountKes,
      PartyA: formattedPhone,
      PartyB: process.env.DARAJA_TILL_NUMBER,
      PhoneNumber: formattedPhone,
      CallBackURL: process.env.DARAJA_CALLBACK_URL,
      AccountReference:
        plan.id === "monthly" ? "TripleMMonthly" : "TripleMWeekly",
      TransactionDesc: `Subscription`,
    };

    const { data: stkRes } = await axios.post(
      `${DARAJA_BASE}/mpesa/stkpush/v1/processrequest`,
      payload,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
      },
    );

    if (String(stkRes.ResponseCode) !== "0") {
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

      throw new AppError(400, "Failed to initiate M-Pesa payment.");
    }

    // Save CheckoutRequestID for callback matching
    await prisma.payment.update({
      where: { id: payment.id },
      data: {
        checkoutRequestId: stkRes.CheckoutRequestID,
        merchantRequestId: stkRes.MerchantRequestID,
      },
    });

    res.status(201).json({
      success: true,
      reference,
      plan: plan.id,
      amount: plan.amountKes,
      message:
        "STK Push sent. Please check your phone and enter your M-Pesa PIN.",
      checkoutRequestId: stkRes.CheckoutRequestID,
    });
  } catch (err) {
    const providerResponse = err.response?.data;

    const providerReason =
      providerResponse?.errorMessage ||
      providerResponse?.ResponseDescription ||
      providerResponse?.ResultDesc ||
      providerResponse?.CustomerMessage;

    const failureReason =
      typeof providerReason === "string" && providerReason.trim()
        ? providerReason.trim().slice(0, 1000)
        : "Unable to initiate M-Pesa payment.";

    // A timeout or connection failure does not necessarily
    // mean that M-Pesa rejected the transaction.
    const uncertainOutcome =
      err.isAxiosError && (!err.response || err.response.status >= 500);

    try {
      await prisma.payment.updateMany({
        where: {
          id: payment.id,
          status: "PENDING",
        },
        data: {
          ...(uncertainOutcome ? {} : { status: "FAILED" }),

          failureReason: uncertainOutcome
            ? "Unable to confirm the payment request. Provider verification required."
            : failureReason,
        },
      });
    } catch (updateError) {
      console.error("Unable to record payment failure:", updateError.message);
    }

    throw err;
  }
}

/**
 * Grant access using payment.plan duration (7d or 30d).
 * Also earns promoter commission in the same transaction when eligible.
 */
async function fulfillReference(reference, extra = {}) {
  const payment = await prisma.payment.findUnique({
    where: { providerPaymentId: reference },
  });
  if (!payment) throw new AppError(404, "Payment not found.");
  if (payment.status === "SUCCEEDED") return payment;

  const plan = resolvePaymentPlan(payment);

  let newExpiry = null;
  let userForEmail = null;
  let claimedPayment = false;

  await prisma.$transaction(async (db) => {
    const claimed = await db.payment.updateMany({
      where: { id: payment.id, status: "PENDING" },
      data: {
        status: "SUCCEEDED",
        mpesaReceipt: extra.mpesaReceipt || null,
        paidAt: new Date(),
        failureReason: null,
      },
    });
    if (claimed.count === 0) return;

    claimedPayment = true;

    const succeededPayment = await db.payment.findUnique({
      where: { id: payment.id },
    });

    const user = await db.user.findUnique({
      where: { id: payment.userId },
      select: {
        id: true,
        email: true,
        name: true,
        phoneNumber: true,
      },
    });
    if (!user) return;

    newExpiry = await extendSubscription(db, payment.userId, plan.durationMs);
    userForEmail = user;

    // Idempotent: unique paymentId + P2002 swallow inside helper
    if (succeededPayment) {
      await earnCommissionForPayment(db, succeededPayment);
    }
  });

  // Fire-and-forget receipt (only if we claimed + extended)
  if (claimedPayment && userForEmail && newExpiry) {
    sendPaymentReceiptEmail({
      to: userForEmail.email,
      name: userForEmail.name,
      planLabel: plan.label || payment.plan || "Subscription",
      amountKes: payment.amount,
      currency: payment.currency || "KES",
      expiresAt: newExpiry,
      paidAt: new Date(),
      mpesaReceipt: extra.mpesaReceipt || payment.mpesaReceipt,
      reference: payment.providerPaymentId,
      phone: payment.phone || userForEmail.phoneNumber,
    }).catch((err) => {
      console.error("Failed to send payment receipt:", err.message);
    });
  }

  return {
    ...payment,
    status: "SUCCEEDED",
    plan: plan.id,
    mpesaReceipt: extra.mpesaReceipt || payment.mpesaReceipt || null,
  };
}

/**
 * GET /api/payments/verify/:reference
 * (Frontend can still poll this)
 */
async function verify(req, res) {
  const payment = await prisma.payment.findUnique({
    where: { providerPaymentId: req.params.reference },
  });
  if (!payment || payment.userId !== req.userId) {
    throw new AppError(404, "Payment not found.");
  }

  const user = await prisma.user.findUnique({ where: { id: req.userId } });

  res.json({
    success: true,
    status: payment.status,
    plan: payment.plan,
    subscriptionExpiresAt: user.subscriptionExpiresAt,
  });
}

/**
 * GET /api/payments/plans
 */
async function listPlans(req, res) {
  res.json({
    success: true,
    plans: [
      {
        id: PLANS.weekly.id,
        amountKes: PLANS.weekly.amountKes,
        label: PLANS.weekly.label,
        description: "KES 30 per week",
        durationDays: 7,
      },
      {
        id: PLANS.monthly.id,
        amountKes: PLANS.monthly.amountKes,
        label: PLANS.monthly.label,
        description: "KES 100 per month · Save KES 20",
        durationDays: 30,
        savingsKes: 20,
      },
    ],
  });
}

/**
 * POST /api/payments/daraja/callback
 * Called by Safaricom
 */
async function darajaCallback(req, res) {
  // Always acknowledge quickly
  res.json({ ResultCode: 0, ResultDesc: "Accepted" });

  try {
    const callback = req.body?.Body?.stkCallback;
    if (!callback) return;

    const checkoutRequestId = callback.CheckoutRequestID;
    const resultCode = callback.ResultCode;

    const payment = await prisma.payment.findFirst({
      where: { checkoutRequestId },
    });

    if (!payment || payment.status !== "PENDING") return;

    if (resultCode === 0) {
      // Success
      const items = callback.CallbackMetadata?.Item || [];
      const mpesaReceipt = items.find(
        (i) => i.Name === "MpesaReceiptNumber",
      )?.Value;
      const amount = items.find((i) => i.Name === "Amount")?.Value;

      await fulfillReference(payment.providerPaymentId, {
        mpesaReceipt,
        amount,
      });
      console.log(
        `✅ Daraja payment success: ${payment.providerPaymentId} - ${mpesaReceipt}`,
      );
    } else {
      // Failed / Cancelled
      await prisma.payment.update({
        where: { id: payment.id },
        data: {
          status: "FAILED",
          failureReason: callback.ResultDesc || "Failed",
        },
      });
      console.log(
        `❌ Daraja payment failed: ${payment.providerPaymentId} - ${callback.ResultDesc}`,
      );
    }
  } catch (err) {
    console.error("Daraja callback error:", err);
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

module.exports = {
  initialize,
  verify,
  listPlans,
  darajaCallback,
  history,
};
