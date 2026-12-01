const crypto = require("node:crypto");
const prisma = require("../lib/prisma");
const cloudinary = require("../lib/cloudinary");
const { AppError } = require("../middleware/error-handler");

const { AVATARS, DEFAULT_AVATAR } = require("../config/avatars");

// ==================================================
// CONFIGURATION
// ==================================================

const ALLOWED_FORMATS = new Set(["jpeg", "png", "webp", "avif"]);

const AVATAR_SIZE = 400;
const MAX_FILE_SIZE = 5 * 1024 * 1024;
const MAX_INPUT_PIXELS = 25_000_000;

// Cloudinary folder for each user.
const avatarFolder = (userId) => `triplem/avatars/${userId}`;

// ==================================================
// SHARP INITIALIZATION
// ==================================================

// Lazy-load Sharp so that image-processing issues
// do not prevent the entire backend from starting.
function getSharp() {
  try {
    return require("sharp");
  } catch (error) {
    console.error("Sharp initialization failed:", error.message);

    throw new AppError(
      503,
      "Personal photo uploads are temporarily unavailable. Please try again later.",
    );
  }
}

// ==================================================
// GET AVAILABLE AVATARS
// ==================================================

function getAvatars(req, res) {
  return res.json({
    success: true,
    avatars: AVATARS,
    defaultAvatar: DEFAULT_AVATAR,
  });
}

// ==================================================
// GET AUTHENTICATED USER
// ==================================================

async function getAvatarUser(userId) {
  if (!userId) {
    throw new AppError(401, "Authentication required.");
  }

  const user = await prisma.user.findUnique({
    where: {
      id: userId,
    },
    select: {
      id: true,
      avatarUrl: true,
    },
  });

  if (!user) {
    throw new AppError(404, "User not found.");
  }

  return user;
}

// ==================================================
// CLOUDINARY IMAGE OWNERSHIP
// ==================================================

// Extract a Cloudinary public ID only if the image
// belongs to the authenticated user's avatar folder.
function getOwnedPublicId(url, userId) {
  if (!url || typeof url !== "string") {
    return null;
  }

  try {
    const parsed = new URL(url);

    if (
      parsed.protocol !== "https:" ||
      parsed.hostname !== "res.cloudinary.com"
    ) {
      return null;
    }

    const cloudName = process.env.CLOUDINARY_CLOUD_NAME;

    if (!cloudName) {
      return null;
    }

    const prefix = `/${cloudName}/image/upload/`;

    if (!parsed.pathname.startsWith(prefix)) {
      return null;
    }

    const publicId = parsed.pathname
      .slice(prefix.length)
      .replace(/^v\d+\//, "")
      .replace(/\.webp$/i, "");

    // Support both the new and previous folder names.
    const allowedFolders = [
      `triplem/avatars/${userId}/`,
      `triple-m/avatars/${userId}/`,
    ];

    const matchedFolder = allowedFolders.find((folder) =>
      publicId.startsWith(folder),
    );

    if (!matchedFolder) {
      return null;
    }

    const filename = publicId.slice(matchedFolder.length);

    // Validate the generated UUID.
    const uuidPattern =
      /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

    if (!uuidPattern.test(filename)) {
      return null;
    }

    return publicId;
  } catch {
    return null;
  }
}

// ==================================================
// DELETE PREVIOUS CLOUDINARY AVATAR
// ==================================================

async function deleteCloudAvatar(url, userId) {
  const publicId = getOwnedPublicId(url, userId);

  // Preset avatars, default avatars and external images
  // must never be deleted from Cloudinary.
  if (!publicId) {
    return;
  }

  try {
    await cloudinary.uploader.destroy(publicId, {
      resource_type: "image",
      invalidate: true,
    });
  } catch (error) {
    // Cleanup failure should not prevent a successful
    // avatar update.
    console.error("Avatar cleanup failed:", {
      userId,
      publicId,
      message: error.message,
    });
  }
}

// ==================================================
// SAVE AVATAR TO DATABASE
// ==================================================

async function saveAvatar(user, avatarUrl) {
  // Avoid unnecessary database writes.
  if (user.avatarUrl === avatarUrl) {
    return {
      id: user.id,
      avatarUrl,
    };
  }

  // Compare-and-swap update to protect against
  // concurrent avatar changes.
  const result = await prisma.user.updateMany({
    where: {
      id: user.id,
      avatarUrl: user.avatarUrl,
    },
    data: {
      avatarUrl,
    },
  });

  if (!result.count) {
    throw new AppError(
      409,
      "Your avatar changed recently. Please reopen the editor.",
    );
  }

  // Delete the previous personal avatar only after
  // successfully updating the database.
  await deleteCloudAvatar(user.avatarUrl, user.id);

  return {
    id: user.id,
    avatarUrl,
  };
}

// ==================================================
// SELECT PREDEFINED AVATAR
// ==================================================

async function selectAvatar(req, res) {
  const { avatarId } = req.body || {};

  if (typeof avatarId !== "string" || !avatarId.trim()) {
    throw new AppError(400, "Please select an avatar.");
  }

  const avatar = AVATARS.find((item) => item.id === avatarId);

  if (!avatar) {
    throw new AppError(400, "Please select a valid Triple M avatar.");
  }

  const user = await getAvatarUser(req.userId);

  const updatedUser = await saveAvatar(user, avatar.url);

  return res.json({
    success: true,
    message: "Your avatar has been updated.",
    user: updatedUser,
  });
}

// ==================================================
// OPTIMIZE UPLOADED IMAGE
// ==================================================

async function optimizeAvatar(buffer) {
  const sharp = getSharp();

  try {
    const image = sharp(buffer, {
      limitInputPixels: MAX_INPUT_PIXELS,
      failOn: "error",
    });

    const metadata = await image.metadata();

    // Sharp may report AVIF images as HEIF with
    // AV1 compression.
    const isAvif = metadata.format === "heif" && metadata.compression === "av1";

    const validFormat = ALLOWED_FORMATS.has(metadata.format) || isAvif;

    if (!validFormat) {
      throw new Error("Unsupported image format.");
    }

    if (!metadata.width || !metadata.height) {
      throw new Error("Invalid image dimensions.");
    }

    if (metadata.width * metadata.height > MAX_INPUT_PIXELS) {
      throw new Error("Image dimensions are too large.");
    }

    // Reject animated images.
    if ((metadata.pages || 1) > 1) {
      throw new Error("Animated images are not supported.");
    }

    // Correct image orientation, crop and optimize.
    return await image
      .rotate()
      .resize(AVATAR_SIZE, AVATAR_SIZE, {
        fit: "cover",
        position: "centre",
      })
      .webp({
        quality: 85,
        effort: 4,
      })
      .toBuffer();
  } catch (error) {
    console.error("Avatar image processing failed:", error.message);

    throw new AppError(
      400,
      "Please upload a valid, non-animated JPG, PNG, WebP or AVIF image.",
    );
  }
}

// ==================================================
// UPLOAD IMAGE TO CLOUDINARY
// ==================================================

function uploadImage(buffer, publicId, userId) {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        // Determines the public ID and delivery URL.
        public_id: publicId,

        // Determines the actual Media Library folder.
        asset_folder: avatarFolder(userId),

        // Prevent duplicating the folder in the public ID.
        use_asset_folder_as_public_id_prefix: false,

        resource_type: "image",
        type: "upload",
        format: "webp",
        overwrite: false,

        tags: ["triplem", "avatar", "user-avatar"],
      },
      (error, result) => {
        if (error) {
          return reject(error);
        }

        if (!result?.secure_url) {
          return reject(new Error("Cloudinary did not return an image URL."));
        }

        resolve(result);
      },
    );

    stream.on("error", reject);

    stream.end(buffer);
  });
}

// ==================================================
// UPLOAD PERSONAL AVATAR
// ==================================================

async function uploadAvatar(req, res) {
  if (!req.file || !Buffer.isBuffer(req.file.buffer)) {
    throw new AppError(400, "Please select an image to upload.");
  }

  if (req.file.buffer.length === 0) {
    throw new AppError(400, "The selected image is empty.");
  }

  if (req.file.buffer.length > MAX_FILE_SIZE) {
    throw new AppError(400, "Your image must be smaller than 5 MB.");
  }

  // Retrieve the authenticated user.
  const user = await getAvatarUser(req.userId);

  // Validate, crop and optimize the uploaded image.
  const optimizedImage = await optimizeAvatar(req.file.buffer);

  // Generate a unique public ID for every new upload.
  const avatarId = crypto.randomUUID();

  const publicId = `${avatarFolder(user.id)}/${avatarId}`;

  let uploaded;

  // Upload the optimized image to Cloudinary.
  try {
    uploaded = await uploadImage(optimizedImage, publicId, user.id);
  } catch (error) {
    console.error("Avatar upload failed:", {
      userId: user.id,
      message: error.message,
    });

    throw new AppError(502, "Unable to upload your image. Please try again.");
  }

  let updatedUser;

  // Save the new avatar URL to the database.
  try {
    updatedUser = await saveAvatar(user, uploaded.secure_url);
  } catch (error) {
    // Remove the new image if the update was rejected
    // because another request already changed the avatar.
    if (error instanceof AppError && error.statusCode === 409) {
      await deleteCloudAvatar(uploaded.secure_url, user.id);
    } else {
      // Verify the database state before deleting,
      // in case an update succeeded but its response failed.
      try {
        const currentUser = await getAvatarUser(user.id);

        if (currentUser.avatarUrl !== uploaded.secure_url) {
          await deleteCloudAvatar(uploaded.secure_url, user.id);
        }
      } catch (verificationError) {
        console.error(
          "Unable to verify avatar update:",
          verificationError.message,
        );
      }
    }

    throw error;
  }

  return res.json({
    success: true,
    message: "Your profile photo has been updated.",
    user: updatedUser,
  });
}

// ==================================================
// RESTORE DEFAULT AVATAR
// ==================================================

async function resetAvatar(req, res) {
  const user = await getAvatarUser(req.userId);

  const updatedUser = await saveAvatar(user, DEFAULT_AVATAR);

  return res.json({
    success: true,
    message: "Your default avatar has been restored.",
    user: updatedUser,
  });
}

// ==================================================
// EXPORT CONTROLLERS
// ==================================================

module.exports = {
  getAvatars,
  selectAvatar,
  uploadAvatar,
  resetAvatar,
};
