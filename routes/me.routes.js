const express = require("express");
const multer = require("multer");

const { getMe } = require("../controllers/auth.controller");

const {
  getAvatars,
  selectAvatar,
  uploadAvatar,
  resetAvatar,
} = require("../controllers/avatar.controller");

const { requireAuth } = require("../middleware/auth");
const { rateLimit } = require("../middleware/rate-limit");
const { AppError } = require("../middleware/error-handler");

const router = express.Router();

const asyncHandler = (handler) => (req, res, next) =>
  Promise.resolve(handler(req, res, next)).catch(next);

const avatarLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: "Too many avatar changes. Please try again later.",
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024,
    files: 1,
    fields: 0,
    parts: 2,
  },
  fileFilter(req, file, callback) {
    const allowed = ["image/jpeg", "image/png", "image/webp", "image/avif"];

    if (!allowed.includes(file.mimetype)) {
      return callback(
        new AppError(400, "Only JPG, PNG, WebP and AVIF images are supported."),
      );
    }

    callback(null, true);
  },
});

function parseAvatar(req, res, next) {
  upload.single("avatar")(req, res, (error) => {
    if (error instanceof multer.MulterError) {
      return next(
        new AppError(
          400,
          error.code === "LIMIT_FILE_SIZE"
            ? "Your image must be smaller than 5 MB."
            : "Please upload one valid image.",
        ),
      );
    }

    next(error);
  });
}

// Existing route.
router.get("/me", requireAuth, getMe);

// Avatar collection.
router.get("/me/avatars", requireAuth, getAvatars);

// Choose a predefined avatar.
router.patch(
  "/me/avatar",
  requireAuth,
  avatarLimiter,
  asyncHandler(selectAvatar),
);

// Upload a personal photo.
router.post(
  "/me/avatar/upload",
  requireAuth,
  avatarLimiter,
  parseAvatar,
  asyncHandler(uploadAvatar),
);

// Restore the default avatar.
router.delete(
  "/me/avatar",
  requireAuth,
  avatarLimiter,
  asyncHandler(resetAvatar),
);

module.exports = router;
