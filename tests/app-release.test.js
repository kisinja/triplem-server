const test = require("node:test");
const assert = require("node:assert/strict");

const {
  parseVersion,
  compareVersions,
  parsePlatform,
  validateReleaseInput,
  validateDownloadUrl,
  getUpdateDecision,
} = require("../services/app-release.service");

const TEST_REPOSITORY = "example/triple-m";

process.env.APP_RELEASE_GITHUB_REPOSITORY = TEST_REPOSITORY;

const TEST_VERSION = "0.9.0";

const TEST_DOWNLOAD_URL = `https://github.com/${TEST_REPOSITORY}/releases/download/v${TEST_VERSION}/triple-m.apk`;

const release = {
  id: "example-release-id",
  platform: "ANDROID",

  version: TEST_VERSION,
  buildNumber: 12,

  title: "Mobile payments update",

  releaseNotes: "Added M-Pesa subscription purchases.",

  downloadUrl: TEST_DOWNLOAD_URL,

  minimumVersion: "0.8.0",
  minimumBuildNumber: 11,

  forceUpdate: false,
  fileSizeBytes: 85000000,
  publishedAt: new Date(),
};

// ==========================================
// VERSION TESTS
// ==========================================

test("accepts valid semantic versions", () => {
  assert.equal(parseVersion("0.9.0"), "0.9.0");
});

test("rejects invalid version strings", () => {
  for (const version of ["v0.9.0", "0.9", "abc", "01.2.3", "0.9.0-beta"]) {
    assert.throws(() => parseVersion(version));
  }
});

test("compares versions numerically", () => {
  assert.equal(compareVersions("0.10.0", "0.9.0"), 1);

  assert.equal(compareVersions("0.8.0", "0.9.0"), -1);

  assert.equal(compareVersions("0.9.0", "0.9.0"), 0);
});

test("accepts Android platform", () => {
  assert.equal(parsePlatform("android"), "ANDROID");
});

test("rejects unsupported platforms", () => {
  assert.throws(() => parsePlatform("IOS"));
});

// ==========================================
// UPDATE DECISION TESTS
// ==========================================

test("returns optional update for older supported builds", () => {
  const result = getUpdateDecision(release, "0.8.0", 11);

  assert.equal(result.updateAvailable, true);
  assert.equal(result.updateRequired, false);

  assert.equal(result.status, "UPDATE_AVAILABLE");
});

test("requires update below minimum supported build", () => {
  const result = getUpdateDecision(release, "0.7.0", 10);

  assert.equal(result.updateAvailable, true);
  assert.equal(result.updateRequired, true);

  assert.equal(result.status, "UPDATE_REQUIRED");
});

test("requires update when forceUpdate is enabled", () => {
  const result = getUpdateDecision(
    {
      ...release,
      forceUpdate: true,
    },
    "0.8.0",
    11,
  );

  assert.equal(result.updateRequired, true);
});

test("does not prompt a current installation", () => {
  const result = getUpdateDecision(release, "0.9.0", 12);

  assert.equal(result.updateAvailable, false);
  assert.equal(result.updateRequired, false);
  assert.equal(result.status, "UP_TO_DATE");
});

test("does not offer downgrades", () => {
  const result = getUpdateDecision(release, "0.9.1", 13);

  assert.equal(result.updateAvailable, false);
  assert.equal(result.updateRequired, false);
});

test("handles no published release", () => {
  const result = getUpdateDecision(null, "0.8.0", 11);

  assert.equal(result.status, "NO_RELEASE");
  assert.equal(result.latestRelease, null);
  assert.equal(result.updateAvailable, false);
});

// ==========================================
// DOWNLOAD SECURITY TESTS
// ==========================================

test("accepts configured GitHub APK URL", () => {
  assert.equal(
    validateDownloadUrl(release.downloadUrl, release.version),

    release.downloadUrl,
  );
});

test("rejects untrusted download domains", () => {
  assert.throws(() =>
    validateDownloadUrl("https://example.com/triple-m.apk", "0.9.0"),
  );
});

test("rejects another GitHub repository", () => {
  assert.throws(() =>
    validateDownloadUrl(
      "https://github.com/unknown/repo/releases/download/v0.9.0/triple-m.apk",
      "0.9.0",
    ),
  );
});

test("rejects mismatched GitHub release tags", () => {
  assert.throws(() =>
    validateDownloadUrl(
      `https://github.com/${TEST_REPOSITORY}/releases/download/v0.8.0/triple-m.apk`,
      TEST_VERSION,
    ),
  );
});

// ==========================================
// RELEASE INPUT TESTS
// ==========================================

const input = {
  platform: "ANDROID",

  version: TEST_VERSION,
  buildNumber: 12,

  title: "Mobile payments",

  releaseNotes: "Added M-Pesa payments.",

  downloadUrl: TEST_DOWNLOAD_URL,

  minimumVersion: "0.8.0",
  minimumBuildNumber: 11,

  forceUpdate: false,
  fileSizeBytes: 85000000,
};

test("accepts valid release input", () => {
  const result = validateReleaseInput(input);

  assert.equal(result.version, "0.9.0");
  assert.equal(result.buildNumber, 12);
});

test("rejects minimum version greater than release", () => {
  assert.throws(() =>
    validateReleaseInput({
      ...input,
      minimumVersion: "1.0.0",
    }),
  );
});

test("rejects minimum build greater than release build", () => {
  assert.throws(() =>
    validateReleaseInput({
      ...input,
      minimumBuildNumber: 13,
    }),
  );
});

test("rejects invalid forceUpdate values", () => {
  assert.throws(() =>
    validateReleaseInput({
      ...input,
      forceUpdate: "false",
    }),
  );
});

test("rejects direct status manipulation", () => {
  assert.throws(() =>
    validateReleaseInput({
      ...input,
      status: "PUBLISHED",
    }),
  );
});

test("rejects direct download count manipulation", () => {
  assert.throws(() =>
    validateReleaseInput({
      ...input,
      downloadCount: 10000,
    }),
  );
});

// ==========================================
// ANDROID TV RELEASE FIXTURES
// ==========================================

const TV_VERSION = "1.0.0";

const TV_DOWNLOAD_URL =
  `https://github.com/${TEST_REPOSITORY}` +
  `/releases/download/tv-v${TV_VERSION}/triple-m-tv.apk`;

const TV_INPUT = {
  platform: "ANDROID_TV",
  version: TV_VERSION,
  buildNumber: 2,
  title: "Triple M TV v1.0.0",
  releaseNotes: "Initial Android TV release.",
  downloadUrl: TV_DOWNLOAD_URL,
  minimumVersion: "1.0.0",
  minimumBuildNumber: 2,
  forceUpdate: false,
  fileSizeBytes: 100000000,
};

const TV_RELEASE = {
  ...TV_INPUT,
  id: "example-tv-release-id",
  publishedAt: new Date(),
};

// ==========================================
// PLATFORM VALIDATION
// ==========================================

test("accepts Android TV platform", () => {
  assert.equal(parsePlatform("ANDROID_TV"), "ANDROID_TV");
});

test("accepts lowercase Android TV platform", () => {
  assert.equal(parsePlatform("android_tv"), "ANDROID_TV");
});

test("preserves Android as the default platform", () => {
  assert.equal(parsePlatform(), "ANDROID");
});

test("continues rejecting iOS releases", () => {
  assert.throws(() => parsePlatform("IOS"));
});

test("rejects unknown release platforms", () => {
  assert.throws(() => parsePlatform("WINDOWS"));
});

test("rejects invalid platform types", () => {
  for (const platform of [null, 123, true, {}, [], ""]) {
    assert.throws(() => parsePlatform(platform));
  }
});

// ==========================================
// ANDROID TV DOWNLOAD SECURITY
// ==========================================

test("accepts a valid Android TV APK URL", () => {
  assert.equal(
    validateDownloadUrl(TV_DOWNLOAD_URL, TV_VERSION, "ANDROID_TV"),
    TV_DOWNLOAD_URL,
  );
});

test("rejects a mobile APK URL for Android TV", () => {
  assert.throws(() =>
    validateDownloadUrl(TEST_DOWNLOAD_URL, TEST_VERSION, "ANDROID_TV"),
  );
});

test("rejects an Android TV URL for mobile", () => {
  assert.throws(() =>
    validateDownloadUrl(TV_DOWNLOAD_URL, TV_VERSION, "ANDROID"),
  );
});

test("rejects mobile filenames inside TV releases", () => {
  assert.throws(() =>
    validateDownloadUrl(
      TV_DOWNLOAD_URL.replace("triple-m-tv.apk", "triple-m.apk"),
      TV_VERSION,
      "ANDROID_TV",
    ),
  );
});

test("rejects TV filenames inside mobile releases", () => {
  assert.throws(() =>
    validateDownloadUrl(
      TEST_DOWNLOAD_URL.replace("triple-m.apk", "triple-m-tv.apk"),
      TEST_VERSION,
      "ANDROID",
    ),
  );
});

test("rejects mismatched TV release versions", () => {
  assert.throws(() =>
    validateDownloadUrl(TV_DOWNLOAD_URL, "1.1.0", "ANDROID_TV"),
  );
});

test("rejects TV releases from unauthorized repositories", () => {
  assert.throws(() =>
    validateDownloadUrl(
      "https://github.com/unknown/repo/releases/download/tv-v1.0.0/triple-m-tv.apk",
      TV_VERSION,
      "ANDROID_TV",
    ),
  );
});

test("preserves legacy mobile APK download URLs", () => {
  assert.equal(
    validateDownloadUrl(TEST_DOWNLOAD_URL, TEST_VERSION),
    TEST_DOWNLOAD_URL,
  );
});

// ==========================================
// RELEASE INPUT VALIDATION
// ==========================================

test("accepts valid Android TV release input", () => {
  const result = validateReleaseInput(TV_INPUT);

  assert.equal(result.platform, "ANDROID_TV");
  assert.equal(result.version, "1.0.0");
  assert.equal(result.buildNumber, 2);
  assert.equal(result.downloadUrl, TV_DOWNLOAD_URL);
});

test("preserves the platform when editing a TV release", () => {
  const result = validateReleaseInput(
    { title: "Updated TV release title" },
    TV_RELEASE,
  );

  assert.equal(result.platform, "ANDROID_TV");
  assert.equal(result.downloadUrl, TV_DOWNLOAD_URL);
});

test("rejects changing a TV release to mobile without changing its URL", () => {
  assert.throws(() =>
    validateReleaseInput({ platform: "ANDROID" }, TV_RELEASE),
  );
});

test("rejects a TV release using mobile download information", () => {
  assert.throws(() =>
    validateReleaseInput({
      ...TV_INPUT,
      downloadUrl: TEST_DOWNLOAD_URL,
    }),
  );
});

// ==========================================
// ANDROID TV UPDATE DECISIONS
// ==========================================

test("offers TV update to an older TV build", () => {
  const result = getUpdateDecision(TV_RELEASE, "0.9.0", 1);

  assert.equal(result.updateAvailable, true);
  assert.equal(result.updateRequired, true);
  assert.equal(result.latestRelease.platform, "ANDROID_TV");
});

test("does not prompt current Android TV installations", () => {
  const result = getUpdateDecision(TV_RELEASE, "1.0.0", 2);

  assert.equal(result.updateAvailable, false);
  assert.equal(result.updateRequired, false);
  assert.equal(result.status, "UP_TO_DATE");
});

test("does not offer Android TV downgrades", () => {
  const result = getUpdateDecision(TV_RELEASE, "1.1.0", 3);

  assert.equal(result.updateAvailable, false);
  assert.equal(result.updateRequired, false);
});

test("supports optional Android TV updates", () => {
  const result = getUpdateDecision(
    {
      ...TV_RELEASE,
      minimumVersion: "0.9.0",
      minimumBuildNumber: 1,
    },
    "0.9.0",
    1,
  );

  assert.equal(result.updateAvailable, true);
  assert.equal(result.updateRequired, false);
});

test("returns no update when no TV release is published", () => {
  const result = getUpdateDecision(null, "1.0.0", 2);

  assert.equal(result.status, "NO_RELEASE");
  assert.equal(result.latestRelease, null);
  assert.equal(result.updateAvailable, false);
});
