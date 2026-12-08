const DEFAULT_TTL_MS = 60 * 1000;
const MAX_ENTRIES = 200;

const cache = new Map();
const pendingRequests = new Map();

/**
 * Retrieve a cached value.
 */
function getCached(key) {
  const entry = cache.get(key);

  if (!entry) {
    return undefined;
  }

  if (Date.now() >= entry.expiresAt) {
    cache.delete(key);
    return undefined;
  }

  // Move recently accessed entries to the end.
  cache.delete(key);
  cache.set(key, entry);

  return entry.value;
}

/**
 * Store a value with an expiration time.
 */
function setCached(key, value, ttlMs = DEFAULT_TTL_MS) {
  cache.delete(key);

  while (cache.size >= MAX_ENTRIES) {
    const oldestKey = cache.keys().next().value;
    cache.delete(oldestKey);
  }

  cache.set(key, {
    value,
    expiresAt: Date.now() + ttlMs,
  });

  return value;
}

/**
 * Reuse cached values and deduplicate identical
 * concurrent requests.
 */
async function remember(key, loader, ttlMs = DEFAULT_TTL_MS) {
  const cachedValue = getCached(key);

  if (cachedValue !== undefined) {
    return cachedValue;
  }

  if (pendingRequests.has(key)) {
    return pendingRequests.get(key);
  }

  const request = Promise.resolve()
    .then(loader)
    .then((value) => {
      return setCached(key, value, ttlMs);
    })
    .finally(() => {
      pendingRequests.delete(key);
    });

  pendingRequests.set(key, request);

  return request;
}

function clearSearchCache() {
  cache.clear();
}

module.exports = {
  getCached,
  setCached,
  remember,
  clearSearchCache,
};
