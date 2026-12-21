const { AppError } = require("./error-handler");

const {
  SUBSCRIPTION_PRODUCTS,
  getSubscriptionPlan,
} = require("../config/subscription-plans");

const {
  getSubscriptionEntitlement,
} = require("../utils/subscription-entitlements");

// ==============================================
// CREATE TV SUBSCRIPTION MIDDLEWARE
// ==============================================

function createRequireTVSubscription(prisma) {
  return async function requireTVSubscription(req, res, next) {
    try {
      // ========================================
      // AUTHENTICATION GUARD
      // ========================================

      if (!req.userId) {
        return next(new AppError(401, "Please sign in."));
      }

      // ========================================
      // LOAD CURRENT ACCOUNT ENTITLEMENT
      // ========================================

      const user = await prisma.user.findUnique({
        where: {
          id: req.userId,
        },

        select: {
          role: true,
          tvSubscriptionExpiresAt: true,
        },
      });

      if (!user) {
        return next(new AppError(401, "Please sign in."));
      }

      // ========================================
      // VALIDATE TV SUBSCRIPTION
      // ========================================

      const entitlement = getSubscriptionEntitlement(
        user,
        SUBSCRIPTION_PRODUCTS.TV,
      );

      if (!entitlement.active) {
        const weeklyPlan = getSubscriptionPlan(
          SUBSCRIPTION_PRODUCTS.TV,
          "weekly",
        );

        const monthlyPlan = getSubscriptionPlan(
          SUBSCRIPTION_PRODUCTS.TV,
          "monthly",
        );

        return next(
          new AppError(
            402,
            `An active TV subscription is required (KES ${weeklyPlan.amountKes}/week or KES ${monthlyPlan.amountKes}/month).`,
          ),
        );
      }

      // ========================================
      // ATTACH VERIFIED ENTITLEMENT
      // ========================================

      req.tvSubscription = entitlement;

      return next();
    } catch (error) {
      return next(error);
    }
  };
}

// ==============================================
// EXPORTS
// ==============================================

module.exports = {
  createRequireTVSubscription,
};
