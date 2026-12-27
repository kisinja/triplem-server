// ==============================================
// FEATURE TOGGLE
// ==============================================

function isFullPlaybackEnabled(env = process.env) {
  return env.FULL_PLAYBACK_ENABLED === "true";
}

// ==============================================
// ALLOWED MEDIA HOSTS
// ==============================================

function getAllowedHosts(env = process.env) {
  return new Set(
    (env.FULL_PLAYBACK_ALLOWED_HOSTS || "")
      .split(",")
      .map((host) => host.trim().toLowerCase())
      .filter(Boolean),
  );
}

// ==============================================
// CONFIGURED PLAYBACK SOURCES
// ==============================================

function getConfiguredSources(env = process.env) {
  const raw = env.FULL_PLAYBACK_SOURCES?.trim() || "{}";

  let sources;

  try {
    sources = JSON.parse(raw);
  } catch {
    throw new Error("Invalid full playback configuration.");
  }

  if (!sources || typeof sources !== "object" || Array.isArray(sources)) {
    throw new Error("Full playback sources must be a JSON object.");
  }

  return sources;
}

// ==============================================
// FULL PLAYBACK CONFIGURATION
// ==============================================

function getPlaybackConfig(env = process.env) {
  const enabled = isFullPlaybackEnabled(env);

  if (!enabled) {
    return {
      enabled: false,
      allowedHosts: new Set(),
      sources: {},
    };
  }

  const sources = getConfiguredSources(env);
  const allowedHosts = getAllowedHosts(env);

  if (Object.keys(sources).length > 0 && allowedHosts.size === 0) {
    throw new Error("Playback media hosts have not been configured.");
  }

  return {
    enabled,
    allowedHosts,
    sources,
  };
}

// ==============================================
// ANDROID TV NATIVE PLAYBACK FEATURE TOGGLE
// ==============================================

// ==============================================
// ANDROID TV NATIVE PLAYBACK FEATURE TOGGLE
// ==============================================

function isTVNativePlaybackEnabled(env = process.env) {
  if (env.TV_NATIVE_PLAYBACK_ENABLED !== "true") {
    return false;
  }

  if (env.NODE_ENV === "development") {
    return true;
  }

  if (env.NODE_ENV === "production") {
    return env.TV_NATIVE_PLAYBACK_PRODUCTION_ENABLED === "true";
  }

  return false;
}

// ==============================================
// ANDROID TV PLAYBACK CONFIGURATION
// ==============================================

function getTVPlaybackConfig(env = process.env) {
  if (!isTVNativePlaybackEnabled(env)) {
    return {
      enabled: false,
      allowedHosts: new Set(),
      sources: {},
    };
  }

  // Reuse our existing configuration validation,
  // but maintain a separate TV source registry.

  return getPlaybackConfig({
    FULL_PLAYBACK_ENABLED: "true",

    FULL_PLAYBACK_ALLOWED_HOSTS: env.TV_NATIVE_PLAYBACK_ALLOWED_HOSTS || "",

    FULL_PLAYBACK_SOURCES: env.TV_NATIVE_PLAYBACK_SOURCES || "{}",
  });
}

module.exports = {
  isFullPlaybackEnabled,
  getPlaybackConfig,
  isTVNativePlaybackEnabled,
  getTVPlaybackConfig,
};
