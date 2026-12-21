const {
  SUBSCRIPTION_PRODUCTS,
  isValidSubscriptionProduct,
} = require("../config/subscription-plans");

// ==============================================
// SUBSCRIPTION EXPIRY FIELD
// ==============================================

function getSubscriptionExpiryField(product) {
  switch (product) {
    case SUBSCRIPTION_PRODUCTS.STANDARD:
      return "subscriptionExpiresAt";

    case SUBSCRIPTION_PRODUCTS.TV:
      return "tvSubscriptionExpiresAt";

    default:
      throw new TypeError("Invalid subscription product.");
  }
}

// ==============================================
// RESOLVE SUBSCRIPTION ENTITLEMENT
// ==============================================

function getSubscriptionEntitlement(user, product, now = new Date()) {
  if (!isValidSubscriptionProduct(product)) {
    throw new TypeError("Invalid subscription product.");
  }

  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new TypeError("Invalid entitlement evaluation date.");
  }

  if (!user) {
    return {
      active: false,
      expiresAt: null,
      admin: false,
    };
  }

  const expiryField = getSubscriptionExpiryField(product);

  const rawExpiry = user[expiryField];

  const expiresAt =
    rawExpiry instanceof Date && Number.isFinite(rawExpiry.getTime())
      ? rawExpiry
      : null;

  const admin = user.role === "ADMIN";

  const active =
    admin || Boolean(expiresAt && expiresAt.getTime() > now.getTime());

  return {
    active,
    expiresAt,
    admin,
  };
}

// ==============================================
// RESOLVE ALL ACCOUNT ENTITLEMENTS
// ==============================================

function getAccountEntitlements(user, now = new Date()) {
  return {
    standard: getSubscriptionEntitlement(
      user,
      SUBSCRIPTION_PRODUCTS.STANDARD,
      now,
    ),

    tv: getSubscriptionEntitlement(user, SUBSCRIPTION_PRODUCTS.TV, now),
  };
}

// ==============================================
// EXPORTS
// ==============================================

module.exports = {
  getSubscriptionExpiryField,
  getSubscriptionEntitlement,
  getAccountEntitlements,
};
