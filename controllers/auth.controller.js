const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const crypto = require("node:crypto");
const prisma = require("../lib/prisma");
const { sendPasswordResetEmail, sendWelcomeEmail } = require("../utils/email");
const { AppError } = require("../middleware/error-handler");
const { createPasswordResetLink } = require("../utils/password-reset");
const { resolveRegistrationAttribution } = require("../utils/referral");
const {
  getAccountEntitlements,
} = require("../utils/subscription-entitlements");

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_NUMBER_PATTERN = /^0[17]\d{8}$/;
const BCRYPT_ROUNDS = 12;
const TOKEN_LIFETIME = "7d"; // was 1h — short sessions force constant re-login

const RESET_GENERIC_MESSAGE =
  "If an account exists with that email, a reset link has been sent.";
function assertValidPassword(password) {
  if (
    typeof password !== "string" ||
    Array.from(password).length < 8 ||
    Buffer.byteLength(password, "utf8") > 72
  ) {
    throw new AppError(
      400,
      "Password must be at least 8 characters and no more than 72 bytes.",
    );
  }
}

function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret || Buffer.byteLength(secret) < 32) {
    throw new Error("JWT_SECRET must contain at least 32 bytes");
  }
  return secret;
}

function getRequestBody(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new AppError(400, "Please provide a valid JSON object.");
  }
  return body;
}

function validateCredentials(body, includeName = false) {
  const { email, password, name, phoneNumber } = getRequestBody(body);

  if (typeof email !== "string" || !EMAIL_PATTERN.test(email.trim())) {
    throw new AppError(400, "Please provide a valid email address.");
  }
  if (email.trim().length > 254) {
    throw new AppError(400, "Email address must be 254 characters or fewer.");
  }

  assertValidPassword(password);

  let normalizedName;
  let normalizedPhoneNumber;
  if (includeName && name !== undefined && name !== null) {
    if (typeof name !== "string" || name.trim().length > 100) {
      throw new AppError(400, "Name must be 100 characters or fewer.");
    }
    normalizedName = name.trim() || null;
  }

  if (includeName) {
    if (typeof phoneNumber !== "string") {
      throw new AppError(400, "Please provide a valid Kenyan phone number.");
    }

    normalizedPhoneNumber = phoneNumber.trim().replace(/\D/g, "");
    if (normalizedPhoneNumber.startsWith("254")) {
      normalizedPhoneNumber = `0${normalizedPhoneNumber.slice(3)}`;
    }
    if (!PHONE_NUMBER_PATTERN.test(normalizedPhoneNumber)) {
      throw new AppError(
        400,
        "Please provide a valid Kenyan phone number starting with 0 (10 digits).",
      );
    }
  }

  return {
    email: email.trim().toLowerCase(),
    password,
    ...(includeName ? { name: normalizedName } : {}),
    ...(includeName ? { phoneNumber: normalizedPhoneNumber } : {}),
  };
}

function toPublicUser(user) {
  return {
    id: user.id,
    email: user.email,
    name: user.name ?? null,
    phoneNumber: user.phoneNumber ?? null,
    avatarUrl: user.avatarUrl ?? null,
    role: user.role ?? "USER",
    createdAt: user.createdAt,
  };
}

/**
 * Sign JWT with UUID in `sub` (string — never Number).
 */
function createToken(user, secret) {
  return jwt.sign(
    {
      email: user.email,
      name: user.name ?? null,
    },
    secret,
    {
      subject: String(user.id), // -> payload.sub = UUID
      expiresIn: TOKEN_LIFETIME,
    },
  );
}

async function register(req, res) {
  const { email, password, name, phoneNumber } = validateCredentials(
    req.body,
    true,
  );
  const jwtSecret = getJwtSecret();

  const ref = req.body?.ref;

  const attribution = await resolveRegistrationAttribution({
    refCode: ref,
    newUserEmail: email,
  });

  const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

  let user;
  try {
    user = await prisma.user.create({
      data: {
        email,
        passwordHash,
        name,
        phoneNumber,
        referredByCode: attribution.referredByCode,
        referredByPromoterId: attribution.referredByPromoterId,
        referredAt: attribution.referredAt,
      },
      select: {
        id: true,
        email: true,
        name: true,
        phoneNumber: true,
        avatarUrl: true,
        role: true,
        subscriptionExpiresAt: true,
        createdAt: true,
        referredByCode: true,
      },
    });
  } catch (err) {
    // Unique constraint on email
    if (err.code === "P2002") {
      throw new AppError(409, "An account with this email already exists.");
    }
    throw err;
  }

  res.status(201).json({
    success: true,
    message: "Your account has been created.",
    user: toPublicUser(user),
    token: createToken(user, jwtSecret),
  });

  // Welcome email
  sendWelcomeEmail({
    to: user.email,
    name: user.name ? user.name : user.email.split("@")[0],
  });
}

async function login(req, res) {
  const { email, password } = validateCredentials(req.body);

  const jwtSecret = getJwtSecret();

  const invalidCredentials = () =>
    new AppError(401, "Email or password is incorrect.");

  // Prevent authentication responses from being cached.
  res.set("Cache-Control", "no-store");

  // Find the account using its normalized email.
  const user = await prisma.user.findUnique({
    where: { email },
  });

  // ============================================
  // ACCOUNT NOT FOUND
  // ============================================

  if (!user) {
    console.warn("[AUTH:LOGIN_FAILED]", {
      reason: "USER_NOT_FOUND",
      timestamp: new Date().toISOString(),
    });

    throw invalidCredentials();
  }

  // ============================================
  // PASSWORD HASH MISSING
  // ============================================

  if (typeof user.passwordHash !== "string" || !user.passwordHash) {
    console.warn("[AUTH:LOGIN_FAILED]", {
      reason: "PASSWORD_HASH_MISSING",
      userId: user.id,
      timestamp: new Date().toISOString(),
    });

    throw invalidCredentials();
  }

  // ============================================
  // PASSWORD VERIFICATION
  // ============================================

  const isPasswordValid = await bcrypt.compare(password, user.passwordHash);

  if (!isPasswordValid) {
    console.warn("[AUTH:LOGIN_FAILED]", {
      reason: "PASSWORD_MISMATCH",
      userId: user.id,
      timestamp: new Date().toISOString(),
    });

    throw invalidCredentials();
  }

  // ============================================
  // TOKEN GENERATION
  // ============================================

  const token = createToken(user, jwtSecret);

  // ============================================
  // SUCCESSFUL AUTHENTICATION
  // ============================================

  console.info("[AUTH:LOGIN_SUCCESS]", {
    userId: user.id,
    timestamp: new Date().toISOString(),
  });

  return res.status(200).json({
    success: true,
    message: "You are now signed in.",
    user: toPublicUser(user),
    token,
  });
}

// ==============================================
// GET CURRENT AUTHENTICATED ACCOUNT
// ==============================================

async function getMe(req, res, next) {
  try {
    // ============================================
    // AUTHENTICATION GUARD
    // ============================================

    if (!req.userId) {
      return res.status(401).json({
        success: false,
        error: "Please sign in.",
      });
    }

    // ============================================
    // LOAD ACCOUNT
    // ============================================

    const user = await prisma.user.findUnique({
      where: {
        id: req.userId,
      },

      select: {
        id: true,
        email: true,
        name: true,
        phoneNumber: true,
        avatarUrl: true,
        role: true,
        createdAt: true,

        subscriptionExpiresAt: true,
        tvSubscriptionExpiresAt: true,
      },
    });

    if (!user) {
      return res.status(404).json({
        success: false,
        error: "Not found.",
      });
    }

    // ============================================
    // RESOLVE ACCOUNT ENTITLEMENTS
    // ============================================

    const subscriptions = getAccountEntitlements(user);

    // ============================================
    // RESPONSE
    // ============================================

    return res.json({
      success: true,

      user: toPublicUser(user),

      // Preserve the existing response consumed
      // by website and mobile clients.

      subscription: subscriptions.standard,

      // Independent product entitlements.

      subscriptions: {
        standard: subscriptions.standard,
        tv: subscriptions.tv,
      },
    });
  } catch (error) {
    next(error);
  }
}
/**
 * POST /api/auth/forgot-password
 * Body: { email }
 */
async function forgotPassword(req, res) {
  const { email } = getRequestBody(req.body);

  if (typeof email !== "string" || !email.trim()) {
    throw new AppError(400, "Email is required");
  }

  const user = await prisma.user.findUnique({
    where: { email: email.toLowerCase().trim() },
  });

  // Always return success (don't reveal if email exists)
  if (!user) {
    return res.json({ success: true, message: RESET_GENERIC_MESSAGE });
  }

  const { resetUrl } = await createPasswordResetLink(prisma, user);

  // Reply first, send in the background.
  res.json({ success: true, message: RESET_GENERIC_MESSAGE });

  sendPasswordResetEmail({ to: user.email, resetUrl }).catch((err) => {
    console.error("Failed to send reset email:", err.message);
  });
}

/**
 * POST /api/auth/reset-password
 * Body: { token, email, password }
 */
async function resetPassword(req, res) {
  const { token, email, password } = getRequestBody(req.body);

  if (
    typeof token !== "string" ||
    typeof email !== "string" ||
    !token ||
    !email ||
    !password
  ) {
    throw new AppError(400, "Token, email and new password are required");
  }
  assertValidPassword(password);

  const hashedToken = crypto.createHash("sha256").update(token).digest("hex");

  const user = await prisma.user.findFirst({
    where: {
      email: email.toLowerCase().trim(),
      passwordResetToken: hashedToken,
      passwordResetExpires: { gt: new Date() },
    },
  });

  if (!user) {
    throw new AppError(400, "Invalid or expired reset token");
  }

  const passwordHash = await bcrypt.hash(password, 12);

  await prisma.user.update({
    where: { id: user.id },
    data: {
      passwordHash,
      passwordResetToken: null,
      passwordResetExpires: null,
    },
  });

  res.json({
    success: true,
    message: "Password has been reset successfully. You can now log in.",
  });
}

module.exports = { register, login, getMe, forgotPassword, resetPassword };
