const GroqModule = require("groq-sdk");
const { AppError } = require("../middleware/error-handler");
const {
  reserveGroqCall,
  handleGroqRateLimit,
} = require("../utils/groq-protection");

const Groq = GroqModule.default || GroqModule.Groq || GroqModule;

let client = null;

// ==============================================
// ENVIRONMENT CONFIGURATION
// ==============================================

function readInteger(name, fallback, min, max) {
  const raw = process.env[name];

  if (!raw || !/^\d+$/.test(raw.trim())) {
    return fallback;
  }

  const value = Number(raw);

  return Number.isSafeInteger(value) && value >= min && value <= max
    ? value
    : fallback;
}

function getAIConfig() {
  return {
    enabled: process.env.AI_SEARCH_ENABLED === "true",

    model: process.env.GROQ_MODEL?.trim() || "openai/gpt-oss-20b",

    maxResults: readInteger("AI_SEARCH_MAX_RESULTS", 10, 1, 20),

    dailyLimit: readInteger("AI_SEARCH_DAILY_LIMIT", 20, 1, 1000),

    globalDailyLimit: readInteger(
      "AI_SEARCH_GLOBAL_DAILY_LIMIT",
      200,
      1,
      100000,
    ),

    maxConcurrent: readInteger("AI_SEARCH_MAX_CONCURRENT", 3, 1, 20),

    timeoutMs: readInteger("AI_SEARCH_TIMEOUT_MS", 20000, 5000, 60000),

    cacheTtlMs:
      readInteger("AI_SEARCH_CACHE_TTL_SECONDS", 3600, 60, 86400) * 1000,
  };
}

// ==============================================
// FEATURE AVAILABILITY
// ==============================================

function ensureAIEnabled() {
  const config = getAIConfig();

  if (!config.enabled) {
    throw new AppError(503, "Smart Discovery is currently unavailable.");
  }

  if (!process.env.GROQ_API_KEY?.trim()) {
    throw new AppError(503, "Smart Discovery is not configured.");
  }
}

// ==============================================
// LAZY CLIENT INITIALIZATION
// ==============================================

function getGroqClient() {
  ensureAIEnabled();

  if (!client) {
    client = new Groq({
      apiKey: process.env.GROQ_API_KEY.trim(),
      timeout: getAIConfig().timeoutMs,

      // Prevent unexpected additional API usage.
      maxRetries: 0,
    });
  }

  return client;
}

// ==============================================
// STRUCTURED AI COMPLETION
// ==============================================

async function generateStructured({
  name,
  schema,
  system,
  input,
  maxTokens = 3000,
}) {
  const groq = getGroqClient();

  // Reserve capacity immediately before
  // making an actual provider request.
  reserveGroqCall();

  const startedAt = Date.now();

  try {
    const response = await groq.chat.completions.create({
      model: getAIConfig().model,

      messages: [
        {
          role: "system",
          content: system,
        },
        {
          role: "user",
          content: JSON.stringify(input),
        },
      ],

      reasoning_effort: "low",
      temperature: 0.2,
      max_completion_tokens: maxTokens,

      response_format: {
        type: "json_schema",
        json_schema: {
          name,
          strict: true,
          schema,
        },
      },
    });

    console.info("[AI_SEARCH:GROQ_COMPLETION]", {
      operation: name,
      model: getAIConfig().model,

      durationMs: Date.now() - startedAt,

      inputTokens: response.usage?.prompt_tokens ?? null,

      outputTokens: response.usage?.completion_tokens ?? null,

      totalTokens: response.usage?.total_tokens ?? null,
    });

    const choice = response.choices?.[0];

    const content = choice?.message?.content;

    if (
      !content ||
      choice?.message?.refusal ||
      choice?.finish_reason !== "stop"
    ) {
      throw new AppError(
        502,
        "Smart Discovery could not complete the request.",
      );
    }

    return JSON.parse(content);
  } catch (error) {
    handleGroqRateLimit(error);
    if (error instanceof AppError) {
      throw error;
    }

    // Never log the API key, headers or user prompt.
    console.error("[AI_SEARCH:GROQ_ERROR]", {
      status: error?.status,
      name: error?.name,
      code: error?.code,
    });

    if (
      error?.status === 429 ||
      error?.status >= 500 ||
      error?.name === "APIConnectionTimeoutError" ||
      error?.name === "APIConnectionError"
    ) {
      throw new AppError(
        503,
        "The recommendation service is temporarily busy. Please try again.",
      );
    }

    throw new AppError(502, "Unable to generate AI recommendations.");
  }
}

module.exports = {
  getAIConfig,
  ensureAIEnabled,
  getGroqClient,
  generateStructured,
};
