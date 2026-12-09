const SUPPORTED_CONTENT_TYPES = new Set(["hls", "progressive"]);

// ==============================================
// VALIDATE MEDIA URL
// ==============================================

function validateMediaUrl(uri, allowedHosts) {
  if (typeof uri !== "string" || !uri.trim()) {
    throw new Error("Missing playback media URL.");
  }

  const raw = uri.trim();

  let url;

  try {
    url = new URL(raw);
  } catch {
    throw new Error("Invalid playback media URL.");
  }

  if (url.protocol !== "https:") {
    throw new Error("Playback sources must use HTTPS.");
  }

  if (url.username || url.password || url.port) {
    throw new Error("Unsupported playback URL configuration.");
  }

  if (!allowedHosts.has(url.hostname.toLowerCase())) {
    throw new Error("Playback media host is not authorized.");
  }

  return raw;
}

// ==============================================
// NORMALIZE PROVIDER SOURCE
// ==============================================

function normalizeProviderSource(entry, allowedHosts) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
    throw new Error("Invalid playback source configuration.");
  }

  if (typeof entry.title !== "string" || !entry.title.trim()) {
    throw new Error("Playback title is missing.");
  }

  if (!SUPPORTED_CONTENT_TYPES.has(entry.contentType)) {
    throw new Error("Unsupported playback content type.");
  }

  const uri = validateMediaUrl(entry.uri, allowedHosts);

  return {
    title: entry.title.trim(),

    source: {
      uri,
      contentType: entry.contentType,
      kind: "full",
    },

    attribution:
      typeof entry.attribution === "string"
        ? entry.attribution.trim() || null
        : null,
  };
}

// ==============================================
// RESOLVE CONFIGURED SOURCE
// ==============================================

function resolveProviderSource(request, config) {
  if (!config.enabled) {
    return null;
  }

  if (!Object.hasOwn(config.sources, request.key)) {
    return null;
  }

  const entry = config.sources[request.key];

  return normalizeProviderSource(entry, config.allowedHosts);
}

module.exports = {
  resolveProviderSource,
  normalizeProviderSource,
  validateMediaUrl,
};
