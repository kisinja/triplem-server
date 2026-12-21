const jwt = require("jsonwebtoken");
const prisma = require("../lib/prisma");
const { AppError } = require("./error-handler");

const { getStandardPaymentPlan } = require("../config/subscription-plans");

const { createRequireTVSubscription } = require("./tv-subscription");

const { SUBSCRIPTION_PRODUCTS } = require("../config/subscription-plans");

const {
  getSubscriptionEntitlement,
} = require("../utils/subscription-entitlements");

// ==============================================
// STANDARD SUBSCRIPTION COMPATIBILITY
// ==============================================

const PLANS = Object.freeze({
  weekly: Object.freeze(getStandardPaymentPlan("weekly")),

  monthly: Object.freeze(getStandardPaymentPlan("monthly")),
});

const WEEKLY_PRICE_KES = PLANS.weekly.amountKes;
const MONTHLY_PRICE_KES = PLANS.monthly.amountKes;

const WEEK_MS = PLANS.weekly.durationMs;
const MONTH_MS = PLANS.monthly.durationMs;

// Preserve the existing Standard-only behaviour
// for legacy internal callers.

function getPlan(planId) {
  if (planId === "monthly") {
    return PLANS.monthly;
  }

  return PLANS.weekly;
}

// ==============================================
// AUTHENTICATION MIDDLEWARE
// ==============================================

function requireAuth(req, res, next) {
  const header = req.headers.authorization || "";

  const token = header.startsWith("Bearer ") ? header.slice(7) : null;

  if (!token) {
    return next(new AppError(401, "Please sign in."));
  }

  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);

    // User IDs are UUID strings.

    const userId = payload.sub || payload.id;

    if (!userId || typeof userId !== "string") {
      return next(new AppError(401, "Your session is invalid or has expired."));
    }

    req.userId = userId;
    req.user = payload;

    next();
  } catch {
    next(new AppError(401, "Your session is invalid or has expired."));
  }
}

// ==============================================
// STANDARD SUBSCRIPTION MIDDLEWARE
// ==============================================

async function requireSubscription(req, res, next) {
  try {
    if (!req.userId) {
      return next(new AppError(401, "Please sign in."));
    }

    const user = await prisma.user.findUnique({
      where: {
        id: req.userId,
      },

      select: {
        subscriptionExpiresAt: true,
        role: true,
      },
    });

    if (!user) {
      return next(new AppError(401, "Please sign in."));
    }

    const entitlement = getSubscriptionEntitlement(
      user,
      SUBSCRIPTION_PRODUCTS.STANDARD,
    );

    const active = entitlement.active;

    if (!active) {
      return next(
        new AppError(
          402,
          `An active subscription is required (from KES ${WEEKLY_PRICE_KES}/week or KES ${MONTHLY_PRICE_KES}/month).`,
        ),
      );
    }

    next();
  } catch (error) {
    next(error);
  }
}

const requireTVSubscription = createRequireTVSubscription(prisma);

// ==============================================
// EXPORTS
// ==============================================

module.exports = {
  requireAuth,
  requireSubscription,
  requireTVSubscription,

  WEEKLY_PRICE_KES,
  MONTHLY_PRICE_KES,

  WEEK_MS,
  MONTH_MS,

  PLANS,
  getPlan,
};
