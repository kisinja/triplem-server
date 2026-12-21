const QUERY_COOLDOWN_MS = 60 * 1000;

const MAX_RETRY_DELAY_MS = 30 * 60 * 1000;

const INITIAL_QUERY_DELAY_MS = 30 * 1000;

// ==============================================
// QUERY ELIGIBILITY
// ==============================================

function canReconcilePayment(payment, now = new Date()) {
  return Boolean(
    payment &&
    payment.provider === "daraja" &&
    payment.status === "PENDING" &&
    payment.currency === "KES" &&
    payment.providerPaymentId &&
    payment.checkoutRequestId &&
    payment.merchantRequestId &&
    (!payment.nextProviderCheckAt ||
      new Date(payment.nextProviderCheckAt) <= now),
  );
}

// ==============================================
// RETRY BACKOFF
// ==============================================

function getRetryDelayMs(attempts) {
  const count = Math.max(1, Number(attempts) || 1);

  return Math.min(
    QUERY_COOLDOWN_MS * 2 ** Math.min(count - 1, 10),
    MAX_RETRY_DELAY_MS,
  );
}

// ==============================================
// RESERVE PROVIDER QUERY
// ==============================================

async function claimProviderCheck(prisma, payment, now = new Date()) {
  if (!canReconcilePayment(payment, now)) {
    return null;
  }

  const nextCheck = new Date(
    now.getTime() + getRetryDelayMs(payment.providerCheckCount + 1),
  );

  const claimed = await prisma.payment.updateMany({
    where: {
      id: payment.id,

      provider: "daraja",

      status: "PENDING",

      checkoutRequestId: payment.checkoutRequestId,

      merchantRequestId: payment.merchantRequestId,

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

    data: {
      lastProviderCheckAt: now,

      nextProviderCheckAt: nextCheck,

      providerCheckCount: {
        increment: 1,
      },
    },
  });

  if (claimed.count !== 1) {
    return null;
  }

  return prisma.payment.findUnique({
    where: {
      id: payment.id,
    },
  });
}

module.exports = {
  QUERY_COOLDOWN_MS,
  MAX_RETRY_DELAY_MS,
  INITIAL_QUERY_DELAY_MS,
  canReconcilePayment,
  getRetryDelayMs,
  claimProviderCheck,
};
