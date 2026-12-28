const { AppError } = require("../middleware/error-handler");

const MAX_INT = 2147483647;

const VERSION_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

const ALLOWED_FIELDS = [
  "platform",
  "version",
  "buildNumber",
  "title",
  "releaseNotes",
  "downloadUrl",
  "fileSizeBytes",
  "minimumVersion",
  "minimumBuildNumber",
  "forceUpdate",
];

// ==========================================
// VALIDATION
// ==========================================

function parseVersion(value, label = "Version") {
  if (
    typeof value !== "string" ||
    value.length > 32 ||
    !VERSION_PATTERN.test(value)
  ) {
    throw new AppError(400, `${label} must use the format 0.9.0.`);
  }

  const parts = value.split(".").map(Number);

  if (parts.some((part) => !Number.isSafeInteger(part) || part > MAX_INT)) {
    throw new AppError(400, `${label} is out of range.`);
  }

  return value;
}

function compareVersions(a, b) {
  const left = parseVersion(a).split(".").map(Number);

  const right = parseVersion(b).split(".").map(Number);

  for (let i = 0; i < 3; i++) {
    if (left[i] > right[i]) return 1;
    if (left[i] < right[i]) return -1;
  }

  return 0;
}

function parsePlatform(value = "ANDROID") {
  if (typeof value !== "string") {
    throw new AppError(400, "Invalid application platform.");
  }

  const platform = value.toUpperCase();

  if (!["ANDROID", "ANDROID_TV"].includes(platform)) {
    throw new AppError(
      400,
      "Only Android mobile and Android TV releases are currently supported.",
    );
  }

  return platform;
}

function positiveInteger(value, label) {
  if (!Number.isInteger(value) || value < 1 || value > MAX_INT) {
    throw new AppError(400, `${label} must be a valid positive integer.`);
  }

  return value;
}

function parseQueryInteger(value, label) {
  if (typeof value !== "string" || !/^[1-9]\d*$/.test(value)) {
    throw new AppError(400, `${label} must be a positive integer.`);
  }

  return positiveInteger(Number(value), label);
}

function requiredString(value, label, maxLength) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.trim().length > maxLength
  ) {
    throw new AppError(
      400,
      `${label} must contain between 1 and ${maxLength} characters.`,
    );
  }

  return value.trim();
}

function validateDownloadUrl(value, version, platform = "ANDROID") {
  const normalizedPlatform = parsePlatform(platform);

  parseVersion(version, "Release version");

  const input = requiredString(value, "Download URL", 2048);

  const repository = process.env.APP_RELEASE_GITHUB_REPOSITORY?.trim();

  if (!repository || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) {
    throw new AppError(
      503,
      "The application release repository is not configured.",
    );
  }

  let url;

  try {
    url = new URL(input);
  } catch {
    throw new AppError(400, "Download URL is invalid.");
  }

  // ==========================================
  // VALIDATE DOWNLOAD HOST
  // ==========================================

  if (
    url.protocol !== "https:" ||
    url.hostname !== "github.com" ||
    url.port ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new AppError(
      400,
      "Download URL must be a valid GitHub HTTPS release URL.",
    );
  }

  // ==========================================
  // PLATFORM-SPECIFIC RELEASE CONFIGURATION
  // ==========================================

  const isTV = normalizedPlatform === "ANDROID_TV";

  const expectedTag = isTV ? `tv-v${version}` : `v${version}`;

  const parts = url.pathname.split("/").filter(Boolean);

  const [owner, repo, releases, download, tag, asset] = parts;

  const actualRepository = `${owner}/${repo}`;

  // ==========================================
  // VALIDATE REPOSITORY AND RELEASE TAG
  // ==========================================

  if (
    parts.length !== 6 ||
    actualRepository.toLowerCase() !== repository.toLowerCase() ||
    releases !== "releases" ||
    download !== "download" ||
    tag !== expectedTag ||
    !/^[A-Za-z0-9_.-]+\.apk$/i.test(asset ?? "")
  ) {
    throw new AppError(
      400,
      `Download URL must point to an APK in the ${expectedTag} release of the configured repository.`,
    );
  }

  // ==========================================
  // VALIDATE PLATFORM-SPECIFIC APK
  // ==========================================

  if (isTV && asset !== "triple-m-tv.apk") {
    throw new AppError(400, "Android TV releases must use triple-m-tv.apk.");
  }

  if (!isTV && asset.toLowerCase() === "triple-m-tv.apk") {
    throw new AppError(
      400,
      "Android mobile releases cannot use the Android TV APK.",
    );
  }

  // ==========================================
  // RETURN VALIDATED URL
  // ==========================================

  return url.toString();
}

// ==========================================
// RELEASE INPUT
// ==========================================

function validateReleaseInput(body, existing = null) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new AppError(400, "Please provide a valid JSON object.");
  }

  const unexpectedField = Object.keys(body).find(
    (key) => !ALLOWED_FIELDS.includes(key),
  );

  if (unexpectedField) {
    throw new AppError(400, `Unsupported field: ${unexpectedField}.`);
  }

  const values = {
    platform: "ANDROID",
    minimumBuildNumber: 1,
    forceUpdate: false,
    fileSizeBytes: null,
    ...existing,
    ...body,
  };

  const platform = parsePlatform(values.platform);

  const version = parseVersion(values.version, "Release version");

  const buildNumber = positiveInteger(values.buildNumber, "Build number");

  const minimumVersion = parseVersion(
    values.minimumVersion,
    "Minimum supported version",
  );

  const minimumBuildNumber = positiveInteger(
    values.minimumBuildNumber,
    "Minimum build number",
  );

  if (compareVersions(minimumVersion, version) > 0) {
    throw new AppError(
      400,
      "Minimum supported version cannot exceed the release version.",
    );
  }

  if (minimumBuildNumber > buildNumber) {
    throw new AppError(
      400,
      "Minimum build number cannot exceed the release build number.",
    );
  }

  if (typeof values.forceUpdate !== "boolean") {
    throw new AppError(400, "forceUpdate must be a boolean.");
  }

  const fileSizeBytes =
    values.fileSizeBytes == null
      ? null
      : positiveInteger(values.fileSizeBytes, "APK file size");

  return {
    platform,
    version,
    buildNumber,

    title: requiredString(values.title, "Release title", 150),

    releaseNotes: requiredString(values.releaseNotes, "Release notes", 15000),

    downloadUrl: validateDownloadUrl(values.downloadUrl, version, platform),

    fileSizeBytes,
    minimumVersion,
    minimumBuildNumber,
    forceUpdate: values.forceUpdate,
  };
}

// ==========================================
// PUBLIC RELEASE RESPONSE
// ==========================================

function toPublicRelease(release) {
  if (!release) return null;

  return {
    id: release.id,
    platform: release.platform,
    version: release.version,
    buildNumber: release.buildNumber,
    title: release.title,
    releaseNotes: release.releaseNotes,
    downloadUrl: release.downloadUrl,

    downloadPath: `/api/public/app-releases/${release.id}/download`,

    fileSizeBytes: release.fileSizeBytes,
    minimumVersion: release.minimumVersion,
    minimumBuildNumber: release.minimumBuildNumber,
    forceUpdate: release.forceUpdate,
    publishedAt: release.publishedAt,
  };
}

// ==========================================
// UPDATE DECISION
// ==========================================

function getUpdateDecision(release, installedVersion, installedBuildNumber) {
  parseVersion(installedVersion, "Installed version");

  positiveInteger(installedBuildNumber, "Installed build number");

  if (!release) {
    return {
      updateAvailable: false,
      updateRequired: false,
      status: "NO_RELEASE",
      latestRelease: null,
    };
  }

  // Android version codes determine whether
  // an APK can be installed as an update.

  const updateAvailable = installedBuildNumber < release.buildNumber;

  const belowMinimumBuild = installedBuildNumber < release.minimumBuildNumber;

  const belowMinimumVersion =
    compareVersions(installedVersion, release.minimumVersion) < 0;

  const updateRequired =
    updateAvailable &&
    (release.forceUpdate || belowMinimumBuild || belowMinimumVersion);

  return {
    updateAvailable,
    updateRequired,

    status: updateRequired
      ? "UPDATE_REQUIRED"
      : updateAvailable
        ? "UPDATE_AVAILABLE"
        : "UP_TO_DATE",

    latestRelease: toPublicRelease(release),
  };
}

// ==========================================
// EXPORTS
// ==========================================

module.exports = {
  parseVersion,
  compareVersions,
  parsePlatform,
  positiveInteger,
  parseQueryInteger,
  validateDownloadUrl,
  validateReleaseInput,
  toPublicRelease,
  getUpdateDecision,
};
