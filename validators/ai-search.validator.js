const { AppError } = require("../middleware/error-handler");

const { getAIConfig } = require("../config/groq");

const { validateDiscoveryParams } = require("./discovery.validator");

// ==============================================
// CONFIGURATION
// ==============================================

const MEDIA_TYPES = ["all", "movie", "tv"];

const MAX_QUERY_LENGTH = 500;

// ==============================================
// VALIDATE USER REQUEST
// ==============================================

function validateAISearchRequest(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new AppError(400, "Invalid request body.");
  }

  if (typeof body.query !== "string") {
    throw new AppError(400, "A search query is required.");
  }

  const query = body.query.trim().replace(/\s+/g, " ");

  if (query.length < 3 || query.length > MAX_QUERY_LENGTH) {
    throw new AppError(
      400,
      `Search query must contain 3–${MAX_QUERY_LENGTH} characters.`,
    );
  }

  const type = body.type ?? "all";

  if (!MEDIA_TYPES.includes(type)) {
    throw new AppError(400, "type must be all, movie or tv.");
  }

  const { maxResults } = getAIConfig();

  const limit = body.limit ?? maxResults;

  if (!Number.isSafeInteger(limit) || limit < 1 || limit > maxResults) {
    throw new AppError(400, `limit must be between 1 and ${maxResults}.`);
  }

  return { query, type, limit };
}

// ==============================================
// VALIDATE STRUCTURED AI OUTPUT
// ==============================================

function invalidPlan() {
  return new AppError(502, "Smart Discovery returned invalid search criteria.");
}

function readText(value, maximum = 150) {
  if (typeof value !== "string" || value.length > maximum) {
    throw invalidPlan();
  }

  return value.trim();
}

function readEnum(value, choices) {
  if (!choices.includes(value)) {
    throw invalidPlan();
  }

  return value;
}

function readNumber(value, min, max, integer = true) {
  if (
    typeof value !== "number" ||
    !Number.isFinite(value) ||
    (integer && !Number.isSafeInteger(value)) ||
    value < min ||
    value > max
  ) {
    throw invalidPlan();
  }

  return value;
}

function readCode(value, upperCase = false) {
  const code = readText(value, 2);

  if (!code) return "";

  if (!/^[a-zA-Z]{2}$/.test(code)) {
    throw invalidPlan();
  }

  return upperCase ? code.toUpperCase() : code.toLowerCase();
}

function readGenreIds(value, genres, type) {
  if (!Array.isArray(value) || value.length > 10) {
    throw invalidPlan();
  }

  const allowed = new Set(
    genres
      .filter((genre) => genre.mediaTypes.includes(type))
      .map((genre) => genre.id),
  );

  if (value.some((id) => !Number.isSafeInteger(id) || !allowed.has(id))) {
    throw invalidPlan();
  }

  return [...new Set(value)].sort((a, b) => a - b);
}

// ==============================================
// NORMALIZE AI INTENT
// ==============================================

function validateSearchIntent(raw, request, genres) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw invalidPlan();
  }

  const maxYear = new Date().getUTCFullYear() + 5;

  const mode = readEnum(raw.mode, [
    "discover",
    "person",
    "similar",
    "unsupported",
  ]);

  const inferredType = readEnum(raw.type, MEDIA_TYPES);

  const type = request.type !== "all" ? request.type : inferredType;

  const yearFrom = readNumber(raw.yearFrom, 0, maxYear);

  const yearTo = readNumber(raw.yearTo, 0, maxYear);

  const referenceYear = readNumber(raw.referenceYear, 0, maxYear);

  if (
    [yearFrom, yearTo, referenceYear].some(
      (year) => year !== 0 && year < 1870,
    ) ||
    (yearFrom && yearTo && yearFrom > yearTo)
  ) {
    throw invalidPlan();
  }

  const minRuntime = readNumber(raw.minRuntime, 0, 1440);

  const maxRuntime = readNumber(raw.maxRuntime, 0, 1440);

  if (minRuntime && maxRuntime && minRuntime > maxRuntime) {
    throw invalidPlan();
  }

  if (
    !Array.isArray(raw.keywords) ||
    raw.keywords.length > 3 ||
    !Array.isArray(raw.suggestedTitles) ||
    raw.suggestedTitles.length > 5
  ) {
    throw invalidPlan();
  }

  const plan = {
    mode,
    type,

    movieGenreIds: readGenreIds(raw.movieGenreIds, genres, "movie"),

    tvGenreIds: readGenreIds(raw.tvGenreIds, genres, "tv"),

    genreMatch: readEnum(raw.genreMatch, ["any", "all"]),

    country: readCode(raw.country, true),
    language: readCode(raw.language),

    yearFrom,
    yearTo,

    minRating: readNumber(raw.minRating, 0, 10, false),

    minRuntime,
    maxRuntime,

    sort: readEnum(raw.sort, [
      "popularity.desc",
      "vote_average.desc",
      "release_date.desc",
      "release_date.asc",
    ]),

    personName: readText(raw.personName, 150),

    personRole: readEnum(raw.personRole, [
      "cast",
      "director",
      "writer",
      "crew",
    ]),

    referenceTitle: readText(raw.referenceTitle, 150),

    referenceType: readEnum(raw.referenceType, MEDIA_TYPES),

    referenceYear,

    keywords: [
      ...new Set(
        raw.keywords.map((item) => readText(item, 80)).filter(Boolean),
      ),
    ],

    suggestedTitles: raw.suggestedTitles
      .map((item) => {
        if (!item || typeof item !== "object") {
          throw invalidPlan();
        }

        const year = readNumber(item.year, 0, maxYear);

        if (year !== 0 && year < 1870) {
          throw invalidPlan();
        }

        return {
          title: readText(item.title, 150),

          type: readEnum(item.type, ["movie", "tv"]),

          year,
        };
      })
      .filter((item) => item.title),
  };

  if (
    (mode === "person" && !plan.personName) ||
    (mode === "similar" && !plan.referenceTitle)
  ) {
    throw invalidPlan();
  }

  return plan;
}

// ==============================================
// REUSE EXISTING DISCOVERY VALIDATION
// ==============================================

function buildValidatedFilters(plan, type) {
  const genres = type === "movie" ? plan.movieGenreIds : plan.tvGenreIds;

  const params = {
    type,

    genres: genres.join(","),
    genreMatch: plan.genreMatch,

    country: plan.country || undefined,
    language: plan.language || undefined,

    yearFrom: plan.yearFrom ? String(plan.yearFrom) : undefined,

    yearTo: plan.yearTo ? String(plan.yearTo) : undefined,

    minRating: String(plan.minRating),

    minRuntime: plan.minRuntime ? String(plan.minRuntime) : undefined,

    maxRuntime: plan.maxRuntime ? String(plan.maxRuntime) : undefined,

    sort: plan.sort,
    page: "1",
  };

  try {
    return validateDiscoveryParams(params);
  } catch {
    throw invalidPlan();
  }
}

module.exports = {
  validateAISearchRequest,
  validateSearchIntent,
  buildValidatedFilters,
  MAX_QUERY_LENGTH,
};
