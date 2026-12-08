const MAX_ENTRIES = 200;

const cache = new Map();
const pending = new Map();

const metrics = {
  hits: 0,
  misses: 0,
  coalesced: 0,
  evictions: 0,
  errors: 0,
};

// ==============================================
// CACHE LOOKUP
// ==============================================

function getEntry(key) {
  const entry = cache.get(key);

  if (!entry) {
    return null;
  }

  if (entry.expiresAt <= Date.now()) {
    cache.delete(key);
    return null;
  }

  // Move accessed entry to the end.
  // Implements least-recently-used eviction.
  cache.delete(key);
  cache.set(key, entry);

  return entry;
}

// ==============================================
// CACHE INSERTION
// ==============================================

function setEntry(key, value, ttlMs) {
  const now = Date.now();

  // Remove expired entries.
  for (const [entryKey, entry] of cache) {
    if (entry.expiresAt <= now) {
      cache.delete(entryKey);
    }
  }

  cache.delete(key);

  cache.set(key, {
    value,
    expiresAt: now + ttlMs,
  });

  // Prevent unbounded memory consumption.
  while (cache.size > MAX_ENTRIES) {
    const oldestKey = cache.keys().next().value;

    cache.delete(oldestKey);
    metrics.evictions += 1;
  }
}

// ==============================================
// REMEMBER AI RESPONSE
// ==============================================

async function rememberAI(key, loader, ttlMs) {
  const existing = getEntry(key);

  if (existing) {
    metrics.hits += 1;

    return existing.value;
  }

  if (pending.has(key)) {
    metrics.coalesced += 1;

    return pending.get(key);
  }

  metrics.misses += 1;

  const operation = Promise.resolve()
    .then(loader)
    .then((value) => {
      setEntry(key, value, ttlMs);

      return value;
    })
    .catch((error) => {
      metrics.errors += 1;

      // Failed responses must not be cached.
      throw error;
    })
    .finally(() => {
      pending.delete(key);
    });

  pending.set(key, operation);

  return operation;
}

// ==============================================
// CACHE OBSERVABILITY
// ==============================================

function getAICacheStats() {
  const now = Date.now();

  let entries = 0;

  for (const entry of cache.values()) {
    if (entry.expiresAt > now) {
      entries += 1;
    }
  }

  const lookups = metrics.hits + metrics.misses + metrics.coalesced;

  return {
    ...metrics,

    entries,
    pending: pending.size,
    maxEntries: MAX_ENTRIES,

    hitRate:
      lookups > 0 ? Number(((metrics.hits / lookups) * 100).toFixed(2)) : 0,
  };
}

module.exports = {
  rememberAI,
  getAICacheStats,
};
