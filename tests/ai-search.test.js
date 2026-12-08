const { test } = require("node:test");
const assert = require("node:assert/strict");

const { rememberAI, getAICacheStats } = require("../utils/ai-search-cache");

const {
  reserveGroqCall,
  handleGroqRateLimit,
  getGroqProtectionStats,
} = require("../utils/groq-protection");

// ==============================================
// TEST 1 — CACHE REUSE
// ==============================================

test("AI cache reuses an existing response", async () => {
  let calls = 0;

  const loader = async () => {
    calls += 1;

    return {
      mode: "discover",
      country: "KE",
    };
  };

  const first = await rememberAI("test:reuse", loader, 60_000);

  const second = await rememberAI("test:reuse", loader, 60_000);

  assert.deepEqual(first, second);
  assert.equal(calls, 1);
});

// ==============================================
// TEST 2 — CACHE EXPIRATION
// ==============================================

test("expired AI entries are regenerated", async () => {
  let calls = 0;

  const loader = async () => {
    calls += 1;
    return calls;
  };

  await rememberAI("test:expiration", loader, 0);

  await rememberAI("test:expiration", loader, 0);

  assert.equal(calls, 2);
});

// ==============================================
// TEST 3 — CONCURRENT CACHE REQUESTS
// ==============================================

test("concurrent requests share one loader", async () => {
  let calls = 0;

  const loader = async () => {
    calls += 1;

    return ["movie:123"];
  };

  const results = await Promise.all([
    rememberAI("test:concurrent", loader, 60_000),

    rememberAI("test:concurrent", loader, 60_000),

    rememberAI("test:concurrent", loader, 60_000),
  ]);

  assert.equal(calls, 1);

  assert.deepEqual(results, [["movie:123"], ["movie:123"], ["movie:123"]]);
});

// ==============================================
// TEST 4 — FAILED RESPONSES
// ==============================================

test("failed AI responses are not cached", async () => {
  await assert.rejects(
    rememberAI(
      "test:failure",
      async () => {
        throw new Error("Provider unavailable");
      },
      60_000,
    ),
    /Provider unavailable/,
  );

  const result = await rememberAI(
    "test:failure",
    async () => "recovered",
    60_000,
  );

  assert.equal(result, "recovered");
});

// ==============================================
// TEST 5 — BOUNDED CACHE
// ==============================================

test("AI cache cannot exceed its maximum size", async () => {
  for (let index = 0; index < 250; index++) {
    await rememberAI(`test:bounded:${index}`, async () => index, 60_000);
  }

  const stats = getAICacheStats();

  assert.ok(stats.entries <= stats.maxEntries);

  assert.ok(stats.evictions > 0);
});

// ==============================================
// TEST 6 — GROQ RATE-LIMIT PROTECTION
// ==============================================

test("Groq request budget rejects excess calls", () => {
  const previous = process.env.AI_SEARCH_GROQ_RPM_LIMIT;

  process.env.AI_SEARCH_GROQ_RPM_LIMIT = "1";

  try {
    reserveGroqCall();

    assert.throws(() => reserveGroqCall(), /temporarily busy/);

    const stats = getGroqProtectionStats();

    assert.equal(stats.requestsLastMinute, 1);

    assert.ok(stats.rejected > 0);
  } finally {
    if (previous === undefined) {
      delete process.env.AI_SEARCH_GROQ_RPM_LIMIT;
    } else {
      process.env.AI_SEARCH_GROQ_RPM_LIMIT = previous;
    }
  }
});

// ==============================================
// TEST 7 — PROVIDER COOLDOWN
// ==============================================

test("Groq 429 activates cooldown", () => {
  handleGroqRateLimit({
    status: 429,

    headers: {
      "retry-after": "60",
    },
  });

  const stats = getGroqProtectionStats();

  assert.equal(stats.cooldownActive, true);

  assert.ok(stats.cooldownRemainingMs > 0);

  assert.throws(() => reserveGroqCall(), /temporarily busy/);
});
